import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { recalcularTarefas } from "@/lib/tarefas-automacao";
import { FONTES_PAGAMENTO, type FonteAutomatica, type StatusTarefa } from "@/lib/tarefas-comum";

// Núcleo das ações de tarefa (20/12/2026, docs/alfred-acoes.md).
// Recebem o banco e quem fez: a tela (lib/actions/tarefas*.ts) chama com a
// sessão; o Alfred chama pelo WhatsApp com a pessoa autorizada. A regra é uma só.
// Cada uma devolve o que precisa para desfazer.

type Db = SupabaseClient;
export type Falha = { error: string };

const STATUS: StatusTarefa[] = ["A_FAZER", "EM_ANDAMENTO", "CONCLUIDA", "NAO_SE_APLICA"];

export async function mudarStatusTarefasCore(
  db: Db,
  userId: string,
  input: { ids: string[]; status: StatusTarefa; comentario?: string | null },
): Promise<Falha | { ok: true; mensagem?: string; antes: { id: string; status: string }[] }> {
  if (!input.ids.length) return { error: "Nenhuma tarefa selecionada." };
  if (!STATUS.includes(input.status)) return { error: "Status inválido." };
  const comentario = input.comentario?.trim() || null;
  if (input.status === "NAO_SE_APLICA" && !comentario) return { error: "Diga por que não se aplica." };

  const { data: antesTodas, error: e1 } = await db.from("tarefas").select("id, status").in("id", input.ids);
  if (e1) return { error: e1.message };
  // Tarefa com etapas só conclui pelas etapas (ou pela verificação de pagamento).
  const { data: comEtapasRaw } = await db.from("tarefa_etapas").select("tarefa_id").in("tarefa_id", input.ids);
  const comEtapas = new Set((comEtapasRaw ?? []).map((r) => r.tarefa_id as string));
  const permitida = (t: { id: string; status: string }) =>
    !comEtapas.has(t.id) || input.status === "NAO_SE_APLICA" || (input.status === "A_FAZER" && t.status === "NAO_SE_APLICA");
  const antes = ((antesTodas ?? []) as { id: string; status: string }[]).filter(permitida);
  const puladas = (antesTodas ?? []).length - antes.length;
  if (!antes.length) {
    return { error: "Essas tarefas têm etapas: marque as etapas (ou use Verificar pagamento) em vez de concluir direto." };
  }
  const ids = antes.map((t) => t.id);
  const concluida = input.status === "CONCLUIDA";
  const { error } = await db
    .from("tarefas")
    .update({
      status: input.status,
      concluida_em: concluida ? new Date().toISOString() : null,
      concluida_por: concluida ? userId : null,
      ...(comentario ? { comentario } : {}),
    })
    .in("id", ids);
  if (error) return { error: error.message };
  // Reaberta de "não se aplica": volta para a etapa certa.
  const reabertas = antes.filter((t) => comEtapas.has(t.id) && input.status === "A_FAZER").map((t) => t.id);
  if (reabertas.length) await recalcularTarefas(db, reabertas);
  const eventos = antes
    .filter((t) => t.status !== input.status)
    .map((t) => ({ tarefa_id: t.id, user_id: userId, tipo: "STATUS", de: t.status, para: input.status, comentario }));
  if (eventos.length) await db.from("tarefa_eventos").insert(eventos);
  return {
    ok: true,
    antes,
    mensagem: puladas ? `${antes.length} atualizada(s); ${puladas} com etapas ficaram como estavam (use as etapas).` : undefined,
  };
}

export async function reatribuirTarefasCore(
  db: Db,
  userId: string,
  input: { ids: string[]; responsavelId: string | null },
): Promise<Falha | { ok: true; antes: { id: string; responsavel_id: string | null }[] }> {
  if (!input.ids.length) return { error: "Nenhuma tarefa selecionada." };
  const { data: antes } = await db.from("tarefas").select("id, responsavel_id").in("id", input.ids);
  const { error } = await db.from("tarefas").update({ responsavel_id: input.responsavelId }).in("id", input.ids);
  if (error) return { error: error.message };
  const lista = (antes ?? []) as { id: string; responsavel_id: string | null }[];
  const eventos = lista
    .filter((t) => t.responsavel_id !== input.responsavelId)
    .map((t) => ({ tarefa_id: t.id, user_id: userId, tipo: "RESPONSAVEL", de: t.responsavel_id, para: input.responsavelId }));
  if (eventos.length) await db.from("tarefa_eventos").insert(eventos);
  return { ok: true, antes: lista };
}

/** Comentário entra no histórico (não sobrescreve nada) e vira o resumo da tarefa. */
export async function comentarTarefaCore(
  db: Db,
  userId: string,
  input: { tarefaId: string; texto: string },
): Promise<Falha | { ok: true; eventoId: string }> {
  const texto = input.texto.trim();
  if (!texto) return { error: "Escreva o comentário." };
  const { data, error } = await db
    .from("tarefa_eventos")
    .insert({ tarefa_id: input.tarefaId, user_id: userId, tipo: "COMENTARIO", comentario: texto.slice(0, 4000) })
    .select("id")
    .single();
  if (error) return { error: error.message };
  await db.from("tarefas").update({ comentario: texto.slice(0, 300) }).eq("id", input.tarefaId);
  return { ok: true, eventoId: data.id as string };
}

/** Marca/desmarca uma etapa; a tarefa avança (ou volta) e a cascata troca o dono. */
export async function marcarEtapaCore(
  db: Db,
  userId: string,
  input: { tarefaId: string; etapaId: string; feita: boolean },
): Promise<Falha | { ok: true }> {
  if (input.feita) {
    const { data: def } = await db.from("tarefa_modelo_etapas").select("fonte_automatica").eq("id", input.etapaId).maybeSingle();
    if (def && FONTES_PAGAMENTO.includes(def.fonte_automatica as FonteAutomatica)) {
      return { error: "Essa etapa só se conclui pela verificação de pagamento (botão Verificar pagamento)." };
    }
  }
  const { error } = await db
    .from("tarefa_etapas")
    .update(
      input.feita
        ? { concluida_em: new Date().toISOString(), concluida_por: userId, automatica: false }
        : { concluida_em: null, concluida_por: null, automatica: false },
    )
    .eq("tarefa_id", input.tarefaId)
    .eq("etapa_id", input.etapaId);
  if (error) return { error: error.message };
  await db.from("tarefa_eventos").insert({
    tarefa_id: input.tarefaId,
    user_id: userId,
    tipo: "ETAPA",
    para: input.feita ? "FEITA" : "DESFEITA",
    comentario: input.etapaId,
  });
  try {
    await recalcularTarefas(db, [input.tarefaId], { reabrir: !input.feita });
  } catch (e) {
    return { error: e instanceof Error ? e.message : String(e) };
  }
  return { ok: true };
}

/** Marca a etapa atual da tarefa; devolve qual etapa foi (para desfazer). */
export async function marcarEtapaAtualCore(
  db: Db,
  userId: string,
  tarefaId: string,
): Promise<Falha | { ok: true; etapaId: string; etapaNome: string }> {
  const { data: t } = await db.from("tarefas").select("modelo_id, etapa_atual").eq("id", tarefaId).maybeSingle();
  if (!t || t.etapa_atual == null) return { error: "Tarefa sem etapa pendente." };
  const { data: e } = await db
    .from("tarefa_modelo_etapas")
    .select("id, nome")
    .eq("modelo_id", t.modelo_id)
    .eq("ordem", t.etapa_atual)
    .maybeSingle();
  if (!e) return { error: "Etapa não encontrada." };
  const r = await marcarEtapaCore(db, userId, { tarefaId, etapaId: e.id as string, feita: true });
  if ("error" in r) return r;
  return { ok: true, etapaId: e.id as string, etapaNome: e.nome as string };
}

export async function criarTarefaAvulsaCore(
  db: Db,
  userId: string,
  input: {
    companyId: string;
    titulo: string;
    descricao: string | null;
    departamentoId: string;
    responsavelId: string | null;
    prazo: string; // YYYY-MM-DD
    prazoLegal: string | null;
  },
): Promise<Falha | { ok: true; id: string; responsavelId: string | null }> {
  const titulo = input.titulo.trim();
  if (!titulo) return { error: "Dê um título à tarefa." };
  if (!input.companyId) return { error: "Escolha a empresa." };
  if (!input.departamentoId) return { error: "Escolha o departamento." };
  if (!/^\d{4}-\d{2}-\d{2}$/.test(input.prazo)) return { error: "Informe o prazo." };
  if (input.prazoLegal && !/^\d{4}-\d{2}-\d{2}$/.test(input.prazoLegal)) return { error: "Prazo legal inválido." };
  let responsavel = input.responsavelId;
  if (!responsavel) {
    const { data } = await db
      .from("tarefa_responsaveis")
      .select("user_id")
      .eq("company_id", input.companyId)
      .eq("departamento_id", input.departamentoId)
      .maybeSingle();
    responsavel = (data?.user_id as string | undefined) ?? null;
  }
  const { data, error } = await db
    .from("tarefas")
    .insert({
      modelo_id: null,
      titulo: titulo.slice(0, 200),
      descricao: input.descricao?.trim() || null,
      company_id: input.companyId,
      competencia: input.prazo.slice(0, 7),
      departamento_id: input.departamentoId,
      responsavel_id: responsavel,
      prazo_meta: input.prazo,
      prazo_legal: input.prazoLegal || input.prazo,
      criada_por: userId,
    })
    .select("id")
    .single();
  if (error) return { error: error.message };
  await db.from("tarefa_eventos").insert({ tarefa_id: data.id, user_id: userId, tipo: "CRIADA" });
  return { ok: true, id: data.id as string, responsavelId: responsavel };
}
