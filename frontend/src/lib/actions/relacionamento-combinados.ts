"use server";

// Ações sobre os combinados do Relacionamento (docs/relacionamento.md, 21/12/2026).
// RLS: muda quem vê a ficha da reunião (sócios e responsável do cliente) ou o
// próprio dono do combinado. Cada ação deixa um evento em combinado_eventos.

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { requirePermissao, requireUser } from "@/lib/auth";
import { eventosDoCombinado, type EventoCombinado } from "@/lib/relacionamento-combinados";
import { uuidLike } from "@/lib/zod-helpers";

type Resultado = { error?: string };
const SEM_PERMISSAO = "Só o dono do combinado, os sócios e o responsável do cliente mexem nele.";
const data = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Data inválida.");

async function revalidar(companyId: string | null) {
  revalidatePath("/admin/relacionamento", "layout");
  if (companyId) revalidatePath(`/admin/empresas/${companyId}/relacionamento`);
}

async function mexer(
  itemId: string,
  patch: Record<string, unknown>,
  evento: { tipo: EventoCombinado["tipo"]; canal?: string | null; nota?: string | null; prazoAnterior?: string | null; prazoNovo?: string | null },
): Promise<Resultado> {
  await requirePermissao("relacionamento.ver");
  const user = await requireUser();
  if (!uuidLike.safeParse(itemId).success) return { error: "Combinado inválido." };
  const supabase = await createClient();
  const base = () => (Object.keys(patch).length ? supabase.from("reuniao_itens").update(patch) : supabase.from("reuniao_itens").select("company_id"));
  const { data: rows, error } = await base()
    .eq("id", itemId)
    .eq("status", "APROVADO")
    .neq("tipo", "DECISAO")
    .select("company_id");
  if (error || !rows?.length) return { error: SEM_PERMISSAO };
  const { error: errEvento } = await supabase.from("combinado_eventos").insert({
    item_id: itemId,
    tipo: evento.tipo,
    canal: evento.canal ?? null,
    nota: evento.nota?.trim() || null,
    prazo_anterior: evento.prazoAnterior ?? null,
    prazo_novo: evento.prazoNovo ?? null,
    user_id: user.id,
  });
  if (errEvento && Object.keys(patch).length === 0) return { error: SEM_PERMISSAO };
  await revalidar(rows[0].company_id as string | null);
  return {};
}

export async function concluirCombinado(itemId: string, nota?: string): Promise<Resultado> {
  const user = await requireUser();
  return mexer(itemId, { situacao: "CONCLUIDO", concluido_em: new Date().toISOString(), concluido_por: user.id }, { tipo: "CONCLUIDO", nota });
}

export async function cancelarCombinado(itemId: string, motivo: string): Promise<Resultado> {
  if (motivo.trim().length < 3) return { error: "Diga por que não vale mais." };
  const user = await requireUser();
  return mexer(itemId, { situacao: "CANCELADO", concluido_em: new Date().toISOString(), concluido_por: user.id }, { tipo: "CANCELADO", nota: motivo });
}

export async function reabrirCombinado(itemId: string): Promise<Resultado> {
  return mexer(itemId, { situacao: "ABERTO", concluido_em: null, concluido_por: null }, { tipo: "REABERTO" });
}

const cobrancaSchema = z.object({
  itemId: uuidLike,
  canal: z.enum(["WHATSAPP", "EMAIL", "TELEFONE", "REUNIAO", "OUTRO"]),
  nota: z.string().trim().max(500).optional(),
  novoPrazo: data.optional(),
});

/** Registra que o cliente foi cobrado (e, se ele prometeu nova data, já adia). */
export async function registrarCobranca(input: z.input<typeof cobrancaSchema>): Promise<Resultado> {
  const p = cobrancaSchema.safeParse(input);
  if (!p.success) return { error: p.error.issues[0]?.message ?? "Dados inválidos." };
  const supabase = await createClient();
  const { data: atual } = await supabase.from("reuniao_itens").select("cobrancas, prazo").eq("id", p.data.itemId).maybeSingle();
  if (!atual) return { error: "Combinado não encontrado." };
  const patch: Record<string, unknown> = { cobrancas: (atual.cobrancas ?? 0) + 1, ultima_cobranca_em: new Date().toISOString() };
  if (p.data.novoPrazo) patch.prazo = p.data.novoPrazo;
  return mexer(p.data.itemId, patch, {
    tipo: "COBRANCA",
    canal: p.data.canal,
    nota: p.data.nota,
    prazoAnterior: p.data.novoPrazo ? (atual.prazo as string | null) : null,
    prazoNovo: p.data.novoPrazo ?? null,
  });
}

export async function adiarCombinado(itemId: string, novoPrazo: string, motivo: string): Promise<Resultado> {
  if (!data.safeParse(novoPrazo).success) return { error: "Data inválida." };
  if (motivo.trim().length < 3) return { error: "Diga o motivo do novo prazo." };
  const supabase = await createClient();
  const { data: atual } = await supabase.from("reuniao_itens").select("prazo").eq("id", itemId).maybeSingle();
  if (!atual) return { error: "Combinado não encontrado." };
  return mexer(itemId, { prazo: novoPrazo }, { tipo: "ADIAMENTO", nota: motivo, prazoAnterior: atual.prazo as string | null, prazoNovo: novoPrazo });
}

const editarSchema = z.object({
  itemId: uuidLike,
  responsavelId: uuidLike.optional(),
  acompanhamento: z.enum(["COBRAR", "ACOMPANHAR"]).optional(),
  texto: z.string().trim().min(2).max(300).optional(),
});

export async function editarCombinado(input: z.input<typeof editarSchema>): Promise<Resultado> {
  const p = editarSchema.safeParse(input);
  if (!p.success) return { error: p.error.issues[0]?.message ?? "Dados inválidos." };
  const patch: Record<string, unknown> = {};
  const partes: string[] = [];
  if (p.data.responsavelId) {
    patch.responsavel_id = p.data.responsavelId;
    partes.push("trocou o dono");
  }
  if (p.data.acompanhamento) {
    patch.acompanhamento = p.data.acompanhamento;
    partes.push(p.data.acompanhamento === "COBRAR" ? "passou a cobrar" : "passou a só acompanhar");
  }
  if (p.data.texto) {
    patch.texto = p.data.texto;
    partes.push("editou o texto");
  }
  if (partes.length === 0) return {};
  return mexer(p.data.itemId, patch, { tipo: "NOTA", nota: partes.join(", ") });
}

export async function comentarCombinado(itemId: string, nota: string): Promise<Resultado> {
  if (nota.trim().length < 2) return { error: "Escreva a nota." };
  return mexer(itemId, {}, { tipo: "NOTA", nota });
}

export async function carregarEventosCombinado(itemId: string): Promise<EventoCombinado[]> {
  await requirePermissao("relacionamento.ver");
  if (!uuidLike.safeParse(itemId).success) return [];
  return eventosDoCombinado(itemId);
}
