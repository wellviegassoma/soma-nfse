"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { requireLegalizacaoAccess } from "@/lib/auth";
import { uuidLike } from "@/lib/zod-helpers";
import { carregarContextoCnes, empresasParaCnes, sincronizarCnesEmpresa } from "@/lib/cnes-datasus";
import { girarCnes } from "@/lib/vigilancia";

export type ConsultarCnesState = { error?: string; ok?: string } | undefined;

function revalidar(companyId?: string) {
  revalidatePath("/legalizacao/cnes");
  revalidatePath("/legalizacao/licencas");
  revalidatePath("/legalizacao");
  if (companyId) revalidatePath(`/legalizacao/empresas/${companyId}`);
}

/** Botão "Consultar" de uma linha da aba CNES — mesma rotina do cron. */
export async function consultarCnesAgora(_prev: ConsultarCnesState, formData: FormData): Promise<ConsultarCnesState> {
  await requireLegalizacaoAccess();
  const p = uuidLike.safeParse(formData.get("companyId"));
  if (!p.success) return { error: "Empresa inválida." };
  const companyId = p.data;

  const supabase = await createClient();
  const ctx = await carregarContextoCnes(supabase);
  if (!ctx) return { error: "O tipo de licença CNES não existe ou está inativo." };
  const { data: empresa } = await supabase
    .from("companies")
    .select("id, cnpj, cpf, municipality_ibge_code")
    .eq("id", companyId)
    .maybeSingle();
  if (!empresa) return { error: "Empresa não encontrada." };

  const r = await sincronizarCnesEmpresa(supabase, empresa, ctx);
  await girarCnes(supabase).catch(() => 0);
  revalidar(companyId);
  if (!r.ok) return { error: r.erro };
  if (!r.encontrado) return { ok: "Nenhum CNES no DataSUS para este CNPJ/CPF." };
  return { ok: r.mudou ? "Atualizado." : "Sem mudança." };
}

/** "Consultar todas agora" da aba CNES (a carteira leva ~15s no DataSUS). */
export async function consultarTodosCnes(): Promise<ConsultarCnesState> {
  await requireLegalizacaoAccess();
  const supabase = await createClient();
  const ctx = await carregarContextoCnes(supabase);
  if (!ctx) return { error: "O tipo de licença CNES não existe ou está inativo." };
  const empresas = await empresasParaCnes(supabase, ctx);

  const inicio = Date.now();
  let i = 0;
  let consultadas = 0;
  let falhas = 0;
  async function trabalhador() {
    while (i < empresas.length && Date.now() - inicio < 240_000) {
      const r = await sincronizarCnesEmpresa(supabase, empresas[i++], ctx!);
      if (r.ok) consultadas += 1;
      else falhas += 1;
    }
  }
  await Promise.all([trabalhador(), trabalhador(), trabalhador()]);
  await girarCnes(supabase).catch(() => 0);
  revalidar();
  const faltaram = empresas.length - consultadas - falhas;
  return {
    ok:
      `${consultadas} de ${empresas.length} consultadas.` +
      (falhas ? ` ${falhas} falharam (DataSUS instável — tente de novo).` : "") +
      (faltaram ? ` ${faltaram} ficaram para a rotina das 7h.` : ""),
  };
}
