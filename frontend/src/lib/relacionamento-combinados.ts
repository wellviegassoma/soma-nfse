// Combinados do Relacionamento (docs/relacionamento.md, 21/12/2026): o item
// aprovado da reunião, com dono, prazo e situação. Nada vai para o Módulo de
// Tarefas. Leitura pela sessão do usuário (RLS: relacionamento.ver).
import "server-only";
import { createClient } from "@/lib/supabase/server";

export type LadoCombinado = "NOS" | "CLIENTE";

export type Combinado = {
  id: string;
  tipo: "TAREFA_EQUIPE" | "COMPROMISSO_SOCIO" | "PENDENCIA_CLIENTE";
  lado: LadoCombinado;
  texto: string;
  acompanhamento: "COBRAR" | "ACOMPANHAR" | null;
  situacao: "ABERTO" | "CONCLUIDO" | "CANCELADO";
  prazo: string | null;
  atrasado: boolean;
  responsavelId: string | null;
  responsavelNome: string | null;
  companyId: string | null;
  empresa: string;
  codigo: string | null;
  classe: "A" | "B" | "C" | null;
  reuniaoId: string;
  reuniaoData: string | null;
  reuniaoTitulo: string;
  trecho: string | null;
  cobrancas: number;
  ultimaCobrancaEm: string | null;
  concluidoEm: string | null;
};

export type EventoCombinado = {
  id: string;
  tipo: "COBRANCA" | "ADIAMENTO" | "CONCLUIDO" | "CANCELADO" | "REABERTO" | "NOTA";
  canal: string | null;
  nota: string | null;
  prazoAnterior: string | null;
  prazoNovo: string | null;
  autor: string | null;
  em: string;
};

export type Decisao = { id: string; texto: string; reuniaoId: string; reuniaoData: string | null };

const SELECT =
  "id, tipo, texto, acompanhamento, situacao, prazo, responsavel_id, company_id, trecho, cobrancas, ultima_cobranca_em, concluido_em, reuniao_id, " +
  "profiles!reuniao_itens_responsavel_id_fkey(full_name), companies!reuniao_itens_company_id_fkey(codigo_cliente, legal_name, trade_name), " +
  "reunioes!reuniao_itens_reuniao_id_fkey(realizada_em, titulo, titulo_original)";

type Row = {
  id: string;
  tipo: Combinado["tipo"];
  texto: string;
  acompanhamento: Combinado["acompanhamento"];
  situacao: Combinado["situacao"];
  prazo: string | null;
  responsavel_id: string | null;
  company_id: string | null;
  trecho: string | null;
  cobrancas: number;
  ultima_cobranca_em: string | null;
  concluido_em: string | null;
  reuniao_id: string;
  profiles: { full_name: string | null } | null;
  companies: { codigo_cliente: string | null; legal_name: string; trade_name: string | null } | null;
  reunioes: { realizada_em: string | null; titulo: string | null; titulo_original: string | null } | null;
};

export function hojeIso(): string {
  return new Date(Date.now() - 3 * 3_600_000).toISOString().slice(0, 10);
}

function mapear(rows: Row[], classes: Map<string, Combinado["classe"]>): Combinado[] {
  const hoje = hojeIso();
  return rows.map((r) => ({
    id: r.id,
    tipo: r.tipo,
    lado: r.tipo === "PENDENCIA_CLIENTE" ? "CLIENTE" : "NOS",
    texto: r.texto,
    acompanhamento: r.acompanhamento,
    situacao: r.situacao,
    prazo: r.prazo,
    atrasado: r.situacao === "ABERTO" && !!r.prazo && r.prazo < hoje,
    responsavelId: r.responsavel_id,
    responsavelNome: r.profiles?.full_name ?? null,
    companyId: r.company_id,
    empresa: r.companies ? r.companies.trade_name || r.companies.legal_name : "—",
    codigo: r.companies?.codigo_cliente ?? null,
    classe: r.company_id ? (classes.get(r.company_id) ?? null) : null,
    reuniaoId: r.reuniao_id,
    reuniaoData: r.reunioes?.realizada_em ?? null,
    reuniaoTitulo: r.reunioes?.titulo || r.reunioes?.titulo_original || "Reunião",
    trecho: r.trecho,
    cobrancas: r.cobrancas,
    ultimaCobrancaEm: r.ultima_cobranca_em,
    concluidoEm: r.concluido_em,
  }));
}

function ordenar(a: Combinado, b: Combinado) {
  return (a.prazo ?? "9999").localeCompare(b.prazo ?? "9999") || a.empresa.localeCompare(b.empresa);
}

/** Todos os combinados abertos + os fechados nos últimos 30 dias (central). */
export async function listarCombinados(): Promise<Combinado[]> {
  const supabase = await createClient();
  const desde = new Date(Date.now() - 30 * 86_400_000).toISOString().slice(0, 10);
  const [{ data }, { data: fichas }] = await Promise.all([
    supabase
      .from("reuniao_itens")
      .select(SELECT)
      .eq("status", "APROVADO")
      .neq("tipo", "DECISAO")
      .or(`situacao.eq.ABERTO,concluido_em.gte.${desde}`)
      .limit(3000),
    supabase.from("rel_empresa_ficha").select("company_id, classe"),
  ]);
  const classes = new Map(((fichas ?? []) as { company_id: string; classe: Combinado["classe"] }[]).map((f) => [f.company_id, f.classe]));
  return mapear((data ?? []) as unknown as Row[], classes).sort(ordenar);
}

/**
 * Combinados de uma empresa: os dela e os das reuniões ligadas a ela (a conversa
 * com o sócio vale para todas as empresas dele). Abertos + fechados nos últimos 60 dias.
 */
export async function combinadosDaEmpresa(companyId: string): Promise<Combinado[]> {
  const supabase = await createClient();
  const desde = new Date(Date.now() - 60 * 86_400_000).toISOString().slice(0, 10);
  const { data: ids } = await supabase.from("reuniao_empresas").select("reuniao_id").eq("company_id", companyId);
  const reunioes = (ids ?? []).map((x) => x.reuniao_id as string);
  const { data } = await supabase
    .from("reuniao_itens")
    .select(SELECT)
    .eq("status", "APROVADO")
    .neq("tipo", "DECISAO")
    .or(reunioes.length ? `company_id.eq.${companyId},reuniao_id.in.(${reunioes.join(",")})` : `company_id.eq.${companyId}`)
    .limit(500);
  return mapear((data ?? []) as unknown as Row[], new Map())
    .filter((c) => c.situacao === "ABERTO" || (c.concluidoEm ?? "") >= desde)
    .sort(ordenar);
}

/** Decisões das reuniões aprovadas da empresa (histórico, mais recentes primeiro). */
export async function decisoesDaEmpresa(companyId: string): Promise<Decisao[]> {
  const supabase = await createClient();
  const { data: ids } = await supabase.from("reuniao_empresas").select("reuniao_id").eq("company_id", companyId);
  const reunioes = (ids ?? []).map((x) => x.reuniao_id as string);
  if (reunioes.length === 0) return [];
  const { data } = await supabase
    .from("reuniao_itens")
    .select("id, texto, reuniao_id, reunioes!reuniao_itens_reuniao_id_fkey(realizada_em, status)")
    .in("reuniao_id", reunioes)
    .eq("tipo", "DECISAO")
    .eq("status", "APROVADO")
    .limit(100);
  return ((data ?? []) as unknown as { id: string; texto: string; reuniao_id: string; reunioes: { realizada_em: string | null } | null }[])
    .map((d) => ({ id: d.id, texto: d.texto, reuniaoId: d.reuniao_id, reuniaoData: d.reunioes?.realizada_em ?? null }))
    .sort((a, b) => (b.reuniaoData ?? "").localeCompare(a.reuniaoData ?? ""));
}

/** Contagem por empresa para a carteira: devemos / cliente deve / atrasados. */
export async function contagemCombinados(companyIds: string[]): Promise<Map<string, { nos: number; cliente: number; atrasados: number }>> {
  const mapa = new Map<string, { nos: number; cliente: number; atrasados: number }>();
  if (companyIds.length === 0) return mapa;
  const supabase = await createClient();
  const { data } = await supabase
    .from("reuniao_itens")
    .select("company_id, tipo, prazo")
    .eq("status", "APROVADO")
    .eq("situacao", "ABERTO")
    .neq("tipo", "DECISAO")
    .in("company_id", companyIds);
  const hoje = hojeIso();
  for (const r of (data ?? []) as { company_id: string; tipo: string; prazo: string | null }[]) {
    const c = mapa.get(r.company_id) ?? { nos: 0, cliente: 0, atrasados: 0 };
    if (r.tipo === "PENDENCIA_CLIENTE") c.cliente++;
    else c.nos++;
    if (r.prazo && r.prazo < hoje) c.atrasados++;
    mapa.set(r.company_id, c);
  }
  return mapa;
}

export async function eventosDoCombinado(itemId: string): Promise<EventoCombinado[]> {
  const supabase = await createClient();
  const { data } = await supabase
    .from("combinado_eventos")
    .select("id, tipo, canal, nota, prazo_anterior, prazo_novo, created_at, profiles!combinado_eventos_user_id_fkey(full_name)")
    .eq("item_id", itemId)
    .order("created_at", { ascending: false })
    .limit(50);
  return ((data ?? []) as unknown as {
    id: string;
    tipo: EventoCombinado["tipo"];
    canal: string | null;
    nota: string | null;
    prazo_anterior: string | null;
    prazo_novo: string | null;
    created_at: string;
    profiles: { full_name: string | null } | null;
  }[]).map((e) => ({
    id: e.id,
    tipo: e.tipo,
    canal: e.canal,
    nota: e.nota,
    prazoAnterior: e.prazo_anterior,
    prazoNovo: e.prazo_novo,
    autor: e.profiles?.full_name ?? null,
    em: e.created_at,
  }));
}
