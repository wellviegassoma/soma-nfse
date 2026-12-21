import { NextResponse } from "next/server";
import { get } from "@vercel/blob";
import { createClient } from "@/lib/supabase/server";
import { requireLegalizacaoAccess } from "@/lib/auth";

// Baixa o boleto/guia, o comprovante, o certificado ou a licença de uma
// obrigação (Conselho de Classe ou Vigilância; arquivos privados no Vercel Blob).
const CAMPOS = {
  boleto: ["boleto_blob_pathname", "boleto_nome_arquivo"],
  comprovante: ["comprovante_blob_pathname", "comprovante_nome_arquivo"],
  certificado: ["certificado_blob_pathname", "certificado_nome_arquivo"],
  licenca: ["licenca_blob_pathname", "licenca_nome_arquivo"],
} as const;

export async function GET(_request: Request, props: { params: Promise<{ cicloId: string; arquivo: string }> }) {
  await requireLegalizacaoAccess();
  const { cicloId, arquivo } = await props.params;
  const campos = CAMPOS[arquivo as keyof typeof CAMPOS];
  if (!campos) return NextResponse.json({ error: "Arquivo inválido." }, { status: 400 });

  const supabase = await createClient();
  const { data } = await supabase.from("legalizacao_ciclos").select(campos.join(", ")).eq("id", cicloId).maybeSingle();
  const linha = data as Record<string, string | null> | null;
  const pathname = linha?.[campos[0]];
  if (!pathname) return NextResponse.json({ error: "Arquivo não encontrado." }, { status: 404 });

  const blob = await get(pathname, { access: "private" });
  if (!blob || blob.statusCode !== 200) return NextResponse.json({ error: "Arquivo não encontrado no Blob." }, { status: 404 });

  const nome = (linha?.[campos[1]] ?? arquivo).replace(/"/g, "");
  return new NextResponse(blob.stream, {
    headers: { "Content-Type": blob.blob.contentType, "Content-Disposition": `inline; filename="${nome}"` },
  });
}
