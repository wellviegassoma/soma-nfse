import { NextResponse, after } from "next/server";
import { autorizarChamadaInterna } from "@/lib/internal-auth";
import { enviarTexto } from "@/lib/whatsapp-assistente/meta";
import { num, processarBusca, rotuloCompetencia, type TrabalhoBusca } from "@/lib/whatsapp-assistente/busca-notas";

// Busca de notas pedida pelo Assistente no WhatsApp: um lote por chamada,
// encadeado (lógica em lib/whatsapp-assistente/busca-notas.ts). Responde 202
// na hora e processa no after(). Só com CRON_SECRET.

export const maxDuration = 300;

export async function POST(request: Request) {
  if (!autorizarChamadaInterna(request)) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }
  const t = (await request.json().catch(() => null)) as TrabalhoBusca | null;
  if (!t || !/^\d{4}-\d{2}$/.test(t.competencia ?? "") || !t.telefone || !t.conversaId || typeof t.offset !== "number" || !t.acumulado) {
    return NextResponse.json({ error: "trabalho inválido" }, { status: 400 });
  }
  const base = new URL(request.url).origin;
  after(async () => {
    try {
      await processarBusca(t, base);
    } catch (e) {
      console.error("[assistente-busca-notas] falha:", e instanceof Error ? e.message : e);
      await enviarTexto(
        t.telefone,
        `⚠️ A busca de notas ${rotuloCompetencia(t.competencia)} parou com erro em ${num(t.acumulado.processadas)} empresas. Peça de novo ou use o botão do Fechamento.`,
      ).catch(() => undefined);
    }
  });
  return NextResponse.json({ ok: true, aceito: true }, { status: 202 });
}
