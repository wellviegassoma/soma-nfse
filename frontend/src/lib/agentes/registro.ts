import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";

// Registro único dos agentes (docs/orquestrador.md, componente 7).
// Toda rodada abre uma linha em agente_execucoes e fecha no fim — inclusive
// quando dá erro (quem chama usa try/finally). O que o agente encontra vai
// para agente_achados, com dedupe pela `chave`: o mesmo problema visto de
// novo só soma ocorrência; o que sumiu numa categoria checada é resolvido
// pelo próprio agente; o que a equipe silenciou ("não procede") não volta.

export type Gravidade = "BAIXA" | "MEDIA" | "ALTA" | "CRITICA";

export type Achado = {
  chave: string;
  categoria: string;
  gravidade: Gravidade;
  titulo: string;
  detalhe?: string;
  evidencia?: Record<string, unknown>;
  companyId?: string | null;
};

export type OrigemExecucao = "CRON" | "MANUAL" | "EVENTO" | "PEDIDO";

export async function iniciarExecucao(
  admin: SupabaseClient,
  agente: string,
  origem: OrigemExecucao,
  pedidoPor?: string | null,
): Promise<string> {
  const { data, error } = await admin
    .from("agente_execucoes")
    .insert({ agente, origem, pedido_por: pedidoPor ?? null })
    .select("id")
    .single();
  if (error || !data) throw new Error(`Não abriu a execução de ${agente}: ${error?.message ?? "sem retorno"}`);
  return data.id as string;
}

export type FimExecucao = {
  status: "OK" | "COM_FALHAS" | "ERRO";
  universo?: number;
  verificados?: number;
  pulados?: number;
  motivoPulo?: string | null;
  achadosNovos?: number;
  achadosResolvidos?: number;
  custoUsd?: number;
  resumo?: Record<string, unknown>;
  erro?: string | null;
};

export async function finalizarExecucao(admin: SupabaseClient, id: string, fim: FimExecucao) {
  await admin
    .from("agente_execucoes")
    .update({
      finalizado_em: new Date().toISOString(),
      status: fim.status,
      universo: fim.universo ?? null,
      verificados: fim.verificados ?? null,
      pulados: fim.pulados ?? null,
      motivo_pulo: fim.motivoPulo ?? null,
      achados_novos: fim.achadosNovos ?? 0,
      achados_resolvidos: fim.achadosResolvidos ?? 0,
      custo_usd: fim.custoUsd ?? 0,
      resumo: fim.resumo ?? {},
      erro: fim.erro?.slice(0, 4000) ?? null,
    })
    .eq("id", id);
}

/**
 * Grava os achados da rodada.
 * `categoriasChecadas`: categorias que rodaram inteiras nesta execução — só
 * nelas um achado aberto que não apareceu de novo é dado como resolvido
 * (checagem que falhou não "resolve" nada por engano).
 */
export async function registrarAchados(
  admin: SupabaseClient,
  agente: string,
  execucaoId: string,
  achados: Achado[],
  categoriasChecadas: string[],
): Promise<{ novos: number; repetidos: number; resolvidos: number; silenciados: number }> {
  const agora = new Date().toISOString();
  const { data: existentes, error } = await admin
    .from("agente_achados")
    .select("id, chave, categoria, status, ocorrencias")
    .eq("agente", agente)
    .in("status", ["ABERTO", "SILENCIADO"]);
  if (error) throw new Error(`Não leu os achados de ${agente}: ${error.message}`);

  const abertos = new Map<string, { id: string; ocorrencias: number; categoria: string }>();
  const silenciados = new Set<string>();
  for (const e of existentes ?? []) {
    if (e.status === "ABERTO") abertos.set(e.chave as string, { id: e.id as string, ocorrencias: e.ocorrencias as number, categoria: e.categoria as string });
    else silenciados.add(e.chave as string);
  }

  // Mesma chave duas vezes na rodada: fica a primeira.
  const vistos = new Map<string, Achado>();
  for (const a of achados) if (!vistos.has(a.chave)) vistos.set(a.chave, a);

  let novos = 0;
  let repetidos = 0;
  let pulouSilenciado = 0;
  const inserir: Record<string, unknown>[] = [];
  for (const a of vistos.values()) {
    if (silenciados.has(a.chave)) {
      pulouSilenciado += 1;
      continue;
    }
    const aberto = abertos.get(a.chave);
    if (aberto) {
      repetidos += 1;
      await admin
        .from("agente_achados")
        .update({
          ultima_vez: agora,
          ocorrencias: aberto.ocorrencias + 1,
          execucao_id: execucaoId,
          gravidade: a.gravidade,
          titulo: a.titulo,
          detalhe: a.detalhe ?? null,
          evidencia: a.evidencia ?? {},
        })
        .eq("id", aberto.id);
      continue;
    }
    novos += 1;
    inserir.push({
      agente,
      execucao_id: execucaoId,
      chave: a.chave,
      categoria: a.categoria,
      gravidade: a.gravidade,
      titulo: a.titulo,
      detalhe: a.detalhe ?? null,
      evidencia: a.evidencia ?? {},
      company_id: a.companyId ?? null,
    });
  }
  if (inserir.length) {
    const { error: errIns } = await admin.from("agente_achados").insert(inserir);
    if (errIns) throw new Error(`Não gravou achados de ${agente}: ${errIns.message}`);
  }

  const checadas = new Set(categoriasChecadas);
  const resolver = [...abertos.entries()]
    .filter(([chave, a]) => checadas.has(a.categoria) && !vistos.has(chave))
    .map(([, a]) => a.id);
  if (resolver.length) {
    await admin
      .from("agente_achados")
      .update({ status: "RESOLVIDO", resolvido_por: "AGENTE", resolvido_em: agora })
      .in("id", resolver);
  }

  return { novos, repetidos, resolvidos: resolver.length, silenciados: pulouSilenciado };
}
