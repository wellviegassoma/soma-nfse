import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { mesAnteriorBrasilia, mesCorrenteBrasilia } from "@/lib/competencia";
import { conferirCompetencia, lerArquivo, puxarNotasRecebidas } from "@/lib/carne-leao/processar";
import { clientesPf } from "@/lib/carne-leao/painel";

// Rotina automática do Aslan (cron 8h50 e 12h50, horário de Brasília).
// Mês corrente e anterior, só o que está aberto (não lançado no eCAC).

const ORCAMENTO_MS = 240_000;

export type ResumoRotina = {
  lidos: number;
  errosLeitura: number;
  notasNovas: number;
  conferidos: number;
  errosConferencia: number;
  custoUsd: number;
  parouPorTempo: boolean;
};

export async function rodarRotinaCarneLeao(db: SupabaseClient, limites: { leituras: number; conferencias: number }): Promise<ResumoRotina> {
  const inicio = Date.now();
  const tempo = () => Date.now() - inicio < ORCAMENTO_MS;
  const meses = [mesAnteriorBrasilia(), mesCorrenteBrasilia()];
  const r: ResumoRotina = { lidos: 0, errosLeitura: 0, notasNovas: 0, conferidos: 0, errosConferencia: 0, custoUsd: 0, parouPorTempo: false };

  // 1. Notas recebidas dos clientes que participam (uma vez por dia por mês).
  const clientes = (await clientesPf(db)).filter((c) => c.participa);
  const { data: comps } = await db.from("carne_leao_competencias").select("company_id, competencia, notas_puxadas_em, lancado_em").in("competencia", meses);
  const porChave = new Map((comps ?? []).map((c) => [`${c.company_id}|${c.competencia}`, c]));
  const umDia = Date.now() - 20 * 3600_000;
  for (const m of meses) {
    for (const c of clientes) {
      if (!tempo()) break;
      const x = porChave.get(`${c.id}|${m}`);
      if (x?.lancado_em) continue;
      if (x?.notas_puxadas_em && Date.parse(x.notas_puxadas_em as string) > umDia) continue;
      // Só cria o mês se houver nota: evita mês vazio para quem não teve nada.
      const { count } = await db
        .from("notas_distribuidas")
        .select("id", { count: "exact", head: true })
        .eq("company_id", c.id)
        .eq("direcao", "entrada")
        .eq("cancelada", false)
        .gte("competencia", `${m}-01`)
        .lt("competencia", m === meses[1] ? "9999-12-31" : `${meses[1]}-01`);
      if (!count && !x) continue;
      try {
        const n = await puxarNotasRecebidas(db, c.id, m, null);
        r.notasNovas += n.novas;
      } catch {
        // segue: a próxima rodada tenta de novo
      }
    }
  }

  // 2. Fila de leitura (inclui as notas puxadas acima e o que travou em LENDO).
  const travado = new Date(Date.now() - 15 * 60_000).toISOString();
  const { data: fila } = await db
    .from("carne_leao_arquivos")
    .select("id, status, created_at")
    .or(`status.eq.ENVIADO,and(status.eq.LENDO,created_at.lt.${travado})`)
    .order("created_at")
    .limit(limites.leituras);
  for (const a of fila ?? []) {
    if (!tempo()) {
      r.parouPorTempo = true;
      break;
    }
    try {
      const x = await lerArquivo(db, a.id as string);
      r.lidos++;
      r.custoUsd += x.custoUsd ?? 0;
    } catch {
      r.errosLeitura++;
    }
  }

  // 3. Conferência dos meses que mudaram.
  const { data: abertos } = await db
    .from("carne_leao_competencias")
    .select("id, aslan_conferido_em, alterado_em, arquivos:carne_leao_arquivos(status), lancamentos:carne_leao_lancamentos(id)")
    .in("competencia", meses)
    .eq("origem", "SISTEMA")
    .eq("sem_movimento", false)
    .is("lancado_em", null);
  const conferir = (abertos ?? []).filter((c) => {
    const arqs = (c.arquivos ?? []) as { status: string }[];
    if (!((c.lancamentos ?? []) as unknown[]).length) return false;
    if (arqs.some((a) => a.status === "ENVIADO" || a.status === "LENDO")) return false;
    return !c.aslan_conferido_em || (c.aslan_conferido_em as string) < (c.alterado_em as string);
  });
  for (const c of conferir.slice(0, limites.conferencias)) {
    if (!tempo()) {
      r.parouPorTempo = true;
      break;
    }
    try {
      const x = await conferirCompetencia(db, c.id as string);
      r.conferidos++;
      r.custoUsd += x.custoUsd ?? 0;
    } catch {
      r.errosConferencia++;
    }
  }
  r.custoUsd = Math.round(r.custoUsd * 100) / 100;
  return r;
}
