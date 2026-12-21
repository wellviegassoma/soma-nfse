import { NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { autorizarChamadaInterna } from "@/lib/internal-auth";
import { carregarContextoCnes, empresasParaCnes, sincronizarCnesEmpresa } from "@/lib/cnes-datasus";
import { comBatimento } from "@/lib/agentes/batimento";
import { girarCnes } from "@/lib/vigilancia";

export const maxDuration = 300;

// CNES da carteira pelo DataSUS, todo dia às 7h de Brasília (pedido de
// 11/12/2026). Pula quem foi consultado com sucesso nas últimas 20h, então
// as rodadas seguidas do vercel.json terminam a carteira. Poucas por vez:
// o DataSUS é lento e cai com facilidade.
const PULAR_SE_VERIFICADA_HA_MENOS_DE_MS = 20 * 60 * 60 * 1000;
const PARALELO = 2;
const PAUSA_MS = 500;
const ORCAMENTO_MS = 260_000;

async function executar(request: Request) {
  if (!autorizarChamadaInterna(request)) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }
  const inicio = Date.now();
  const admin = createAdminClient();
  const so = new URL(request.url).searchParams.get("empresa");

  const ctx = await carregarContextoCnes(admin);
  if (!ctx) return NextResponse.json({ error: "Tipo de licença CNES não existe ou está inativo." }, { status: 500 });

  const empresas = (await empresasParaCnes(admin, ctx)).filter((e) => !so || e.id === so);
  const { data: vistas } = await admin.from("cnes_consultas").select("company_id, verificado_em, ok");
  const porEmpresa = new Map((vistas ?? []).map((v) => [v.company_id as string, v]));
  const fila = empresas.filter((e) => {
    const v = porEmpresa.get(e.id);
    return so || !v || !v.ok || Date.now() - new Date(v.verificado_em as string).getTime() > PULAR_SE_VERIFICADA_HA_MENOS_DE_MS;
  });

  let consultadas = 0;
  let encontradas = 0;
  let atualizadas = 0;
  const desativadas: string[] = [];
  const falhas: { empresa: string; erro: string }[] = [];
  let i = 0;
  async function trabalhador() {
    while (i < fila.length && Date.now() - inicio < ORCAMENTO_MS) {
      const e = fila[i++];
      const r = await sincronizarCnesEmpresa(admin, e, ctx!);
      if (r.ok) {
        consultadas += 1;
        if (r.encontrado) encontradas += 1;
        if (r.mudou) atualizadas += 1;
        if (r.desativado) desativadas.push(e.nome);
      } else falhas.push({ empresa: e.nome, erro: r.erro });
      await new Promise((res) => setTimeout(res, PAUSA_MS));
    }
  }
  await Promise.all(Array.from({ length: PARALELO }, trabalhador));
  // Aba CNES: quem o DataSUS confirmou volta para Em dia; quem entrou nos 30
  // dias antes de vencer vai para a fila (docs/cnes-v2.md).
  let girados = 0;
  try {
    girados = await girarCnes(admin);
  } catch (e) {
    console.error("[cnes] giro das obrigações falhou:", e);
  }

  return NextResponse.json({
    carteira: empresas.length,
    naFila: fila.length,
    consultadas,
    comCnes: encontradas,
    licencasAtualizadas: atualizadas,
    obrigacoesGiradas: girados,
    desativadas,
    falhas: falhas.length,
    restantes: Math.max(0, fila.length - consultadas - falhas.length),
    detalheFalhas: falhas.slice(0, 30),
  });
}

// Prova de vida para o Heimdall (cron_batimentos).
export const GET = comBatimento(executar);
