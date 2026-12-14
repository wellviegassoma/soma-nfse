import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { requireSomaStaff } from "@/lib/auth";
import { carregarComprasDoMes } from "@/lib/nfe-compras/dados";
import { gerarRelatorioCompras, gerarZipXmlCompras } from "@/lib/nfe-compras/relatorio";

export const maxDuration = 120;

// Exportações das compras NF-e de um mês (todas as empresas ou uma):
//   ?tipo=xml        → ZIP com os XMLs (procNFe), uma pasta por empresa — para
//                      importar no Alterdata (importação de XML de entrada)
//   ?tipo=relatorio  → Excel: resumo por empresa, imobilizado, verificar, itens
export async function GET(request: Request) {
  await requireSomaStaff();
  const url = new URL(request.url);
  const tipo = url.searchParams.get("tipo");
  const competencia = url.searchParams.get("competencia") ?? "";
  const companyId = url.searchParams.get("companyId") || undefined;
  if (!/^\d{4}-\d{2}$/.test(competencia) || (tipo !== "xml" && tipo !== "relatorio")) {
    return NextResponse.json({ error: "Parâmetros inválidos." }, { status: 400 });
  }

  const supabase = await createClient();
  const notas = await carregarComprasDoMes(supabase, competencia, companyId);
  const sufixo = `${competencia}${companyId && notas[0]?.empresa?.codigo_cliente ? `-${notas[0].empresa.codigo_cliente}` : ""}`;

  if (tipo === "relatorio") {
    const buffer = await gerarRelatorioCompras(notas, `Compras NF-e ${competencia}`);
    return new NextResponse(new Uint8Array(buffer), {
      headers: {
        "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        "Content-Disposition": `attachment; filename="compras-nfe-${sufixo}.xlsx"`,
      },
    });
  }

  const ids = notas.filter((n) => n.completa && n.situacao === "AUTORIZADA").map((n) => n.id);
  const xmls = new Map<string, string>();
  for (let i = 0; i < ids.length; i += 100) {
    const { data, error } = await supabase.from("nfe_compras").select("id, xml").in("id", ids.slice(i, i + 100));
    if (error) return NextResponse.json({ error: error.message }, { status: 500 });
    for (const r of data ?? []) if (r.xml) xmls.set(r.id, r.xml);
  }
  const { arquivos, buffer } = await gerarZipXmlCompras(notas, xmls);
  if (arquivos === 0) {
    return NextResponse.json({ error: "Nenhuma NF-e com XML completo neste mês." }, { status: 404 });
  }
  return new NextResponse(new Uint8Array(buffer), {
    headers: {
      "Content-Type": "application/zip",
      "Content-Disposition": `attachment; filename="xml-compras-nfe-${sufixo}.zip"`,
    },
  });
}
