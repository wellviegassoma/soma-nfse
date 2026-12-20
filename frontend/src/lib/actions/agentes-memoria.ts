"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { requireSuperAdmin, requireUser } from "@/lib/auth";

// Painel /admin/agentes/memoria (docs/alfred-memoria.md). Só super admin,
// como a tabela (RLS). Toda mudança vai para audit_logs.

const CAMINHO = "/admin/agentes/memoria";
const SENSIVEL = /\b(senha|password|token|api[\s_-]?key|chave pix|cart[aã]o de cr[eé]dito|cvv)\b|\d{11,}/i;

const campos = z.object({
  conteudo: z.string().trim().min(3, "Escreva a memória.").max(500, "Até 500 caracteres."),
  tipo: z.enum(["PREFERENCIA", "DECISAO", "REGRA", "FATO"]),
  escopo: z.enum(["WELLINGTON", "GERAL"]),
});

async function auditar(userId: string, acao: string, id: string | null, detalhe: Record<string, unknown>) {
  const supabase = await createClient();
  await supabase
    .from("audit_logs")
    .insert({ user_id: userId, action: "ALFRED_MEMORIA", entity: "agente_memoria", entity_id: id, new_value: { acao, ...detalhe } })
    .then(
      () => undefined,
      () => undefined,
    );
}

export async function criarMemoria(input: z.infer<typeof campos>): Promise<{ error?: string }> {
  await requireSuperAdmin();
  const user = await requireUser();
  const p = campos.safeParse(input);
  if (!p.success) return { error: p.error.issues[0]?.message ?? "Dados inválidos." };
  if (SENSIVEL.test(p.data.conteudo)) return { error: "Senha, token ou número de documento não entram na memória." };
  const supabase = await createClient();
  const agora = new Date().toISOString();
  const { data, error } = await supabase
    .from("agente_memoria")
    .insert({ ...p.data, status: "ATIVA", origem: "PAINEL", proposta_por: user.id, aprovada_por: user.id, aprovada_em: agora })
    .select("id")
    .single();
  if (error) return { error: error.message };
  await auditar(user.id, "criar", data.id, p.data);
  revalidatePath(CAMINHO);
  return {};
}

export async function editarMemoria(id: string, input: z.infer<typeof campos>): Promise<{ error?: string }> {
  await requireSuperAdmin();
  const user = await requireUser();
  const p = campos.safeParse(input);
  if (!z.string().uuid().safeParse(id).success || !p.success) return { error: p.error?.issues[0]?.message ?? "Dados inválidos." };
  if (SENSIVEL.test(p.data.conteudo)) return { error: "Senha, token ou número de documento não entram na memória." };
  const supabase = await createClient();
  const { error } = await supabase
    .from("agente_memoria")
    .update({ ...p.data, atualizada_em: new Date().toISOString() })
    .eq("id", id);
  if (error) return { error: error.message };
  await auditar(user.id, "editar", id, p.data);
  revalidatePath(CAMINHO);
  return {};
}

/** Aprovar (proposta → ativa), arquivar (ativa/proposta → arquivada) ou reativar (arquivada → ativa). */
export async function mudarStatusMemoria(id: string, acao: "aprovar" | "arquivar" | "reativar"): Promise<{ error?: string }> {
  await requireSuperAdmin();
  const user = await requireUser();
  if (!z.string().uuid().safeParse(id).success) return { error: "Memória inválida." };
  const agora = new Date().toISOString();
  const patch =
    acao === "arquivar"
      ? { status: "ARQUIVADA", arquivada_em: agora }
      : { status: "ATIVA", aprovada_por: user.id, aprovada_em: agora, arquivada_em: null };
  const supabase = await createClient();
  const { error } = await supabase
    .from("agente_memoria")
    .update({ ...patch, atualizada_em: agora })
    .eq("id", id);
  if (error) return { error: error.message };
  await auditar(user.id, acao, id, {});
  revalidatePath(CAMINHO);
  return {};
}
