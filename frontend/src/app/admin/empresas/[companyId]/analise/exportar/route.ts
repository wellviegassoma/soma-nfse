import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { requireSomaStaff } from "@/lib/auth";
import { carregarDadosAnalise } from "@/lib/analise-regime-dados";
import { entradaDaQuery, entradaPadrao } from "@/lib/analise-regime";
import { gerarExcelAnaliseRegime, nomeArquivoAnaliseRegime } from "@/lib/analise-regime-export";

/** Excel da aba Análise: histórico + simulação com os parâmetros da tela (?periodo, cresc, pl, sal, enc, fr, iss, eq). */
export async function GET(request: Request, ctx: RouteContext<"/admin/empresas/[companyId]/analise/exportar">) {
  await requireSomaStaff();
  const { companyId } = await ctx.params;
  const db = await createClient();
  const dados = await carregarDadosAnalise(db, companyId);
  if (!dados) return NextResponse.json({ erro: "Empresa não encontrada" }, { status: 404 });
  const entrada = entradaDaQuery(new URL(request.url).searchParams, entradaPadrao(dados.empresa));
  const buffer = await gerarExcelAnaliseRegime(dados, entrada);
  return new NextResponse(new Uint8Array(buffer), {
    headers: {
      "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "Content-Disposition": `attachment; filename="${nomeArquivoAnaliseRegime(dados)}"`,
    },
  });
}
