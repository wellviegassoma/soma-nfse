import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { buscarTudoPaginado } from "@/lib/supabase/paginacao";
import type { StatusTicket } from "@/lib/atendimento/types";

// Histórico de chamados (docs/atendimento-supervisao.md, seção 2). A tela e a
// exportação usam a mesma leitura de filtros e a mesma consulta, pra planilha
// sair exatamente com o que está na tela.

export const POR_PAGINA = 50;

export type FiltrosHistorico = {
  de: string | null; // aaaa-mm-dd, compara com aberto_em (dia de São Paulo)
  ate: string | null;
  status: StatusTicket | null;
  departamento: string | null;
  atendente: string | null;
  conexao: string | null;
  q: string | null; // protocolo, nome ou número do contato, ou empresa
  pagina: number;
};

export type LinhaHistorico = {
  id: string;
  protocolo: string;
  status: StatusTicket;
  aberto_em: string;
  fechado_em: string | null;
  resumo: string | null;
  contato: {
    nome: string | null;
    telefone: string;
    company: { legal_name: string; trade_name: string | null; codigo_cliente: string | null } | null;
    conexao: { nome: string } | null;
  } | null;
  departamento: { nome: string } | null;
  atendente: { full_name: string | null } | null;
  assunto: { nome: string } | null;
};

const STATUS_VALIDOS: StatusTicket[] = ["FILA", "ABERTO", "FECHADO"];
const DATA = /^\d{4}-\d{2}-\d{2}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function texto(v: string | string[] | undefined): string | null {
  const s = (Array.isArray(v) ? v[0] : v)?.trim();
  return s ? s : null;
}

export function lerFiltros(sp: Record<string, string | string[] | undefined>): FiltrosHistorico {
  const de = texto(sp.de);
  const ate = texto(sp.ate);
  const status = texto(sp.status) as StatusTicket | null;
  const id = (v: string | null) => (v && UUID.test(v) ? v : null);
  const pagina = Number(texto(sp.pagina) ?? "1");
  return {
    de: de && DATA.test(de) ? de : null,
    ate: ate && DATA.test(ate) ? ate : null,
    status: status && STATUS_VALIDOS.includes(status) ? status : null,
    departamento: id(texto(sp.departamento)),
    atendente: id(texto(sp.atendente)),
    conexao: id(texto(sp.conexao)),
    q: texto(sp.q)?.slice(0, 80) ?? null,
    pagina: Number.isInteger(pagina) && pagina > 0 ? pagina : 1,
  };
}

// Mesmos filtros, sem a página — usado nos links de paginação e de exportar.
export function filtrosParaQuery(f: FiltrosHistorico, extra: Record<string, string> = {}): string {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries({
    de: f.de,
    ate: f.ate,
    status: f.status,
    departamento: f.departamento,
    atendente: f.atendente,
    conexao: f.conexao,
    q: f.q,
  })) {
    if (v) p.set(k, v);
  }
  for (const [k, v] of Object.entries(extra)) p.set(k, v);
  const s = p.toString();
  return s ? `?${s}` : "";
}

const SELECT =
  "id, protocolo, status, aberto_em, fechado_em, resumo, " +
  "contato:atendimento_contatos!inner(nome, telefone, conexao_id, company:companies(legal_name, trade_name, codigo_cliente), conexao:atendimento_conexoes(nome)), " +
  "departamento:atendimento_departamentos(nome), atendente:profiles(full_name), assunto:atendimento_assuntos(nome)";

// Escapa os caracteres que o PostgREST trata como sintaxe dentro de or()/ilike.
function termoIlike(q: string) {
  return `%${q.replace(/[%_\\,()"]/g, " ").trim()}%`;
}

// A busca livre cobre protocolo, nome/número do contato e nome/código da
// empresa. PostgREST não faz OR entre colunas de tabelas diferentes, então
// os contatos que batem saem antes e entram como lista de ids (no máximo
// 300, pra URL da consulta não estourar).
// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function contatosDaBusca(supabase: SupabaseClient<any, any, any>, q: string): Promise<string[]> {
  const termo = termoIlike(q);
  const [{ data: porContato }, { data: empresas }] = await Promise.all([
    supabase
      .from("atendimento_contatos")
      .select("id")
      .or(`nome.ilike.${termo},telefone.ilike.${termo}`)
      .limit(150),
    supabase
      .from("companies")
      .select("id")
      .or(`legal_name.ilike.${termo},trade_name.ilike.${termo},codigo_cliente.ilike.${termo}`)
      .limit(100),
  ]);
  const ids = new Set((porContato ?? []).map((c) => c.id as string));
  const empresaIds = (empresas ?? []).map((e) => e.id as string);
  if (empresaIds.length > 0) {
    const { data: daEmpresa } = await supabase
      .from("atendimento_contatos")
      .select("id")
      .in("company_id", empresaIds)
      .limit(150);
    for (const c of daEmpresa ?? []) ids.add(c.id as string);
  }
  return [...ids];
}

// Dia de São Paulo (UTC-3, sem horário de verão desde 2019) → instante UTC.
const inicioDoDia = (d: string) => `${d}T00:00:00-03:00`;
const fimDoDia = (d: string) => `${d}T23:59:59.999-03:00`;

// Síncrona de propósito: o builder do Supabase é "thenable", então devolvê-lo
// de uma função async já dispararia a consulta antes do .range(). A busca de
// contatos (assíncrona) roda antes e entra pronta aqui.
function montarConsulta(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  supabase: SupabaseClient<any, any, any>,
  f: FiltrosHistorico,
  contatosDaBuscaIds: string[],
  contar: boolean,
) {
  let query = supabase.from("atendimento_tickets").select(SELECT, contar ? { count: "exact" } : undefined);
  if (f.de) query = query.gte("aberto_em", inicioDoDia(f.de));
  if (f.ate) query = query.lte("aberto_em", fimDoDia(f.ate));
  if (f.status) query = query.eq("status", f.status);
  if (f.departamento) query = query.eq("departamento_id", f.departamento);
  if (f.atendente) query = query.eq("atendente_id", f.atendente);
  if (f.conexao) query = query.eq("contato.conexao_id", f.conexao);
  if (f.q) {
    const protocolo = `protocolo.ilike.${termoIlike(f.q)}`;
    query =
      contatosDaBuscaIds.length > 0
        ? query.or(`${protocolo},contato_id.in.(${contatosDaBuscaIds.join(",")})`)
        : query.or(protocolo);
  }
  // id desempata chamados abertos no mesmo instante, pra paginação não
  // repetir nem pular linha.
  return query.order("aberto_em", { ascending: false }).order("id", { ascending: false });
}

export async function buscarPaginaHistorico(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  supabase: SupabaseClient<any, any, any>,
  f: FiltrosHistorico,
): Promise<{ linhas: LinhaHistorico[]; total: number }> {
  const contatos = f.q ? await contatosDaBusca(supabase, f.q) : [];
  const inicio = (f.pagina - 1) * POR_PAGINA;
  const { data, error, count } = await montarConsulta(supabase, f, contatos, true).range(
    inicio,
    inicio + POR_PAGINA - 1,
  );
  if (error) throw new Error(error.message);
  return { linhas: (data ?? []) as unknown as LinhaHistorico[], total: count ?? 0 };
}

export async function buscarTudoHistorico(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  supabase: SupabaseClient<any, any, any>,
  f: FiltrosHistorico,
): Promise<LinhaHistorico[]> {
  const contatos = f.q ? await contatosDaBusca(supabase, f.q) : [];
  // Um builder novo por página: o builder guarda o range da chamada anterior.
  return buscarTudoPaginado<LinhaHistorico>(
    (from, to) =>
      montarConsulta(supabase, f, contatos, false).range(from, to) as unknown as PromiseLike<{
        data: LinhaHistorico[] | null;
        error: { message: string } | null;
      }>,
  );
}

export function nomeEmpresa(linha: LinhaHistorico): string {
  const c = linha.contato?.company;
  if (!c) return "";
  const nome = c.trade_name || c.legal_name;
  return c.codigo_cliente ? `${c.codigo_cliente} · ${nome}` : nome;
}

// "2 d 4 h", "3 h 12 min", "8 min" — só pra leitura humana na tela.
export function duracaoLegivel(inicioIso: string, fimIso: string | null, agora = Date.now()): string {
  const fim = fimIso ? new Date(fimIso).getTime() : agora;
  const minutos = Math.max(0, Math.round((fim - new Date(inicioIso).getTime()) / 60000));
  if (minutos < 60) return `${minutos} min`;
  const horas = Math.floor(minutos / 60);
  if (horas < 24) return `${horas} h ${minutos % 60} min`;
  return `${Math.floor(horas / 24)} d ${horas % 24} h`;
}
