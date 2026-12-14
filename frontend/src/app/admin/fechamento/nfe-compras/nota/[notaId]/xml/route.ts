import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { requireSomaStaff } from "@/lib/auth";

// XML da NF-e de compra (procNFe), no nome padrão "<chave>-procNFe.xml".
export async function GET(_request: Request, props: { params: Promise<{ notaId: string }> }) {
  await requireSomaStaff();
  const { notaId } = await props.params;
  const supabase = await createClient();
  const { data: nota } = await supabase.from("nfe_compras").select("xml, completa, chave").eq("id", notaId).single();
  if (!nota?.completa || !nota.xml) {
    return NextResponse.json({ error: "Esta nota ainda não tem o XML completo." }, { status: 404 });
  }
  return new NextResponse(nota.xml, {
    headers: {
      "Content-Type": "application/xml; charset=utf-8",
      "Content-Disposition": `attachment; filename="${nota.chave}-procNFe.xml"`,
    },
  });
}
