"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { requireSomaStaff } from "@/lib/auth";
import { logAudit } from "@/lib/audit";
import { competenciaValida, relatorioDaEmpresa } from "@/lib/personalizacao/registro";

type Resultado = { ok: true; atualizadoEm: string } | { error: string };

/** Grava (cria ou atualiza) o preenchimento de um mês de um relatório personalizado. */
export async function salvarRelatorioPersonalizadoAction(input: {
  companyId: string;
  relatorio: string;
  competencia: string;
  dados: unknown;
  status: "RASCUNHO" | "PRONTO";
}): Promise<Resultado> {
  await requireSomaStaff();
  if (!relatorioDaEmpresa(input.companyId, input.relatorio)) return { error: "Relatório não existe para esta empresa." };
  if (!competenciaValida(input.competencia)) return { error: "Competência inválida." };
  if (input.status !== "RASCUNHO" && input.status !== "PRONTO") return { error: "Situação inválida." };
  if (!input.dados || typeof input.dados !== "object") return { error: "Dados inválidos." };

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  const agora = new Date().toISOString();
  const { data: existente } = await supabase
    .from("relatorios_personalizados")
    .select("id, status")
    .eq("company_id", input.companyId)
    .eq("relatorio", input.relatorio)
    .eq("competencia", input.competencia)
    .maybeSingle();

  const { data, error } = await supabase
    .from("relatorios_personalizados")
    .upsert(
      {
        company_id: input.companyId,
        relatorio: input.relatorio,
        competencia: input.competencia,
        dados: input.dados,
        status: input.status,
        atualizado_por: user?.id ?? null,
        atualizado_em: agora,
        ...(existente ? {} : { criado_por: user?.id ?? null }),
      },
      { onConflict: "company_id,relatorio,competencia" },
    )
    .select("id")
    .single();
  if (error) return { error: error.message };

  if (!existente || existente.status !== input.status) {
    await logAudit({
      companyId: input.companyId,
      action: existente ? "personalizacao.status" : "personalizacao.criar",
      entity: "relatorios_personalizados",
      entityId: data.id,
      oldValue: existente ? { status: existente.status } : null,
      newValue: { relatorio: input.relatorio, competencia: input.competencia, status: input.status },
    });
  }

  revalidatePath(`/admin/empresas/${input.companyId}/personalizacao`, "layout");
  return { ok: true, atualizadoEm: agora };
}
