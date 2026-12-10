import "server-only";
import { tool } from "ai";
import { z } from "zod";
import type { SupabaseClient } from "@supabase/supabase-js";
import { carregarDadosAnalise } from "@/lib/analise-regime-dados";
import { entradaPadrao } from "@/lib/analise-regime";
import { gerarPdfAnaliseRegime, nomeArquivoAnalisePdf } from "@/lib/analise-regime-pdf";
import { gerarExcelAnaliseRegime, nomeArquivoAnaliseRegime } from "@/lib/analise-regime-export";
import { carregarEsteira } from "@/lib/serena";
import { carregarEsteiraNewton } from "@/lib/newton";
import { nomeArquivoAnalista, relatorioNewton, relatorioSerena } from "@/lib/analista-export";
import { gerarPdfAnalista } from "@/lib/analista-export-pdf";
import { mesAnteriorBrasilia } from "@/lib/competencia";
import { createAdminClient } from "@/lib/supabase/admin";
import { criarTrabalho, descreverTrabalho, rotuloCompetencia, trabalhoAtivo, ultimosTrabalhosDoTelefone } from "./busca-notas";
import { enviarDocumento } from "./meta";
import { ehDono } from "./integra";

// Ações do sistema pelo WhatsApp — só para o número do dono
// (WHATSAPP_ASSISTENTE_DONO; pedido do Wellington em 10/12/2026: "para o meu
// número eu possa fazer tudo com ele que o sistema faz"). Fase 1:
//   • busca de notas (uma empresa ou todas), em segundo plano com status
//   • Análise da empresa em PDF — últimos 12 meses
//   • relatórios da Serena e do Newton em PDF
// Nada aqui custa por chamada (ADN é gratuito; PDFs são gerados aqui) nem
// sai do escritório. As pagas estão em ./integra.ts.

export type ContextoDono = {
  db: SupabaseClient;
  profileId: string;
  telefone: string;
  conversaId: string;
  site: string;
};

const XLSX = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";

async function auditar(ctx: ContextoDono, acao: string, detalhe: Record<string, unknown>) {
  try {
    await ctx.db.from("audit_logs").insert({
      user_id: ctx.profileId,
      action: "ASSISTENTE_WHATSAPP_ACAO",
      entity: "assistente_whatsapp",
      entity_id: ctx.conversaId,
      new_value: { acao, ...detalhe },
      user_agent: "whatsapp-cloud-api",
    });
  } catch {
    // auditoria nunca derruba a resposta
  }
}

export function ferramentasDono(ctx: ContextoDono) {
  const barrado = () => (ehDono(ctx.telefone) ? null : { erro: "Ação liberada só para o número do dono." });

  return {
    sistema_buscarNotas: tool({
      description:
        "Roda a BUSCA DE NOTAS no ADN (o mesmo 'Buscar agora' / 'Buscar todas agora' do Fechamento): traz para o sistema as notas emitidas e recebidas da competência. Sem companyId = todas as empresas ativas. Roda em segundo plano, em lotes de 20 empresas: o andamento e o resumo chegam aqui sozinhos, então responda só que começou. Se já houver uma busca igual rodando, NÃO duplica: devolve o andamento. Se a última busca de todas parou com erro, esta continua de onde parou (use também quando a pessoa pedir para continuar). Gratuito. Se a pessoa não disser a competência, use a do fechamento atual.",
      inputSchema: z.object({
        competencia: z.string().regex(/^\d{4}-\d{2}$/).describe("Competência no formato AAAA-MM (ex.: 2026-12)."),
        companyId: z.string().optional().describe("UUID de UMA empresa (de buscarEmpresa). Omitir para todas."),
      }),
      execute: async ({ competencia, companyId }) => {
        const b = barrado();
        if (b) return b;
        const admin = createAdminClient();
        const ativo = await trabalhoAtivo(admin, { origem: "ASSISTENTE", competencia, companyId: companyId ?? null });
        if (ativo) {
          return { jaEstavaRodando: true, naoDupliquei: true, andamento: descreverTrabalho(ativo) };
        }
        const r = await criarTrabalho(admin, {
          origem: "ASSISTENTE",
          competencia,
          companyId: companyId ?? null,
          telefone: ctx.telefone,
          conversaId: ctx.conversaId,
        });
        const ok = "trabalho" in r;
        await auditar(ctx, "buscar_notas", {
          competencia,
          companyId: companyId ?? "todas",
          iniciou: ok,
          ...(ok ? { trabalhoId: r.trabalho.id, retomou: r.retomado } : { erro: r.erro }),
        });
        if (!ok) return { erro: "Não consegui iniciar a busca agora. Tente de novo em instantes ou use o botão do Fechamento." };
        return {
          iniciada: true,
          competencia: rotuloCompetencia(competencia),
          escopo: companyId ? "uma empresa" : "todas as empresas ativas",
          ...(r.retomado
            ? { continuaDeOndeParou: true, empresasJaFeitas: r.trabalho.offset }
            : {}),
          observacao: companyId
            ? "O resultado chega aqui em alguns minutos."
            : "Vai chegar o andamento a cada 20 empresas e o resumo no fim (cerca de 3 minutos por lote; todas as empresas levam por volta de 45 minutos).",
        };
      },
    }),

    sistema_andamentoBusca: tool({
      description:
        "Mostra o ANDAMENTO das buscas de notas pedidas por aqui (a mais recente primeiro): estado (rodando, concluída, parou com erro), empresas processadas de quantas, notas lidas e novas, erros. Use quando perguntarem como está a busca.",
      inputSchema: z.object({}),
      execute: async () => {
        const b = barrado();
        if (b) return b;
        const lista = await ultimosTrabalhosDoTelefone(createAdminClient(), ctx.telefone);
        if (!lista.length) return { nenhumaBusca: true };
        return { buscas: lista.map(descreverTrabalho) };
      },
    }),

    sistema_analiseEmpresa: tool({
      description:
        "Gera a ANÁLISE DA EMPRESA (aba Análise) dos ÚLTIMOS 12 MESES em PDF e manda aqui: faturamento e folha mês a mês e o comparativo de regimes (Simples × Presumido × Presumido com equiparação). Parâmetros opcionais mudam a simulação como na tela. Gratuito.",
      inputSchema: z.object({
        companyId: z.string().describe("UUID da empresa (de buscarEmpresa)."),
        proLaboreMensal: z.number().optional().describe("Pró-labore mensal fixo para simular, em R$. Omitir = o informado mês a mês."),
        salariosMensal: z.number().optional().describe("Salários mensais fixos para simular, em R$. Omitir = o informado mês a mês."),
        crescimentoPct: z.number().optional().describe("Crescimento do faturamento em %, ex.: 10."),
        incluirExcel: z.boolean().optional().describe("true para mandar também o Excel da análise."),
      }),
      execute: async ({ companyId, proLaboreMensal, salariosMensal, crescimentoPct, incluirExcel }) => {
        const b = barrado();
        if (b) return b;
        const dados = await carregarDadosAnalise(ctx.db, companyId);
        if (!dados) return { erro: "Empresa não encontrada. Use buscarEmpresa e passe o id." };
        const entrada = {
          ...entradaPadrao(dados.empresa),
          periodo: "12m",
          ...(proLaboreMensal != null ? { proLaboreMensal } : {}),
          ...(salariosMensal != null ? { salariosMensal } : {}),
          ...(crescimentoPct != null ? { crescimentoPct } : {}),
        };
        const pdf = await gerarPdfAnaliseRegime(dados, entrada);
        await enviarDocumento(ctx.telefone, { dados: pdf, mime: "application/pdf", nome: nomeArquivoAnalisePdf(dados) }, `Análise 12 meses — ${dados.empresa.nome}`);
        if (incluirExcel) {
          const xlsx = await gerarExcelAnaliseRegime(dados, entrada);
          await enviarDocumento(ctx.telefone, { dados: xlsx, mime: XLSX, nome: nomeArquivoAnaliseRegime(dados) });
        }
        await auditar(ctx, "analise_empresa", { companyId, proLaboreMensal, salariosMensal, crescimentoPct, incluirExcel: Boolean(incluirExcel) });
        return { ok: true, pdfEnviadoNaConversa: true, observacao: "Diga só que o PDF foi enviado (e o Excel, se pedido). Não resuma números que você não consultou." };
      },
    }),

    sistema_relatorioAnalista: tool({
      description:
        "Gera o relatório da carteira da SERENA (Simples Nacional) ou do NEWTON (Lucro Presumido) em PDF — o mesmo do botão Exportar da tela — e manda aqui. Gratuito.",
      inputSchema: z.object({
        analista: z.enum(["serena", "newton"]),
        competencia: z.string().regex(/^\d{4}-\d{2}$/).optional().describe("AAAA-MM. Omitir = competência do fechamento atual."),
        situacao: z.enum(["todas", "acao", "ia", "concluida"]).optional().describe("Filtro: todas (padrão), acao = precisa de ação, ia = com a IA, concluida."),
      }),
      execute: async ({ analista, competencia, situacao }) => {
        const b = barrado();
        if (b) return b;
        const comp = competencia ?? mesAnteriorBrasilia();
        const filtro = { situacao: situacao ?? "todas", cidade: "" };
        const rel =
          analista === "serena"
            ? await relatorioSerena(ctx.db, comp, await carregarEsteira(ctx.db, comp), filtro)
            : await relatorioNewton(ctx.db, comp, await carregarEsteiraNewton(ctx.db, comp), filtro);
        const pdf = await gerarPdfAnalista(rel);
        await enviarDocumento(ctx.telefone, { dados: pdf, mime: "application/pdf", nome: nomeArquivoAnalista(rel, "pdf") }, `${rel.nomeIa} — ${rotuloCompetencia(comp)}`);
        await auditar(ctx, `relatorio_${analista}`, { competencia: comp, situacao: filtro.situacao });
        return { ok: true, pdfEnviadoNaConversa: true, empresasNoRelatorio: rel.linhas.length };
      },
    }),
  };
}
