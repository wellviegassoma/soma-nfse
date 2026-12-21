import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";

// Núcleo das ações de processo da Legalização (docs/alfred-acoes.md, Lote B —
// 21/12/2026). A tela (lib/actions/legalizacao-processos.ts) e o Alfred no
// WhatsApp usam o mesmo código; cada ação devolve o estado de antes, para o
// "desfaz" do Alfred.

type Db = SupabaseClient;
export type Falha = { error: string };
export type StatusManualFase = "AGUARDANDO_DADOS" | "A_CONFERIR" | "PARALISADO" | null;

async function nomesResponsaveis(db: Db): Promise<Map<string, string>> {
  // Pela tela, a função (security definer) lista quem pode receber processo;
  // pelo servidor (Alfred) ela não enxerga a sessão, então lê os perfis direto.
  const { data: pessoas } = await db.rpc("legalizacao_responsaveis");
  let lista = (pessoas ?? []) as { id: string; full_name: string }[];
  if (!lista.length) {
    const { data } = await db.from("profiles").select("id, full_name").eq("ativo", true);
    lista = (data ?? []) as { id: string; full_name: string }[];
  }
  return new Map(lista.map((p) => [p.id, p.full_name]));
}

/** Responsável do processo = quem está com a próxima etapa. Grava histórico e Atividade. */
export async function trocarResponsavelProcessoCore(
  db: Db,
  processoId: string,
  responsavelId: string | null,
  userId: string,
): Promise<{ error?: string; antes?: string | null }> {
  const { data: processo } = await db.from("legalizacao_processos").select("responsavel_id").eq("id", processoId).single();
  if (!processo) return { error: "Processo não encontrado." };
  if (processo.responsavel_id === responsavelId) return { antes: processo.responsavel_id };

  const { error } = await db.from("legalizacao_processos").update({ responsavel_id: responsavelId }).eq("id", processoId);
  if (error) return { error: "Não foi possível trocar o responsável." };

  const nomes = await nomesResponsaveis(db);
  const nome = (id: string | null) => (id ? nomes.get(id) ?? "outra pessoa" : null);

  await db.from("legalizacao_processo_historico").insert({
    processo_id: processoId,
    campo: "RESPONSAVEL_PROCESSO",
    de_valor: processo.responsavel_id,
    para_valor: responsavelId,
    user_id: userId,
  });
  await db.from("legalizacao_processo_atividade").insert({
    processo_id: processoId,
    tipo: "ALTERACAO_PROCESSO",
    autor_id: userId,
    corpo: responsavelId
      ? `Passou o processo para ${nome(responsavelId)}${processo.responsavel_id ? ` (antes: ${nome(processo.responsavel_id)})` : ""}.`
      : `Tirou o responsável do processo (antes: ${nome(processo.responsavel_id)}).`,
  });
  return { antes: processo.responsavel_id };
}

export async function definirStatusFaseCore(
  db: Db,
  userId: string,
  input: { faseId: string; processoId: string; status: StatusManualFase },
): Promise<Falha | { ok: true; antes: StatusManualFase }> {
  const { data: fase } = await db
    .from("legalizacao_processo_fases")
    .select("nome, status_manual, data_conclusao")
    .eq("id", input.faseId)
    .single();
  if (!fase) return { error: "Fase não encontrada." };
  if (fase.data_conclusao) return { error: "Fase já concluída — reabra antes de mudar o status." };

  const { error } = await db.from("legalizacao_processo_fases").update({ status_manual: input.status }).eq("id", input.faseId);
  if (error) return { error: "Não foi possível atualizar o status." };

  await db.from("legalizacao_processo_historico").insert({
    processo_id: input.processoId,
    fase_id: input.faseId,
    fase_nome: fase.nome,
    campo: "STATUS_FASE",
    de_valor: fase.status_manual,
    para_valor: input.status,
    user_id: userId,
  });
  return { ok: true, antes: fase.status_manual as StatusManualFase };
}

export async function definirPrazoFaseCore(
  db: Db,
  userId: string,
  input: { faseId: string; processoId: string; prazo: string | null },
): Promise<Falha | { ok: true; antes: string | null }> {
  const { data: fase } = await db.from("legalizacao_processo_fases").select("nome, prazo").eq("id", input.faseId).single();
  if (!fase) return { error: "Fase não encontrada." };
  const { error } = await db.from("legalizacao_processo_fases").update({ prazo: input.prazo }).eq("id", input.faseId);
  if (error) return { error: "Não foi possível atualizar o prazo." };
  await db.from("legalizacao_processo_historico").insert({
    processo_id: input.processoId,
    fase_id: input.faseId,
    fase_nome: fase.nome,
    campo: "PRAZO_FASE",
    de_valor: fase.prazo,
    para_valor: input.prazo,
    user_id: userId,
  });
  return { ok: true, antes: (fase.prazo as string | null) ?? null };
}

/** Parecer atual do processo (por que está parado, o que falta); cada versão vai pra Atividade. */
export async function salvarParecerCore(
  db: Db,
  userId: string,
  input: { processoId: string; texto: string },
): Promise<Falha | { ok: true; antes: string | null }> {
  const { data: atual } = await db.from("legalizacao_processos").select("parecer").eq("id", input.processoId).maybeSingle();
  const parecer = input.texto.trim().slice(0, 1000);
  const { error } = await db
    .from("legalizacao_processos")
    .update({
      parecer: parecer || null,
      parecer_em: parecer ? new Date().toISOString() : null,
      parecer_por: parecer ? userId : null,
    })
    .eq("id", input.processoId);
  if (error) return { error: "Não foi possível salvar o parecer." };
  await db.from("legalizacao_processo_atividade").insert({
    processo_id: input.processoId,
    tipo: "ALTERACAO_PROCESSO",
    autor_id: userId,
    corpo: parecer ? `Parecer: ${parecer}` : "Apagou o parecer.",
  });
  return { ok: true, antes: (atual?.parecer as string | null) ?? null };
}

export async function comentarProcessoCore(
  db: Db,
  userId: string,
  input: { processoId: string; corpo: string },
): Promise<Falha | { ok: true; atividadeId: string }> {
  const corpo = input.corpo.trim();
  if (!corpo) return { error: "Escreva um comentário." };
  const { data, error } = await db
    .from("legalizacao_processo_atividade")
    .insert({ processo_id: input.processoId, tipo: "COMENTARIO", autor_id: userId, corpo })
    .select("id")
    .single();
  if (error) return { error: "Não foi possível salvar o comentário." };
  return { ok: true, atividadeId: data.id as string };
}

/** Marca a fase como concluída e registra (a tela soma as regras dela antes). */
export async function registrarConclusaoFase(
  db: Db,
  userId: string,
  input: { faseId: string; processoId: string; faseNome: string; dataConclusao: string },
): Promise<Falha | { ok: true }> {
  const { error } = await db
    .from("legalizacao_processo_fases")
    .update({ data_conclusao: input.dataConclusao, concluido_em: new Date().toISOString(), concluido_por: userId, status_manual: null })
    .eq("id", input.faseId);
  if (error) return { error: "Não foi possível concluir a fase." };
  await db.from("legalizacao_processo_historico").insert({
    processo_id: input.processoId,
    fase_id: input.faseId,
    fase_nome: input.faseNome,
    campo: "STATUS_FASE",
    de_valor: null,
    para_valor: "CONCLUIDO",
    user_id: userId,
  });
  await db.from("legalizacao_processo_atividade").insert({
    processo_id: input.processoId,
    fase_id: input.faseId,
    tipo: "STATUS_FASE",
    autor_id: userId,
    corpo: `Concluiu "${input.faseNome}".`,
  });
  return { ok: true };
}

/**
 * Concluir fase pelo WhatsApp. Fica para a tela: criar empresa, anexar
 * licença e a última fase de uma alteração contratual (ela reabre o Alvará,
 * que depende da sessão da tela).
 */
export async function concluirFasePeloAlfred(
  db: Db,
  userId: string,
  input: { faseId: string; processoId: string; dataConclusao: string },
): Promise<Falha | { ok: true; faseNome: string; antesStatus: StatusManualFase }> {
  const [{ data: fase }, { data: processo }, { data: abertas }] = await Promise.all([
    db.from("legalizacao_processo_fases").select("nome, acao, data_conclusao, status_manual").eq("id", input.faseId).single(),
    db.from("legalizacao_processos").select("tipo_processo").eq("id", input.processoId).single(),
    db.from("legalizacao_processo_fases").select("id").eq("processo_id", input.processoId).is("data_conclusao", null),
  ]);
  if (!fase || !processo) return { error: "Processo ou fase não encontrados." };
  if (fase.data_conclusao) return { error: "Essa fase já está concluída." };
  if (fase.acao === "CRIAR_EMPRESA") return { error: "Essa fase cadastra a empresa: conclua pela tela do processo." };
  if (fase.acao === "ANEXAR_LICENCA") return { error: "Essa fase pede a licença nova anexada: conclua pela tela do processo." };
  if (processo.tipo_processo === "ALTERACAO" && (abertas ?? []).length === 1) {
    return { error: "É a última fase de uma alteração contratual (ela reabre o Alvará): conclua pela tela do processo." };
  }
  const r = await registrarConclusaoFase(db, userId, { ...input, faseNome: fase.nome as string });
  if ("error" in r) return r;
  return { ok: true, faseNome: fase.nome as string, antesStatus: fase.status_manual as StatusManualFase };
}

export async function reabrirFaseCore(db: Db, userId: string, input: { faseId: string; processoId: string }): Promise<Falha | { ok: true }> {
  const { data: fase } = await db.from("legalizacao_processo_fases").select("nome").eq("id", input.faseId).single();
  if (!fase) return { error: "Fase não encontrada." };
  const { error } = await db
    .from("legalizacao_processo_fases")
    .update({ data_conclusao: null, concluido_em: null, concluido_por: null })
    .eq("id", input.faseId);
  if (error) return { error: "Não foi possível reabrir a fase." };
  await db.from("legalizacao_processo_historico").insert({
    processo_id: input.processoId,
    fase_id: input.faseId,
    fase_nome: fase.nome,
    campo: "STATUS_FASE",
    de_valor: "CONCLUIDO",
    para_valor: null,
    user_id: userId,
  });
  await db.from("legalizacao_processo_atividade").insert({
    processo_id: input.processoId,
    fase_id: input.faseId,
    tipo: "STATUS_FASE",
    autor_id: userId,
    corpo: `Reabriu "${fase.nome}".`,
  });
  return { ok: true };
}
