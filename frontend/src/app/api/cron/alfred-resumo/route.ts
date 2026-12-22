import { NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { autorizarChamadaInterna } from "@/lib/internal-auth";
import { hojeBrasilia } from "@/lib/competencia";
import { comBatimento } from "@/lib/agentes/batimento";
import { montarResumos, paraHtml } from "@/lib/agentes/resumo-combinados";
import { blocoMinhasTarefas } from "@/lib/agentes/distribuir";
import { blocoAgentes, enviarAviso, type EntregaAviso, type ItemAviso } from "@/lib/agentes/avisos";

export const maxDuration = 60;

/**
 * Dias úteis às 8h (Brasília): resumo matinal do Alfred com os combinados
 * (docs/relacionamento.md) e, só para o dono, os achados dos agentes
 * (docs/orquestrador.md, "Avisos"). Quem falou com o Alfred nas últimas 24 h
 * recebe o texto; os outros, o modelo aprovado pela Meta com o botão "Ver
 * resumo"; por último, e-mail. Quem não tem nada vencendo nem tarefa dos
 * agentes não recebe — menos o dono, que sempre recebe.
 * `?previa=1` só monta e devolve, sem enviar.
 */
async function executar(request: Request) {
  if (!autorizarChamadaInterna(request)) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }
  const previa = new URL(request.url).searchParams.get("previa") === "1";
  const db = createAdminClient();
  const resumos = await montarResumos(db, hojeBrasilia());

  const prontos: ((typeof resumos)[number] & { itens: ItemAviso[]; curto: string })[] = [];
  for (const r of resumos) {
    let itens: ItemAviso[] = [];
    let curto = "seus combinados com os clientes";
    let texto = r.texto;
    let vazio = r.vazio;
    if (r.dono) {
      try {
        const b = await blocoAgentes(db, r.profileId);
        texto = `${r.texto}\n\n${b.texto}`;
        itens = b.itens;
        curto = `${curto}, ${b.curto}`;
      } catch (e) {
        // Os combinados saem mesmo se o bloco dos agentes falhar.
        console.error("[alfred-resumo] agentes:", e instanceof Error ? e.message : e);
        texto = `${r.texto}\n\n⚠️ Não consegui ler os achados dos agentes hoje.`;
      }
    } else {
      const minhas = await blocoMinhasTarefas(db, r.profileId).catch(() => null);
      if (minhas) {
        texto = `${r.texto}\n\n${minhas}`;
        vazio = false;
        curto = `${curto} e suas tarefas dos agentes`;
      }
    }
    prontos.push({ ...r, texto, html: paraHtml(texto), itens, curto, vazio });
  }

  if (previa) {
    return NextResponse.json({ enviado: false, resumos: prontos.map((r) => ({ nome: r.nome, dono: r.dono, vazio: r.vazio, texto: r.texto })) });
  }

  const resultado: ({ nome: string } & EntregaAviso)[] = [];
  for (const r of prontos) {
    if (r.vazio && !r.dono) continue;
    const entrega = await enviarAviso(db, r, {
      tipo: "RESUMO",
      texto: r.texto,
      itens: r.itens,
      saudacao: r.nome || "equipe SOMA",
      curto: r.curto,
      html: r.html,
      assunto: "Alfred — seu resumo de hoje",
    });
    resultado.push({ nome: r.nome, ...entrega });
  }
  // 500 = o Heimdall aponta que o resumo não chegou a alguém.
  return NextResponse.json({ enviado: true, resultado }, { status: resultado.some((r) => r.canal === "NENHUM") ? 500 : 200 });
}

// Prova de vida para o Heimdall (cron_batimentos).
export const GET = comBatimento(executar);
