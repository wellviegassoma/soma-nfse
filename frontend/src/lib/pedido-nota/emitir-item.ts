import "server-only";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { requireUser } from "@/lib/auth";
import { hojeBrasilia } from "@/lib/competencia";
import { issueNfse } from "@/lib/actions/notas";
import { cadastrarTomadorNovo } from "@/lib/pedido-nota/tomador-novo";

// Emissão de um rascunho de pedido de nota — o mesmo caminho para o botão
// "Aprovar e emitir" do painel (lib/actions/pedidos-nota.ts) e para o
// "emitir" do Assistente no WhatsApp (lib/whatsapp-assistente/nota.ts).
//
// A emissão NÃO tem caminho próprio: monta o mesmo FormData da tela Emitir
// Nota e chama issueNfse — mesmas permissões (notas.emitir na empresa), trava
// retroativa, retenções, inscrição municipal aprendida, procuração e
// auditoria. Roda na sessão do usuário (cookie no painel; no WhatsApp, a
// sessão aberta por lib/supabase/sessao-servidor.ts).
//
// Este arquivo não pode ser "use server": tudo que um arquivo "use server"
// exporta vira endpoint público.

export async function carregarItemPedido(itemId: string) {
  const supabase = await createClient();
  const { data } = await supabase
    .from("pedido_nota_itens")
    .select(
      "id, pedido_id, status, customer_id, tomador_nome, tomador_documento, service_id, valor, descricao, competencia, iss_retido, aliquota_iss, irrf_pct, csrf_pct, inss_pct, pedido:pedidos_nota(company_id)",
    )
    .eq("id", itemId)
    .maybeSingle();
  if (!data) return null;
  const pedido = Array.isArray(data.pedido) ? data.pedido[0] : data.pedido;
  return { ...data, companyId: (pedido?.company_id as string | null) ?? null };
}

export type ResultadoEmissaoItem =
  | { ok: true; pedidoId: string; dpsId: string }
  | { ok: false; pedidoId: string | null; error: string; tentouEmitir: boolean };

/**
 * Emite o rascunho como está gravado. Trava o item (RASCUNHO/ERRO →
 * APROVADO) antes de chamar a emissão, para um duplo clique (ou um "emitir"
 * repetido) não emitir duas notas.
 */
export async function emitirItemPedido(itemId: string, opcoes: { cadastrarTomador: boolean }): Promise<ResultadoEmissaoItem> {
  const item = await carregarItemPedido(itemId);
  const pedidoId = item?.pedido_id ?? null;
  const falha = (error: string, tentouEmitir = false): ResultadoEmissaoItem => ({ ok: false, pedidoId, error, tentouEmitir });
  if (!item || !item.companyId) return falha("Rascunho sem empresa.");
  if (!item.service_id) return falha("Escolha o serviço.");
  if (item.valor == null) return falha("Informe o valor.");

  const user = await requireUser();
  const supabase = await createClient();

  // Tomador novo com nome + CPF/CNPJ válidos (vindos da mensagem): cadastra
  // agora, sem passar pela tela de tomadores.
  if (!item.customer_id) {
    if (!opcoes.cadastrarTomador || !item.tomador_documento) {
      return falha("Escolha o tomador, ou confira o nome e o CPF/CNPJ do tomador novo para cadastrá-lo.");
    }
    const novo = await cadastrarTomadorNovo(supabase, item.companyId, item.tomador_nome, item.tomador_documento);
    if ("error" in novo) return falha(novo.error);
    await supabase
      .from("pedido_nota_itens")
      .update({ customer_id: novo.customerId, tomador_nome: null, tomador_documento: null })
      .eq("id", item.id);
    item.customer_id = novo.customerId;
  }
  const { data: travado } = await supabase
    .from("pedido_nota_itens")
    .update({ status: "APROVADO", aprovado_por: user.id, aprovado_em: new Date().toISOString(), erro: null })
    .eq("id", item.id)
    .in("status", ["RASCUNHO", "ERRO"])
    .select("id")
    .maybeSingle();
  if (!travado) return falha("Esse rascunho já está sendo emitido.");

  const { data: servico } = await supabase
    .from("services")
    .select("description, retencao_irrf_aliquota, retencao_pis_cofins_csll_aliquota, tipo_retencao_issqn, iss_rate")
    .eq("id", item.service_id)
    .single();

  const fd = new FormData();
  fd.set("companyId", item.companyId);
  fd.set("customerId", item.customer_id as string);
  fd.set("serviceId", item.service_id);
  fd.set("amount", Number(item.valor).toFixed(2));
  fd.set("description", item.descricao || servico?.description || "Prestação de serviços");
  fd.set("competenceDate", item.competencia || hojeBrasilia());
  // Retenções: o que o pedido disser; o resto, o padrão do serviço — igual
  // à tela de emissão, que já vem preenchida com ele. Antes, sem ISS
  // explícito no pedido, a alíquota não ia e serviço "com ISS retido" de
  // empresa do Simples falhava (TecRadio, 17/11/2026). issueNfse ignora
  // tudo isso quando o tomador é pessoa física.
  const issRetido = item.iss_retido ?? (servico?.tipo_retencao_issqn ?? 1) !== 1;
  fd.set("issRetido", issRetido ? "1" : "0");
  const { data: empresaIss } = await supabase.from("companies").select("iss_aliquota_padrao").eq("id", item.companyId).maybeSingle();
  const aliquotaIss = item.aliquota_iss ?? servico?.iss_rate ?? empresaIss?.iss_aliquota_padrao ?? null;
  if (aliquotaIss != null) fd.set("aliquotaIss", String(aliquotaIss));
  const irrf = item.irrf_pct ?? servico?.retencao_irrf_aliquota;
  const csrf = item.csrf_pct ?? servico?.retencao_pis_cofins_csll_aliquota;
  if (irrf != null) fd.set("irrfPct", String(irrf));
  if (csrf != null) fd.set("csrfPct", String(csrf));
  if (item.inss_pct != null) fd.set("inssPct", String(item.inss_pct));

  const r = await issueNfse(undefined, fd);
  if (!r?.success || !r.dpsId) {
    const motivos = r?.motivos?.map((m) => m.mensagem ?? m.codigo).filter(Boolean).join(" · ");
    const erro = [r?.error ?? "Falha na emissão.", motivos].filter(Boolean).join(" — ");
    await supabase.from("pedido_nota_itens").update({ status: "ERRO", erro }).eq("id", item.id);
    await atualizarStatusPedido(item.pedido_id);
    return falha(erro, true);
  }

  await supabase.from("pedido_nota_itens").update({ status: "EMITIDO", dps_id: r.dpsId, erro: null }).eq("id", item.id);
  await atualizarStatusPedido(item.pedido_id);
  return { ok: true, pedidoId: item.pedido_id, dpsId: r.dpsId };
}

/** Status do pedido a partir dos itens. */
export async function atualizarStatusPedido(pedidoId: string, motivoDescarte?: string | null) {
  const admin = createAdminClient();
  const { data: itens } = await admin.from("pedido_nota_itens").select("status").eq("pedido_id", pedidoId);
  const st = (itens ?? []).map((i) => i.status as string);
  const emitidos = st.filter((s) => s === "EMITIDO").length;
  const abertos = st.filter((s) => ["RASCUNHO", "ERRO", "APROVADO"].includes(s)).length;
  const temErro = st.includes("ERRO");
  let status: string;
  if (abertos === 0) status = emitidos > 0 ? "EMITIDA" : "DESCARTADO";
  else if (emitidos > 0) status = "PARCIAL";
  else status = temErro ? "ERRO" : "AGUARDANDO_APROVACAO";
  await admin
    .from("pedidos_nota")
    .update({ status, ...(status === "DESCARTADO" && motivoDescarte ? { descartado_motivo: motivoDescarte } : {}) })
    .eq("id", pedidoId);
}
