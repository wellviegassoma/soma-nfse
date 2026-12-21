import { NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { autorizarChamadaInterna } from "@/lib/internal-auth";
import { comBatimento } from "@/lib/agentes/batimento";
import { rodarNorma } from "@/lib/agentes/norma";

export const maxDuration = 300;

// Norma uma vez por dia, 6h de Brasília (docs/norma.md): renova os dados da
// Receita (BrasilAPI, grátis) e julga o cadastro no banco.
async function executar(request: Request) {
  if (!autorizarChamadaInterna(request)) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }
  const r = await rodarNorma(createAdminClient(), "CRON", null, 240_000);
  return NextResponse.json(r, { status: r.status === "ERRO" ? 500 : 200 });
}

export const GET = comBatimento(executar);
