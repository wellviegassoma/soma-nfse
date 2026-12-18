"use server";

import { revalidatePath } from "next/cache";
import { after } from "next/server";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { requireUser, temPermissao } from "@/lib/auth";
import { hojeBrasilia } from "@/lib/competencia";
import { uuidLike } from "@/lib/zod-helpers";
import { extrairPedido } from "@/lib/pedido-nota/extrair";
import { devolverNotaAoCliente } from "@/lib/pedido-nota/devolver";
import { atualizarStatusPedido, carregarItemPedido, emitirItemPedido } from "@/lib/pedido-nota/emitir-item";

// Fase 3 do pedido de nota (docs/pedido-nota-ia.md): ações do painel
// /admin/pedidos-nota. A emissão NÃO tem caminho próprio: "Aprovar e emitir"
// monta o mesmo FormData da tela Emitir Nota e chama issueNfse — mesmas
// permissões (notas.emitir na empresa), trava retroativa, retenções,
// inscrição municipal aprendida, procuração e auditoria.

export type AcaoState = { error?: string; ok?: string } | undefined;

const caminho = (pedidoId: string) => `/admin/pedidos-nota/${pedidoId}`;

async function exigirEmissor(companyId: string | null): Promise<string | null> {
  await requireUser();
  if (!(await temPermissao("notas.emitir", companyId ?? undefined))) {
    return "Sem permissão para emitir notas dessa empresa.";
  }
  return null;
}

// ---------------------------------------------------------------------------
// Contador da aba "Pedidos de Nota"
// ---------------------------------------------------------------------------

/** Status que esperam alguém do time (o filtro "Para resolver", menos "IA lendo"). */
const STATUS_PENDENTE = ["RECEBIDO", "AGUARDANDO_APROVACAO", "PARCIAL", "ERRO"];

/** Quantos pedidos esperam o time. Usado pelo selo da aba (atualiza a cada minuto). */
export async function contarPedidosPendentes(): Promise<number> {
  if (!(await temPermissao("notas.emitir"))) return 0;
  const supabase = await createClient();
  const { count } = await supabase
    .from("pedidos_nota")
    .select("id", { count: "exact", head: true })
    .in("status", STATUS_PENDENTE);
  return count ?? 0;
}

// ---------------------------------------------------------------------------
// Empresa
// ---------------------------------------------------------------------------

export async function definirEmpresaPedido(_prev: AcaoState, formData: FormData): Promise<AcaoState> {
  const parsed = z.object({ pedidoId: uuidLike, companyId: uuidLike }).safeParse({
    pedidoId: formData.get("pedidoId"),
    companyId: formData.get("companyId"),
  });
  if (!parsed.success) return { error: "Escolha uma empresa." };
  const { pedidoId, companyId } = parsed.data;
  const negado = await exigirEmissor(companyId);
  if (negado) return { error: negado };

  const supabase = await createClient();
  const { data: empresa } = await supabase.from("companies").select("ativa").eq("id", companyId).maybeSingle();
  if (!empresa) return { error: "Empresa não encontrada." };
  if (!empresa.ativa) return { error: "Essa empresa está inativa (baixada). Escolha outra." };
  const { data: pedido } = await supabase
    .from("pedidos_nota")
    .select("id, status, origem, origem_contact_id, contato_nome")
    .eq("id", pedidoId)
    .maybeSingle();
  if (!pedido) return { error: "Pedido não encontrado." };
  if (!["RECEBIDO", "ERRO", "AGUARDANDO_APROVACAO"].includes(pedido.status)) {
    return { error: "Esse pedido já está em emissão ou concluído." };
  }
  const { count: emitidos } = await supabase
    .from("pedido_nota_itens")
    .select("id", { count: "exact", head: true })
    .eq("pedido_id", pedidoId)
    .in("status", ["APROVADO", "EMITIDO"]);
  if (emitidos) return { error: "Esse pedido já tem nota aprovada; não dá para trocar a empresa." };

  await supabase
    .from("pedidos_nota")
    .update({ company_id: companyId, empresa_fonte: "PAINEL", status: pedido.status === "ERRO" ? "RECEBIDO" : pedido.status })
    .eq("id", pedidoId);
  // Aprende: soma a empresa ao grupo/contato (aparece em Dados fiscais →
  // Grupos do WhatsApp). Um grupo pode ter várias empresas.
  await supabase.from("pedido_nota_vinculos").upsert(
    {
      origem: pedido.origem,
      origem_contact_id: pedido.origem_contact_id,
      company_id: companyId,
      fonte: "PAINEL",
      pedido_id: pedidoId,
      grupo_nome: pedido.contato_nome,
    },
    { onConflict: "origem,origem_contact_id,company_id", ignoreDuplicates: true },
  );

  try {
    const r = await extrairPedido(pedidoId);
    revalidatePath(caminho(pedidoId));
    return { ok: r.motivo === "ok" ? `Empresa definida. ${r.itens} rascunho(s) gerado(s).` : `Empresa definida (${r.motivo}).` };
  } catch (e) {
    revalidatePath(caminho(pedidoId));
    return { error: `Empresa definida, mas a IA falhou: ${e instanceof Error ? e.message : "erro"}. Tente "Ler de novo".` };
  }
}

export async function reextrairPedido(_prev: AcaoState, formData: FormData): Promise<AcaoState> {
  const pedidoId = String(formData.get("pedidoId") ?? "");
  const supabase = await createClient();
  const { data: pedido } = await supabase.from("pedidos_nota").select("company_id").eq("id", pedidoId).maybeSingle();
  if (!pedido) return { error: "Pedido não encontrado." };
  const negado = await exigirEmissor(pedido.company_id);
  if (negado) return { error: negado };
  try {
    const r = await extrairPedido(pedidoId);
    revalidatePath(caminho(pedidoId));
    return r.motivo === "ok" ? { ok: `${r.itens} rascunho(s) gerado(s).` } : { error: r.motivo };
  } catch (e) {
    revalidatePath(caminho(pedidoId));
    return { error: e instanceof Error ? e.message : "Falha ao ler o pedido." };
  }
}

/**
 * O #nota não achou a mensagem (fora da janela de 72h, chamado errado...):
 * o atendente copia o texto do Digisac e cola aqui. Entra como mais uma
 * mensagem do cliente e a IA lê o pedido de novo.
 */
export async function colarMensagemPedido(_prev: AcaoState, formData: FormData): Promise<AcaoState> {
  const parsed = z
    .object({ pedidoId: uuidLike, texto: z.string().trim().min(3, "Cole a mensagem do cliente.").max(20_000) })
    .safeParse({ pedidoId: formData.get("pedidoId"), texto: formData.get("texto") });
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Mensagem inválida." };
  const { pedidoId, texto } = parsed.data;

  const supabase = await createClient();
  const { data: pedido } = await supabase
    .from("pedidos_nota")
    .select("company_id, status, mensagens")
    .eq("id", pedidoId)
    .maybeSingle();
  if (!pedido) return { error: "Pedido não encontrado." };
  const negado = await exigirEmissor(pedido.company_id);
  if (negado) return { error: negado };
  if (!["RECEBIDO", "ERRO", "AGUARDANDO_APROVACAO"].includes(pedido.status)) {
    return { error: "Esse pedido já está em emissão ou concluído." };
  }

  const agora = new Date().toISOString();
  const mensagens = [
    ...((pedido.mensagens ?? []) as unknown[]),
    { id: `colada-${agora}`, timestamp: agora, tipo: "chat", texto, anexo_index: null, colada: true },
  ];
  const { error } = await supabase
    .from("pedidos_nota")
    .update({ mensagens, status: pedido.status === "ERRO" ? "RECEBIDO" : pedido.status, erro: null })
    .eq("id", pedidoId);
  if (error) return { error: `Não foi possível gravar a mensagem: ${error.message}` };

  if (!pedido.company_id) {
    revalidatePath(caminho(pedidoId));
    return { ok: "Mensagem incluída. Escolha a empresa para a IA ler o pedido." };
  }
  try {
    const r = await extrairPedido(pedidoId);
    revalidatePath(caminho(pedidoId));
    return r.motivo === "ok" ? { ok: `Mensagem incluída. ${r.itens} rascunho(s) gerado(s).` } : { error: r.motivo };
  } catch (e) {
    revalidatePath(caminho(pedidoId));
    return { error: `Mensagem incluída, mas a IA falhou: ${e instanceof Error ? e.message : "erro"}. Tente "Ler de novo".` };
  }
}

export async function descartarPedido(_prev: AcaoState, formData: FormData): Promise<AcaoState> {
  const pedidoId = String(formData.get("pedidoId") ?? "");
  const motivo = String(formData.get("motivo") ?? "").trim() || null;
  const supabase = await createClient();
  const { data: pedido } = await supabase.from("pedidos_nota").select("company_id").eq("id", pedidoId).maybeSingle();
  if (!pedido) return { error: "Pedido não encontrado." };
  const negado = await exigirEmissor(pedido.company_id);
  if (negado) return { error: negado };
  await supabase.from("pedido_nota_itens").update({ status: "DESCARTADO" }).eq("pedido_id", pedidoId).in("status", ["RASCUNHO", "ERRO"]);
  await atualizarStatusPedido(pedidoId, motivo);
  revalidatePath(caminho(pedidoId));
  revalidatePath("/admin/pedidos-nota");
  return { ok: "Pedido descartado." };
}

/**
 * Desfaz o descarte: os rascunhos descartados voltam e o pedido reabre.
 * Se a empresa do pedido estiver inativa (baixada), o pedido volta sem
 * empresa e sem os rascunhos dela, para escolher a certa.
 */
export async function reativarPedido(_prev: AcaoState, formData: FormData): Promise<AcaoState> {
  const pedidoId = String(formData.get("pedidoId") ?? "");
  const supabase = await createClient();
  const { data: pedido } = await supabase
    .from("pedidos_nota")
    .select("company_id, status, company:companies(ativa)")
    .eq("id", pedidoId)
    .maybeSingle();
  if (!pedido) return { error: "Pedido não encontrado." };
  const negado = await exigirEmissor(pedido.company_id);
  if (negado) return { error: negado };
  if (pedido.status !== "DESCARTADO") return { error: "Esse pedido não está descartado." };

  const empresa = Array.isArray(pedido.company) ? pedido.company[0] : pedido.company;
  const empresaInativa = Boolean(pedido.company_id) && empresa?.ativa === false;
  if (empresaInativa || !pedido.company_id) {
    const { error } = await supabase
      .from("pedidos_nota")
      .update({ status: "RECEBIDO", descartado_motivo: null, erro: null, ...(empresaInativa ? { company_id: null, empresa_fonte: null } : {}) })
      .eq("id", pedidoId);
    if (error) return { error: `Não foi possível reativar: ${error.message}` };
  } else {
    await supabase.from("pedido_nota_itens").update({ status: "RASCUNHO" }).eq("pedido_id", pedidoId).eq("status", "DESCARTADO");
    await supabase.from("pedidos_nota").update({ descartado_motivo: null }).eq("id", pedidoId);
    await atualizarStatusPedido(pedidoId);
    const { data: depois } = await supabase.from("pedidos_nota").select("status").eq("id", pedidoId).maybeSingle();
    // Sem rascunho nenhum: volta como recebido, para "Ler de novo".
    if (depois?.status === "DESCARTADO") await supabase.from("pedidos_nota").update({ status: "RECEBIDO" }).eq("id", pedidoId);
  }
  revalidatePath(caminho(pedidoId));
  revalidatePath("/admin/pedidos-nota");
  return {
    ok: empresaInativa
      ? "Pedido reativado. A empresa dele estava inativa: escolha a empresa certa."
      : "Pedido reativado.",
  };
}

// ---------------------------------------------------------------------------
// Itens
// ---------------------------------------------------------------------------

const itemSchema = z.object({
  itemId: uuidLike,
  customerId: z.string().trim().optional(),
  serviceId: z.string().trim().optional(),
  valor: z.string().trim().optional(),
  descricao: z.string().trim().optional(),
  competencia: z.string().trim().optional(),
  // Tomador novo (sem cadastro): nome e documento vindos da mensagem,
  // editáveis no painel; cadastrado na hora de aprovar.
  tomadorNome: z.string().trim().optional(),
  tomadorDocumento: z.string().trim().optional(),
});

function lerValor(v: string | undefined): number | null {
  if (!v) return null;
  const n = Number(v.replace(/\./g, "").replace(",", "."));
  return Number.isFinite(n) && n > 0 ? Math.round(n * 100) / 100 : null;
}

const carregarItem = carregarItemPedido;

/** Grava a edição do analista (sem emitir). */
export async function salvarItem(_prev: AcaoState, formData: FormData): Promise<AcaoState> {
  const parsed = itemSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { error: "Dados inválidos." };
  const item = await carregarItem(parsed.data.itemId);
  if (!item) return { error: "Rascunho não encontrado." };
  const negado = await exigirEmissor(item.companyId);
  if (negado) return { error: negado };
  if (!["RASCUNHO", "ERRO"].includes(item.status)) return { error: "Esse rascunho já foi aprovado." };

  const supabase = await createClient();
  const serviceId = parsed.data.serviceId || null;
  const { data: servico } = serviceId
    ? await supabase.from("services").select("description").eq("id", serviceId).maybeSingle()
    : { data: null };
  // O painel já vem com a descrição padrão do serviço e a data de hoje
  // preenchidas; esses valores padrão gravam como null (= "usar o padrão"),
  // para não contar como edição do analista na métrica do piloto.
  const descricao = parsed.data.descricao || null;
  const competencia = parsed.data.competencia || null;
  const novo = {
    customer_id: parsed.data.customerId || null,
    service_id: serviceId,
    valor: lerValor(parsed.data.valor),
    descricao: descricao && descricao === (servico?.description ?? null) && !item.descricao ? null : descricao,
    competencia: competencia === hojeBrasilia() && !item.competencia ? null : competencia,
    ...(formData.has("tomadorDocumento")
      ? {
          tomador_nome: parsed.data.tomadorNome || null,
          tomador_documento: (parsed.data.tomadorDocumento ?? "").replace(/\D/g, "") || null,
        }
      : {}),
  };
  const mudou =
    ("tomador_nome" in novo && (novo.tomador_nome ?? null) !== (item.tomador_nome ?? null)) ||
    ("tomador_documento" in novo && (novo.tomador_documento ?? null) !== (item.tomador_documento ?? null)) ||
    novo.customer_id !== item.customer_id ||
    novo.service_id !== item.service_id ||
    novo.valor !== (item.valor == null ? null : Number(item.valor)) ||
    (novo.descricao ?? null) !== (item.descricao ?? null) ||
    (novo.competencia ?? null) !== (item.competencia ?? null);

  await supabase
    .from("pedido_nota_itens")
    .update({ ...novo, ...(mudou ? { editado_pelo_humano: true } : {}) })
    .eq("id", item.id);
  revalidatePath(caminho(item.pedido_id));
  return { ok: "Rascunho salvo." };
}

export async function descartarItem(_prev: AcaoState, formData: FormData): Promise<AcaoState> {
  const item = await carregarItem(String(formData.get("itemId") ?? ""));
  if (!item) return { error: "Rascunho não encontrado." };
  const negado = await exigirEmissor(item.companyId);
  if (negado) return { error: negado };
  if (!["RASCUNHO", "ERRO"].includes(item.status)) return { error: "Esse rascunho já foi aprovado." };
  const supabase = await createClient();
  await supabase.from("pedido_nota_itens").update({ status: "DESCARTADO" }).eq("id", item.id);
  await atualizarStatusPedido(item.pedido_id);
  revalidatePath(caminho(item.pedido_id));
  return { ok: "Rascunho descartado." };
}

/**
 * Salva o que está no formulário e emite (lib/pedido-nota/emitir-item.ts —
 * mesmo núcleo do "emitir" do Assistente no WhatsApp).
 */
export async function aprovarEEmitirItem(prev: AcaoState, formData: FormData): Promise<AcaoState> {
  const salvo = await salvarItem(prev, formData);
  if (salvo?.error) return salvo;

  const itemId = String(formData.get("itemId") ?? "");
  const r = await emitirItemPedido(itemId, { cadastrarTomador: formData.get("cadastrarTomador") === "1" });
  if (!r.ok) {
    if (r.tentouEmitir && r.pedidoId) revalidatePath(caminho(r.pedidoId));
    return { error: r.error };
  }
  // PDF/XML para o cliente no Digisac — fora do caminho da resposta.
  after(async () => {
    const d = await devolverNotaAoCliente(itemId).catch((e) => ({ enviado: false, motivo: String(e) }));
    console.log("[pedido-nota] devolução:", d.motivo);
  });
  revalidatePath(caminho(r.pedidoId));
  revalidatePath("/admin/pedidos-nota");
  return { ok: "Nota emitida." };
}
