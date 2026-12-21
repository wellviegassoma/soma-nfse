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
  return Boolean(process.env.WHATSAPP_TRANSCRICAO_GEMINI_KEY || process.env.WHATSAPP_TRANSCRICAO_API_KEY);
}

// ---------------------------------------------------------------- Gemini
// Opção escolhida em 21/12/2026 (conta Google do Wellington, plano gratuito):
//   WHATSAPP_TRANSCRICAO_GEMINI_KEY     chave do Google AI Studio (tem prioridade)
//   WHATSAPP_TRANSCRICAO_GEMINI_MODELO  opcional; padrão abaixo. Se o modelo
//                                       sair de linha, usa o "flash" mais novo
//                                       que a conta tiver.

const GEMINI_API = "https://generativelanguage.googleapis.com/v1beta";
const GEMINI_MODELO_PADRAO = "gemini-2.5-flash";
let geminiModeloDescoberto: string | null = null;

async function modeloFlashDisponivel(chave: string): Promise<string | null> {
  const r = await fetch(`${GEMINI_API}/models?pageSize=200`, { headers: { "x-goog-api-key": chave } });
  if (!r.ok) return null;
  const { models } = (await r.json()) as { models?: { name: string; supportedGenerationMethods?: string[] }[] };
  const flash = (models ?? [])
    .filter((m) => /flash/i.test(m.name) && !/lite|image|tts|live|thinking|exp|preview/i.test(m.name))
    .filter((m) => m.supportedGenerationMethods?.includes("generateContent"))
    .map((m) => m.name.replace(/^models\//, ""))
    .sort()
    .reverse();
  return flash[0] ?? null;
}

async function chamarGemini(chave: string, modelo: string, dados: Buffer, tipo: string) {
  return fetch(`${GEMINI_API}/models/${encodeURIComponent(modelo)}:generateContent`, {
    method: "POST",
    headers: { "x-goog-api-key": chave, "Content-Type": "application/json" },
    body: JSON.stringify({
      contents: [
        {
          role: "user",
          parts: [
            { inline_data: { mime_type: tipo, data: dados.toString("base64") } },
            {
              text: `Transcreva fielmente este áudio, em português do Brasil. Responda SÓ com o texto falado, sem comentários, títulos ou aspas. Se não houver fala, responda vazio. Contexto do vocabulário: ${CONTEXTO}`,
            },
          ],
        },
      ],
      generationConfig: { temperature: 0 },
    }),
  });
}

async function transcreverComGemini(chave: string, dados: Buffer, tipo: string): Promise<string> {
  let modelo = process.env.WHATSAPP_TRANSCRICAO_GEMINI_MODELO || geminiModeloDescoberto || GEMINI_MODELO_PADRAO;
  let r = await chamarGemini(chave, modelo, dados, tipo);
  if (r.status === 404) {
    // Modelo saiu de linha: descobre o flash mais novo da conta e guarda.
    const outro = await modeloFlashDisponivel(chave);
    if (outro && outro !== modelo) {
      modelo = outro;
      geminiModeloDescoberto = outro;
      r = await chamarGemini(chave, modelo, dados, tipo);
    }
  }
  if (!r.ok) throw new Error(`Gemini (${modelo}) respondeu ${r.status}: ${(await r.text().catch(() => "")).slice(0, 300)}`);
  const j = (await r.json()) as { candidates?: { content?: { parts?: { text?: string }[] } }[] };
  return (j.candidates?.[0]?.content?.parts ?? [])
    .map((p) => p.text ?? "")
    .join("")
    .trim();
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
  // O mime da Meta vem como "audio/ogg; codecs=opus": o serviço só quer o tipo.
  const tipo = mime.split(";")[0].trim() || "audio/ogg";
  const gemini = process.env.WHATSAPP_TRANSCRICAO_GEMINI_KEY;
  if (gemini) return transcreverComGemini(gemini, dados, tipo);

  const chave = process.env.WHATSAPP_TRANSCRICAO_API_KEY;
  if (!chave) throw new Error("Nenhuma chave de transcrição configurada (WHATSAPP_TRANSCRICAO_GEMINI_KEY ou WHATSAPP_TRANSCRICAO_API_KEY).");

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
