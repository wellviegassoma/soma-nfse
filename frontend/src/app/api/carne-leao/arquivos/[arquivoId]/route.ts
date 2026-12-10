import { NextResponse } from "next/server";
import { get } from "@vercel/blob";
import { createClient } from "@/lib/supabase/server";
import { autorizarApi } from "@/lib/auth";

// Abre (inline, para a visualização ao lado do lançamento) ou baixa um
// documento do Carnê-Leão. Nota puxada da busca não tem arquivo: 404.
export async function GET(request: Request, props: { params: Promise<{ arquivoId: string }> }) {
  const negado = await autorizarApi("carne_leao.ver");
  if (negado) return negado;
  const { arquivoId } = await props.params;
  const supabase = await createClient();
  const { data: arquivo } = await supabase.from("carne_leao_arquivos").select("blob_pathname, nome_arquivo").eq("id", arquivoId).maybeSingle();
  if (!arquivo?.blob_pathname) return NextResponse.json({ error: "Arquivo não encontrado." }, { status: 404 });
  const blob = await get(arquivo.blob_pathname, { access: "private" });
  if (!blob || blob.statusCode !== 200) return NextResponse.json({ error: "Arquivo não encontrado no Blob." }, { status: 404 });
  const inline = new URL(request.url).searchParams.get("inline") === "1";
  const nome = String(arquivo.nome_arquivo).replace(/["\r\n]/g, "");
  return new NextResponse(blob.stream, {
    headers: {
      "Content-Type": blob.blob.contentType || "application/octet-stream",
      "Content-Disposition": `${inline ? "inline" : "attachment"}; filename="${nome}"`,
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
