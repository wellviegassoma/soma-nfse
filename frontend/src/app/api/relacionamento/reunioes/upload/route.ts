import { NextResponse } from "next/server";
import { handleUpload, type HandleUploadBody } from "@vercel/blob/client";
import { requireSomaStaff } from "@/lib/auth";
import { TIPOS_ATA } from "@/lib/relacionamento-ata";

// Token de upload direto-do-cliente pro Vercel Blob (ata da reunião registrada
// à mão) — mesmo padrão dos anexos de tarefa. Blob privado; download pelo proxy.
export async function POST(request: Request) {
  await requireSomaStaff();
  const body = (await request.json()) as HandleUploadBody;
  try {
    const jsonResponse = await handleUpload({
      body,
      request,
      onBeforeGenerateToken: async (pathname) => {
        if (!pathname.startsWith("reunioes/")) throw new Error("Caminho inválido.");
        return { allowedContentTypes: TIPOS_ATA, addRandomSuffix: true, maximumSizeInBytes: 20 * 1024 * 1024 };
      },
    });
    return NextResponse.json(jsonResponse);
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : "Falha ao gerar o token de upload." }, { status: 400 });
  }
}
