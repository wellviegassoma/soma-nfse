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
//   WHATSAPP_TRANSCRICAO_GEMINI_MODELO  opcional: força um modelo.
// Sem modelo fixo, tenta os modelos da conta que aceitam áudio, do "flash"
// estável ao "lite", e guarda o primeiro que responder. Modelo fora de linha
// (404) ou sem cota no plano (429) passa para o próximo — 21/12/2026: o
// gemini-2.5-flash saiu de linha e o flash mais novo não tinha cota grátis.

const GEMINI_API = "https://generativelanguage.googleapis.com/v1beta";
// Apelidos que o Google mantém apontando para o modelo atual (21/12/2026: o
// gemini-2.5-flash saiu de linha para contas novas; o próprio erro indicou o
// gemini-3.5-flash-lite). Tenta nesta ordem; depois, os modelos da conta.
// 21/12 (2º áudio): flash-latest sobrecarregado (503) fez a transcrição levar
// ~80 s; o lite vem primeiro (mais leve, indicado pelo Google) e cada
// tentativa tem teto de tempo.
const GEMINI_PREFERIDOS = ["gemini-3.5-flash-lite", "gemini-flash-lite-latest", "gemini-flash-latest"];
const TEMPO_MAX_TENTATIVA_MS = 20_000;

/** Último áudio transcrito: modelo e tempo (vai para o registro do Alfred). */
export const ultimaTranscricao: { modelo: string | null; ms: number | null } = { modelo: null, ms: null };
const MAX_TENTATIVAS = 8;
let geminiModeloQueFunciona: string | null = null;

/** Modelos da conta para tentar, na ordem de preferência. */
async function modelosCandidatos(chave: string): Promise<string[]> {
  const r = await fetch(`${GEMINI_API}/models?pageSize=200`, { headers: { "x-goog-api-key": chave } });
  if (!r.ok) return [];
  const { models } = (await r.json()) as { models?: { name: string; supportedGenerationMethods?: string[] }[] };
  const nota = (n: string) =>
    (/flash/i.test(n) ? 0 : 10) + (/lite/i.test(n) ? 1 : 0) + (/preview|exp/i.test(n) ? 2 : 0) + (/omni|pro/i.test(n) ? 3 : 0);
  return (models ?? [])
    .filter((m) => m.supportedGenerationMethods?.includes("generateContent"))
    .map((m) => m.name.replace(/^models\//, ""))
    .filter((n) => /gemini/i.test(n) && !/image|tts|live|embedding|thinking|audio-dialog|native-audio|robotics|computer/i.test(n))
    .sort((x, y) => nota(x) - nota(y) || y.localeCompare(x));
}

async function chamarGemini(chave: string, modelo: string, dados: Buffer, tipo: string) {
  return fetch(`${GEMINI_API}/models/${encodeURIComponent(modelo)}:generateContent`, {
    method: "POST",
    signal: AbortSignal.timeout(TEMPO_MAX_TENTATIVA_MS),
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
  const fixo = process.env.WHATSAPP_TRANSCRICAO_GEMINI_MODELO;
  let fila: string[] = fixo ? [fixo] : [...new Set([...(geminiModeloQueFunciona ? [geminiModeloQueFunciona] : []), ...GEMINI_PREFERIDOS])];
  let listou = Boolean(fixo);
  const falhas: string[] = [];
  const inicio = Date.now();
  // Tempo esgotado vira uma resposta 504 para seguir a fila.
  const chamar = (m: string) =>
    chamarGemini(chave, m, dados, tipo).catch((e: unknown) => new Response(e instanceof Error ? e.message : String(e), { status: 504 }));
  for (let i = 0; i < MAX_TENTATIVAS && fila.length; i++) {
    const modelo = fila.shift()!;
    let r = await chamar(modelo);
    if ((r.status === 503 || r.status === 500) && Date.now() - inicio < 30_000) {
      // Sobrecarga momentânea: uma segunda chance no mesmo modelo.
      await new Promise((ok) => setTimeout(ok, 1000));
      r = await chamar(modelo);
    }
    if (r.ok) {
      geminiModeloQueFunciona = modelo;
      ultimaTranscricao.modelo = modelo;
      ultimaTranscricao.ms = Date.now() - inicio;
      const j = (await r.json()) as { candidates?: { content?: { parts?: { text?: string }[] } }[] };
      return (j.candidates?.[0]?.content?.parts ?? [])
        .map((p) => p.text ?? "")
        .join("")
        .trim();
    }
    const corpo = (await r.text().catch(() => "")).replace(/\s+/g, " ");
    falhas.push(`${modelo}: ${r.status} ${corpo.slice(0, 400)}`);
    if (geminiModeloQueFunciona === modelo) geminiModeloQueFunciona = null;
    // Fora de linha (404), sem cota (429), sobrecarregado (500/503) ou recusa
    // do modelo (400/403): passa para o próximo. Chave inválida (401) para.
    if (![400, 403, 404, 429, 500, 503, 504].includes(r.status)) break;
    if (!listou) {
      // Depois dos preferidos, os modelos da conta que aceitam áudio.
      listou = true;
      const ja = new Set([...falhas.map((f) => f.split(":")[0]), ...fila]);
      fila = [...fila, ...(await modelosCandidatos(chave)).filter((m) => !ja.has(m))];
    }
  }
  throw new Error(`Gemini não transcreveu. ${falhas.join(" | ")}`.slice(0, 1800));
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
