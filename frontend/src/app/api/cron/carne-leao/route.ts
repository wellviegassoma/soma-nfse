import { NextResponse } from "next/server";
import { revalidatePath } from "next/cache";
import { createAdminClient } from "@/lib/supabase/admin";
import { autorizarChamadaInterna } from "@/lib/internal-auth";
import { rodarRotinaCarneLeao } from "@/lib/carne-leao/rotina";
import { comBatimento } from "@/lib/agentes/batimento";

export const maxDuration = 300;

/**
 * Rotina do Aslan (Carnê-Leão): lê os arquivos que ficaram na fila, puxa as
 * notas recebidas dos meses abertos e confere os meses que mudaram desde a
 * última conferência. Nada de exportar nem marcar lançado — isso é clique.
 * `?leituras=N&conferencias=N` limitam a rodada.
 */
async function executar(request: Request) {
  if (!autorizarChamadaInterna(request)) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  const sp = new URL(request.url).searchParams;
  const limites = {
    leituras: Math.min(Number(sp.get("leituras") ?? 40) || 0, 80),
    conferencias: Math.min(Number(sp.get("conferencias") ?? 25) || 0, 40),
  };
  const resumo = await rodarRotinaCarneLeao(createAdminClient(), limites);
  revalidatePath("/carne-leao", "layout");
  return NextResponse.json(resumo);
}

// Prova de vida para o Heimdall (cron_batimentos).
export const GET = comBatimento(executar);
