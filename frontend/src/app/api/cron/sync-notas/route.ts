import { NextResponse, after } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { syncAllCompanies } from "@/lib/sync-notas";
import { autorizarChamadaInterna } from "@/lib/internal-auth";
import { criarTrabalho, trabalhoAtivo } from "@/lib/whatsapp-assistente/busca-notas";
import { comBatimento } from "@/lib/agentes/batimento";

export const maxDuration = 300;

// Empresas por lote — teto superior por chamada; `syncAllCompanies`
// também corta o lote mais cedo se o orçamento de tempo apertar (ver
// LIMITE_TEMPO_LOTE_MS em sync-notas.ts), e devolve `proximoOffset`
// real pra nunca pular empresa mesmo quando isso acontece. Cada chamada
// dispara a próxima antes de retornar (via `after`, que mantém a
// função viva o suficiente pra garantir que a próxima chamada realmente
// saiu antes de esta encerrar).
const TAMANHO_LOTE = 20;

async function executar(request: Request) {
  if (!autorizarChamadaInterna(request)) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }
  const authHeader = request.headers.get("authorization");

  const url = new URL(request.url);
  const offset = Number(url.searchParams.get("offset") ?? "0") || 0;

  const admin = createAdminClient();

  // Disparo diário (sem offset): vai para a fila busca_notas_trabalhos, que o
  // cron /api/cron/busca-notas-fila processa lote a lote. O encadeamento por
  // HTTP abaixo parava no 1º lote em produção (dez/2026) — fica só como
  // reserva se a tabela da fila não existir.
  if (!url.searchParams.has("offset")) {
    const ativo = await trabalhoAtivo(admin, { origem: "CRON" });
    if (ativo) return NextResponse.json({ fila: true, jaRodando: ativo.id });
    const r = await criarTrabalho(admin, { origem: "CRON", forcarDesdeZero: true });
    if ("trabalho" in r) return NextResponse.json({ fila: true, trabalho: r.trabalho.id });
    console.error("[sync-notas] fila indisponível, usando o encadeamento antigo:", r.erro);
  }

  const { resultados, totalEmpresas, temMais, proximoOffset } = await syncAllCompanies(
    admin,
    undefined,
    undefined,
    { offset, limite: TAMANHO_LOTE },
    true, // forcarDesdeZero — ver comentário em lib/sync-notas.ts sobre a lacuna do checkpoint
  );

  if (temMais) {
    const proximaUrl = new URL(request.url);
    proximaUrl.searchParams.set("offset", String(proximoOffset));
    after(async () => {
      await fetch(proximaUrl.toString(), {
        headers: { authorization: authHeader! },
      }).catch(() => {});
    });
  }

  return NextResponse.json({ resultados, offset, totalEmpresas, temMais });
}

// Prova de vida para o Heimdall (cron_batimentos).
export const GET = comBatimento(executar);
