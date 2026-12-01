"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { requireSomaStaff, requireUser } from "@/lib/auth";
import { uuidLike } from "@/lib/zod-helpers";

export type DispensaState = { error?: string; ok?: string } | undefined;

const schema = z.object({
  companyId: uuidLike,
  observacao: z.string().trim().min(5, "Diga o que foi feito para regularizar.").max(2000),
});

/**
 * "Regularizado, tirar alerta": a equipe confirma que o CNPJ já foi
 * regularizado antes de a BrasilAPI atualizar. Vale só para a situação e a
 * data atuais (lib/situacao-cnpj-alerta.ts); também resolve as mensagens de
 * alerta da empresa na fila, com histórico de quem e quando.
 */
export async function dispensarAlertaCnpj(_prev: DispensaState, formData: FormData): Promise<DispensaState> {
  await requireSomaStaff();
  const user = await requireUser();
  const p = schema.safeParse({ companyId: formData.get("companyId"), observacao: formData.get("observacao") });
  if (!p.success) return { error: p.error.issues[0]?.message ?? "Dados inválidos." };
  const { companyId, observacao } = p.data;

  const supabase = await createClient();
  const { data: atual } = await supabase
    .from("cnpj_situacoes")
    .select("situacao, data_situacao")
    .eq("company_id", companyId)
    .maybeSingle();
  if (!atual?.situacao) return { error: "Sem situação cadastral registrada para essa empresa." };

  const agora = new Date().toISOString();
  const { error } = await supabase
    .from("cnpj_situacoes")
    .update({
      alerta_dispensado_em: agora,
      alerta_dispensado_por: user.id,
      alerta_dispensado_obs: observacao,
      alerta_dispensado_situacao: atual.situacao,
      alerta_dispensado_data: atual.data_situacao,
    })
    .eq("company_id", companyId);
  if (error) return { error: error.message };

  const texto = `Regularizado (confirmado pela equipe): ${observacao}`;
  const { data: msgs } = await supabase
    .from("caixa_postal_mensagens")
    .update({ status: "resolvida", observacao: texto, tratamento_em: agora, tratamento_por: user.id })
    .eq("company_id", companyId)
    .like("isn", "CNPJ:%")
    .neq("status", "resolvida")
    .select("id, responsavel_id");
  if (msgs?.length) {
    await supabase.from("caixa_postal_tratamentos").insert(
      msgs.map((m) => ({
        mensagem_id: m.id,
        status: "resolvida",
        responsavel_id: m.responsavel_id,
        observacao: texto,
        feito_por: user.id,
        feito_em: agora,
      })),
    );
  }

  revalidatePath("/admin", "layout");
  return { ok: "Alerta retirado." };
}
