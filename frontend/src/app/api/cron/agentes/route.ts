import { NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { autorizarChamadaInterna } from "@/lib/internal-auth";
import { comBatimento } from "@/lib/agentes/batimento";
import { rodarAgendados } from "@/lib/agentes/fabrica";

export const maxDuration = 300;

// Agentes da fábrica do Alfred com agenda (docs/alfred-poderes.md, C): a cada
// hora roda os que venceram (até 3 por chamada) e avisa o dono no WhatsApp.
async function executar(request: Request) {
  if (!autorizarChamadaInterna(request)) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }
  const r = await rodarAgendados(createAdminClient());
  return NextResponse.json(r);
}

export const GET = comBatimento(executar);
