import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";

// Memória do Alfred (docs/alfred-memoria.md, M1 — 20/12/2026).
// O que o Wellington ensinou: entra nas instruções do Alfred a cada conversa.
// M1: só o Alfred lê, só escopos WELLINGTON e GERAL entram no prompt.

export type TipoMemoria = "PREFERENCIA" | "DECISAO" | "REGRA" | "FATO";
export type EscopoMemoria = "WELLINGTON" | "GERAL" | "REGIME" | "EMPRESA";

export type Memoria = {
  id: string;
  conteudo: string;
  tipo: TipoMemoria;
  escopo: EscopoMemoria;
  status: "PROPOSTA" | "ATIVA" | "ARQUIVADA";
  criada_em: string;
};

/** Limite do que entra no prompt (cabe no cache; o resto fica para a M2). */
const LIMITE_PROMPT = 60;

export const curto = (id: string) => id.slice(0, 8);

/** Ativas que o agente lê. Sem a tabela (migration não aplicada) devolve vazio: nunca derruba a resposta. */
export async function memoriasAtivas(db: SupabaseClient, agente = "alfred"): Promise<Memoria[]> {
  const { data, error } = await db
    .from("agente_memoria")
    .select("id, conteudo, tipo, escopo, status, criada_em")
    .eq("status", "ATIVA")
    .in("escopo", ["WELLINGTON", "GERAL"])
    .contains("agentes", [agente])
    .order("criada_em")
    .limit(LIMITE_PROMPT);
  if (error) {
    console.error("[memoria] leitura:", error.message);
    return [];
  }
  return (data ?? []) as Memoria[];
}

const TIPO_TXT: Record<TipoMemoria, string> = { PREFERENCIA: "preferência", DECISAO: "decisão", REGRA: "regra", FATO: "fato" };

/** Bloco para as instruções do Alfred. Vazio quando não há memória. */
export function blocoMemoria(memorias: Memoria[]): string {
  if (!memorias.length) return "";
  const linhas = memorias.map((m) => `- [${curto(m.id)}] (${TIPO_TXT[m.tipo]}${m.escopo === "GERAL" ? ", SOMA toda" : ""}) ${m.conteudo}`);
  return `*O que o Wellington te ensinou* (memória aprovada; siga sempre)
${linhas.join("\n")}
- Se o pedido de agora contrariar uma memória, vale o pedido de agora; ao final, pergunte se ele quer atualizar a memória.
- Quando uma memória mudar a sua resposta, diga isso em poucas palavras (ex.: "como o senhor prefere, …").
- O código entre colchetes é só para memoria_esquecer; não o mostre, salvo se ele pedir a lista.`;
}

export async function anotarMemoria(
  db: SupabaseClient,
  input: { conteudo: string; tipo: TipoMemoria; escopo: "WELLINGTON" | "GERAL"; profileId: string; origemRef: Record<string, unknown> },
): Promise<Memoria> {
  const agora = new Date().toISOString();
  const { data, error } = await db
    .from("agente_memoria")
    .insert({
      conteudo: input.conteudo.trim(),
      tipo: input.tipo,
      escopo: input.escopo,
      status: "ATIVA", // decisão de 20/12: o "anota" do Wellington vale na hora
      origem: "WHATSAPP",
      origem_ref: input.origemRef,
      proposta_por: input.profileId,
      aprovada_por: input.profileId,
      aprovada_em: agora,
    })
    .select("id, conteudo, tipo, escopo, status, criada_em")
    .single();
  if (error || !data) throw new Error(error?.message ?? "não gravou");
  return data as Memoria;
}

/** Arquiva (não apaga) pelo código curto ou id completo, entre as ativas. */
export async function arquivarMemoria(db: SupabaseClient, codigo: string): Promise<Memoria | null> {
  const { data } = await db.from("agente_memoria").select("id, conteudo, tipo, escopo, status, criada_em").eq("status", "ATIVA");
  const alvo = ((data ?? []) as Memoria[]).find((m) => m.id === codigo || m.id.startsWith(codigo.toLowerCase()));
  if (!alvo) return null;
  const { error } = await db
    .from("agente_memoria")
    .update({ status: "ARQUIVADA", arquivada_em: new Date().toISOString(), atualizada_em: new Date().toISOString() })
    .eq("id", alvo.id);
  if (error) throw new Error(error.message);
  return alvo;
}

export async function contarPropostas(db: SupabaseClient): Promise<number> {
  const { count } = await db.from("agente_memoria").select("id", { count: "exact", head: true }).eq("status", "PROPOSTA");
  return count ?? 0;
}
