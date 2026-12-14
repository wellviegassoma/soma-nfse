"use server";

import { revalidatePath } from "next/cache";
import { requireSomaStaff, requireUser } from "@/lib/auth";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";
import { SELECT_EMPRESA_NFE, sincronizarEmpresaNFe, type ResultadoSyncNFe } from "@/lib/nfe-compras/sync";
import { classeDaNota, classeEfetiva, type ClasseItem } from "@/lib/nfe-compras/classificar";

/** Botão "Buscar compras agora" (Central e Fechamento da empresa). */
export async function buscarComprasAgoraAction(companyId: string): Promise<ResultadoSyncNFe | { erro: string }> {
  await requireSomaStaff();
  const user = await requireUser();
  const admin = createAdminClient();
  const { data: empresa } = await admin.from("companies").select(SELECT_EMPRESA_NFE).eq("id", companyId).single();
  if (!empresa) return { erro: "Empresa não encontrada." };
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const r = await sincronizarEmpresaNFe(admin, empresa as any, "MANUAL", user.id);
  revalidatePath("/admin/fechamento/nfe-compras");
  revalidatePath(`/admin/empresas/${companyId}/fechamento`);
  return r;
}

/** Troca a etiqueta de um item (null = volta para a automática). */
export async function classificarItemNFeAction(itemId: string, classe: ClasseItem | null) {
  await requireSomaStaff();
  const supabase = await createClient();
  const { data: item, error } = await supabase
    .from("nfe_compras_itens")
    .update({ classe_manual: classe === "VERIFICAR" ? null : classe })
    .eq("id", itemId)
    .select("nota_id, company_id")
    .single();
  if (error || !item) return { erro: error?.message ?? "Item não encontrado." };

  const { data: itens } = await supabase
    .from("nfe_compras_itens")
    .select("classe_auto, classe_manual")
    .eq("nota_id", item.nota_id);
  const classe_nota = classeDaNota((itens ?? []).map((i) => classeEfetiva(i as never)));
  await supabase
    .from("nfe_compras")
    .update({ classe: classe_nota, atualizado_em: new Date().toISOString() })
    .eq("id", item.nota_id);
  revalidatePath("/admin/fechamento/nfe-compras");
  revalidatePath(`/admin/empresas/${item.company_id}/fechamento`);
  return { ok: true as const };
}

/** Conferência da equipe: conferida / não reconhecida pelo cliente / pendente. */
export async function conferirNotaNFeAction(
  notaId: string,
  conferencia: "PENDENTE" | "CONFERIDA" | "NAO_RECONHECIDA",
  observacao?: string,
) {
  await requireSomaStaff();
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("nfe_compras")
    .update({
      conferencia,
      ...(observacao !== undefined ? { observacao: observacao.trim() || null } : {}),
      atualizado_em: new Date().toISOString(),
    })
    .eq("id", notaId)
    .select("company_id")
    .single();
  if (error || !data) return { erro: error?.message ?? "Nota não encontrada." };
  revalidatePath("/admin/fechamento/nfe-compras");
  revalidatePath(`/admin/empresas/${data.company_id}/fechamento`);
  return { ok: true as const };
}

/** Liga/desliga a rotina automática (consulta + ciência em todas as empresas). */
export async function alternarRotinaNFeAction(ativa: boolean) {
  await requireSomaStaff();
  const user = await requireUser();
  const admin = createAdminClient();
  const { error } = await admin
    .from("nfe_compras_config")
    .upsert({ id: 1, rotina_ativa: ativa, alterado_por: user.id, alterado_em: new Date().toISOString() });
  if (error) return { erro: error.message };
  revalidatePath("/admin/fechamento/nfe-compras");
  return { ok: true as const };
}
