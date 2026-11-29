import { NextResponse } from "next/server";
import { put } from "@vercel/blob";
import { requireAtendimentoAccess, requireUser } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";

// Envia anexo (imagem, vídeo, documento) ou áudio gravado no inbox.
// Mesmo fluxo do texto (../route.ts): assume o chamado, grava a mensagem
// como ENVIANDO, sobe o arquivo pro Blob privado e pede pro
// whatsapp-connector mandar. Falha no conector → FALHOU, nunca some.
//
// Limite de 4 MB: é o teto do corpo de requisição de uma Function da
// Vercel (4,5 MB). Cobre foto, áudio de voz e a maioria dos PDFs; vídeo
// grande precisa de upload direto pro Blob (fica pra v2).
const LIMITE_BYTES = 4 * 1024 * 1024;

const ROTULO: Record<string, string> = {
  image: "[Imagem]",
  video: "[Vídeo]",
  audio: "[Áudio]",
  document: "[Documento]",
};

function tipoPorMime(mime: string) {
  if (mime.startsWith("image/") && mime !== "image/svg+xml") return "image";
  if (mime.startsWith("video/")) return "video";
  if (mime.startsWith("audio/")) return "audio";
  return "document";
}

function extensao(nome: string, mime: string) {
  if (nome.includes(".")) return nome.split(".").pop()!.toLowerCase().replace(/[^a-z0-9]/g, "").slice(0, 8) || "bin";
  const depoisDaBarra = mime.split("/")[1]?.split(";")[0] ?? "bin";
  return depoisDaBarra.replace(/[^a-z0-9]/g, "").slice(0, 8) || "bin";
}

export async function POST(request: Request) {
  await requireAtendimentoAccess();
  const user = await requireUser();

  const form = await request.formData().catch(() => null);
  const ticketId = form?.get("ticket_id");
  const arquivo = form?.get("arquivo");
  const legenda = String(form?.get("legenda") ?? "").trim();
  const gravado = form?.get("gravado") === "1";

  if (typeof ticketId !== "string" || !(arquivo instanceof File) || arquivo.size === 0) {
    return NextResponse.json({ error: "Informe ticket_id e o arquivo." }, { status: 400 });
  }
  if (arquivo.size > LIMITE_BYTES) {
    return NextResponse.json(
      { error: "Arquivo maior que 4 MB. Por enquanto o limite de envio pelo sistema é 4 MB." },
      { status: 413 },
    );
  }
  if (!process.env.BLOB_READ_WRITE_TOKEN) {
    return NextResponse.json({ error: "Armazenamento de arquivos (Blob) não configurado." }, { status: 500 });
  }

  const supabase = await createClient();
  const { data: ticket, error: erroTicket } = await supabase
    .from("atendimento_tickets")
    .select("id, status, atendente_id, contato:atendimento_contatos(telefone, jid)")
    .eq("id", ticketId)
    .single();
  if (erroTicket || !ticket) {
    return NextResponse.json({ error: "Chamado não encontrado." }, { status: 404 });
  }
  if (ticket.status === "FECHADO") {
    return NextResponse.json({ error: "Chamado está fechado." }, { status: 409 });
  }

  // Responder assume o chamado (mesma regra do envio de texto).
  const camposUpdate: { nao_lida: boolean; atendente_id?: string; status?: "ABERTO" } = { nao_lida: false };
  if (ticket.atendente_id !== user.id) {
    camposUpdate.atendente_id = user.id;
    camposUpdate.status = "ABERTO";
  }
  await supabase.from("atendimento_tickets").update(camposUpdate).eq("id", ticketId);

  const mime = arquivo.type || "application/octet-stream";
  const tipo = gravado ? "audio" : tipoPorMime(mime);
  const pathname = `atendimento/envios/${ticketId}/${crypto.randomUUID()}.${extensao(arquivo.name, mime)}`;

  let blob: { url: string; pathname: string };
  try {
    blob = await put(pathname, arquivo, {
      access: "private",
      addRandomSuffix: false,
      contentType: mime,
      token: process.env.BLOB_READ_WRITE_TOKEN,
    });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? `Falha ao guardar o arquivo: ${err.message}` : "Falha ao guardar o arquivo." },
      { status: 500 },
    );
  }

  // corpo = legenda, ou o mesmo rótulo que o conector usa pra mídia recebida
  // ("[Imagem]", "[Áudio]"...) — a prévia da lista e a bolha ficam iguais
  // pros dois lados.
  const { data: mensagem, error: erroInsert } = await supabase
    .from("atendimento_mensagens")
    .insert({
      ticket_id: ticketId,
      remetente_tipo: "ATENDENTE",
      atendente_id: user.id,
      corpo: legenda || (tipo === "document" ? arquivo.name || ROTULO.document : ROTULO[tipo]),
      midia_tipo: tipo,
      midia_url: blob.url,
      midia_pathname: blob.pathname,
      interno: false,
      status: "ENVIANDO",
    })
    .select("id")
    .single();
  if (erroInsert) {
    return NextResponse.json({ error: erroInsert.message }, { status: 500 });
  }

  const connectorUrl = process.env.WHATSAPP_CONNECTOR_URL;
  const connectorToken = process.env.WHATSAPP_CONNECTOR_INTERNAL_TOKEN;
  const contato = (ticket as unknown as { contato: { telefone: string; jid: string | null } | null }).contato;

  if (!connectorUrl || !connectorToken || !contato) {
    await supabase.from("atendimento_mensagens").update({ status: "FALHOU" }).eq("id", mensagem.id);
    return NextResponse.json(
      { error: "Conector do WhatsApp não configurado (WHATSAPP_CONNECTOR_URL)." },
      { status: 500 },
    );
  }

  try {
    // Assina a legenda como o texto (o áudio não tem legenda no WhatsApp).
    let legendaAssinada = legenda;
    if (legenda) {
      const { data: perfil } = await supabase.from("profiles").select("full_name").eq("id", user.id).single();
      if (perfil?.full_name) legendaAssinada = `*${perfil.full_name}:*\n${legenda}`;
    }

    const resposta = await fetch(`${connectorUrl}/enviar-midia`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Internal-Token": connectorToken },
      body: JSON.stringify({
        jid: contato.jid,
        telefone: contato.telefone,
        pathname: blob.pathname,
        tipo,
        legenda: legendaAssinada || null,
        nome_arquivo: arquivo.name || null,
        gravado,
      }),
    });
    const dados = await resposta.json().catch(() => ({}));
    if (!resposta.ok) throw new Error(dados.error || "Falha ao enviar o arquivo.");

    await supabase
      .from("atendimento_mensagens")
      .update({ status: "ENVIADA", whatsapp_message_id: dados.whatsapp_message_id ?? null })
      .eq("id", mensagem.id);
  } catch (err) {
    await supabase.from("atendimento_mensagens").update({ status: "FALHOU" }).eq("id", mensagem.id);
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Falha ao enviar o arquivo." },
      { status: 502 },
    );
  }

  return NextResponse.json({ ok: true, id: mensagem.id });
}
