"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { temPermissao } from "@/lib/auth";
import { desmarcarIssPorForaCore, marcarIssPorForaCore } from "@/lib/acoes-lote-b";

type Resultado = { ok: true } | { ok: false; erro: string };

const COMPETENCIA_REGEX = /^\d{4}-\d{2}$/;

// Guia de ISS emitida fora do sistema (direto no site da Prefeitura/Nota
// Carioca). Não sobrescreve uma marcação "sistema" já existente.
export async function marcarIssEmitidaPorFora(
  companyId: string,
  competencia: string,
  observacao: string | null,
): Promise<Resultado> {
  if (!(await temPermissao("fechamento.executar"))) return { ok: false, erro: "Sem permissão." };
  if (!COMPETENCIA_REGEX.test(competencia)) return { ok: false, erro: "Competência inválida." };

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  const r = await marcarIssPorForaCore(supabase, user?.id ?? null, { companyId, competencia, observacao });
  if ("error" in r) return { ok: false, erro: r.error };
  revalidatePath("/admin/fechamento", "layout");
  return { ok: true };
}

// Desfaz só a marcação manual — a do sistema reflete uma guia que saiu daqui.
export async function desmarcarIssEmitidaPorFora(companyId: string, competencia: string): Promise<Resultado> {
  if (!(await temPermissao("fechamento.executar"))) return { ok: false, erro: "Sem permissão." };
  if (!COMPETENCIA_REGEX.test(competencia)) return { ok: false, erro: "Competência inválida." };

  const r = await desmarcarIssPorForaCore(await createClient(), companyId, competencia);
  if ("error" in r) return { ok: false, erro: r.error };
  revalidatePath("/admin/fechamento", "layout");
  return { ok: true };
}
