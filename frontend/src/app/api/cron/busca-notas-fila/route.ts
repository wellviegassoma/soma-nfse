import { NextResponse } from "next/server";
import { autorizarChamadaInterna } from "@/lib/internal-auth";
import { createAdminClient } from "@/lib/supabase/admin";
import { processarProximoLote } from "@/lib/whatsapp-assistente/busca-notas";
import { comBatimento } from "@/lib/agentes/batimento";

// Processador da fila da busca de notas (busca_notas_trabalhos): o Vercel Cron
// chama a cada minuto e cada chamada faz UM lote de até 20 empresas. Lógica e
// motivo da fila em lib/whatsapp-assistente/busca-notas.ts.

export const maxDuration = 300;

async function executar(request: Request) {
  if (!autorizarChamadaInterna(request)) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }
  const site = process.env.WHATSAPP_ASSISTENTE_SITE_URL || "https://nfse.somaintegrada.com.br";
  const resultado = await processarProximoLote(createAdminClient(), site);
  if (resultado.trabalho) console.log("[busca-notas-fila]", JSON.stringify(resultado));
  return NextResponse.json(resultado);
}

// Prova de vida para o Heimdall (cron_batimentos).
export const GET = comBatimento(executar);
