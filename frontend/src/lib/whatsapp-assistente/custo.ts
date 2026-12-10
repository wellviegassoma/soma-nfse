import type { LanguageModelUsage } from "ai";

// Custo de cada resposta do Assistente no WhatsApp, para trocar a estimativa
// (R$ 0,20 a 0,50 por pedido, dada ao Wellington em 10/12/2026) por números
// medidos. Fica em chat_ia_mensagens.tool_calls.custo e em audit_logs.
//
// US$ por milhão de tokens (tabela Anthropic 11/2026, a mesma de
// lib/pedido-nota/extrair-core.ts). Cache: escrita de 5 min = 1,25× a
// entrada, leitura = 0,1×.
const PRECOS: Record<string, { entrada: number; saida: number; cacheLeitura: number; cacheEscrita: number }> = {
  "claude-opus-5-5": { entrada: 4, saida: 20, cacheLeitura: 0.2, cacheEscrita: 5 },
  "claude-sonnet-5-5": { entrada: 2, saida: 10, cacheLeitura: 0.1, cacheEscrita: 2.5 },
  "claude-haiku-5-5": { entrada: 0.1, saida: 0.5, cacheLeitura: 0.01, cacheEscrita: 0.125 },
};

export type CustoResposta = {
  modelo: string;
  entrada: number;
  cacheLeitura: number;
  cacheEscrita: number;
  saida: number;
  usd: number | null;
};

export function custoDaResposta(modelo: string, u: LanguageModelUsage | undefined): CustoResposta {
  const cacheLeitura = u?.inputTokenDetails?.cacheReadTokens ?? 0;
  const cacheEscrita = u?.inputTokenDetails?.cacheWriteTokens ?? 0;
  const entrada = u?.inputTokenDetails?.noCacheTokens ?? Math.max(0, (u?.inputTokens ?? 0) - cacheLeitura - cacheEscrita);
  const saida = u?.outputTokens ?? 0;
  const p = PRECOS[modelo];
  const usd = p ? (entrada * p.entrada + cacheLeitura * p.cacheLeitura + cacheEscrita * p.cacheEscrita + saida * p.saida) / 1e6 : null;
  return { modelo, entrada, cacheLeitura, cacheEscrita, saida, usd: usd == null ? null : Math.round(usd * 1e6) / 1e6 };
}
