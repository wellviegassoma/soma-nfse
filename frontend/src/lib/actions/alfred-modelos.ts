"use server";

import { revalidatePath } from "next/cache";
import { requireSuperAdmin } from "@/lib/auth";
import { enviarModelosParaAprovacao } from "@/lib/whatsapp-assistente/modelos";

/** Botão da página do Alfred: manda os modelos que faltam para a aprovação da Meta. */
export async function enviarModelosMeta(): Promise<{ error?: string; ok?: string }> {
  await requireSuperAdmin();
  try {
    const r = await enviarModelosParaAprovacao();
    revalidatePath("/admin/agentes/alfred");
    if (r.erros.length) return { error: r.erros.join(" | ") };
    return { ok: r.enviados.length ? `${r.enviados.length} modelo(s) enviado(s) para aprovação.` : "Todos já tinham sido enviados." };
  } catch (e) {
    return { error: e instanceof Error ? e.message : String(e) };
  }
}
