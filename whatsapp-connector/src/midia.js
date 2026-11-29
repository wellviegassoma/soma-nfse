// Envio de mídia (imagem, vídeo, documento e áudio gravado no inbox).
//
// O frontend já subiu o arquivo pro Vercel Blob (privado) e manda só o
// pathname — este módulo baixa do Blob, converte o áudio gravado no
// navegador pro formato que o WhatsApp toca como "mensagem de voz" e monta
// o conteúdo no formato que o Baileys espera em sendMessage.

const { spawn } = require("child_process");
const { get } = require("@vercel/blob");
const ffmpegPath = require("ffmpeg-static");

async function baixarDoBlob(pathname) {
  const resultado = await get(pathname, {
    access: "private",
    token: process.env.BLOB_READ_WRITE_TOKEN,
  });
  if (!resultado || resultado.statusCode !== 200 || !resultado.stream) {
    throw new Error("Arquivo não encontrado no Blob.");
  }
  const buffer = Buffer.from(await new Response(resultado.stream).arrayBuffer());
  return { buffer, contentType: resultado.blob?.contentType || "application/octet-stream" };
}

// O Chrome grava em WebM/Opus; o WhatsApp só mostra como mensagem de voz
// (com a onda e o play) se vier em OGG/Opus. Reempacota com ffmpeg — sem
// isso o áudio chega como arquivo, ou nem toca no iPhone.
function converterParaOggOpus(entrada) {
  return new Promise((resolve, reject) => {
    if (!ffmpegPath) {
      reject(new Error("ffmpeg não disponível no conector."));
      return;
    }
    const processo = spawn(ffmpegPath, [
      "-hide_banner",
      "-loglevel", "error",
      "-i", "pipe:0",
      "-vn",
      "-c:a", "libopus",
      "-b:a", "32k",
      "-ar", "48000",
      "-ac", "1",
      "-f", "ogg",
      "pipe:1",
    ]);
    const pedacos = [];
    const erros = [];
    processo.stdout.on("data", (p) => pedacos.push(p));
    processo.stderr.on("data", (p) => erros.push(p));
    processo.on("error", reject);
    processo.on("close", (codigo) => {
      if (codigo === 0) resolve(Buffer.concat(pedacos));
      else reject(new Error(`Falha ao converter áudio: ${Buffer.concat(erros).toString().slice(0, 300)}`));
    });
    processo.stdin.on("error", () => {
      // ffmpeg pode fechar a entrada antes de ler tudo quando falha — o
      // erro de verdade chega pelo "close" acima.
    });
    processo.stdin.end(entrada);
  });
}

// Monta o objeto de sendMessage do Baileys pra cada tipo.
async function montarConteudoMidia({ pathname, tipo, legenda, nomeArquivo, gravado }) {
  const { buffer, contentType } = await baixarDoBlob(pathname);
  const caption = legenda || undefined;

  if (tipo === "image") return { image: buffer, caption, mimetype: contentType };
  if (tipo === "video") return { video: buffer, caption, mimetype: contentType };
  if (tipo === "audio") {
    if (gravado) {
      const ogg = contentType.includes("ogg") ? buffer : await converterParaOggOpus(buffer);
      return { audio: ogg, mimetype: "audio/ogg; codecs=opus", ptt: true };
    }
    return { audio: buffer, mimetype: contentType, ptt: false };
  }
  return {
    document: buffer,
    mimetype: contentType,
    fileName: nomeArquivo || "arquivo",
    caption,
  };
}

module.exports = { montarConteudoMidia };
