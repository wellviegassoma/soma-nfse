// Leitura das reuniões do Relacionamento (docs/relacionamento.md). Cada
// reunião se liga a uma ou mais EMPRESAS (reuniao_empresas): a conversa com um
// sócio vale para todas as empresas dele. Pela sessão do usuário: os sinais só
// voltam para quem pode ver a ficha.
import "server-only";
import { createClient } from "@/lib/supabase/server";

export type StatusReuniao = "PROCESSANDO" | "PARA_REVISAR" | "APROVADA" | "DESCARTADA" | "IGNORADA" | "ERRO";

export type EmpresaDaReuniao = { id: string; codigo: string | null; nome: string; principal: boolean };

type EmpresaRow = {
  principal: boolean;
  companies: { id: string; codigo_cliente: string | null; legal_name: string; trade_name: string | null } | null;
};

function mapEmpresas(rows: EmpresaRow[] | null | undefined): EmpresaDaReuniao[] {
  return (rows ?? [])
    .filter((r) => r.companies)
    .map((r) => ({
      id: r.companies!.id,
      codigo: r.companies!.codigo_cliente,
      nome: r.companies!.trade_name || r.companies!.legal_name,
      principal: r.principal,
    }))
    .sort((a, b) => Number(b.principal) - Number(a.principal) || (a.codigo ?? "").localeCompare(b.codigo ?? ""));
}

export type Termometro = "SATISFEITO" | "NEUTRO" | "ATENCAO" | "RISCO";

/** Parecer do sócio sobre a reunião. Só volta para quem vê a ficha (RLS). */
export type ParecerReuniao = {
  termometro: Termometro | null;
  parecer: string | null;
  proximaEm: string | null;
  proximaPauta: string | null;
  autor: string | null;
  atualizadoEm: string;
};

type ParecerRow = {
  reuniao_id: string;
  termometro: Termometro | null;
  parecer: string | null;
  proxima_em: string | null;
  proxima_pauta: string | null;
  updated_at: string;
  profiles: { full_name: string | null } | null;
};

async function pareceresDe(ids: string[]): Promise<Map<string, ParecerReuniao>> {
  if (ids.length === 0) return new Map();
  const supabase = await createClient();
  const { data } = await supabase
    .from("reuniao_pareceres")
    .select("reuniao_id, termometro, parecer, proxima_em, proxima_pauta, updated_at, profiles!reuniao_pareceres_autor_id_fkey(full_name)")
    .in("reuniao_id", ids);
  return new Map(
    ((data ?? []) as unknown as ParecerRow[]).map((p) => [
      p.reuniao_id,
      {
        termometro: p.termometro,
        parecer: p.parecer,
        proximaEm: p.proxima_em,
        proximaPauta: p.proxima_pauta,
        autor: p.profiles?.full_name ?? null,
        atualizadoEm: p.updated_at,
      },
    ]),
  );
}

const SELECT_EMPRESAS = "reuniao_empresas(principal, companies(id, codigo_cliente, legal_name, trade_name))";

export type LinhaReuniao = {
  id: string;
  titulo: string;
  realizadaEm: string | null;
  status: StatusReuniao;
  tipo: string | null;
  empresas: EmpresaDaReuniao[];
  confianca: string | null;
  itens: number;
  erro: string | null;
};

export async function listarReunioes(status: StatusReuniao[]): Promise<LinhaReuniao[]> {
  const supabase = await createClient();
  const { data } = await supabase
    .from("reunioes")
    .select(`id, titulo, titulo_original, realizada_em, status, tipo, confianca, erro, ${SELECT_EMPRESAS}, reuniao_itens(count)`)
    .in("status", status)
    .order("realizada_em", { ascending: false, nullsFirst: false })
    .limit(300);
  return ((data ?? []) as unknown as {
    id: string;
    titulo: string | null;
    titulo_original: string | null;
    realizada_em: string | null;
    status: StatusReuniao;
    tipo: string | null;
    confianca: string | null;
    erro: string | null;
    reuniao_empresas: EmpresaRow[];
    reuniao_itens: { count: number }[];
  }[]).map((r) => ({
    id: r.id,
    titulo: r.titulo || r.titulo_original || "Reunião",
    realizadaEm: r.realizada_em,
    status: r.status,
    tipo: r.tipo,
    empresas: mapEmpresas(r.reuniao_empresas),
    confianca: r.confianca,
    itens: r.reuniao_itens[0]?.count ?? 0,
    erro: r.erro,
  }));
}

export async function contarParaRevisar(): Promise<number> {
  const supabase = await createClient();
  const { count } = await supabase.from("reunioes").select("id", { count: "exact", head: true }).eq("status", "PARA_REVISAR");
  return count ?? 0;
}

export type ItemReuniao = {
  id: string;
  tipo: "TAREFA_EQUIPE" | "PENDENCIA_CLIENTE" | "COMPROMISSO_SOCIO" | "DECISAO";
  texto: string;
  quem: string | null;
  companyId: string | null;
  departamentoId: string | null;
  responsavelId: string | null;
  prazo: string | null;
  trecho: string | null;
  minuto: string | null;
  status: "PROPOSTO" | "APROVADO" | "DESCARTADO";
  /** Combinado (item aprovado): ABERTO, CONCLUIDO ou CANCELADO; decisão = null. */
  situacao: "ABERTO" | "CONCLUIDO" | "CANCELADO" | null;
  acompanhamento: "COBRAR" | "ACOMPANHAR" | null;
};

export type SinalReuniao = {
  id: string;
  tipo: "ELOGIO" | "RECLAMACAO" | "OPORTUNIDADE" | "RISCO" | "INFO_ESTRATEGICA" | "PREFERENCIA" | "PAPEL_PESSOA";
  texto: string;
  etiqueta: string | null;
  pessoaNome: string | null;
  trecho: string | null;
  minuto: string | null;
  status: "PROPOSTO" | "APROVADO" | "DESCARTADO" | "RESOLVIDO";
  reuniaoId: string;
  reuniaoData: string | null;
};

export type ReuniaoCompleta = {
  id: string;
  titulo: string;
  tituloOriginal: string | null;
  realizadaEm: string | null;
  duracaoMin: number | null;
  participantes: string[];
  status: StatusReuniao;
  tipo: string | null;
  link: string | null;
  resumo: string | null;
  decisoes: string[];
  texto: string | null;
  erro: string | null;
  custoUsd: number | null;
  empresas: EmpresaDaReuniao[];
  confianca: string | null;
  motivoCliente: string | null;
  itens: ItemReuniao[];
  sinais: SinalReuniao[];
  origem: string;
  formato: string | null;
  ataNome: string | null;
  parecer: ParecerReuniao | null;
};

const SELECT_ITENS =
  "id, tipo, texto, quem, company_id, departamento_id, responsavel_id, prazo, trecho, minuto, status, situacao, acompanhamento, ordem";

type ItemRow = {
  id: string;
  tipo: ItemReuniao["tipo"];
  texto: string;
  quem: string | null;
  company_id: string | null;
  departamento_id: string | null;
  responsavel_id: string | null;
  prazo: string | null;
  trecho: string | null;
  minuto: string | null;
  status: ItemReuniao["status"];
  situacao: ItemReuniao["situacao"];
  acompanhamento: ItemReuniao["acompanhamento"];
};

function mapItem(i: ItemRow): ItemReuniao {
  return {
    id: i.id,
    tipo: i.tipo,
    texto: i.texto,
    quem: i.quem,
    companyId: i.company_id,
    departamentoId: i.departamento_id,
    responsavelId: i.responsavel_id,
    prazo: i.prazo,
    trecho: i.trecho,
    minuto: i.minuto,
    status: i.status,
    situacao: i.situacao,
    acompanhamento: i.acompanhamento,
  };
}

type SinalRow = {
  id: string;
  tipo: SinalReuniao["tipo"];
  texto: string;
  etiqueta: string | null;
  pessoa_nome: string | null;
  trecho: string | null;
  minuto: string | null;
  status: SinalReuniao["status"];
  reuniao_id: string;
};

function mapSinal(s: SinalRow, data: string | null): SinalReuniao {
  return {
    id: s.id,
    tipo: s.tipo,
    texto: s.texto,
    etiqueta: s.etiqueta,
    pessoaNome: s.pessoa_nome,
    trecho: s.trecho,
    minuto: s.minuto,
    status: s.status,
    reuniaoId: s.reuniao_id,
    reuniaoData: data,
  };
}

export async function carregarReuniao(id: string): Promise<ReuniaoCompleta | null> {
  const supabase = await createClient();
  const { data: r } = await supabase
    .from("reunioes")
    .select(
      `id, titulo, titulo_original, realizada_em, duracao_min, participantes, status, tipo, link, resumo, decisoes, texto, erro, custo_usd, confianca, motivo_cliente, origem, formato, ata_nome_arquivo, ${SELECT_EMPRESAS}`,
    )
    .eq("id", id)
    .maybeSingle();
  if (!r) return null;
  const row = r as unknown as {
    id: string;
    titulo: string | null;
    titulo_original: string | null;
    realizada_em: string | null;
    duracao_min: number | null;
    participantes: string[] | null;
    status: StatusReuniao;
    tipo: string | null;
    link: string | null;
    resumo: string | null;
    decisoes: string[] | null;
    texto: string | null;
    erro: string | null;
    custo_usd: number | null;
    confianca: string | null;
    motivo_cliente: string | null;
    origem: string;
    formato: string | null;
    ata_nome_arquivo: string | null;
    reuniao_empresas: EmpresaRow[];
  };

  const [{ data: itens }, { data: sinais }, pareceres] = await Promise.all([
    supabase.from("reuniao_itens").select(SELECT_ITENS).eq("reuniao_id", id).order("ordem"),
    supabase.from("reuniao_sinais").select("id, tipo, texto, etiqueta, pessoa_nome, trecho, minuto, status, reuniao_id, ordem").eq("reuniao_id", id).order("ordem"),
    pareceresDe([id]),
  ]);

  return {
    id: row.id,
    titulo: row.titulo || row.titulo_original || "Reunião",
    tituloOriginal: row.titulo_original,
    realizadaEm: row.realizada_em,
    duracaoMin: row.duracao_min,
    participantes: row.participantes ?? [],
    status: row.status,
    tipo: row.tipo,
    link: row.link,
    resumo: row.resumo,
    decisoes: row.decisoes ?? [],
    texto: row.texto,
    erro: row.erro,
    custoUsd: row.custo_usd,
    empresas: mapEmpresas(row.reuniao_empresas),
    confianca: row.confianca,
    motivoCliente: row.motivo_cliente,
    itens: ((itens ?? []) as unknown as ItemRow[]).map(mapItem),
    sinais: ((sinais ?? []) as SinalRow[]).map((s) => mapSinal(s, row.realizada_em)),
    origem: row.origem,
    formato: row.formato,
    ataNome: row.ata_nome_arquivo,
    parecer: pareceres.get(id) ?? null,
  };
}

export type ReuniaoDaEmpresa = {
  id: string;
  titulo: string;
  realizadaEm: string | null;
  duracaoMin: number | null;
  participantes: string[];
  status: StatusReuniao;
  resumo: string | null;
  link: string | null;
  /** As outras empresas a que a mesma reunião também vale. */
  outrasEmpresas: EmpresaDaReuniao[];
  itens: ItemReuniao[];
  origem: string;
  formato: string | null;
  ataNome: string | null;
  parecer: ParecerReuniao | null;
};

export async function reunioesDaEmpresa(
  companyId: string,
): Promise<{ reunioes: ReuniaoDaEmpresa[]; sinaisAbertos: SinalReuniao[] }> {
  const supabase = await createClient();
  const { data: ids } = await supabase.from("reuniao_empresas").select("reuniao_id").eq("company_id", companyId);
  const reuniaoIds = (ids ?? []).map((x) => x.reuniao_id as string);
  if (reuniaoIds.length === 0) return { reunioes: [], sinaisAbertos: [] };

  const { data } = await supabase
    .from("reunioes")
    .select(
      `id, titulo, titulo_original, realizada_em, duracao_min, participantes, status, resumo, link, origem, formato, ata_nome_arquivo, ${SELECT_EMPRESAS}, reuniao_itens(${SELECT_ITENS})`,
    )
    .in("id", reuniaoIds)
    .in("status", ["APROVADA", "PARA_REVISAR", "PROCESSANDO", "ERRO"])
    .order("realizada_em", { ascending: false, nullsFirst: false })
    .limit(50);
  const reunioes = ((data ?? []) as unknown as {
    id: string;
    titulo: string | null;
    titulo_original: string | null;
    realizada_em: string | null;
    duracao_min: number | null;
    participantes: string[] | null;
    status: StatusReuniao;
    resumo: string | null;
    link: string | null;
    origem: string;
    formato: string | null;
    ata_nome_arquivo: string | null;
    reuniao_empresas: EmpresaRow[];
    reuniao_itens: ItemRow[];
  }[])
    // Gemini que deu erro fica na fila de revisão; na página da empresa, só as registradas aqui.
    .filter((r) => r.status === "APROVADA" || r.status === "PARA_REVISAR" || r.origem === "MANUAL")
    .map((r) => ({
    id: r.id,
    titulo: r.titulo || r.titulo_original || "Reunião",
    realizadaEm: r.realizada_em,
    duracaoMin: r.duracao_min,
    participantes: r.participantes ?? [],
    status: r.status,
    resumo: r.resumo,
    link: r.link,
    outrasEmpresas: mapEmpresas(r.reuniao_empresas).filter((e) => e.id !== companyId),
    // Itens de todas as empresas da reunião: a conversa é uma só.
    itens: (r.reuniao_itens ?? []).map(mapItem).filter((i) => i.status !== "DESCARTADO"),
    origem: r.origem,
    formato: r.formato,
    ataNome: r.ata_nome_arquivo,
    parecer: null as ParecerReuniao | null,
  }));
  const pareceres = await pareceresDe(reunioes.map((r) => r.id));
  for (const r of reunioes) r.parecer = pareceres.get(r.id) ?? null;

  const aprovadas = reunioes.filter((r) => r.status === "APROVADA").map((r) => r.id);
  let sinaisAbertos: SinalReuniao[] = [];
  if (aprovadas.length) {
    const { data: s } = await supabase
      .from("reuniao_sinais")
      .select("id, tipo, texto, etiqueta, pessoa_nome, trecho, minuto, status, reuniao_id")
      .in("reuniao_id", aprovadas)
      .eq("status", "APROVADO")
      .in("tipo", ["OPORTUNIDADE", "RISCO", "RECLAMACAO"]);
    const dataDe = new Map(reunioes.map((r) => [r.id, r.realizadaEm]));
    sinaisAbertos = ((s ?? []) as SinalRow[]).map((x) => mapSinal(x, dataDe.get(x.reuniao_id) ?? null));
  }
  return { reunioes, sinaisAbertos };
}

export async function opcoesRevisao(): Promise<{ departamentos: { id: string; nome: string }[] }> {
  const supabase = await createClient();
  const { data } = await supabase.from("atendimento_departamentos").select("id, nome").eq("ativo", true).order("nome");
  return { departamentos: (data ?? []) as { id: string; nome: string }[] };
}
