import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { buscarTudoPaginado } from "@/lib/supabase/paginacao";
import { CONFIRMADAS, r2, type Conta, type Lista, type Situacao } from "@/lib/carne-leao/comum";
import { apurarAno, type ApuracaoEcac, type EntradaMes, type ResumoAno } from "@/lib/carne-leao/anual";
import { carregarContas } from "@/lib/carne-leao/processar";
import { clientesPf, nomesPerfis } from "@/lib/carne-leao/painel";

type Db = SupabaseClient;

/** Notas emitidas (dps aceitas + distribuídas de saída, sem repetir) por mês do ano. */
export async function notasEmitidasPorMes(db: Db, companyId: string, ano: number): Promise<Map<number, { qtd: number; valor: number }>> {
  const inicio = `${ano}-01-01`;
  const fim = `${ano + 1}-01-01`;
  const mapa = new Map<number, { qtd: number; valor: number }>();
  const soma = (mes: number, v: number) => {
    const a = mapa.get(mes) ?? { qtd: 0, valor: 0 };
    mapa.set(mes, { qtd: a.qtd + 1, valor: r2(a.valor + v) });
  };
  type DpsRow = { valor: number; status: string; data_competencia: string; nfse: { status: string; access_key: string | null } | { status: string; access_key: string | null }[] | null };
  const dps = await buscarTudoPaginado<DpsRow>((from, to) =>
    db.from("dps").select("valor, status, data_competencia, nfse(status, access_key)").eq("company_id", companyId).gte("data_competencia", inicio).lt("data_competencia", fim).order("id").range(from, to),
  );
  const chaves = new Set<string>();
  for (const n of dps) {
    if (n.status !== "ACCEPTED") continue;
    const arr = Array.isArray(n.nfse) ? n.nfse : n.nfse ? [n.nfse] : [];
    if (arr[0]?.access_key) chaves.add(arr[0].access_key);
    if (arr.some((x) => x.status === "CANCELADA")) continue;
    soma(Number(n.data_competencia.slice(5, 7)), Number(n.valor));
  }
  const dist = await buscarTudoPaginado<{ chave_acesso: string | null; valor_servico: number | null; competencia: string }>((from, to) =>
    db
      .from("notas_distribuidas")
      .select("chave_acesso, valor_servico, competencia")
      .eq("company_id", companyId)
      .eq("direcao", "saida")
      .eq("cancelada", false)
      .gte("competencia", inicio)
      .lt("competencia", fim)
      .order("id")
      .range(from, to),
  );
  for (const n of dist) {
    if (n.chave_acesso && chaves.has(n.chave_acesso)) continue;
    soma(Number(n.competencia.slice(5, 7)), Number(n.valor_servico ?? 0));
  }
  return mapa;
}

export type LancAno = {
  id: string;
  mes: number;
  data: string;
  valor: number;
  descricao: string;
  contraparte_nome: string | null;
  conta_id: string | null;
  codigo_ecac_historico: string | null;
  situacao: Situacao;
  cbs_credito: number | null;
  ibs_credito: number | null;
};

export type DadosAno = {
  cliente: Awaited<ReturnType<typeof clientesPf>>[number] & { responsavel: string | null };
  ano: number;
  contas: Conta[];
  resumo: ResumoAno;
  lancamentos: LancAno[];
  anosComDados: number[];
};

export async function carregarAno(db: Db, companyId: string, ano: number): Promise<DadosAno | null> {
  const cliente = (await clientesPf(db)).find((c) => c.id === companyId);
  if (!cliente) return null;
  const [contas, notas, { data: comps }, { data: ecac }, { data: anos }, perfis] = await Promise.all([
    carregarContas(db),
    notasEmitidasPorMes(db, companyId, ano),
    db.from("carne_leao_competencias").select("id, competencia, sem_movimento, lancado_em").eq("company_id", companyId).like("competencia", `${ano}-%`),
    db.from("carne_leao_apuracoes").select("mes, rendimento, dependentes, livro_caixa, deducao_considerada, base_calculo, imposto_devido, imposto_pago, saldo").eq("company_id", companyId).eq("ano", ano),
    db.from("carne_leao_competencias").select("competencia").eq("company_id", companyId),
    nomesPerfis(db, [cliente.responsavelId]),
  ]);
  const listaDe = new Map(contas.map((c) => [c.id, c.lista]));
  const compPorId = new Map((comps ?? []).map((c) => [c.id as string, c]));
  const ids = [...compPorId.keys()];
  const brutos = ids.length
    ? await buscarTudoPaginado<Omit<LancAno, "mes"> & { competencia_id: string }>((from, to) =>
        db
          .from("carne_leao_lancamentos")
          .select("id, competencia_id, data, valor, descricao, contraparte_nome, conta_id, codigo_ecac_historico, situacao, cbs_credito, ibs_credito")
          .in("competencia_id", ids)
          .neq("situacao", "DESCARTADO")
          .order("data")
          .range(from, to),
      )
    : [];
  const lancamentos: LancAno[] = brutos.map(({ competencia_id, ...l }) => ({
    ...l,
    valor: Number(l.valor),
    mes: Number((compPorId.get(competencia_id)?.competencia as string).slice(5, 7)),
  }));
  const listaLanc = (l: LancAno): Lista => (l.conta_id ? (listaDe.get(l.conta_id) ?? "P10") : l.codigo_ecac_historico?.startsWith("P11") ? "P11" : "P10");

  const entradas: EntradaMes[] = Array.from({ length: 12 }, (_, i) => {
    const mes = i + 1;
    const comp = (comps ?? []).find((c) => Number((c.competencia as string).slice(5, 7)) === mes);
    const ls = lancamentos.filter((l) => l.mes === mes);
    const conf = ls.filter((l) => CONFIRMADAS.includes(l.situacao));
    const somaLista = (lista: Lista) => r2(conf.filter((l) => listaLanc(l) === lista).reduce((s, l) => s + l.valor, 0));
    const daAtividade = conf.filter((l) => listaLanc(l) !== "FORA");
    const e = (ecac ?? []).find((x) => x.mes === mes) ?? null;
    const n = notas.get(mes) ?? { qtd: 0, valor: 0 };
    return {
      mes,
      notasQtd: n.qtd,
      notasValor: n.valor,
      livroSistema: somaLista("P10"),
      livroNaoDedutivel: somaLista("P11"),
      fora: somaLista("FORA"),
      pendentes: ls.filter((l) => l.situacao === "PENDENTE").length,
      temMovimento: !!comp && (ls.length > 0 || !!comp.sem_movimento),
      lancado: !!comp?.lancado_em,
      cbsCredito: r2(daAtividade.reduce((s, l) => s + Number(l.cbs_credito ?? 0), 0)),
      ibsCredito: r2(daAtividade.reduce((s, l) => s + Number(l.ibs_credito ?? 0), 0)),
      ecac: e
        ? (Object.fromEntries(Object.entries(e).map(([k, v]) => [k, k === "mes" ? v : v == null ? null : Number(v)])) as ApuracaoEcac)
        : null,
    };
  });
  const resumo = apurarAno(entradas, { ano, dependentes: cliente.dependentes, cbsSituacao: cliente.cbsSituacao, cbsReducao: cliente.cbsReducao });
  const anosComDados = [...new Set([...(anos ?? []).map((a) => Number((a.competencia as string).slice(0, 4))), ano])].sort();
  return {
    cliente: { ...cliente, responsavel: cliente.responsavelId ? (perfis.get(cliente.responsavelId) ?? null) : null },
    ano,
    contas,
    resumo,
    lancamentos,
    anosComDados,
  };
}
