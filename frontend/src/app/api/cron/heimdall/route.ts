import { NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { autorizarChamadaInterna } from "@/lib/internal-auth";
import { comBatimento } from "@/lib/agentes/batimento";
import { rodarHeimdall } from "@/lib/agentes/heimdall";

export const maxDuration = 120;

// Heimdall de hora em hora (docs/orquestrador.md, F0): crons sem sinal ou com
// falha, filas travadas, erros repetidos e checagens de segurança. Só regras,
// sem IA. Resultado em /admin/agentes/heimdall.
async function executar(request: Request) {
  if (!autorizarChamadaInterna(request)) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }
  const r = await rodarHeimdall(createAdminClient(), "CRON");
  return NextResponse.json(r, { status: r.status === "ERRO" ? 500 : 200 });
}

export const GET = comBatimento(executar);
