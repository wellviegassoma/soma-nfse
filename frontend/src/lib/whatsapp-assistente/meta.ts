import "server-only";
import crypto from "node:crypto";

// WhatsApp Cloud API (oficial, Meta). Tudo que é da Meta fica aqui, para
// trocar o número de teste pelo definitivo mexendo só nas variáveis:
//   WHATSAPP_ASSISTENTE_PHONE_NUMBER_ID  id do número (painel da Meta)
//   WHATSAPP_ASSISTENTE_TOKEN            token permanente (usuário do sistema)
//   WHATSAPP_ASSISTENTE_APP_SECRET       chave secreta do app (assina o webhook)
//   WHATSAPP_ASSISTENTE_VERIFY_TOKEN     texto qualquer, igual ao do painel
//   WHATSAPP_GRAPH_VERSION               opcional (padrão abaixo)

const VERSAO_PADRAO = "v23.0";
const LIMITE_TEXTO = 3800; // a Meta aceita 4096; folga para não cortar no meio

function urlMensagens() {
  const versao = process.env.WHATSAPP_GRAPH_VERSION || VERSAO_PADRAO;
  const id = process.env.WHATSAPP_ASSISTENTE_PHONE_NUMBER_ID;
  if (!id) throw new Error("WHATSAPP_ASSISTENTE_PHONE_NUMBER_ID não configurado.");
  return `https://graph.facebook.com/${versao}/${id}/messages`;
}

async function postarMeta(corpo: Record<string, unknown>) {
  const token = process.env.WHATSAPP_ASSISTENTE_TOKEN;
  if (!token) throw new Error("WHATSAPP_ASSISTENTE_TOKEN não configurado.");
  const r = await fetch(urlMensagens(), {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify({ messaging_product: "whatsapp", ...corpo }),
  });
  if (!r.ok) {
    const texto = await r.text().catch(() => "");
    throw new Error(`Meta respondeu ${r.status}: ${texto.slice(0, 500)}`);
  }
}

/** Assinatura X-Hub-Signature-256 = "sha256=" + HMAC(app secret, corpo bruto). Falha fechado. */
export function assinaturaValida(corpoBruto: string, cabecalho: string | null): boolean {
  const segredo = process.env.WHATSAPP_ASSISTENTE_APP_SECRET;
  if (!segredo || !cabecalho?.startsWith("sha256=")) return false;
  const esperado = Buffer.from(crypto.createHmac("sha256", segredo).update(corpoBruto, "utf8").digest("hex"));
  const recebido = Buffer.from(cabecalho.slice("sha256=".length));
  return esperado.length === recebido.length && crypto.timingSafeEqual(esperado, recebido);
}

export function verifyTokenValido(recebido: string | null): boolean {
  const esperado = process.env.WHATSAPP_ASSISTENTE_VERIFY_TOKEN;
  if (!esperado || !recebido) return false;
  const a = Buffer.from(recebido);
  const b = Buffer.from(esperado);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

/** Marca como lida e mostra "digitando…" enquanto o assistente pensa. Nunca derruba o fluxo. */
export async function marcarLidaDigitando(messageId: string) {
  try {
    await postarMeta({ status: "read", message_id: messageId, typing_indicator: { type: "text" } });
  } catch (e) {
    console.warn("[assistente-whatsapp] marcar lida:", e instanceof Error ? e.message : e);
  }
}

/** Quebra textos longos em blocos, preferindo quebra de parágrafo e depois de linha. */
export function dividirTexto(texto: string, limite = LIMITE_TEXTO): string[] {
  const partes: string[] = [];
  let resto = texto.trim();
  while (resto.length > limite) {
    let corte = resto.lastIndexOf("\n\n", limite);
    if (corte < limite / 2) corte = resto.lastIndexOf("\n", limite);
    if (corte < limite / 2) corte = resto.lastIndexOf(" ", limite);
    if (corte < limite / 2) corte = limite;
    partes.push(resto.slice(0, corte).trim());
    resto = resto.slice(corte).trim();
  }
  if (resto) partes.push(resto);
  return partes;
}

export async function enviarTexto(para: string, texto: string) {
  for (const parte of dividirTexto(texto)) {
    await postarMeta({ to: para, type: "text", text: { body: parte, preview_url: false } });
  }
}
