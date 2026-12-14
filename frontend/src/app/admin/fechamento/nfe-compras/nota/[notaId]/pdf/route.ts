import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { requireSomaStaff } from "@/lib/auth";

// DANFE (PDF no layout oficial) de uma NF-e de compra, gerado sob demanda a
// partir do XML guardado em nfe_compras.xml — não consulta a SEFAZ de novo.
export async function GET(_request: Request, props: { params: Promise<{ notaId: string }> }) {
  await requireSomaStaff();
  const { notaId } = await props.params;

  const supabase = await createClient();
  const { data: nota } = await supabase
    .from("nfe_compras")
    .select("xml, completa, numero, chave")
    .eq("id", notaId)
    .single();
  if (!nota) return NextResponse.json({ error: "Nota não encontrada." }, { status: 404 });
  if (!nota.completa || !nota.xml) {
    return NextResponse.json(
      { error: "Esta nota ainda não tem o XML completo (só o resumo). O DANFE fica disponível quando ele chegar." },
      { status: 409 },
    );
  }

  let response: Response;
  try {
    response = await fetch(`${process.env.NFSE_ENGINE_URL}/nfe/danfe`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Internal-Token": process.env.NFSE_ENGINE_INTERNAL_TOKEN ?? "",
      },
      body: JSON.stringify({ xml: nota.xml }),
      cache: "no-store",
      signal: AbortSignal.timeout(30_000),
    });
  } catch {
    return NextResponse.json({ error: "Não foi possível gerar o DANFE agora. Tente de novo." }, { status: 502 });
  }
  if (!response.ok) {
    const detalhe = await response.text().catch(() => "");
    return NextResponse.json({ error: `Não foi possível gerar o DANFE. ${detalhe.slice(0, 200)}` }, { status: 502 });
  }

  return new NextResponse(await response.arrayBuffer(), {
    headers: {
      "Content-Type": "application/pdf",
      "Content-Disposition": `inline; filename="danfe-${nota.numero || nota.chave}.pdf"`,
    },
  });
}
