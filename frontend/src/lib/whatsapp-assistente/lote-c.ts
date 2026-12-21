import "server-only";
import { randomUUID } from "node:crypto";
import { tool } from "ai";
import { z } from "zod";
import { criarAcao, executarAcao } from "@/lib/agentes/acoes";
import { proporAcao } from "@/lib/agentes/confirmar";
import { ANALISTA, marcarEntregueCore, previaAprovacao, previaMensagensCore, revisarFechamentoCore } from "@/lib/fechamento-acoes";
import { rotuloCompetencia } from "@/lib/tarefas-comum";
import { ehDono } from "./integra";
import { nivel1 } from "./tarefas";
import { enviarDocumento } from "./meta";
import type { ContextoFabrica } from "./fabrica";
import { get } from "@vercel/blob";

// Lote C pelo WhatsApp (docs/alfred-acoes.md, 21/12/2026): esteira da Serena
// (Simples) e do Newton (Presumido), sempre os dois (paridade).
//   nível 1 (direto): rodar revisão com IA, marcar entregue (com desfaz)
//   nível 2 ("confirmar"): aprovar cálculo, gerar DAS/DARF (pago na Serpro)
//   nível 3 ("confirmar", liberado ao dono em 20/12): mensagens aos clientes
// Só o número do dono.

const regime = z.enum(["SIMPLES", "PRESUMIDO"]).describe("SIMPLES = Serena; PRESUMIDO = Newton.");
const competencia = z.string().regex(/^\d{4}-\d{2}$/).describe("AAAA-MM");

export function ferramentasLoteC(ctx: ContextoFabrica) {
  const barrado = () => (ehDono(ctx.telefone) ? null : { erro: "Essas ações pelo WhatsApp estão liberadas só para o número do dono." });
  const propor = async (tipo: string, nivel: 2 | 3, descricao: string, payload: Record<string, unknown>, resumo: string) => {
    const acao = await proporAcao(ctx.db, { tipo, nivel, descricao, payload, pedidoPor: ctx.profileId, entidadeId: randomUUID() });
    ctx.propostas.push({ acaoId: acao.id, resumo });
    return { proposta: true, aguardando: "confirmar", validadeMin: 30 };
  };

  return {
    fechamento_revisar: tool({
      description:
        "Roda a revisão com IA da Serena (SIMPLES) ou do Newton (PRESUMIDO) para até 10 empresas na competência (antes confere Petrópolis com a Prefeitura). Custa centavos de IA. Faça direto e conte quantas ela recomendou aprovar e quantas escalou (com a pergunta).",
      inputSchema: z.object({ regime, competencia, companyIds: z.array(z.string().uuid()).min(1).max(10) }),
      execute: async ({ regime, competencia, companyIds }) => {
        const b = barrado();
        if (b) return b;
        const acao = await criarAcao(ctx.db, {
          agente: "alfred",
          tipo: "FECHAMENTO_REVISAR",
          nivel: 1,
          descricao: `Revisão do ${ANALISTA[regime]} (${companyIds.length} empresa(s), ${competencia})`,
          entidade: "fechamento",
          canal: "WHATSAPP",
          pedidoPor: ctx.profileId,
        });
        const r = await executarAcao<Record<string, unknown>>(ctx.db, acao, { por: ctx.profileId, via: "WHATSAPP_PALAVRA" }, async () => {
          const res = await revisarFechamentoCore(ctx.db, ctx.profileId, regime, competencia, companyIds);
          return "error" in res
            ? { saida: { erro: res.error }, registro: { executou: false, erro: res.error } }
            : { saida: res, registro: { executou: true, resultado: { aprovadas: res.aprovadas, escaladas: res.escaladas, custoUsd: res.custoUsd } } };
        });
        return r.estado === "EXECUTADA" || r.estado === "FALHOU" ? r.saida : { erro: "Não consegui registrar a revisão." };
      },
    }),

    fechamento_marcarEntregue: tool({
      description: "Marca empresas como ENTREGUES no eContador na esteira da Serena ou do Newton (depois de subir as guias). Faça direto; dá para desfazer.",
      inputSchema: z.object({ regime, competencia, companyIds: z.array(z.string().uuid()).min(1).max(100) }),
      execute: async ({ regime, competencia, companyIds }) => {
        const b = barrado();
        if (b) return b;
        return nivel1(ctx, { tipo: "FECHAMENTO_ENTREGUE", descricao: `${ANALISTA[regime]}: ${companyIds.length} entregue(s) no eContador`, entidade: "fechamento" }, async () => {
          const r = await marcarEntregueCore(ctx.db, ctx.profileId, regime, competencia, companyIds);
          if ("error" in r) return r;
          return { saida: { entregues: companyIds.length }, desfazer: { regime, competencia, antes: r.antes, guiasIss: r.guiasIss } };
        });
      },
    }),

    fechamento_aprovar: tool({
      description:
        "Propõe APROVAR o cálculo de empresas que estão em Revisar e que a Serena/o Newton recomendou aprovar (com os números de agora). Mostra quem entra e quem fica de fora (e por quê); só aprova depois do \"confirmar\". O resumo vai sozinho: comente em uma linha.",
      inputSchema: z.object({ regime, competencia, companyIds: z.array(z.string().uuid()).min(1).max(100) }),
      execute: async ({ regime, competencia, companyIds }) => {
        const b = barrado();
        if (b) return b;
        const p = await previaAprovacao(ctx.db, regime, competencia, companyIds);
        if (!p.aprovaveis.length) return { nadaParaAprovar: true, fora: p.fora };
        const brl = (v: number) => v.toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
        const resumo = [
          `🧾 *Aprovar no ${ANALISTA[regime]} — ${rotuloCompetencia(competencia)}*`,
          ...p.aprovaveis.slice(0, 20).map((a) => `• ${a.nome}: ${brl(a.valor)}`),
          ...(p.aprovaveis.length > 20 ? [`• … e mais ${p.aprovaveis.length - 20}`] : []),
          ...(p.fora.length ? ["", `Ficam de fora (${p.fora.length}):`, ...p.fora.slice(0, 10).map((f) => `• ${f.nome}: ${f.motivo}`)] : []),
          "",
          `Responda *confirmar* para aprovar ${p.aprovaveis.length} empresa(s) (vale por 30 min).`,
        ].join("\n");
        return propor(
          "FECHAMENTO_APROVAR",
          2,
          `${ANALISTA[regime]}: aprovar ${p.aprovaveis.length} empresa(s) de ${competencia}`,
          {
            regime,
            competencia,
            itens: p.aprovaveis.map((a) => ({ companyId: a.companyId, assinatura: a.assinatura })),
            nomes: p.aprovaveis.map((a) => [a.companyId, a.nome]),
            quem: "Wellington (WhatsApp)",
          },
          resumo,
        );
      },
    }),

    fechamento_gerarGuia: tool({
      description:
        "Gera a guia de UMA empresa: DAS (SIMPLES, Serena) ou DARF da DCTFWeb (PRESUMIDO, Newton), salva na esteira e manda o PDF aqui. Se a guia já foi gerada, manda na hora (sem custo). Se não, a consulta é PAGA na Serpro: só monta a proposta e gera depois do \"confirmar\".",
      inputSchema: z.object({ regime, competencia, companyId: z.string().uuid(), empresa: z.string().optional().describe("Nome para a legenda.") }),
      execute: async ({ regime, competencia, companyId, empresa }) => {
        const b = barrado();
        if (b) return b;
        const tabela = regime === "SIMPLES" ? "serena_fechamentos" : "newton_fechamentos";
        const coluna = regime === "SIMPLES" ? "das_blob_pathname" : "darf_blob_pathname";
        const { data: ja } = await ctx.db.from(tabela).select(coluna).eq("company_id", companyId).eq("competencia", competencia).maybeSingle();
        const salvo = (ja as Record<string, string | null> | null)?.[coluna];
        const nomeGuia = regime === "SIMPLES" ? "DAS" : "DARF";
        if (salvo) {
          const blob = await get(salvo, { access: "private" });
          if (blob && blob.statusCode === 200) {
            const pdf = Buffer.from(await new Response(blob.stream).arrayBuffer());
            await enviarDocumento(ctx.telefone, { dados: pdf, mime: "application/pdf", nome: `${nomeGuia}-${competencia}.pdf` }, `${nomeGuia} ${empresa ?? ""} — ${competencia}`);
            return { jaExistia: true, enviado: true };
          }
        }
        const resumo = [
          `💳 *Gerar ${nomeGuia} — ${empresa ?? "empresa"} — ${rotuloCompetencia(competencia)}*`,
          `A consulta é *paga* na Serpro. A guia fica salva na esteira do ${ANALISTA[regime]} e o PDF vem aqui.`,
          "",
          "Responda *confirmar* para gerar (vale por 30 min).",
        ].join("\n");
        return propor("FECHAMENTO_GUIA", 2, `Gerar ${nomeGuia} ${competencia}`, { regime, competencia, companyId, empresa: empresa ?? null, telefone: ctx.telefone }, resumo);
      },
    }),

    fechamento_mensagensClientes: tool({
      description:
        "Prepara as mensagens aos GRUPOS DOS CLIENTES no WhatsApp (Digisac): GUIA (a guia está no eContador) ou COBRANCA (pagamento não identificado), com os textos padrão da Serena/do Newton e os valores de agora. Nível 3 (irreversível, sai para o cliente): o texto exato vai no resumo e só envia depois do \"confirmar\". Não escreva textos novos: use estes.",
      inputSchema: z.object({ regime, competencia, tipo: z.enum(["GUIA", "COBRANCA"]), companyIds: z.array(z.string().uuid()).min(1).max(50) }),
      execute: async ({ regime, competencia, tipo, companyIds }) => {
        const b = barrado();
        if (b) return b;
        const msgs = await previaMensagensCore(ctx.db, regime, competencia, tipo, companyIds);
        const semGrupo = msgs.filter((m) => !m.grupo);
        const comGrupo = msgs.filter((m) => m.grupo);
        if (!comGrupo.length) return { erro: "Nenhuma dessas empresas tem grupo do Digisac vinculado (ou não está na carteira).", semGrupo: semGrupo.map((m) => m.empresa) };
        const resumo = [
          `⚠️ *Mensagem a CLIENTE — ${tipo === "GUIA" ? "guia disponível" : "cobrança"} — ${rotuloCompetencia(competencia)}*`,
          `Vai para o grupo de ${comGrupo.length} cliente(s) no WhatsApp. *Não tem volta* depois de enviada.`,
          "",
          ...comGrupo.slice(0, 5).map((m) => `• *${m.empresa}* (${m.grupo}):\n_${m.texto}_`),
          ...(comGrupo.length > 5 ? [`• … e mais ${comGrupo.length - 5}, no mesmo modelo.`] : []),
          ...(semGrupo.length ? ["", `Sem grupo do Digisac (não vão): ${semGrupo.map((m) => m.empresa).join(", ")}`] : []),
          "",
          "Responda *confirmar* para enviar (vale por 30 min).",
        ].join("\n");
        return propor(
          "FECHAMENTO_MENSAGENS",
          3,
          `${ANALISTA[regime]}: mensagem ${tipo} a ${comGrupo.length} cliente(s) (${competencia})`,
          { regime, competencia, tipo, mensagens: comGrupo.map((m) => ({ companyId: m.companyId, texto: m.texto })) },
          resumo,
        );
      },
    }),
  };
}
