import { NextResponse } from "next/server";
import JSZip from "jszip";
import { createClient } from "@/lib/supabase/server";
import { autorizarApi } from "@/lib/auth";
import { chaveNome, validaCompetencia } from "@/lib/carne-leao/comum";
import { csvDe, linhasExportacao, registrarEvento, type ExportacaoMes } from "@/lib/carne-leao/processar";

// CSV do bloco Pagamentos do Carnê-Leão Web (eCAC).
//   ?competenciaId=…            um mês de um cliente
//   ?companyId=…&de=AAAA-MM&ate=AAAA-MM   vários meses de um cliente, um arquivo
//   ?competencia=AAAA-MM&lote=1  ZIP com um CSV por cliente pronto no mês
// Com pendência ou conta sem código no eCAC do cliente: 409 com a lista.
// O eCAC aceita até 1.000 linhas por arquivo: acima disso, divide.

const LIMITE = 1000;

function nomeArquivo(nome: string, sufixo: string) {
  return `carne-leao-${chaveNome(nome).replace(/ /g, "-").slice(0, 40) || "cliente"}-${sufixo}`;
}

export async function GET(request: Request) {
  const negado = await autorizarApi("carne_leao.editar");
  if (negado) return negado;
  const db = await createClient();
  const {
    data: { user },
  } = await db.auth.getUser();
  const sp = new URL(request.url).searchParams;

  const marcarExportado = async (exps: ExportacaoMes[]) => {
    const agora = new Date().toISOString();
    for (const e of exps) {
      await db.from("carne_leao_competencias").update({ exportado_em: agora, exportado_por: user?.id ?? null }).eq("id", e.competenciaId);
      await registrarEvento(db, e.competenciaId, user?.id ?? null, "EXPORTACAO", `CSV gerado: ${e.linhas.length} linha(s), R$ ${e.total.toFixed(2)}`, { linhas: e.linhas.length, total: e.total });
    }
  };

  // ---- lote do mês (ZIP)
  if (sp.get("lote") === "1") {
    const competencia = sp.get("competencia");
    if (!validaCompetencia(competencia)) return NextResponse.json({ error: "Competência inválida." }, { status: 400 });
    const idsParam = (sp.get("ids") ?? "").split(",").filter(Boolean);
    let q = db.from("carne_leao_competencias").select("id, company:companies!inner(legal_name, trade_name)").eq("competencia", competencia).eq("origem", "SISTEMA").eq("sem_movimento", false).is("lancado_em", null);
    if (idsParam.length) q = q.in("id", idsParam);
    const { data: comps, error } = await q;
    if (error) return NextResponse.json({ error: error.message }, { status: 500 });
    const zip = new JSZip();
    const ok: ExportacaoMes[] = [];
    const pulados: string[] = [];
    for (const c of comps ?? []) {
      const emp = (Array.isArray(c.company) ? c.company[0] : c.company) as { legal_name: string; trade_name: string | null };
      const nome = emp.trade_name || emp.legal_name;
      const exp = await linhasExportacao(db, c.id as string);
      if (exp.problemas.length || !exp.linhas.length) {
        if (exp.problemas.length) pulados.push(`${nome}: ${exp.problemas[0]}`);
        continue;
      }
      for (let i = 0; i < exp.linhas.length; i += LIMITE) {
        const parte = exp.linhas.length > LIMITE ? `-parte${i / LIMITE + 1}` : "";
        zip.file(`${nomeArquivo(nome, competencia)}${parte}.csv`, csvDe([{ ...exp, linhas: exp.linhas.slice(i, i + LIMITE) }]));
      }
      ok.push(exp);
    }
    if (!ok.length) return NextResponse.json({ error: "Nenhum cliente pronto para exportar.", problemas: pulados }, { status: 409 });
    if (pulados.length) zip.file("LEIA-ME - clientes que ficaram de fora.txt", pulados.join("\r\n"));
    await marcarExportado(ok);
    const conteudo = await zip.generateAsync({ type: "uint8array" });
    return new NextResponse(Buffer.from(conteudo), {
      headers: {
        "Content-Type": "application/zip",
        "Content-Disposition": `attachment; filename="carne-leao-ecac-${competencia}.zip"`,
        "Cache-Control": "no-store",
        "X-Exportados": String(ok.length),
      },
    });
  }

  // ---- um cliente (um mês ou intervalo)
  let ids: string[] = [];
  let nome = "cliente";
  let sufixo = "";
  const competenciaId = sp.get("competenciaId");
  if (competenciaId) {
    const { data: c } = await db.from("carne_leao_competencias").select("id, competencia, company:companies!inner(legal_name, trade_name)").eq("id", competenciaId).maybeSingle();
    if (!c) return NextResponse.json({ error: "Mês não encontrado." }, { status: 404 });
    const emp = (Array.isArray(c.company) ? c.company[0] : c.company) as { legal_name: string; trade_name: string | null };
    nome = emp.trade_name || emp.legal_name;
    sufixo = c.competencia as string;
    ids = [c.id as string];
  } else {
    const companyId = sp.get("companyId");
    const de = sp.get("de");
    const ate = sp.get("ate");
    if (!companyId || !validaCompetencia(de) || !validaCompetencia(ate)) return NextResponse.json({ error: "Parâmetros inválidos." }, { status: 400 });
    const { data: comps } = await db
      .from("carne_leao_competencias")
      .select("id, competencia, company:companies!inner(legal_name, trade_name)")
      .eq("company_id", companyId)
      .eq("origem", "SISTEMA")
      .gte("competencia", de)
      .lte("competencia", ate)
      .order("competencia");
    if (!comps?.length) return NextResponse.json({ error: "Nenhum mês nesse intervalo." }, { status: 404 });
    const emp = (Array.isArray(comps[0].company) ? comps[0].company[0] : comps[0].company) as { legal_name: string; trade_name: string | null };
    nome = emp.trade_name || emp.legal_name;
    sufixo = `${de}-a-${ate}`;
    ids = comps.map((c) => c.id as string);
  }
  const exps = await Promise.all(ids.map((id) => linhasExportacao(db, id)));
  const problemas = exps.flatMap((e) => e.problemas.map((p) => (exps.length > 1 ? `${e.competencia}: ${p}` : p)));
  if (problemas.length) return NextResponse.json({ error: "Ainda não dá para gerar o CSV.", problemas }, { status: 409 });
  const total = exps.reduce((s, e) => s + e.linhas.length, 0);
  if (!total) return NextResponse.json({ error: "Nenhum lançamento para o eCAC (só despesas fora do livro ou mês vazio)." }, { status: 409 });
  if (total > LIMITE) return NextResponse.json({ error: `São ${total} linhas: o eCAC aceita até ${LIMITE} por arquivo. Gere por mês ou pelo lote.` }, { status: 409 });
  await marcarExportado(exps);
  return new NextResponse(csvDe(exps), {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="${nomeArquivo(nome, sufixo)}.csv"`,
      "Cache-Control": "no-store",
    },
  });
}
