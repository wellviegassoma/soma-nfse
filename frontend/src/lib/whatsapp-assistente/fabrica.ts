import "server-only";
import { randomUUID } from "node:crypto";
import { tool } from "ai";
import { z } from "zod";
import { GRUPOS, NOMES_GRUPOS, descreverFicha, rodarAgente, type Ficha } from "@/lib/agentes/fabrica";
import { proporAcao } from "@/lib/agentes/confirmar";
import { ehDono } from "./integra";
import type { ContextoDono } from "./acoes-dono";

// Fábrica de agentes pelo WhatsApp (docs/alfred-poderes.md, C). Só o dono.
// Criar/ajustar = proposta que espera o "confirmar"; chamar e mudar o estágio
// de um agente da fábrica são diretos.

export type PropostaPendente = { acaoId: string; resumo: string };
export type ContextoFabrica = ContextoDono & { propostas: PropostaPendente[] };

const grupo = z.enum(NOMES_GRUPOS as [keyof typeof GRUPOS, ...(keyof typeof GRUPOS)[]]);

export function ferramentasFabrica(ctx: ContextoFabrica) {
  const barrado = () => (ehDono(ctx.telefone) ? null : { erro: "A fábrica de agentes é só do Wellington." });

  return {
    agentes_proporFicha: tool({
      description: `Monta a FICHA de um agente novo (ou o ajuste de um agente da fábrica, com 'chave') e deixa esperando o "confirmar" do Wellington. Use quando ele pedir para criar/contratar um agente ("cria um agente que…"). Escreva instruções completas e concretas (o que olhar, em que ordem, o que reportar, o formato). Ferramentas possíveis (só leitura): ${Object.entries(GRUPOS)
        .map(([k, v]) => `${k} = ${v}`)
        .join("; ")}. Se a missão exigir AGIR (emitir, transmitir, mandar mensagem a cliente) ou uma integração que não existe, NÃO crie: diga que isso precisa de desenvolvimento e descreva o que seria. O resumo da ficha é enviado automaticamente; não o repita, só comente em uma linha.`,
      inputSchema: z.object({
        chave: z.string().optional().describe("Só para AJUSTAR um agente da fábrica que já existe."),
        nome: z.string().min(2).max(60).describe("Nome curto e humano (ex.: 'Vigia de Certidões')."),
        missao: z.string().min(10).max(500),
        instrucoes: z.string().min(20).max(6000),
        ferramentas: z.array(grupo).min(1),
        gatilho: z.enum(["SOB_DEMANDA", "DIARIO", "SEMANAL"]),
        hora: z.number().int().min(0).max(23).optional().describe("Hora de Brasília (DIARIO/SEMANAL). Padrão 8."),
        diaSemana: z.number().int().min(0).max(6).optional().describe("0 = domingo … 6 = sábado (SEMANAL). Padrão 1."),
        orcamentoMensalUsd: z.number().min(0.5).max(200).describe("Teto de gasto por mês. Diário simples ~US$ 3; com internet ~US$ 10."),
        criterioDesligar: z.string().max(300).optional(),
      }),
      execute: async (f) => {
        const b = barrado();
        if (b) return b;
        const ficha: Ficha = { ...f, criterioDesligar: f.criterioDesligar ?? null };
        if (f.chave) {
          const { data } = await ctx.db.from("agentes").select("configuravel").eq("chave", f.chave).maybeSingle();
          if (!data?.configuravel) return { erro: "Só dá para ajustar agente criado pela fábrica (os de código, como Heimdall e Serena, mudam por desenvolvimento)." };
        }
        const acao = await proporAcao(ctx.db, {
          tipo: "AGENTE_FICHA",
          nivel: 2,
          descricao: `${f.chave ? "Ajustar" : "Criar"} o agente ${f.nome}`,
          payload: { ficha },
          pedidoPor: ctx.profileId,
          entidadeId: randomUUID(),
        });
        ctx.propostas.push({ acaoId: acao.id, resumo: descreverFicha(ficha) });
        return { proposta: true, aguardando: "confirmar", validadeMin: 30 };
      },
    }),

    agentes_chamar: tool({
      description:
        "Põe um agente da FÁBRICA para trabalhar agora (sob demanda), com um pedido opcional, e devolve o resultado dele. Use quando o Wellington pedir ('pede pro Vigia de Certidões olhar…', 'roda o X'). Os agentes de código (Heimdall, Serena, Newton) não rodam por aqui.",
      inputSchema: z.object({ chave: z.string(), pedido: z.string().max(2000).optional() }),
      execute: async ({ chave, pedido }) => {
        const b = barrado();
        if (b) return b;
        const r = await rodarAgente(ctx.db, chave, { pedido: pedido ?? null, origem: "PEDIDO", pedidoPor: ctx.profileId });
        return { ok: r.ok, resultado: r.texto, custoUsd: Math.round(r.custoUsd * 10000) / 10000 };
      },
    }),

    agentes_verFicha: tool({
      description: "Mostra a ficha de um agente da fábrica e o resultado da última rodada dele. Sem 'chave', lista os agentes da fábrica.",
      inputSchema: z.object({ chave: z.string().optional() }),
      execute: async ({ chave }) => {
        const b = barrado();
        if (b) return b;
        if (!chave) {
          const { data } = await ctx.db
            .from("agentes")
            .select("chave, nome, missao, status_carreira, gatilho, hora_execucao, dia_semana, proxima_execucao")
            .eq("configuravel", true)
            .order("criado_em");
          return { agentesDaFabrica: data ?? [] };
        }
        const [{ data: ficha }, { data: ultima }] = await Promise.all([
          ctx.db
            .from("agentes")
            .select("chave, nome, missao, instrucoes, ferramentas, status_carreira, gatilho, hora_execucao, dia_semana, orcamento_mensal_usd, criterio_desligar, proxima_execucao")
            .eq("chave", chave)
            .eq("configuravel", true)
            .maybeSingle(),
          ctx.db.from("agente_execucoes").select("iniciado_em, status, custo_usd, resumo, erro").eq("agente", chave).order("iniciado_em", { ascending: false }).limit(1).maybeSingle(),
        ]);
        if (!ficha) return { erro: "Não achei agente da fábrica com essa chave." };
        return { ficha, ultimaRodada: ultima ?? null };
      },
    }),

    agentes_mudarEstagio: tool({
      description:
        "Muda o estágio de um agente da FÁBRICA: PAUSADO (para de rodar), ESTAGIO, EFETIVO (promovido) ou DESLIGADO. Faça direto quando o Wellington pedir e diga o que mudou.",
      inputSchema: z.object({ chave: z.string(), estagio: z.enum(["PAUSADO", "ESTAGIO", "EFETIVO", "DESLIGADO"]) }),
      execute: async ({ chave, estagio }) => {
        const b = barrado();
        if (b) return b;
        const { data, error } = await ctx.db
          .from("agentes")
          .update({ status_carreira: estagio, atualizado_em: new Date().toISOString() })
          .eq("chave", chave)
          .eq("configuravel", true)
          .select("nome")
          .maybeSingle();
        if (error) return { erro: error.message };
        if (!data) return { erro: "Só agentes da fábrica mudam de estágio por aqui." };
        return { agente: data.nome, estagio };
      },
    }),
  };
}
