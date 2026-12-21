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

const LIMITE_MIDIA = 16 * 1024 * 1024; // áudio do WhatsApp vai até 16 MB

/**
 * Baixa uma mídia recebida (áudio etc.). Dois passos da Cloud API:
 * GET /{media-id} devolve uma URL temporária (~5 min), que também exige o token.
 */
export async function baixarMidia(mediaId: string): Promise<{ dados: Buffer; mime: string }> {
  const token = process.env.WHATSAPP_ASSISTENTE_TOKEN;
  if (!token) throw new Error("WHATSAPP_ASSISTENTE_TOKEN não configurado.");
  const versao = process.env.WHATSAPP_GRAPH_VERSION || VERSAO_PADRAO;
  const auth = { Authorization: `Bearer ${token}` };

  const info = await fetch(`https://graph.facebook.com/${versao}/${encodeURIComponent(mediaId)}`, { headers: auth });
  if (!info.ok) throw new Error(`Meta (mídia) respondeu ${info.status}: ${(await info.text().catch(() => "")).slice(0, 300)}`);
  const { url, mime_type, file_size } = (await info.json()) as { url?: string; mime_type?: string; file_size?: number };
  if (!url) throw new Error("Meta não devolveu a URL da mídia.");
  if (file_size && file_size > LIMITE_MIDIA) throw new Error(`Mídia grande demais (${file_size} bytes).`);

  const arquivo = await fetch(url, { headers: auth });
  if (!arquivo.ok) throw new Error(`Download da mídia falhou: ${arquivo.status}`);
  const dados = Buffer.from(await arquivo.arrayBuffer());
  if (dados.length > LIMITE_MIDIA) throw new Error(`Mídia grande demais (${dados.length} bytes).`);
  return { dados, mime: mime_type || "audio/ogg" };
}

/** Sobe um arquivo para a Meta e manda como documento (PDF da nota). */
export async function enviarDocumento(para: string, arquivo: { dados: Buffer; mime: string; nome: string }, legenda?: string) {
  const token = process.env.WHATSAPP_ASSISTENTE_TOKEN;
  const id = process.env.WHATSAPP_ASSISTENTE_PHONE_NUMBER_ID;
  if (!token || !id) throw new Error("WhatsApp do assistente não configurado.");
  const versao = process.env.WHATSAPP_GRAPH_VERSION || VERSAO_PADRAO;

  const form = new FormData();
  form.append("messaging_product", "whatsapp");
  form.append("type", arquivo.mime);
  form.append("file", new Blob([new Uint8Array(arquivo.dados)], { type: arquivo.mime }), arquivo.nome);
  const up = await fetch(`https://graph.facebook.com/${versao}/${id}/media`, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}` },
    body: form,
  });
  if (!up.ok) throw new Error(`Meta (upload) respondeu ${up.status}: ${(await up.text().catch(() => "")).slice(0, 300)}`);
  const { id: mediaId } = (await up.json()) as { id?: string };
  if (!mediaId) throw new Error("Meta não devolveu o id do arquivo.");

  await postarMeta({
    to: para,
    type: "document",
    document: { id: mediaId, filename: arquivo.nome, ...(legenda ? { caption: legenda.slice(0, 1000) } : {}) },
  });
}

/** Modelo aprovado pela Meta (modelos.ts): sai mesmo fora da janela de 24 h. */
export async function enviarModelo(para: string, nome: string, variaveis: string[]) {
  await postarMeta({
    to: para,
    type: "template",
    template: {
      name: nome,
      language: { code: "pt_BR" },
      // A Meta recusa quebra de linha e variável vazia.
      components: [{ type: "body", parameters: variaveis.map((v) => ({ type: "text", text: v.replace(/\s+/g, " ").trim().slice(0, 300) || "—" })) }],
    },
  });
}

export async function enviarTexto(para: string, texto: string) {
  for (const parte of dividirTexto(texto)) {
    await postarMeta({ to: para, type: "text", text: { body: parte, preview_url: false } });
  }
}
