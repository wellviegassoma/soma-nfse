import { NextResponse, after } from "next/server";
import { assinaturaValida, verifyTokenValido } from "@/lib/whatsapp-assistente/meta";
import { type MensagemRecebida } from "@/lib/whatsapp-assistente/responder";
// Cada resposta fica registrada como execução do Alfred (docs/orquestrador.md).
import { responderComRegistro } from "@/lib/agentes/alfred";

// Webhook do Assistente da SOMA no WhatsApp (Cloud API oficial da Meta).
// Ver docs/assistente-whatsapp.md.
//
// GET  = verificação da Meta ao cadastrar o webhook (hub.challenge).
// POST = mensagens. Proteções:
//  1. assinatura X-Hub-Signature-256 com a chave secreta do app (falha fechado);
//  2. só responde número da lista WHATSAPP_ASSISTENTE_AUTORIZADOS com perfil
//     ativo e "empresas.ver" global (lib/whatsapp-assistente/responder.ts).
// Responde 200 na hora e processa no after(): a Meta reenvia se demorar.

export const maxDuration = 300;

export async function GET(request: Request) {
  const p = new URL(request.url).searchParams;
  if (p.get("hub.mode") === "subscribe" && verifyTokenValido(p.get("hub.verify_token"))) {
    return new Response(p.get("hub.challenge") ?? "", { status: 200, headers: { "Content-Type": "text/plain" } });
  }
  return new Response("forbidden", { status: 403 });
}

type MensagemMeta = {
  id?: string;
  from?: string;
  type?: string;
  text?: { body?: string };
  button?: { text?: string; payload?: string };
  audio?: { id?: string; mime_type?: string; voice?: boolean };
};
type StatusMeta = { status?: string; recipient_id?: string; errors?: { code?: number; title?: string; message?: string }[] };
type CorpoMeta = {
  object?: string;
  entry?: { changes?: { field?: string; value?: { messages?: MensagemMeta[]; statuses?: StatusMeta[] } }[] }[];
};

export async function POST(request: Request) {
  const bruto = await request.text();
  if (!assinaturaValida(bruto, request.headers.get("x-hub-signature-256"))) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }

  let corpo: CorpoMeta;
  try {
    corpo = JSON.parse(bruto) as CorpoMeta;
  } catch {
    return NextResponse.json({ ok: true, ignorado: "corpo inválido" });
  }
  if (corpo.object !== "whatsapp_business_account") return NextResponse.json({ ok: true, ignorado: "objeto" });

  // Status de entrega/leitura também chegam aqui (value.statuses): só as
  // falhas vão para o log, com o motivo que a Meta deu.
  const mensagens: MensagemRecebida[] = [];
  for (const entrada of corpo.entry ?? []) {
    for (const mudanca of entrada.changes ?? []) {
      if (mudanca.field !== "messages") continue;
      for (const s of mudanca.value?.statuses ?? []) {
        if (s.status === "failed") {
          const destino = (s.recipient_id ?? "").slice(0, 6) + "…";
          console.warn("[assistente-whatsapp] envio falhou para", destino, JSON.stringify(s.errors ?? []));
        }
      }
      for (const m of mudanca.value?.messages ?? []) {
        if (!m.id || !m.from || !m.type) continue;
        mensagens.push({
          wamid: m.id,
          de: m.from,
          // Toque no botão de um modelo ("Ver resumo") vale como texto escrito.
          tipo: m.type === "button" ? "text" : m.type,
          texto: m.text?.body ?? m.button?.text ?? null,
          audioId: m.type === "audio" ? (m.audio?.id ?? null) : null,
        });
      }
    }
  }
  if (!mensagens.length) return NextResponse.json({ ok: true, ignorado: "sem mensagem" });

  after(async () => {
    for (const m of mensagens) {
      try {
        const r = await responderComRegistro(m);
        console.log("[assistente-whatsapp]", r);
      } catch (e) {
        console.error("[assistente-whatsapp] falha:", e instanceof Error ? e.message : e);
      }
    }
  });
  return NextResponse.json({ ok: true });
}
