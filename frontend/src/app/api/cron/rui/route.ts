import { NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { autorizarChamadaInterna } from "@/lib/internal-auth";
import { comBatimento } from "@/lib/agentes/batimento";
import { rodarRui } from "@/lib/agentes/rui";

export const maxDuration = 300;

// Rui (docs/rui.md). Todo dia: classifica a central de intimações e julga.
// Com ?sitfis=1 (vercel.json: de 30 em 30 min nos dias 1 a 4): também busca
// a Situação Fiscal do mês de quem ainda não tem (Integra Contador, pago,
// uma por empresa por mês; até 3 tentativas se falhar).
async function executar(request: Request) {
  if (!autorizarChamadaInterna(request)) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }
  const sitfis = new URL(request.url).searchParams.get("sitfis") === "1";
  const r = await rodarRui(createAdminClient(), "CRON", { sitfis, orcamentoMs: 250_000 });
  return NextResponse.json(r, { status: r.status === "ERRO" ? 500 : 200 });
}

export const GET = comBatimento(executar);
