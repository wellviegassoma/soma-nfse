import { NextResponse } from "next/server";
import { get } from "@vercel/blob";
import { createClient } from "@/lib/supabase/server";
import { requireSomaStaff } from "@/lib/auth";

// Proxy da ata anexada à reunião (o blob é privado). Quem lê a reunião (RLS) baixa a ata.
export async function GET(_request: Request, props: { params: Promise<{ reuniaoId: string }> }) {
  await requireSomaStaff();
  const { reuniaoId } = await props.params;
  if (!/^[0-9a-f-]{36}$/i.test(reuniaoId)) return NextResponse.json({ error: "Reunião inválida." }, { status: 400 });
  const supabase = await createClient();
  const { data } = await supabase.from("reunioes").select("ata_blob_pathname, ata_nome_arquivo").eq("id", reuniaoId).maybeSingle();
  if (!data?.ata_blob_pathname) return NextResponse.json({ error: "Ata não encontrada." }, { status: 404 });
  const blob = await get(data.ata_blob_pathname, { access: "private" });
  if (!blob || blob.statusCode !== 200) return NextResponse.json({ error: "Arquivo não encontrado no Blob." }, { status: 404 });
  return new NextResponse(blob.stream, {
    headers: {
      "Content-Type": blob.blob.contentType,
      "Content-Disposition": `inline; filename="${encodeURIComponent(data.ata_nome_arquivo ?? "ata")}"`,
    },
  });
}
