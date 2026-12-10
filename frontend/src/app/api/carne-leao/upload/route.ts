import { NextResponse } from "next/server";
import { handleUpload, type HandleUploadBody } from "@vercel/blob/client";
import { autorizarApi } from "@/lib/auth";

// Upload direto do navegador para o Blob privado (mesmo padrão de
// /api/irpf/upload). O pathname nunca leva CPF nem nome (o cliente gera um
// uuid). CSV/TXT só para o histórico.
export async function POST(request: Request) {
  const negado = await autorizarApi("carne_leao.editar");
  if (negado) return negado;
  const body = (await request.json()) as HandleUploadBody;
  try {
    const jsonResponse = await handleUpload({
      body,
      request,
      onBeforeGenerateToken: async (pathname) => {
        if (!pathname.startsWith("carne-leao/")) throw new Error("Caminho inválido.");
        return {
          allowedContentTypes: ["application/pdf", "image/jpeg", "image/png", "image/webp", "text/csv", "text/plain", "application/vnd.ms-excel"],
          addRandomSuffix: true,
          maximumSizeInBytes: 20 * 1024 * 1024,
        };
      },
    });
    return NextResponse.json(jsonResponse);
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : "Falha ao gerar o token de upload." }, { status: 400 });
  }
}
