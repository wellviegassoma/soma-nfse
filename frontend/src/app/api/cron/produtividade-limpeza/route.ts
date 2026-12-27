import { NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { autorizarChamadaInterna } from "@/lib/internal-auth";
import { BUCKET_CAPTURAS } from "@/lib/produtividade-servidor";
import { diaBrasilia, instante, somarDias } from "@/lib/produtividade";

export const maxDuration = 120;

const DIAS_PRINTS = 30;
const DIAS_BLOCOS = 90;
const DIAS_SAUDE = 365;

/**
 * Todo dia (docs/produtividade.md, retenção):
 *  1. apaga os prints com mais de 30 dias — a imagem no bucket e a linha;
 *  2. soma no resumo diário os blocos com mais de 90 dias e os apaga;
 *  3. apaga a saúde por hora das máquinas com mais de 12 meses.
 * O registro de quem abriu cada print (capturas_acessos) fica para sempre.
 */
async function executar(request: Request) {
  if (!autorizarChamadaInterna(request)) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }
  const admin = createAdminClient();
  const hoje = diaBrasilia(Date.now());

  // 1. Prints. Em lotes: remove do bucket primeiro; só então apaga a linha,
  // para nunca sobrar imagem sem registro.
  const limitePrints = new Date(instante(somarDias(hoje, -DIAS_PRINTS), 0)).toISOString();
  let printsApagados = 0;
  for (let i = 0; i < 20; i++) {
    const { data, error } = await admin.from("produtividade_capturas").select("id, caminho").lt("momento", limitePrints).limit(500);
    if (error) return NextResponse.json({ error: error.message, printsApagados }, { status: 500 });
    if (!data?.length) break;
    const { error: erroBucket } = await admin.storage.from(BUCKET_CAPTURAS).remove(data.map((c) => c.caminho as string));
    if (erroBucket) return NextResponse.json({ error: erroBucket.message, printsApagados }, { status: 500 });
    const { error: erroLinhas } = await admin
      .from("produtividade_capturas")
      .delete()
      .in(
        "id",
        data.map((c) => c.id as string),
      );
    if (erroLinhas) return NextResponse.json({ error: erroLinhas.message, printsApagados }, { status: 500 });
    printsApagados += data.length;
  }

  // 2. Blocos: resumo + exclusão numa transação só (função SQL).
  const limiteBlocos = new Date(instante(somarDias(hoje, -DIAS_BLOCOS), 0)).toISOString();
  const { data: blocosArquivados, error: erroBlocos } = await admin.rpc("produtividade_arquivar", { p_antes: limiteBlocos });
  if (erroBlocos) return NextResponse.json({ error: erroBlocos.message, printsApagados }, { status: 500 });

  // 3. Saúde das máquinas.
  const limiteSaude = new Date(instante(somarDias(hoje, -DIAS_SAUDE), 0)).toISOString();
  const { error: erroSaude } = await admin.from("produtividade_saude_horaria").delete().lt("hora", limiteSaude);
  if (erroSaude) return NextResponse.json({ error: erroSaude.message, printsApagados }, { status: 500 });

  return NextResponse.json({ ok: true, printsApagados, blocosArquivados: Number(blocosArquivados ?? 0) });
}

export async function GET(request: Request) {
  return executar(request);
}

export async function POST(request: Request) {
  return executar(request);
}
