import { NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { autorizarChamadaInterna } from "@/lib/internal-auth";
import { comBatimento } from "@/lib/agentes/batimento";
import { rodarDrucker } from "@/lib/agentes/drucker";
import { diaBrasilia } from "@/lib/produtividade";

export const maxDuration = 300;

// Drucker em dia útil, 7h15 de Brasília, antes do resumo das 8h do Alfred
// (docs/produtividade.md, seção 16): regras todo dia; na segunda-feira, ou
// com ?parecer=1, também o parecer da semana (IA).
async function executar(request: Request) {
  if (!autorizarChamadaInterna(request)) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }
  const segunda = new Date(`${diaBrasilia(Date.now())}T12:00:00Z`).getUTCDay() === 1;
  const parecer = segunda || new URL(request.url).searchParams.get("parecer") === "1";
  const r = await rodarDrucker(createAdminClient(), "CRON", { parecer });
  return NextResponse.json(r, { status: r.status === "ERRO" ? 500 : 200 });
}

export const GET = comBatimento(executar);
