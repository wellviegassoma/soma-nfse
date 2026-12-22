"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { createAdminClient } from "@/lib/supabase/admin";
import { requireSuperAdmin } from "@/lib/auth";
import { AGENTES_DISTRIBUIDOS } from "@/lib/agentes/distribuir";
import { listarEquipe } from "@/lib/tarefas";

/**
 * Quem recebe como tarefa o que o agente achar de novo. Vazio desliga. As
 * tarefas já criadas continuam com quem estavam.
 */
export async function definirResponsavelAgente(chave: string, userId: string): Promise<{ error?: string; ok?: string }> {
  await requireSuperAdmin();
  if (!AGENTES_DISTRIBUIDOS.includes(chave)) return { error: "Este agente não distribui tarefas." };
  if (userId && !z.string().uuid().safeParse(userId).success) return { error: "Pessoa inválida." };
  const pessoa = userId ? (await listarEquipe()).find((p) => p.id === userId) : null;
  if (userId && !pessoa) return { error: "Essa pessoa não faz parte da equipe ativa." };
  const db = createAdminClient();
  const { data: atual, error: e1 } = await db.from("agentes").select("distribuir_desde").eq("chave", chave).maybeSingle();
  if (e1 || !atual) return { error: e1?.message ?? "Agente não encontrado." };
  const agora = new Date().toISOString();
  const { error } = await db
    .from("agentes")
    // Religar conta a partir de agora: o acumulado não vira tarefa de uma vez.
    .update({ dono_id: userId || null, distribuir_desde: userId ? (atual.distribuir_desde ?? agora) : null, atualizado_em: agora })
    .eq("chave", chave);
  if (error) return { error: error.message };
  revalidatePath(`/admin/agentes/${chave}`);
  return { ok: pessoa ? `O que for novo vira tarefa de ${pessoa.nome}.` : "Desligado: os achados ficam só no painel e no seu resumo." };
}
