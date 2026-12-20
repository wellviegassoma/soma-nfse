import { NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { autorizarChamadaInterna } from "@/lib/internal-auth";
import { comBatimento } from "@/lib/agentes/batimento";
import { rodarSherlock } from "@/lib/agentes/sherlock";

export const maxDuration = 300;

// Sherlock de hora em hora (docs/sherlock.md): lê as notas novas (XML + IA na
// descrição × código) e julga a janela inteira (mês anterior + atual) no banco.
async function executar(request: Request) {
  if (!autorizarChamadaInterna(request)) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }
  const r = await rodarSherlock(createAdminClient(), "CRON", null, 240_000);
  return NextResponse.json(r, { status: r.status === "ERRO" ? 500 : 200 });
}

export const GET = comBatimento(executar);
