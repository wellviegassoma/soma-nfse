import { NextResponse } from "next/server";
import { autorizarChamadaInterna } from "@/lib/internal-auth";
import { createAdminClient } from "@/lib/supabase/admin";
import { rodadaNFe } from "@/lib/nfe-compras/sync";
import { comBatimento } from "@/lib/agentes/batimento";

// Rotina das NF-e de compra (lib/nfe-compras/sync.ts). O Vercel Cron chama a
// cada 5 minutos; cada chamada consulta as empresas cuja vez chegou
// (nfe_sync_empresas.proxima_consulta_em) até o tempo acabar. Não encadeia
// chamadas: o que não coube fica para a próxima rodada.

export const maxDuration = 300;

async function executar(request: Request) {
  if (!autorizarChamadaInterna(request)) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }
  const r = await rodadaNFe(createAdminClient(), 270_000);
  if ("desligada" in r) return NextResponse.json({ desligada: true });
  const resumo = {
    daVez: r.daVez,
    processadas: r.processadas,
    erros: r.resultados.filter((x) => x.status === "ERRO").length,
    notasNovas: r.resultados.reduce((s, x) => s + (x.notasNovas ?? 0), 0),
    ciencias: r.resultados.reduce((s, x) => s + (x.ciencias ?? 0), 0),
  };
  console.log("[nfe-compras]", JSON.stringify(resumo));
  return NextResponse.json(resumo);
}

// Prova de vida para o Heimdall (cron_batimentos).
export const GET = comBatimento(executar);
