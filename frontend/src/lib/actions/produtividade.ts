"use server";

// Dispositivos da Produtividade (docs/produtividade.md). Só sócios
// (produtividade.ver); a RLS das tabelas repete a mesma regra.

import crypto from "node:crypto";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { requirePermissao, requireUser } from "@/lib/auth";
import { uuidLike } from "@/lib/zod-helpers";

const Novo = z.object({
  userId: uuidLike,
  apelido: z.string().trim().min(2, "Dê um nome para a máquina.").max(80),
});

/**
 * Cria o dispositivo e devolve o token — é a ÚNICA vez que ele aparece. O
 * banco guarda só o SHA-256; perdeu o token, revoga e cria outro.
 */
export async function criarDispositivo(input: { userId: string; apelido: string }): Promise<{ error?: string; token?: string }> {
  await requirePermissao("produtividade.ver");
  const user = await requireUser();
  const parsed = Novo.safeParse(input);
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Dados inválidos." };

  const token = crypto.randomBytes(32).toString("base64url");
  const supabase = await createClient();
  const { error } = await supabase.from("produtividade_dispositivos").insert({
    user_id: parsed.data.userId,
    apelido: parsed.data.apelido,
    token_hash: crypto.createHash("sha256").update(token).digest("hex"),
    created_by: user.id,
  });
  if (error) return { error: "Não consegui criar o dispositivo." };
  revalidatePath("/admin/produtividade", "layout");
  return { token };
}

/** Revogar não apaga o histórico: só faz o servidor recusar o token dali em diante. */
export async function revogarDispositivo(id: string): Promise<{ error?: string }> {
  await requirePermissao("produtividade.ver");
  if (!uuidLike.safeParse(id).success) return { error: "Dispositivo inválido." };
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("produtividade_dispositivos")
    .update({ ativo: false, revogado_em: new Date().toISOString() })
    .eq("id", id)
    .eq("ativo", true)
    .select("id");
  if (error || !data?.length) return { error: "Não consegui revogar o dispositivo." };
  revalidatePath("/admin/produtividade", "layout");
  return {};
}
