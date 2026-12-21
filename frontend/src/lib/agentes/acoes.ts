import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";

// Trava única das ações dos agentes (docs/orquestrador.md, componente 3).
//
// Nível 0 leitura · 1 interna reversível · 2 sai do escritório dentro da
// regra (palavra de confirmação no WhatsApp OU botão no sistema) · 3
// irreversível/declaração/dinheiro (só aprovação no sistema).
//
// O modelo nunca executa nível 2 ou 3: a ação é criada como PENDENTE e quem
// executa é o código, em executarAcao(), depois do "sim" de uma pessoa.
// A passagem PENDENTE → EXECUTANDO é um UPDATE condicional: se duas
// aprovações chegarem juntas, só uma executa.

export type NivelAcao = 0 | 1 | 2 | 3;
export type ViaAprovacao = "WHATSAPP_PALAVRA" | "SISTEMA";
export type StatusAcao = "PENDENTE" | "EXECUTANDO" | "EXECUTADA" | "FALHOU" | "RECUSADA" | "CANCELADA";

/** Quanto tempo uma ação EXECUTANDO pode ficar sem fim antes de ser tida como abandonada (função morta). */
const EXECUTANDO_ABANDONADA_MS = 10 * 60 * 1000;

export type NovaAcao = {
  agente: string;
  tipo: string;
  nivel: NivelAcao;
  descricao: string;
  entidade?: string;
  entidadeId?: string;
  companyId?: string | null;
  payload?: Record<string, unknown>;
  canal?: "WHATSAPP" | "SISTEMA" | "CRON";
  pedidoPor?: string | null;
  validadeMs?: number;
};

export type AcaoGravada = { id: string; status: StatusAcao; nivel: NivelAcao; expira_em: string | null; executado_em: string | null };

export async function criarAcao(db: SupabaseClient, a: NovaAcao): Promise<AcaoGravada> {
  const { data, error } = await db
    .from("acoes_pendentes")
    .insert({
      agente: a.agente,
      tipo: a.tipo,
      nivel: a.nivel,
      descricao: a.descricao.slice(0, 1000),
      entidade: a.entidade ?? null,
      entidade_id: a.entidadeId ?? null,
      company_id: a.companyId ?? null,
      payload: a.payload ?? {},
      canal: a.canal ?? null,
      pedido_por: a.pedidoPor ?? null,
      expira_em: a.validadeMs ? new Date(Date.now() + a.validadeMs).toISOString() : null,
    })
    .select("id, status, nivel, expira_em, executado_em")
    .single();
  if (error || !data) throw new Error(`Não registrou a ação ${a.tipo}: ${error?.message ?? "sem retorno"}`);
  return data as AcaoGravada;
}

/**
 * A ação PENDENTE (ou em execução) mais recente para a entidade; se não houver
 * — já executou, falhou, venceu — cria outra. Cada pedido de aprovação é
 * reavaliado do zero, como antes da trava.
 */
export async function acaoAtualOuNova(db: SupabaseClient, a: NovaAcao & { entidadeId: string }): Promise<AcaoGravada> {
  const { data } = await db
    .from("acoes_pendentes")
    .select("id, status, nivel, expira_em, executado_em")
    .eq("tipo", a.tipo)
    .eq("entidade_id", a.entidadeId)
    .in("status", ["PENDENTE", "EXECUTANDO"])
    .order("criado_em", { ascending: false })
    .limit(1)
    .maybeSingle();
  const atual = data as AcaoGravada | null;
  if (atual) {
    const vencida = atual.status === "PENDENTE" && atual.expira_em && Date.parse(atual.expira_em) < Date.now();
    const abandonada =
      atual.status === "EXECUTANDO" && atual.executado_em && Date.now() - Date.parse(atual.executado_em) > EXECUTANDO_ABANDONADA_MS;
    if (!vencida && !abandonada) return atual;
    await db
      .from("acoes_pendentes")
      .update({ status: vencida ? "CANCELADA" : "FALHOU", erro: vencida ? "Venceu sem aprovação." : "Execução sem fim (abandonada)." })
      .eq("id", atual.id)
      .eq("status", atual.status);
  }
  return criarAcao(db, a);
}

/** Cancela as ações pendentes de uma entidade (ex.: rascunho substituído na conversa). */
export async function cancelarAcoes(db: SupabaseClient, tipo: string, entidadeId: string, motivo: string) {
  await db
    .from("acoes_pendentes")
    .update({ status: "CANCELADA", erro: motivo })
    .eq("tipo", tipo)
    .eq("entidade_id", entidadeId)
    .eq("status", "PENDENTE");
}

/** `por` nulo = ação de nível 0–1 feita pelo próprio agente (rotina), sem pessoa aprovando. */
/**
 * donoNivel3: o dono liberou nível 3 pelo WhatsApp com "confirmar" (decisão de
 * 20/12/2026, docs/alfred-poderes.md). Só quem já conferiu o número do dono
 * pode passar true; a via continua registrada como WHATSAPP_PALAVRA.
 */
export type Aprovacao = { por: string | null; via: ViaAprovacao; donoNivel3?: boolean };

export type ResultadoExecutor = {
  /** true = a ação aconteceu (mesmo que parcialmente). */
  executou: boolean;
  resultado?: Record<string, unknown>;
  erro?: string | null;
};

export type ResultadoAcao<T> =
  | { estado: "EXECUTADA" | "FALHOU"; saida: T }
  | { estado: "EM_ANDAMENTO" | "VENCIDA" | "NAO_PENDENTE" | "APROVACAO_INSUFICIENTE" };

/**
 * Executa uma ação aprovada. `executor` é o código que faz a ação de verdade;
 * devolve a saída para o chamador e o resumo para o registro.
 */
export async function executarAcao<T>(
  db: SupabaseClient,
  acao: AcaoGravada,
  aprovacao: Aprovacao,
  executor: () => Promise<{ saida: T; registro: ResultadoExecutor }>,
): Promise<ResultadoAcao<T>> {
  if (acao.status === "EXECUTANDO") return { estado: "EM_ANDAMENTO" };
  if (acao.status !== "PENDENTE") return { estado: "NAO_PENDENTE" };
  if (acao.nivel >= 3 && aprovacao.via !== "SISTEMA" && !aprovacao.donoNivel3) return { estado: "APROVACAO_INSUFICIENTE" };
  // Nível 2+ sai do escritório: sempre precisa de uma pessoa aprovando.
  if (acao.nivel >= 2 && !aprovacao.por) return { estado: "APROVACAO_INSUFICIENTE" };
  if (acao.expira_em && Date.parse(acao.expira_em) < Date.now()) {
    await db.from("acoes_pendentes").update({ status: "CANCELADA", erro: "Venceu sem aprovação." }).eq("id", acao.id).eq("status", "PENDENTE");
    return { estado: "VENCIDA" };
  }

  const agora = new Date().toISOString();
  const { data: tomada } = await db
    .from("acoes_pendentes")
    .update({ status: "EXECUTANDO", aprovado_por: aprovacao.por, aprovado_via: aprovacao.via, aprovado_em: agora, executado_em: agora })
    .eq("id", acao.id)
    .eq("status", "PENDENTE")
    .select("id")
    .maybeSingle();
  if (!tomada) return { estado: "EM_ANDAMENTO" };

  try {
    const { saida, registro } = await executor();
    await db
      .from("acoes_pendentes")
      .update({
        status: registro.executou ? "EXECUTADA" : "FALHOU",
        resultado: registro.resultado ?? null,
        erro: registro.erro?.slice(0, 2000) ?? null,
      })
      .eq("id", acao.id);
    return { estado: registro.executou ? "EXECUTADA" : "FALHOU", saida };
  } catch (e) {
    await db
      .from("acoes_pendentes")
      .update({ status: "FALHOU", erro: (e instanceof Error ? e.message : String(e)).slice(0, 2000) })
      .eq("id", acao.id);
    throw e;
  }
}
