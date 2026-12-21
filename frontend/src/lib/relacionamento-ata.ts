// Texto da ata anexada a uma reunião registrada à mão (docs/relacionamento.md,
// Fase 2b): PDF com texto, Word (.docx) ou .txt, lidos do Blob privado.
import "server-only";
import { get } from "@vercel/blob";
import JSZip from "jszip";
import { PDFParse } from "pdf-parse";

export const TIPOS_ATA = [
  "application/pdf",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  "text/plain",
];

function textoDoDocx(xml: string): string {
  return xml
    .replace(/<w:tab\/>/g, "\t")
    .replace(/<w:br[^>]*\/>/g, "\n")
    .replace(/<\/w:p>/g, "\n")
    .replace(/<[^>]+>/g, "")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, "&")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/** Lê o arquivo da ata. Devolve o texto ou o motivo de não ter conseguido. */
export async function textoDaAta(pathname: string, nome: string): Promise<{ texto: string } | { error: string }> {
  const blob = await get(pathname, { access: "private" });
  if (!blob || blob.statusCode !== 200) return { error: "Não encontrei o arquivo enviado." };
  const buffer = Buffer.from(await new Response(blob.stream).arrayBuffer());
  const tipo = blob.blob.contentType;
  const ext = nome.toLowerCase().split(".").pop();
  try {
    let texto = "";
    if (tipo.includes("pdf") || ext === "pdf") {
      const parser = new PDFParse({ data: buffer });
      texto = (await parser.getText()).text;
      // Páginas sem texto só trazem o rodapé "-- 1 of 3 --".
      if (texto.replace(/--\s*\d+\s*of\s*\d+\s*--/g, "").replace(/\s+/g, "").length < 80) {
        return { error: "Este PDF é uma imagem (escaneado) e ainda não consigo ler. Cole o texto da ata no campo ao lado." };
      }
    } else if (tipo.includes("wordprocessingml") || ext === "docx") {
      const zip = await JSZip.loadAsync(buffer);
      const xml = await zip.file("word/document.xml")?.async("string");
      if (!xml) return { error: "Não consegui abrir este Word." };
      texto = textoDoDocx(xml);
    } else if (tipo.startsWith("text/") || ext === "txt") {
      texto = buffer.toString("utf-8");
    } else {
      return { error: "Formato não suportado. Use PDF, Word (.docx) ou .txt." };
    }
    return { texto: texto.trim() };
  } catch {
    return { error: "Não consegui ler o arquivo. Tente colar o texto da ata." };
  }
}
