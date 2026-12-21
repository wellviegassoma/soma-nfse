import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { ETAPAS } from "@/lib/certificado-acompanhamento";

// Núcleo das ações do Lote B (docs/alfred-acoes.md, 21/12/2026): achados dos
// agentes, acompanhamento de certificado e ISS emitido por fora. Recebem o
// banco e quem fez: a tela chama com a sessão, o Alfred pelo WhatsApp. Cada
// uma devolve o estado de antes, para o "desfaz".
// (Legalização fica em lib/legalizacao-acoes.ts.)

type Db = SupabaseClient;
export type Falha = { error: string };

// ------------------------------------------------------------------ achados

export type FeedbackAchado = "PROCEDE" | "NAO_PROCEDE" | "JA_SABIA";

type AchadoAntes = {
  id: string;
  agente: string;
  status: string;
  resolvido_por: string | null;
  resolvido_em: string | null;
  feedback: string | null;
  feedback_por: string | null;
  feedback_em: string | null;
  feedback_nota: string | null;
};
const COLS_ACHADO = "id, agente, status, resolvido_por, resolvido_em, feedback, feedback_por, feedback_em, feedback_nota";

/** "Não procede" silencia: a mesma chave não volta (e conta contra a precisão). */
export async function avaliarAchadoCore(
  db: Db,
  userId: string,
  input: { id: string; feedback: FeedbackAchado; nota?: string | null },
): Promise<Falha | { ok: true; antes: AchadoAntes }> {
  const { data: antes } = await db.from("agente_achados").select(COLS_ACHADO).eq("id", input.id).maybeSingle();
  if (!antes) return { error: "Achado não encontrado." };
  const agora = new Date().toISOString();
  const { error } = await db
    .from("agente_achados")
    .update({
      feedback: input.feedback,
      feedback_por: userId,
      feedback_em: agora,
      feedback_nota: input.nota?.trim() || null,
      ...(input.feedback === "NAO_PROCEDE" ? { status: "SILENCIADO", resolvido_por: "PESSOA", resolvido_em: agora } : {}),
    })
    .eq("id", input.id);
  if (error) return { error: error.message };
  return { ok: true, antes: antes as AchadoAntes };
}

export async function resolverAchadoCore(db: Db, id: string): Promise<Falha | { ok: true; antes: AchadoAntes | null }> {
  const { data: antes } = await db.from("agente_achados").select(COLS_ACHADO).eq("id", id).maybeSingle();
  const { error } = await db
    .from("agente_achados")
    .update({ status: "RESOLVIDO", resolvido_por: "PESSOA", resolvido_em: new Date().toISOString() })
    .eq("id", id)
    .eq("status", "ABERTO");
  if (error) return { error: error.message };
  return { ok: true, antes: (antes as AchadoAntes | null) ?? null };
}

/** Desfaz: devolve o achado ao estado de antes. */
export async function restaurarAchado(db: Db, antes: AchadoAntes): Promise<string | null> {
  const { id, agente: _agente, ...campos } = antes;
  void _agente;
  const { error } = await db.from("agente_achados").update(campos).eq("id", id);
  return error?.message ?? null;
}

// ----------------------------------------------- acompanhamento de certificado

export type EtapaCertificado = (typeof ETAPAS)[number];

type AcompAntes = {
  company_id: string;
  status: string;
  referente_vencimento: string | null;
  observacao: string | null;
  proximo_contato: string | null;
};

/**
 * Grava a etapa de uma ou várias empresas e registra no histórico. O
 * vencimento de referência vem do certificado atual no banco.
 */
export async function atualizarAcompanhamentoCore(
  db: Db,
  userId: string,
  input: { companyIds: string[]; status: EtapaCertificado; observacao?: string; proximoContato?: string },
): Promise<Falha | { ok: true; atualizadas: number; antes: AcompAntes[]; novas: string[] }> {
  const { companyIds, status, observacao, proximoContato } = input;
  const [{ data: certificados, error: errCert }, { data: atuais, error: errAtuais }] = await Promise.all([
    db.from("certificates").select("company_id, expires_at").in("company_id", companyIds),
    db
      .from("certificado_acompanhamentos")
      .select("company_id, status, referente_vencimento, observacao, proximo_contato")
      .in("company_id", companyIds),
  ]);
  if (errCert || errAtuais) return { error: "Não foi possível ler os certificados." };

  const vencimentoPorEmpresa = new Map((certificados ?? []).map((c) => [c.company_id as string, c.expires_at as string]));
  const atualPorEmpresa = new Map(((atuais ?? []) as AcompAntes[]).map((a) => [a.company_id, a]));
  const agora = new Date().toISOString();

  const linhas = companyIds.map((companyId) => {
    const referente = vencimentoPorEmpresa.get(companyId) ?? null;
    const atual = atualPorEmpresa.get(companyId);
    // Observação/próximo contato de outro ciclo não carregam pro novo.
    const mesmoCiclo =
      atual &&
      (atual.referente_vencimento && referente
        ? new Date(atual.referente_vencimento).getTime() === new Date(referente).getTime()
        : atual.referente_vencimento === referente);
    return {
      company_id: companyId,
      status,
      referente_vencimento: referente,
      observacao: observacao !== undefined ? observacao || null : mesmoCiclo ? atual.observacao : null,
      proximo_contato: proximoContato !== undefined ? proximoContato || null : mesmoCiclo ? atual.proximo_contato : null,
    };
  });

  const { error } = await db
    .from("certificado_acompanhamentos")
    .upsert(
      linhas.map((l) => ({ ...l, atualizado_por: userId, atualizado_em: agora })),
      { onConflict: "company_id" },
    );
  if (error) return { error: "Não foi possível salvar o acompanhamento." };

  const { error: errEventos } = await db
    .from("certificado_acompanhamento_eventos")
    .insert(linhas.map((l) => ({ ...l, criado_por: userId, criado_em: agora })));
  if (errEventos) return { error: "Etapa salva, mas o histórico não foi registrado." };

  return {
    ok: true,
    atualizadas: companyIds.length,
    antes: [...atualPorEmpresa.values()],
    novas: companyIds.filter((id) => !atualPorEmpresa.has(id)),
  };
}

/** Desfaz: volta cada empresa à etapa anterior (ou tira o acompanhamento que não existia). */
export async function restaurarAcompanhamentos(db: Db, userId: string, antes: AcompAntes[], novas: string[]): Promise<string | null> {
  const agora = new Date().toISOString();
  if (antes.length) {
    const { error } = await db
      .from("certificado_acompanhamentos")
      .upsert(antes.map((a) => ({ ...a, atualizado_por: userId, atualizado_em: agora })), { onConflict: "company_id" });
    if (error) return error.message;
    await db.from("certificado_acompanhamento_eventos").insert(antes.map((a) => ({ ...a, criado_por: userId, criado_em: agora })));
  }
  if (novas.length) {
    const { error } = await db.from("certificado_acompanhamentos").delete().in("company_id", novas);
    if (error) return error.message;
  }
  return null;
}

// --------------------------------------------------------- ISS emitido por fora

const COMPETENCIA = /^\d{4}-\d{2}$/;

/** Guia de ISS emitida fora do sistema. Não sobrescreve marcação "sistema". */
export async function marcarIssPorForaCore(
  db: Db,
  userId: string | null,
  input: { companyId: string; competencia: string; observacao: string | null },
): Promise<Falha | { ok: true; jaManual: boolean }> {
  if (!COMPETENCIA.test(input.competencia)) return { error: "Competência inválida." };
  const { data: existente } = await db
    .from("iss_fechamentos")
    .select("origem")
    .eq("company_id", input.companyId)
    .eq("competencia", input.competencia)
    .maybeSingle();
  if (existente?.origem === "sistema") return { error: "Essa guia já está marcada como emitida pelo sistema." };
  const { error } = await db.from("iss_fechamentos").upsert(
    {
      company_id: input.companyId,
      competencia: input.competencia,
      origem: "manual",
      valor_guia: null,
      observacao: input.observacao?.trim() || null,
      marcado_em: new Date().toISOString(),
      marcado_por: userId,
    },
    { onConflict: "company_id,competencia" },
  );
  if (error) return { error: error.message };
  return { ok: true, jaManual: existente?.origem === "manual" };
}

/** Desfaz só a marcação manual — a do sistema reflete uma guia que saiu daqui. */
export async function desmarcarIssPorForaCore(db: Db, companyId: string, competencia: string): Promise<Falha | { ok: true }> {
  if (!COMPETENCIA.test(competencia)) return { error: "Competência inválida." };
  const { error } = await db
    .from("iss_fechamentos")
    .delete()
    .eq("company_id", companyId)
    .eq("competencia", competencia)
    .eq("origem", "manual");
  if (error) return { error: error.message };
  return { ok: true };
}
