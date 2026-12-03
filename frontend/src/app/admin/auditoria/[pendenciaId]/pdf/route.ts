import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { requireSomaStaff } from "@/lib/auth";

// DANFSe (PDF) de uma nota retida na Auditoria, para conferir antes de
// aprovar ou recusar. A nota ainda não está em notas_distribuidas: o XML
// vem de auditoria_notas_pendentes.dados (linha completa guardada na
// retenção). Num cancelamento retido o XML é o da nota que já está no
// sistema. Mesma chamada ao backend que o PDF do fechamento usa.
export async function GET(_request: Request, props: { params: Promise<{ pendenciaId: string }> }) {
  await requireSomaStaff();
  const { pendenciaId } = await props.params;

  const supabase = await createClient();
  const { data: p } = await supabase
    .from("auditoria_notas_pendentes")
    .select("company_id, tipo, chave_acesso, numero, dados")
    .eq("id", pendenciaId)
    .maybeSingle();
  if (!p) return NextResponse.json({ error: "Pendência não encontrada." }, { status: 404 });

  const dados = (p.dados ?? {}) as Record<string, unknown>;
  let xml = typeof dados.xml === "string" ? dados.xml : null;
  let cancelada = p.tipo === "cancelamento" || dados.cancelada === true;
  if (!xml) {
    const { data: nota } = await supabase
      .from("notas_distribuidas")
      .select("xml, cancelada")
      .eq("company_id", p.company_id)
      .eq("chave_acesso", p.chave_acesso)
      .maybeSingle();
    xml = nota?.xml ?? null;
    cancelada = cancelada || nota?.cancelada === true;
  }
  if (!xml) return NextResponse.json({ error: "O XML desta nota não foi guardado." }, { status: 404 });

  let response: Response;
  try {
    response = await fetch(`${process.env.NFSE_ENGINE_URL}/notas/danfse`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Internal-Token": process.env.NFSE_ENGINE_INTERNAL_TOKEN ?? "",
      },
      body: JSON.stringify({ xml_nfse: xml, cancelada }),
      cache: "no-store",
      signal: AbortSignal.timeout(30_000),
    });
  } catch {
    return NextResponse.json(
      { error: "Não foi possível gerar o PDF agora. Tente novamente em instantes." },
      { status: 502 },
    );
  }
  if (!response.ok) {
    return NextResponse.json({ error: "Não foi possível gerar o PDF dessa nota." }, { status: 502 });
  }

  const nome = p.numero || p.chave_acesso || pendenciaId;
  return new NextResponse(await response.arrayBuffer(), {
    headers: {
      "Content-Type": "application/pdf",
      "Content-Disposition": `inline; filename="nota-${nome}.pdf"`,
    },
  });
}
