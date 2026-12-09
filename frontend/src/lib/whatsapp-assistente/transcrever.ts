import "server-only";

// Transcrição dos áudios do WhatsApp. O Claude não recebe áudio, então o
// áudio vira texto num serviço de transcrição antes de ir para o assistente.
// Qualquer serviço com a rota padrão /audio/transcriptions (formato OpenAI)
// serve, escolhido por variável:
//   WHATSAPP_TRANSCRICAO_API_KEY   chave do serviço (sem ela, áudio fica desligado)
//   WHATSAPP_TRANSCRICAO_URL       padrão: Groq (Whisper large v3 turbo)
//   WHATSAPP_TRANSCRICAO_MODELO    padrão: whisper-large-v3-turbo
// Para OpenAI: URL https://api.openai.com/v1/audio/transcriptions,
// modelo gpt-4o-mini-transcribe.

const URL_PADRAO = "https://api.groq.com/openai/v1/audio/transcriptions";
const MODELO_PADRAO = "whisper-large-v3-turbo";

// Vocabulário do escritório: ajuda o reconhecimento a acertar termos e siglas.
const CONTEXTO =
  "Conversa de contabilidade da SOMA, em Petrópolis: nota fiscal, NFS-e, tomador, CNPJ, CPF, Simples Nacional, Lucro Presumido, DAS, ISS, Serena, Newton, competência.";

export function transcricaoAtiva() {
  return Boolean(process.env.WHATSAPP_TRANSCRICAO_API_KEY);
}

function extensao(mime: string) {
  if (mime.includes("ogg")) return "ogg";
  if (mime.includes("mpeg") || mime.includes("mp3")) return "mp3";
  if (mime.includes("mp4") || mime.includes("m4a") || mime.includes("aac")) return "m4a";
  if (mime.includes("amr")) return "amr";
  if (mime.includes("wav")) return "wav";
  return "ogg";
}

export async function transcreverAudio(dados: Buffer, mime: string): Promise<string> {
  const chave = process.env.WHATSAPP_TRANSCRICAO_API_KEY;
  if (!chave) throw new Error("WHATSAPP_TRANSCRICAO_API_KEY não configurada.");
  // O mime da Meta vem como "audio/ogg; codecs=opus": o serviço só quer o tipo.
  const tipo = mime.split(";")[0].trim() || "audio/ogg";

  const form = new FormData();
  form.append("file", new Blob([new Uint8Array(dados)], { type: tipo }), `audio.${extensao(tipo)}`);
  form.append("model", process.env.WHATSAPP_TRANSCRICAO_MODELO || MODELO_PADRAO);
  form.append("language", "pt");
  form.append("prompt", CONTEXTO);
  form.append("response_format", "json");

  const r = await fetch(process.env.WHATSAPP_TRANSCRICAO_URL || URL_PADRAO, {
    method: "POST",
    headers: { Authorization: `Bearer ${chave}` },
    body: form,
  });
  if (!r.ok) throw new Error(`Transcrição respondeu ${r.status}: ${(await r.text().catch(() => "")).slice(0, 300)}`);
  const { text } = (await r.json()) as { text?: string };
  return (text ?? "").trim();
}
