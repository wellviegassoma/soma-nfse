import "server-only";
import { tool } from "ai";
import { z } from "zod";
import type { SupabaseClient } from "@supabase/supabase-js";
import { prefixoArquivoEmpresa } from "@/lib/nome-arquivo-empresa";
import { enviarDocumento } from "./meta";
import { mesmoTelefone } from "./telefone";

// Ações PAGAS do Assistente no WhatsApp: cada chamada ao Integra Contador /
// Consulta CND custa dinheiro na Serpro (docs/assistente-whatsapp.md).
//
// Só para o número do dono (WHATSAPP_ASSISTENTE_DONO — decidido com o
// Wellington em 09/12/2026: "somente o meu número"). Para qualquer outro
// número estas ferramentas nem são oferecidas ao modelo, e cada uma confere o
// número de novo antes de chamar a Serpro.
//
// Custo controlado em três camadas: o serviço integra-contador guarda o
// resultado por 24 h (repetir no mesmo dia não paga de novo); no máximo
// LIMITE_POR_MENSAGEM chamadas por mensagem (um pedido "de todas as
// empresas" não dispara centenas); e o modelo só chama quando pedirem.
// Tudo vai para audit_logs (ASSISTENTE_WHATSAPP_INTEGRA).
//
// Só leitura: nada aqui transmite declaração. A guia do DAS exige a
// competência já declarada.

const LIMITE_POR_MENSAGEM = 5;

export function ehDono(numero: string): boolean {
  const dono = process.env.WHATSAPP_ASSISTENTE_DONO;
  return Boolean(dono) && mesmoTelefone(numero, dono!);
}

export type ContextoIntegra = {
  db: SupabaseClient;
  profileId: string;
  telefone: string;
  chamadas: number;
};

type Empresa = { cnpj: string | null; codigo_cliente: string | null; trade_name: string | null; legal_name: string };

async function empresaComCnpj(db: SupabaseClient, companyId: string): Promise<Empresa | { erro: string }> {
  const { data } = await db.from("companies").select("cnpj, codigo_cliente, trade_name, legal_name").eq("id", companyId).maybeSingle();
  if (!data) return { erro: "Empresa não encontrada. Use buscarEmpresa e passe o id." };
  if (!data.cnpj) return { erro: "Essa empresa não tem CNPJ cadastrado: o Integra Contador só consulta CNPJ." };
  return data as Empresa;
}

async function chamarIntegra(caminho: string, timeoutMs: number): Promise<{ ok: true; corpo: Record<string, unknown> } | { ok: false; erro: string }> {
  const base = process.env.INTEGRA_CONTADOR_URL;
  if (!base) return { ok: false, erro: "Integra Contador não configurado." };
  let r: Response;
  try {
    r = await fetch(`${base}${caminho}`, {
      headers: { "X-Internal-Token": process.env.INTEGRA_CONTADOR_INTERNAL_TOKEN ?? "" },
      cache: "no-store",
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch {
    return { ok: false, erro: "O Integra Contador não respondeu a tempo. Tente de novo em instantes." };
  }
  const corpo = (await r.json().catch(() => null)) as Record<string, unknown> | null;
  if (!r.ok || !corpo) return { ok: false, erro: String((corpo?.detail as string | undefined) ?? `Integra Contador respondeu ${r.status}.`) };
  return { ok: true, corpo };
}

/** resposta.dados vem como texto JSON na maioria dos serviços do Integra Contador. */
function dadosDe(corpo: Record<string, unknown>): unknown {
  const dados = (corpo.resposta as { dados?: unknown } | undefined)?.dados;
  if (typeof dados !== "string") return dados ?? null;
  try {
    return JSON.parse(dados);
  } catch {
    return null;
  }
}

async function auditar(ctx: ContextoIntegra, acao: string, companyId: string, resultado: string) {
  try {
    await ctx.db.from("audit_logs").insert({
      user_id: ctx.profileId,
      action: "ASSISTENTE_WHATSAPP_INTEGRA",
      entity: "company",
      entity_id: companyId,
      new_value: { acao, resultado },
      user_agent: "whatsapp-cloud-api",
    });
  } catch {
    // auditoria nunca derruba a resposta
  }
}

/** Guarda comum: dono + limite por mensagem. Devolve o erro, ou null para seguir. */
function barrar(ctx: ContextoIntegra): string | null {
  if (!ehDono(ctx.telefone)) return "Consulta paga liberada só para o número do dono.";
  if (ctx.chamadas >= LIMITE_POR_MENSAGEM) {
    return `Limite de ${LIMITE_POR_MENSAGEM} consultas pagas por mensagem atingido. Peça as próximas em outra mensagem.`;
  }
  ctx.chamadas += 1;
  return null;
}

async function mandarPdf(ctx: ContextoIntegra, base64: string, nome: string, legenda: string) {
  await enviarDocumento(ctx.telefone, { dados: Buffer.from(base64, "base64"), mime: "application/pdf", nome }, legenda);
}

const AVISO_CUSTO = "Consulta PAGA no Integra Contador (a Serpro cobra por chamada; repetir em 24 h sai do cache, sem custo). Só chame quando a pessoa pedir isso explicitamente, uma empresa por vez.";

export function ferramentasIntegra(ctx: ContextoIntegra) {
  return {
    integra_situacaoFiscal: tool({
      description: `Gera o relatório de Situação Fiscal (SITFIS, e-CAC) da empresa e manda o PDF na conversa. ${AVISO_CUSTO}`,
      inputSchema: z.object({ companyId: z.string().describe("UUID da empresa (de buscarEmpresa).") }),
      execute: async ({ companyId }) => {
        const barrado = barrar(ctx);
        if (barrado) return { erro: barrado };
        const empresa = await empresaComCnpj(ctx.db, companyId);
        if ("erro" in empresa) return empresa;
        // O SITFIS pode levar até ~1 min na primeira consulta do dia.
        const r = await chamarIntegra(`/contribuintes/${empresa.cnpj}/situacao-fiscal`, 90_000);
        if (!r.ok) {
          await auditar(ctx, "situacao_fiscal", companyId, `erro: ${r.erro}`);
          return { erro: r.erro };
        }
        const pdf = (dadosDe(r.corpo) as { pdf?: string } | null)?.pdf;
        if (!pdf) return { erro: "A Serpro não devolveu o PDF do relatório." };
        await mandarPdf(ctx, pdf, `${prefixoArquivoEmpresa(empresa)} - Situação Fiscal.pdf`, `Situação Fiscal — ${empresa.trade_name || empresa.legal_name}`);
        await auditar(ctx, "situacao_fiscal", companyId, "pdf enviado");
        return { ok: true, pdfEnviadoNaConversa: true, observacao: "Diga só que o PDF foi enviado; você não leu o conteúdo do relatório." };
      },
    }),

    integra_certidao: tool({
      description: `Emite a Certidão de Débitos federal (CND ou positiva com efeito de negativa) da empresa e manda o PDF. Se a Receita não emitir, devolve o motivo. ${AVISO_CUSTO}`,
      inputSchema: z.object({ companyId: z.string().describe("UUID da empresa (de buscarEmpresa).") }),
      execute: async ({ companyId }) => {
        const barrado = barrar(ctx);
        if (barrado) return { erro: barrado };
        const empresa = await empresaComCnpj(ctx.db, companyId);
        if ("erro" in empresa) return empresa;
        const r = await chamarIntegra(`/contribuintes/${empresa.cnpj}/cnd?gerar_pdf=true`, 60_000);
        if (!r.ok) {
          await auditar(ctx, "certidao", companyId, `erro: ${r.erro}`);
          return { erro: r.erro };
        }
        const resposta = r.corpo.resposta as { Certidao?: { DocumentoPdf?: string }; Mensagem?: string } | undefined;
        const pdf = resposta?.Certidao?.DocumentoPdf;
        if (!pdf) {
          const motivo = resposta?.Mensagem ?? "A Receita não emitiu a certidão.";
          await auditar(ctx, "certidao", companyId, `não emitida: ${motivo}`);
          return { emitida: false, motivo };
        }
        await mandarPdf(ctx, pdf, `${prefixoArquivoEmpresa(empresa)} - Certidão federal.pdf`, `Certidão federal — ${empresa.trade_name || empresa.legal_name}`);
        await auditar(ctx, "certidao", companyId, "pdf enviado");
        return { emitida: true, pdfEnviadoNaConversa: true };
      },
    }),

    integra_pgdas: tool({
      description: `Consulta o PGDAS-D de uma competência: a última declaração transmitida (por aqui, por outro sistema ou pelo PGDAS-D Web). Manda na conversa o PDF da declaração e o do recibo (e a notificação/DARF de MAED, se houver) e devolve o número da declaração. Só consulta: não declara nem retifica nada. Se não houver declaração, diga que a competência não foi declarada. ${AVISO_CUSTO}`,
      inputSchema: z.object({
        companyId: z.string().describe("UUID da empresa (de buscarEmpresa)."),
        competencia: z.string().regex(/^\d{6}$/).describe("Período de apuração no formato AAAAMM (ex.: 202611)."),
      }),
      execute: async ({ companyId, competencia }) => {
        const barrado = barrar(ctx);
        if (barrado) return { erro: barrado };
        const empresa = await empresaComCnpj(ctx.db, companyId);
        if ("erro" in empresa) return empresa;
        const r = await chamarIntegra(`/contribuintes/${empresa.cnpj}/simples/pgdas-d/recibo/${competencia}`, 60_000);
        if (!r.ok) {
          await auditar(ctx, `pgdas ${competencia}`, companyId, `erro: ${r.erro}`);
          return { erro: r.erro };
        }
        const dados = dadosDe(r.corpo);
        type Arquivo = { nomeArquivo?: string; pdf?: string };
        const d = (Array.isArray(dados) ? dados[0] : dados) as {
          numeroDeclaracao?: string;
          recibo?: Arquivo;
          declaracao?: Arquivo;
          maed?: { pdfNotificacao?: string; pdfDarf?: string };
        } | null;
        const mesAno = `${competencia.slice(4)}-${competencia.slice(0, 4)}`;
        if (!d?.numeroDeclaracao) {
          await auditar(ctx, `pgdas ${competencia}`, companyId, "sem declaração");
          return { declarada: false, competencia: mesAno, observacao: "Nenhuma declaração transmitida encontrada para essa competência." };
        }
        const nome = empresa.trade_name || empresa.legal_name;
        const prefixo = prefixoArquivoEmpresa(empresa);
        const enviados: string[] = [];
        if (d.declaracao?.pdf) {
          await mandarPdf(ctx, d.declaracao.pdf, `${prefixo} - Declaração PGDAS-D ${mesAno}.pdf`, `Declaração PGDAS-D ${mesAno} — ${nome}`);
          enviados.push("declaração");
        }
        if (d.recibo?.pdf) {
          await mandarPdf(ctx, d.recibo.pdf, `${prefixo} - Recibo PGDAS-D ${mesAno}.pdf`, `Recibo PGDAS-D ${mesAno} — ${nome}`);
          enviados.push("recibo");
        }
        if (d.maed?.pdfNotificacao) {
          await mandarPdf(ctx, d.maed.pdfNotificacao, `${prefixo} - Notificação MAED ${mesAno}.pdf`, `Notificação MAED ${mesAno} — ${nome}`);
          enviados.push("notificação MAED");
        }
        if (d.maed?.pdfDarf) {
          await mandarPdf(ctx, d.maed.pdfDarf, `${prefixo} - DARF MAED ${mesAno}.pdf`, `DARF da multa MAED ${mesAno} — ${nome}`);
          enviados.push("DARF MAED");
        }
        await auditar(ctx, `pgdas ${competencia}`, companyId, `declaração ${d.numeroDeclaracao}; enviados: ${enviados.join(", ") || "nenhum pdf"}`);
        return {
          declarada: true,
          numeroDeclaracao: d.numeroDeclaracao,
          pdfsEnviadosNaConversa: enviados,
          teveMaed: Boolean(d.maed?.pdfNotificacao || d.maed?.pdfDarf),
          observacao: "Diga o número da declaração e quais PDFs foram enviados; você não leu o conteúdo dos PDFs.",
        };
      },
    }),

    integra_guiaDas: tool({
      description: `Gera a guia do DAS (Simples Nacional) de uma competência JÁ DECLARADA no PGDAS-D e manda o PDF na conversa. Não declara nada. ${AVISO_CUSTO}`,
      inputSchema: z.object({
        companyId: z.string().describe("UUID da empresa (de buscarEmpresa)."),
        competencia: z.string().regex(/^\d{6}$/).describe("Período de apuração no formato AAAAMM (ex.: 202611)."),
      }),
      execute: async ({ companyId, competencia }) => {
        const barrado = barrar(ctx);
        if (barrado) return { erro: barrado };
        const empresa = await empresaComCnpj(ctx.db, companyId);
        if ("erro" in empresa) return empresa;
        const r = await chamarIntegra(`/contribuintes/${empresa.cnpj}/simples/pgdas-d/das/${competencia}`, 60_000);
        if (!r.ok) {
          await auditar(ctx, `guia_das ${competencia}`, companyId, `erro: ${r.erro}`);
          return { erro: r.erro };
        }
        const dados = dadosDe(r.corpo);
        const das = (Array.isArray(dados) ? dados[0] : dados) as { pdf?: string } | null;
        if (!das?.pdf) return { erro: "A Serpro não devolveu o PDF da guia: confira se essa competência já foi declarada." };
        const mesAno = `${competencia.slice(4)}-${competencia.slice(0, 4)}`;
        await mandarPdf(ctx, das.pdf, `${prefixoArquivoEmpresa(empresa)} - DAS ${mesAno}.pdf`, `DAS ${mesAno} — ${empresa.trade_name || empresa.legal_name}`);
        await auditar(ctx, `guia_das ${competencia}`, companyId, "pdf enviado");
        return { ok: true, pdfEnviadoNaConversa: true };
      },
    }),
  };
}
