"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { isSomaStaff, requireUser, temPermissao } from "@/lib/auth";
import { uuidLike } from "@/lib/zod-helpers";
import { ETAPAS } from "@/lib/certificado-acompanhamento";
import { atualizarAcompanhamentoCore } from "@/lib/acoes-lote-b";

const schema = z.object({
  companyIds: z.array(uuidLike).min(1, "Selecione ao menos uma empresa.").max(500),
  status: z.enum(ETAPAS),
  // Ausente = mantém o que já estava (ação em lote só troca a etapa).
  observacao: z.string().trim().max(2000).optional(),
  proximoContato: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, "Data inválida.")
    .or(z.literal(""))
    .optional(),
});

export type AtualizarAcompanhamentoInput = z.input<typeof schema>;

/**
 * Grava a etapa do acompanhamento de uma ou várias empresas e registra no
 * histórico. O vencimento de referência vem do certificado atual no banco
 * (não do cliente) — é ele que diz a qual ciclo a etapa pertence.
 */
export async function atualizarAcompanhamentoCertificado(
  input: AtualizarAcompanhamentoInput,
): Promise<{ error: string } | { ok: true; atualizadas: number }> {
  const user = await requireUser();
  if (!(await isSomaStaff()) && !(await temPermissao("certificados.ver"))) {
    return { error: "Sem permissão para essa ação." };
  }

  const parsed = schema.safeParse(input);
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Dados inválidos." };
  const { companyIds, status, observacao, proximoContato } = parsed.data;

  const r = await atualizarAcompanhamentoCore(await createClient(), user.id, { companyIds, status, observacao, proximoContato });
  if ("error" in r) return r;

  revalidatePath("/admin/certificados");
  for (const id of companyIds) revalidatePath(`/admin/empresas/${id}/certificado`);
  return { ok: true, atualizadas: r.atualizadas };
}
