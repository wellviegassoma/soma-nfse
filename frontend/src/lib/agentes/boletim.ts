import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";

// Boletim de cada agente (docs/orquestrador.md, "Como garantir…"):
// pontualidade (rodou quando devia?), cobertura (olhou tudo?), precisão
// (o que apontou procede?), achados abertos e custo do mês × orçamento.
// Calculado na hora, a partir do registro — nada aqui é gravado.

export type Cor = "VERDE" | "AMARELO" | "VERMELHO" | "CINZA";

export type Agente = {
  chave: string;
  nome: string;
  missao: string;
  status_carreira: "PLANEJADO" | "ESTAGIO" | "EFETIVO" | "PAUSADO" | "DESLIGADO";
  intervalo_esperado_min: number | null;
  crons: string[];
  orcamento_mensal_usd: number | null;
  ordem: number;
};

export type UltimaExecucao = {
  id: string;
  iniciado_em: string;
  finalizado_em: string | null;
  status: string;
  universo: number | null;
  verificados: number | null;
  pulados: number | null;
  motivo_pulo: string | null;
  achados_novos: number;
  erro: string | null;
};

export type Boletim = {
  agente: Agente;
  ultimoSinal: string | null; // execução ou batimento de cron, o mais recente
  ultimaExecucao: UltimaExecucao | null;
  pontualidade: { cor: Cor; texto: string };
  cobertura: { cor: Cor; texto: string };
  precisao: { cor: Cor; texto: string };
  abertos: { total: number; criticos: number; altos: number };
  custo: { cor: Cor; texto: string };
  geral: Cor;
};

const ATIVOS = new Set(["ESTAGIO", "EFETIVO"]);

function pior(cores: Cor[]): Cor {
  if (cores.includes("VERMELHO")) return "VERMELHO";
  if (cores.includes("AMARELO")) return "AMARELO";
  if (cores.includes("VERDE")) return "VERDE";
  return "CINZA";
}

function inicioMesIso(agora: Date) {
  return new Date(Date.UTC(agora.getUTCFullYear(), agora.getUTCMonth(), 1)).toISOString();
}

export async function carregarBoletins(supabase: SupabaseClient, agora = new Date()): Promise<Boletim[]> {
  const desde30 = new Date(agora.getTime() - 30 * 86400_000).toISOString();
  const { data: agentesRaw, error } = await supabase
    .from("agentes")
    .select("chave, nome, missao, status_carreira, intervalo_esperado_min, crons, orcamento_mensal_usd, ordem")
    .neq("status_carreira", "DESLIGADO")
    .order("ordem");
  if (error) throw new Error(error.message);
  const agentes = (agentesRaw ?? []) as Agente[];

  const [{ data: abertos }, { data: avaliados }, { data: custos }] = await Promise.all([
    supabase.from("agente_achados").select("agente, gravidade").eq("status", "ABERTO"),
    supabase.from("agente_achados").select("agente, feedback").not("feedback", "is", null).gte("feedback_em", desde30),
    supabase.from("agente_execucoes").select("agente, custo_usd").gte("iniciado_em", inicioMesIso(agora)),
  ]);

  return Promise.all(
    agentes.map(async (a): Promise<Boletim> => {
      const [{ data: execs }, batimentos] = await Promise.all([
        supabase
          .from("agente_execucoes")
          .select("id, iniciado_em, finalizado_em, status, universo, verificados, pulados, motivo_pulo, achados_novos, erro")
          .eq("agente", a.chave)
          .order("iniciado_em", { ascending: false })
          .limit(1),
        a.crons.length
          ? supabase
              .from("cron_batimentos")
              .select("iniciado_em, ok")
              .in("rota", a.crons)
              .order("iniciado_em", { ascending: false })
              .limit(1)
              .then((r) => r.data ?? [])
          : Promise.resolve([] as { iniciado_em: string; ok: boolean | null }[]),
      ]);
      const ultimaExecucao = ((execs ?? [])[0] as UltimaExecucao | undefined) ?? null;
      const ultimoBatimento = batimentos[0] as { iniciado_em: string; ok: boolean | null } | undefined;
      const sinais = [ultimaExecucao?.iniciado_em, ultimoBatimento?.iniciado_em].filter(Boolean) as string[];
      const ultimoSinal = sinais.sort().at(-1) ?? null;
      const ativo = ATIVOS.has(a.status_carreira);

      // Pontualidade
      let pontualidade: Boletim["pontualidade"] = { cor: "CINZA", texto: ativo ? "Sem agenda definida" : "—" };
      if (ativo && a.intervalo_esperado_min) {
        // Agente medido só pelos batimentos dos crons: até o 1º batimento
        // (logo depois de ligar a prova de vida) não há como cobrar.
        if (!ultimoSinal && a.crons.length && !ultimaExecucao) pontualidade = { cor: "CINZA", texto: "Aguardando 1º sinal" };
        else if (!ultimoSinal) pontualidade = { cor: "VERMELHO", texto: "Nunca rodou" };
        else {
          const atrasoMin = (agora.getTime() - new Date(ultimoSinal).getTime()) / 60_000;
          const limite = a.intervalo_esperado_min;
          pontualidade =
            atrasoMin <= limite * 1.25
              ? { cor: "VERDE", texto: "Em dia" }
              : atrasoMin <= limite * 2
                ? { cor: "AMARELO", texto: "Atrasado" }
                : { cor: "VERMELHO", texto: "Sem sinal" };
        }
      }
      if (ativo && ultimaExecucao?.status === "ERRO") pontualidade = { cor: "VERMELHO", texto: "Última rodada deu erro" };
      if (ativo && !ultimaExecucao && ultimoBatimento?.ok === false) pontualidade = { cor: "VERMELHO", texto: "Último cron falhou" };

      // Cobertura
      let cobertura: Boletim["cobertura"] = { cor: "CINZA", texto: "—" };
      if (ultimaExecucao?.universo) {
        const pct = (ultimaExecucao.verificados ?? 0) / ultimaExecucao.universo;
        cobertura = {
          cor: pct >= 1 ? "VERDE" : pct >= 0.95 ? "AMARELO" : "VERMELHO",
          texto: `${ultimaExecucao.verificados ?? 0}/${ultimaExecucao.universo} (${Math.round(pct * 100)}%)`,
        };
      }

      // Precisão (30 dias): procede + já sabia sobre o total avaliado
      const meus = (avaliados ?? []).filter((x) => x.agente === a.chave);
      let precisao: Boletim["precisao"] = { cor: "CINZA", texto: ativo ? "Sem avaliações" : "—" };
      if (meus.length) {
        const certos = meus.filter((x) => x.feedback !== "NAO_PROCEDE").length;
        const pct = certos / meus.length;
        precisao = {
          cor: pct >= 0.85 ? "VERDE" : pct >= 0.7 ? "AMARELO" : "VERMELHO",
          texto: `${Math.round(pct * 100)}% de ${meus.length}`,
        };
      }

      const meusAbertos = (abertos ?? []).filter((x) => x.agente === a.chave);
      const abertosResumo = {
        total: meusAbertos.length,
        criticos: meusAbertos.filter((x) => x.gravidade === "CRITICA").length,
        altos: meusAbertos.filter((x) => x.gravidade === "ALTA").length,
      };

      const gasto = (custos ?? []).filter((x) => x.agente === a.chave).reduce((s, x) => s + Number(x.custo_usd ?? 0), 0);
      let custo: Boletim["custo"] = { cor: "CINZA", texto: gasto ? `US$ ${gasto.toFixed(2)}` : "—" };
      if (a.orcamento_mensal_usd) {
        const pct = gasto / Number(a.orcamento_mensal_usd);
        custo = {
          cor: pct <= 0.8 ? "VERDE" : pct <= 1 ? "AMARELO" : "VERMELHO",
          texto: `US$ ${gasto.toFixed(2)} de ${Number(a.orcamento_mensal_usd).toFixed(0)}`,
        };
      }

      const geral = ativo ? pior([pontualidade.cor, cobertura.cor, precisao.cor, custo.cor]) : "CINZA";
      return { agente: a, ultimoSinal, ultimaExecucao, pontualidade, cobertura, precisao, abertos: abertosResumo, custo, geral };
    }),
  );
}
