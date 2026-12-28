"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { requireSuperAdmin, requireUser } from "@/lib/auth";
import { rodarHeimdall } from "@/lib/agentes/heimdall";
import { rodarAgente } from "@/lib/agentes/fabrica";
import { rodarSherlock } from "@/lib/agentes/sherlock";
import { rodarNorma } from "@/lib/agentes/norma";
import { rodarRui } from "@/lib/agentes/rui";
import { rodarDrucker } from "@/lib/agentes/drucker";

// Ações do painel /admin/agentes (só super admin, como as tabelas).

const feedbackSchema = z.object({
  id: z.string().uuid(),
  feedback: z.enum(["PROCEDE", "NAO_PROCEDE", "JA_SABIA"]),
  nota: z.string().max(1000).optional(),
});

/**
 * Avaliação de um achado. "Não procede" silencia: a mesma chave não volta
 * a aparecer (e conta contra a precisão do agente).
 */
export async function avaliarAchado(input: z.infer<typeof feedbackSchema>): Promise<{ error?: string }> {
  await requireSuperAdmin();
  const user = await requireUser();
  const p = feedbackSchema.safeParse(input);
  if (!p.success) return { error: "Avaliação inválida." };
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("agente_achados")
    .update({
      feedback: p.data.feedback,
      feedback_por: user.id,
      feedback_em: new Date().toISOString(),
      feedback_nota: p.data.nota?.trim() || null,
      ...(p.data.feedback === "NAO_PROCEDE" ? { status: "SILENCIADO", resolvido_por: "PESSOA", resolvido_em: new Date().toISOString() } : {}),
    })
    .eq("id", p.data.id)
    .select("agente")
    .single();
  if (error) return { error: error.message };
  revalidatePath("/admin/agentes");
  revalidatePath(`/admin/agentes/${data.agente}`);
  return {};
}

/** Marca como resolvido à mão (o agente também resolve sozinho quando o problema some). */
export async function resolverAchado(id: string): Promise<{ error?: string }> {
  await requireSuperAdmin();
  if (!z.string().uuid().safeParse(id).success) return { error: "Achado inválido." };
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("agente_achados")
    .update({ status: "RESOLVIDO", resolvido_por: "PESSOA", resolvido_em: new Date().toISOString() })
    .eq("id", id)
    .eq("status", "ABERTO")
    .select("agente")
    .maybeSingle();
  if (error) return { error: error.message };
  revalidatePath("/admin/agentes");
  if (data) revalidatePath(`/admin/agentes/${data.agente}`);
  return {};
}

/**
 * Desfaz "Marcar resolvido" ou "Não procede" clicado por engano. O "Não
 * procede" é apagado junto (senão seguiria contando contra a precisão).
 * O que o próprio agente resolveu não reabre: ele fecharia de novo na
 * próxima rodada, porque o problema sumiu.
 */
export async function reabrirAchado(id: string): Promise<{ error?: string }> {
  await requireSuperAdmin();
  if (!z.string().uuid().safeParse(id).success) return { error: "Achado inválido." };
  const supabase = await createClient();
  const { data: atual, error: erroLeitura } = await supabase
    .from("agente_achados")
    .select("agente, status, resolvido_por, feedback")
    .eq("id", id)
    .maybeSingle();
  if (erroLeitura) return { error: erroLeitura.message };
  if (!atual) return { error: "Achado não encontrado." };
  if (atual.status === "ABERTO") return { error: "Esse achado já está aberto." };
  if (atual.resolvido_por !== "PESSOA") return { error: "Esse achado foi resolvido pelo próprio agente: o problema sumiu." };

  const { data, error } = await supabase
    .from("agente_achados")
    .update({
      status: "ABERTO",
      resolvido_por: null,
      resolvido_em: null,
      ...(atual.feedback === "NAO_PROCEDE" ? { feedback: null, feedback_por: null, feedback_em: null, feedback_nota: null } : {}),
    })
    .eq("id", id)
    .eq("status", atual.status)
    .select("id")
    .maybeSingle();
  // Índice único: só um achado aberto por problema.
  if (error?.code === "23505") return { error: "O agente já abriu esse problema de novo — veja em Achados abertos." };
  if (error) return { error: error.message };
  if (!data) return { error: "Esse achado mudou enquanto a tela estava aberta. Atualize a página." };
  revalidatePath("/admin/agentes");
  revalidatePath(`/admin/agentes/${atual.agente}`);
  return {};
}

/** "Rodar agora" — Heimdall e Sherlock. */
export async function rodarAgenteAgora(chave: string): Promise<{ error?: string; ok?: string }> {
  await requireSuperAdmin();
  const user = await requireUser();
  if (chave === "rui") {
    // Botão: classifica e julga; a Situação Fiscal (paga) fica com o cron dos dias 1 a 4.
    const r = await rodarRui(createAdminClient(), "MANUAL", { pedidoPor: user.id, orcamentoMs: 100_000 });
    revalidatePath("/admin/agentes");
    revalidatePath("/admin/agentes/rui");
    if (r.status === "ERRO") return { error: `A rodada deu erro: ${r.erro ?? "veja as execuções"}` };
    return { ok: `${r.classificadas} mensagem(ns) classificada(s), ${r.informativosResolvidos} informativa(s) resolvida(s) · ${r.achados} achado(s): ${r.novos} novo(s), ${r.resolvidos} resolvido(s).` };
  }
  if (chave === "drucker") {
    // Botão: só as regras. O parecer (IA) é pedido em Produtividade → Drucker.
    const r = await rodarDrucker(createAdminClient(), "MANUAL", { pedidoPor: user.id });
    revalidatePath("/admin/agentes");
    revalidatePath("/admin/agentes/drucker");
    if (r.status === "ERRO") return { error: `A rodada deu erro: ${r.erro ?? "veja as execuções"}` };
    return { ok: `${r.achados} achado(s): ${r.novos} novo(s), ${r.resolvidos} resolvido(s).` };
  }
  if (chave === "norma") {
    const r = await rodarNorma(createAdminClient(), "MANUAL", user.id, 100_000);
    revalidatePath("/admin/agentes");
    revalidatePath("/admin/agentes/norma");
    if (r.status === "ERRO") return { error: `A rodada deu erro: ${r.erro ?? "veja as execuções"}` };
    const rec = r.receita.naFila ? ` · Receita: ${r.receita.ok} atualizada(s)${r.receita.restantes ? `, ${r.receita.restantes} na próxima` : ""}` : "";
    return { ok: `${r.achados} achado(s): ${r.novos} novo(s), ${r.resolvidos} resolvido(s)${rec}.` };
  }
  if (chave === "sherlock") {
    const r = await rodarSherlock(createAdminClient(), "MANUAL", user.id, 100_000);
    revalidatePath("/admin/agentes");
    revalidatePath("/admin/agentes/sherlock");
    if (r.status === "ERRO") return { error: `A rodada deu erro: ${r.erro ?? "veja as execuções"}` };
    return { ok: `${r.lidas} nota(s) lida(s), ${r.ia} pela IA · ${r.achados} achado(s): ${r.novos} novo(s), ${r.resolvidos} resolvido(s) · cobertura ${r.cobertura}.` };
  }
  // Agente da fábrica do Alfred (docs/alfred-poderes.md, C).
  const admin = createAdminClient();
  const { data: fab } = await admin.from("agentes").select("configuravel").eq("chave", chave).maybeSingle();
  if (fab?.configuravel) {
    const r = await rodarAgente(admin, chave, { origem: "MANUAL", pedidoPor: user.id });
    revalidatePath("/admin/agentes");
    revalidatePath(`/admin/agentes/${chave}`);
    return r.ok ? { ok: r.texto.slice(0, 600) } : { error: r.texto };
  }
  if (chave !== "heimdall") return { error: "Este agente ainda não roda pelo painel." };
  const r = await rodarHeimdall(createAdminClient(), "MANUAL", user.id);
  revalidatePath("/admin/agentes");
  revalidatePath("/admin/agentes/heimdall");
  if (r.status === "ERRO") return { error: "A rodada deu erro — veja a lista de execuções." };
  const pulos = r.pulados.length ? ` · ${r.pulados.length} checagem(ns) pulada(s)` : "";
  return { ok: `${r.achados} achado(s): ${r.novos} novo(s), ${r.resolvidos} resolvido(s)${pulos}.` };
}
