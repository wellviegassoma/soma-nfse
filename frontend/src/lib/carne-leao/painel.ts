import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { buscarTudoPaginado } from "@/lib/supabase/paginacao";
import { formatarDocumentoEmpresa } from "@/lib/formatters";
import { NOME_ANALISTA, r2, type Alerta, type Conta, type Etapa, type Lista, type Situacao } from "@/lib/carne-leao/comum";
import { carregarContas, notasEmitidasDoMes } from "@/lib/carne-leao/processar";

type Db = SupabaseClient;

export type Faltando = { contraparte: string; conta_chave: string | null; valor_medio: number | null; motivo: string };
export type AslanResumo = { resumo: string; faltando: Faltando[]; ajustes: number } | null;

export type FiltroPainel = "acao" | "aslan" | "aguardando" | "prontos" | "lancados" | "todos";

export type LinhaPainel = {
  companyId: string;
  nome: string;
  documento: string | null;
  ocupacao: string | null;
  responsavel: string | null;
  participa: boolean;
  competenciaId: string | null;
  semMovimento: boolean;
  origem: "SISTEMA" | "HISTORICO" | null;
  documentos: number;
  notasRecebidas: number;
  fila: number;
  erros: number;
  custoUsd: number;
  notasEmitidas: { qtd: number; valor: number };
  totais: Record<Lista, number>;
  qtd: { total: number; pendentes: number; confirmados: number };
  conferido: boolean;
  aslanEm: string | null;
  faltando: number;
  faltandoItens: Faltando[];
  exportadoAtual: boolean;
  lancado: boolean;
  situacao: FiltroPainel;
  etapas: Etapa[];
};

export type Painel = {
  competencia: string;
  linhas: LinhaPainel[];
  foraDoCarneLeao: { companyId: string; nome: string }[];
};

type CompRow = {
  id: string;
  company_id: string;
  origem: "SISTEMA" | "HISTORICO";
  sem_movimento: boolean;
  aslan_conferido_em: string | null;
  aslan_resumo: AslanResumo;
  exportado_em: string | null;
  lancado_em: string | null;
  alterado_em: string;
};

export async function clientesPf(db: Db) {
  const [{ data: empresas, error }, { data: config }] = await Promise.all([
    db.from("companies").select("id, legal_name, trade_name, cpf, cnpj_tecnico, responsavel_contabil_id").eq("person_type", "PF").eq("ativa", true).order("legal_name"),
    db.from("carne_leao_clientes").select("company_id, participa, codigo_ocupacao, responsavel_id, observacoes, dependentes, cbs_situacao, cbs_reducao"),
  ]);
  if (error) throw new Error(error.message);
  const cfg = new Map((config ?? []).map((c) => [c.company_id as string, c]));
  return (empresas ?? []).map((e) => {
    const c = cfg.get(e.id as string);
    return {
      id: e.id as string,
      nome: ((e.trade_name as string | null) || (e.legal_name as string)) ?? "",
      cpf: e.cpf as string | null,
      cnpjTecnico: (e.cnpj_tecnico as string | null) ?? null,
      // "CPF 000.000.000-00 · CNPJ técnico AA.AAA.AAA/AAAA-00" (cadastro da empresa)
      documento: formatarDocumentoEmpresa({ cnpj: null, cpf: e.cpf as string | null, cnpj_tecnico: e.cnpj_tecnico as string | null })?.valor ?? null,
      participa: c ? Boolean(c.participa) : true,
      codigoOcupacao: (c?.codigo_ocupacao as string | null) ?? null,
      responsavelId: ((c?.responsavel_id as string | null) || (e.responsavel_contabil_id as string | null)) ?? null,
      observacoes: (c?.observacoes as string | null) ?? null,
      dependentes: Number(c?.dependentes ?? 0),
      cbsSituacao: ((c?.cbs_situacao as string | undefined) ?? "AUTO") as "AUTO" | "CONTRIBUINTE" | "NANOEMPREENDEDOR",
      cbsReducao: c?.cbs_reducao != null ? Number(c.cbs_reducao) : 0.6,
    };
  });
}

export async function nomesPerfis(db: Db, ids: (string | null)[]): Promise<Map<string, string>> {
  const unicos = [...new Set(ids.filter(Boolean))] as string[];
  if (!unicos.length) return new Map();
  const { data } = await db.from("profiles").select("id, full_name").in("id", unicos);
  return new Map((data ?? []).map((p) => [p.id as string, ((p.full_name as string | null) ?? "").split(" ")[0]]));
}

export async function montarPainel(db: Db, competencia: string): Promise<Painel> {
  const clientes = await clientesPf(db);
  const ativos = clientes.filter((c) => c.participa);
  const ids = ativos.map((c) => c.id);
  const [contas, { data: compsRaw }, notas, perfis] = await Promise.all([
    carregarContas(db),
    ids.length
      ? db
          .from("carne_leao_competencias")
          .select("id, company_id, origem, sem_movimento, aslan_conferido_em, aslan_resumo, exportado_em, lancado_em, alterado_em")
          .eq("competencia", competencia)
          .in("company_id", ids)
      : Promise.resolve({ data: [] as CompRow[] }),
    notasEmitidasDoMes(db, competencia, ids),
    nomesPerfis(db, ativos.map((c) => c.responsavelId)),
  ]);
  const comps = (compsRaw ?? []) as CompRow[];
  const compIds = comps.map((c) => c.id);
  const listaDaConta = new Map(contas.map((c) => [c.id, c.lista]));

  const arquivos = compIds.length
    ? await buscarTudoPaginado<{ competencia_id: string; status: string; origem: string; ia_custo_usd: number | null }>((from, to) =>
        db.from("carne_leao_arquivos").select("competencia_id, status, origem, ia_custo_usd").in("competencia_id", compIds).order("id").range(from, to),
      )
    : [];
  const lancs = compIds.length
    ? await buscarTudoPaginado<{ competencia_id: string; valor: number; situacao: Situacao; conta_id: string | null }>((from, to) =>
        db.from("carne_leao_lancamentos").select("competencia_id, valor, situacao, conta_id").in("competencia_id", compIds).neq("situacao", "DESCARTADO").order("id").range(from, to),
      )
    : [];

  const porComp = new Map(comps.map((c) => [c.company_id, c]));
  const arqPor = new Map<string, typeof arquivos>();
  for (const a of arquivos) arqPor.set(a.competencia_id, [...(arqPor.get(a.competencia_id) ?? []), a]);
  const lancPor = new Map<string, typeof lancs>();
  for (const l of lancs) lancPor.set(l.competencia_id, [...(lancPor.get(l.competencia_id) ?? []), l]);

  const linhas: LinhaPainel[] = ativos.map((cli) => {
    const comp = porComp.get(cli.id) ?? null;
    const arqs = comp ? (arqPor.get(comp.id) ?? []) : [];
    const ls = comp ? (lancPor.get(comp.id) ?? []) : [];
    const totais: Record<Lista, number> = { P10: 0, P11: 0, FORA: 0 };
    for (const l of ls) {
      const lista = (l.conta_id && listaDaConta.get(l.conta_id)) || "P10";
      totais[lista] = r2(totais[lista] + Number(l.valor));
    }
    const pendentes = ls.filter((l) => l.situacao === "PENDENTE").length;
    const documentos = arqs.filter((a) => a.origem !== "BUSCA_NOTAS" && a.origem !== "HISTORICO").length;
    const notasRecebidas = arqs.filter((a) => a.origem === "BUSCA_NOTAS").length;
    const fila = arqs.filter((a) => a.status === "ENVIADO" || a.status === "LENDO").length;
    const erros = arqs.filter((a) => a.status === "ERRO").length;
    const lidos = arqs.filter((a) => a.status === "LIDO" || a.status === "IGNORADO").length;
    const conferido = !!comp?.aslan_conferido_em && comp.aslan_conferido_em >= comp.alterado_em;
    const faltando = comp?.aslan_resumo?.faltando?.length ?? 0;
    const lancado = !!comp?.lancado_em;
    const exportadoAtual = !!comp?.exportado_em && comp.exportado_em >= comp.alterado_em;
    const semMovimento = !!comp?.sem_movimento;
    const nota = notas.get(cli.id) ?? { qtd: 0, valor: 0 };
    const historico = comp?.origem === "HISTORICO";

    const etapas: Etapa[] = [
      {
        chave: "documentos",
        nome: "Documentos",
        estado: semMovimento ? "ok" : documentos + notasRecebidas > 0 || historico ? "ok" : "pendente",
        titulo: semMovimento ? "sem movimento" : historico && !documentos ? "histórico" : `${documentos} doc${documentos === 1 ? "" : "s"}`,
        detalhe: notasRecebidas ? `+${notasRecebidas} NFS-e recebida${notasRecebidas === 1 ? "" : "s"}` : undefined,
      },
      {
        chave: "notas",
        nome: "Notas emitidas",
        estado: nota.qtd ? "ok" : "na",
        titulo: nota.qtd ? `${nota.qtd} NFS-e` : "sem nota",
        detalhe: nota.qtd ? nota.valor.toLocaleString("pt-BR", { style: "currency", currency: "BRL", maximumFractionDigits: 0 }) : undefined,
      },
      {
        chave: "leitura",
        nome: "Leitura",
        estado: !arqs.length ? "na" : erros ? "problema" : fila ? "ia" : "ok",
        titulo: !arqs.length ? "–" : erros ? `${erros} com erro` : fila ? `lendo ${fila}` : `${lidos}/${arqs.length}`,
      },
      {
        chave: "aslan",
        nome: NOME_ANALISTA,
        estado: !ls.length || historico ? "na" : conferido ? (faltando ? "pendente" : "ok") : "ia",
        titulo: !ls.length || historico ? "–" : conferido ? (faltando ? `${faltando} faltando` : "conferido") : "a conferir",
      },
      {
        chave: "pendencias",
        nome: "Pendências",
        estado: !ls.length ? "na" : pendentes ? "problema" : "ok",
        titulo: !ls.length ? "–" : pendentes ? `${pendentes} ite${pendentes === 1 ? "m" : "ns"}` : "nenhuma",
      },
      {
        chave: "csv",
        nome: "CSV",
        estado: historico || semMovimento ? "na" : exportadoAtual ? "ok" : !pendentes && ls.length && conferido ? "pendente" : "na",
        titulo: historico || semMovimento ? "–" : exportadoAtual ? "gerado" : !pendentes && ls.length && conferido ? "pronto" : "–",
      },
      {
        chave: "ecac",
        nome: "eCAC",
        estado: lancado ? "ok" : exportadoAtual ? "pendente" : "na",
        titulo: lancado ? "lançado" : exportadoAtual ? "importar" : "–",
      },
    ];

    let situacao: FiltroPainel;
    if (lancado) situacao = "lancados";
    else if (semMovimento) situacao = "prontos";
    else if (pendentes || erros) situacao = "acao";
    else if (!arqs.length && !ls.length) situacao = "aguardando";
    else if (fila || !conferido) situacao = "aslan";
    else situacao = "prontos";

    return {
      companyId: cli.id,
      nome: cli.nome,
      documento: cli.documento,
      ocupacao: cli.codigoOcupacao,
      responsavel: cli.responsavelId ? (perfis.get(cli.responsavelId) ?? null) : null,
      participa: true,
      competenciaId: comp?.id ?? null,
      semMovimento,
      origem: comp?.origem ?? null,
      documentos,
      notasRecebidas,
      fila,
      erros,
      custoUsd: r2(arqs.reduce((s, a) => s + Number(a.ia_custo_usd ?? 0), 0)),
      notasEmitidas: nota,
      totais,
      qtd: { total: ls.length, pendentes, confirmados: ls.length - pendentes },
      conferido,
      aslanEm: comp?.aslan_conferido_em ?? null,
      faltando,
      faltandoItens: comp?.aslan_resumo?.faltando ?? [],
      exportadoAtual,
      lancado,
      situacao,
      etapas,
    };
  });

  return {
    competencia,
    linhas,
    foraDoCarneLeao: clientes.filter((c) => !c.participa).map((c) => ({ companyId: c.id, nome: c.nome })),
  };
}

// ------------------------------------------------------------------ mês do cliente

export type ArquivoMes = {
  id: string;
  origem: string;
  nome_arquivo: string;
  mime: string | null;
  status: string;
  tipo_documento: string | null;
  observacao_ia: string | null;
  ia_modelo: string | null;
  ia_custo_usd: number | null;
  erro: string | null;
  created_at: string;
  nota_distribuida_id: string | null;
};

export type LancamentoMes = {
  id: string;
  arquivo_id: string | null;
  data: string;
  valor: number;
  multa: number | null;
  juros: number | null;
  descricao: string;
  contraparte_nome: string | null;
  contraparte_documento: string | null;
  em_nome_de: string | null;
  conta_id: string | null;
  codigo_ecac_historico: string | null;
  origem: string;
  confianca: string | null;
  justificativa: string | null;
  alertas: Alerta[];
  situacao: Situacao;
  sugestao: { conta_chave: string | null; motivo: string } | null;
  cbs_credito: number | null;
  ibs_credito: number | null;
};

export type MesCliente = {
  cliente: Awaited<ReturnType<typeof clientesPf>>[number] & { responsavel: string | null };
  competencia: string;
  comp: (CompRow & { notas_puxadas_em: string | null; aslan_modelo: string | null; aslan_custo_usd: number | null; analisado_em: string | null; analisado_por: string | null }) | null;
  contas: Conta[];
  arquivos: ArquivoMes[];
  lancamentos: LancamentoMes[];
  notasEmitidas: { qtd: number; valor: number };
  ano: { competencia: string; estado: "lancado" | "historico" | "andamento" | "pendente" | "sem_movimento" | "vazio" }[];
  eventos: { tipo: string; descricao: string; created_at: string; quem: string | null }[];
};

export async function carregarMesCliente(db: Db, companyId: string, competencia: string): Promise<MesCliente | null> {
  const clientes = await clientesPf(db);
  const cli = clientes.find((c) => c.id === companyId);
  if (!cli) return null;
  const ano = competencia.slice(0, 4);
  const [contas, { data: compsAno }, notas] = await Promise.all([
    carregarContas(db),
    db
      .from("carne_leao_competencias")
      .select("id, company_id, competencia, origem, sem_movimento, aslan_conferido_em, aslan_resumo, aslan_modelo, aslan_custo_usd, exportado_em, lancado_em, alterado_em, notas_puxadas_em, analisado_em, analisado_por")
      .eq("company_id", companyId)
      .like("competencia", `${ano}-%`),
    notasEmitidasDoMes(db, competencia, [companyId]),
  ]);
  const comp = (compsAno ?? []).find((c) => c.competencia === competencia) ?? null;
  let arquivos: ArquivoMes[] = [];
  let lancamentos: LancamentoMes[] = [];
  let eventos: MesCliente["eventos"] = [];
  if (comp) {
    const [{ data: a }, { data: l }, { data: ev }] = await Promise.all([
      db
        .from("carne_leao_arquivos")
        .select("id, origem, nome_arquivo, mime, status, tipo_documento, observacao_ia, ia_modelo, ia_custo_usd, erro, created_at, nota_distribuida_id")
        .eq("competencia_id", comp.id)
        .order("created_at"),
      db
        .from("carne_leao_lancamentos")
        .select("id, arquivo_id, data, valor, multa, juros, descricao, contraparte_nome, contraparte_documento, em_nome_de, conta_id, codigo_ecac_historico, origem, confianca, justificativa, alertas, situacao, sugestao, cbs_credito, ibs_credito")
        .eq("competencia_id", comp.id)
        .order("data")
        .order("created_at"),
      db.from("carne_leao_eventos").select("tipo, descricao, created_at, user_id").eq("competencia_id", comp.id).order("created_at", { ascending: false }).limit(30),
    ]);
    arquivos = (a ?? []) as ArquivoMes[];
    lancamentos = ((l ?? []) as LancamentoMes[]).map((x) => ({ ...x, valor: Number(x.valor), alertas: x.alertas ?? [] }));
    const nomes = await nomesPerfis(db, (ev ?? []).map((e) => e.user_id as string | null));
    eventos = (ev ?? []).map((e) => ({ tipo: e.tipo as string, descricao: e.descricao as string, created_at: e.created_at as string, quem: e.user_id ? (nomes.get(e.user_id as string) ?? null) : NOME_ANALISTA }));
  }
  // Linha do ano: lançado / histórico / em andamento / pendente.
  const idsAno = (compsAno ?? []).map((c) => c.id as string);
  const { data: pendAno } = idsAno.length
    ? await db.from("carne_leao_lancamentos").select("competencia_id").in("competencia_id", idsAno).eq("situacao", "PENDENTE")
    : { data: [] as { competencia_id: string }[] };
  const comPend = new Set((pendAno ?? []).map((p) => p.competencia_id as string));
  const linhaAno = Array.from({ length: 12 }, (_, i) => {
    const c = `${ano}-${String(i + 1).padStart(2, "0")}`;
    const x = (compsAno ?? []).find((y) => y.competencia === c);
    const estado: MesCliente["ano"][number]["estado"] = !x
      ? "vazio"
      : x.sem_movimento
        ? "sem_movimento"
        : x.origem === "HISTORICO"
          ? "historico"
          : x.lancado_em
            ? "lancado"
            : comPend.has(x.id as string)
              ? "pendente"
              : "andamento";
    return { competencia: c, estado };
  });
  const perfis = await nomesPerfis(db, [cli.responsavelId]);
  return {
    cliente: { ...cli, responsavel: cli.responsavelId ? (perfis.get(cli.responsavelId) ?? null) : null },
    competencia,
    comp: comp as MesCliente["comp"],
    contas,
    arquivos,
    lancamentos,
    notasEmitidas: notas.get(companyId) ?? { qtd: 0, valor: 0 },
    ano: linhaAno,
    eventos,
  };
}

/** Grade cliente × mês de um ano (tela Histórico). */
export async function gradeAno(db: Db, ano: number) {
  const clientes = (await clientesPf(db)).filter((c) => c.participa);
  const { data } = await db
    .from("carne_leao_competencias")
    .select("company_id, competencia, origem, sem_movimento, lancado_em")
    .like("competencia", `${ano}-%`);
  const mapa = new Map<string, { origem: string; sem: boolean; lancado: boolean }>();
  for (const c of data ?? []) mapa.set(`${c.company_id}|${c.competencia}`, { origem: c.origem as string, sem: Boolean(c.sem_movimento), lancado: !!c.lancado_em });
  return clientes.map((c) => ({
    companyId: c.id,
    nome: c.nome,
    meses: Array.from({ length: 12 }, (_, i) => {
      const x = mapa.get(`${c.id}|${ano}-${String(i + 1).padStart(2, "0")}`);
      return !x ? "falta" : x.sem ? "sem" : x.origem === "HISTORICO" ? "historico" : x.lancado ? "lancado" : "andamento";
    }),
  }));
}
