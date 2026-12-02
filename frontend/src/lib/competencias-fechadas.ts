import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Supa = SupabaseClient<any, any, any>;

/**
 * Trava de competências (Auditoria). Tudo até `fechado_ate` (YYYY-MM,
 * inclusive) está fechado: nota nova, cancelamento ou XML importado dessas
 * competências não entra em notas_distribuidas — vai para
 * auditoria_notas_pendentes e só entra se alguém aprovar (painel
 * /admin/auditoria). A regra global vale para todas as empresas; uma linha
 * com company_id substitui a global para aquela empresa.
 */
export type TravaCompetencias = {
  global: string | null;
  porEmpresa: Map<string, string>;
};

/**
 * Lê a trava inteira (é uma tabela minúscula). Falha FECHADA: se a leitura
 * der erro, lança — quem chama não grava nada (a busca daquela empresa fica
 * com erro e é refeita na próxima rodada; emissão/importação mostram o erro).
 * Tratar erro como "trava desligada" deixaria nota de mês fechado entrar.
 */
export async function carregarTrava(supabase: Supa): Promise<TravaCompetencias> {
  const { data, error } = await supabase.from("competencias_fechadas").select("company_id, fechado_ate");
  if (error || !data) {
    throw new Error(`Não foi possível conferir as competências fechadas (Auditoria): ${error?.message ?? "sem resposta"}`);
  }
  const trava: TravaCompetencias = { global: null, porEmpresa: new Map() };
  for (const linha of data as { company_id: string | null; fechado_ate: string }[]) {
    if (linha.company_id) trava.porEmpresa.set(linha.company_id, linha.fechado_ate);
    else trava.global = linha.fechado_ate;
  }
  return trava;
}

export function fechadoAtePara(trava: TravaCompetencias, companyId: string): string | null {
  return trava.porEmpresa.get(companyId) ?? trava.global;
}

/** "YYYY-MM" de uma competência (date "YYYY-MM-DD") ou, sem ela, da data de emissão. */
export function competenciaDaNota(competencia: string | null | undefined, dataEmissao?: string | null): string | null {
  const base = competencia || dataEmissao || null;
  if (!base) return null;
  const mes = base.slice(0, 7);
  return /^\d{4}-\d{2}$/.test(mes) ? mes : null;
}

export function competenciaFechada(
  trava: TravaCompetencias,
  companyId: string,
  competencia: string | null | undefined,
): boolean {
  if (!competencia) return false;
  const limite = fechadoAtePara(trava, companyId);
  return !!limite && competencia.slice(0, 7) <= limite;
}

/** Atalho para quem só precisa checar uma empresa/competência. */
export async function competenciaEstaFechada(
  supabase: Supa,
  companyId: string,
  competencia: string | null | undefined,
): Promise<boolean> {
  return competenciaFechada(await carregarTrava(supabase), companyId, competencia);
}

export function mensagemCompetenciaFechada(competencia: string): string {
  const [ano, mes] = competencia.slice(0, 7).split("-");
  return `A competência ${mes}/${ano} está fechada (Auditoria). Para alterar, peça a um Super Admin para reabrir a competência em Auditoria.`;
}

export type NotaRetida = {
  company_id: string;
  tipo: "nota" | "cancelamento";
  chave_acesso: string;
  competencia: string;
  origem: "sincronizacao" | "importado_manual" | "emitido_sistema";
  direcao?: string | null;
  numero?: string | null;
  data_emissao?: string | null;
  valor_servico?: number | null;
  tomador_nome?: string | null;
  prestador_nome?: string | null;
  motivo_cancelamento?: string | null;
  /** Linha completa que iria para notas_distribuidas (nota) ou { motivo } (cancelamento). */
  dados: Record<string, unknown>;
};

/**
 * Enfileira notas/cancelamentos retidos. Já existentes (pendentes, aprovados
 * ou recusados) são ignorados — o cron varre tudo todo dia. Devolve quantos
 * entraram agora.
 */
export async function reterNotas(supabase: Supa, linhas: NotaRetida[]): Promise<number> {
  if (linhas.length === 0) return 0;
  const { data, error } = await supabase
    .from("auditoria_notas_pendentes")
    .upsert(linhas, { onConflict: "company_id,chave_acesso,tipo", ignoreDuplicates: true })
    .select("id");
  if (error) throw new Error(`Falha ao reter notas de competência fechada: ${error.message}`);
  return data?.length ?? 0;
}

export async function contarPendenciasAuditoria(supabase: Supa): Promise<number> {
  const { count, error } = await supabase
    .from("auditoria_notas_pendentes")
    .select("id", { count: "exact", head: true })
    .eq("status", "pendente");
  if (error) return 0;
  return count ?? 0;
}
