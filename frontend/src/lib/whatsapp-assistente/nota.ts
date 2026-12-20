import "server-only";
import { tool } from "ai";
import { z } from "zod";
import type { SupabaseClient } from "@supabase/supabase-js";
import { extrairPedido } from "@/lib/pedido-nota/extrair";
import { emitirItemPedido } from "@/lib/pedido-nota/emitir-item";
import { gerarDanfse } from "@/lib/pedido-nota/devolver";
import { resumirNota } from "@/lib/pedido-nota/resumo-nota";
import { comoUsuario } from "@/lib/supabase/sessao-servidor";
import { enviarDocumento, enviarTexto } from "./meta";
import { cancelarAcoes, criarAcao } from "@/lib/agentes/acoes";

// Emitir nota pela conversa com o Assistente (docs/assistente-whatsapp.md).
//
// 1. A pessoa pede ("emite uma nota da X para Y de R$ 3.500"). O assistente
//    chama pedirNota: vira um pedido no MESMO fluxo do "#nota" do Digisac
//    (pedidos_nota, origem WHATSAPP_ASSISTENTE) — a mesma IA monta o
//    rascunho, com os mesmos alertas, e ele aparece no painel
//    /admin/pedidos-nota.
// 2. O resumo que a pessoa vê é montado por código, do que ficou gravado —
//    nunca pelo modelo (número, tomador e valor não passam por paráfrase).
// 3. "emitir" (texto exato) emite — também por código, sem o modelo no meio:
//    só o pedido mostrado na última resposta, até 30 min depois, só rascunho
//    com tomador já cadastrado e sem alerta que trave (o "emitir" só libera a
//    observação da IA e o valor acima da média — ver bloqueios()). Qualquer
//    outra situação vai para o painel. A emissão roda na sessão da própria pessoa
//    (comoUsuario), pelo mesmo núcleo do botão "Aprovar e emitir".

export const VALIDADE_CONFIRMACAO_MS = 30 * 60 * 1000;
/** Tipo da ação na trava única (lib/agentes/acoes.ts). */
export const TIPO_ACAO_EMITIR = "NOTA_EMITIR";
const COMANDO_EMITIR = /^(emitir|emite|pode emitir|emitir nota|emite a nota|emitir a nota)[.!\s]*$/i;

export function ehComandoEmitir(texto: string) {
  return COMANDO_EMITIR.test(texto.trim());
}

const brl = (v: number) => v.toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
const umDe = <T,>(v: T | T[] | null | undefined) => (Array.isArray(v) ? v[0] : v);

type ItemLido = {
  id: string;
  status: string;
  valor: number | null;
  descricao: string | null;
  competencia: string | null;
  iss_retido: boolean | null;
  customer_id: string | null;
  service_id: string | null;
  tomador_nome: string | null;
  tomador_documento: string | null;
  alertas: { codigo: string; mensagem: string }[];
  pergunta_ao_cliente: string | null;
  customer: { name: string; cpf_cnpj: string | null } | null;
  service: { name: string } | null;
};

async function lerPedido(db: SupabaseClient, pedidoId: string) {
  const { data: pedido } = await db
    .from("pedidos_nota")
    .select("id, status, erro, company_id, company:companies(legal_name, trade_name)")
    .eq("id", pedidoId)
    .maybeSingle();
  const { data: itens } = await db
    .from("pedido_nota_itens")
    .select(
      "id, status, valor, descricao, competencia, iss_retido, customer_id, service_id, tomador_nome, tomador_documento, alertas, pergunta_ao_cliente, customer:customers(name, cpf_cnpj), service:services(name)",
    )
    .eq("pedido_id", pedidoId)
    .order("ordem");
  const lidos: ItemLido[] = (itens ?? []).map((i) => ({
    ...(i as unknown as ItemLido),
    valor: i.valor == null ? null : Number(i.valor),
    alertas: (i.alertas as ItemLido["alertas"] | null) ?? [],
    customer: umDe(i.customer as ItemLido["customer"] | ItemLido["customer"][]) ?? null,
    service: umDe(i.service as ItemLido["service"] | ItemLido["service"][]) ?? null,
  }));
  const empresa = umDe(pedido?.company as { legal_name: string; trade_name: string | null } | { legal_name: string; trade_name: string | null }[] | null);
  return { pedido, itens: lidos, empresaNome: empresa?.trade_name || empresa?.legal_name || "?" };
}

/**
 * Alertas que o "emitir" libera: aparecem no resumo com ⚠️, e responder
 * "emitir" depois de ler conta como ciência (decidido com o Wellington em
 * 09/12/2026, depois do teste real com "parece nota de teste"). É a lista do
 * que LIBERA, não do que bloqueia: alerta novo criado no futuro bloqueia até
 * alguém avaliar.
 */
const ALERTAS_LIBERADOS_PELO_EMITIR = new Set(["OBSERVACAO_IA", "VALOR_ACIMA_PADRAO"]);

/** O que impede emitir pelo WhatsApp (vazio = pode). */
function bloqueios(i: ItemLido): string[] {
  const b: string[] = [];
  if (i.status !== "RASCUNHO") b.push(`está ${i.status.toLowerCase()}`);
  if (!i.customer_id) b.push("tomador sem cadastro");
  if (!i.service_id) b.push("sem serviço");
  if (i.valor == null) b.push("sem valor");
  const travam = i.alertas.filter((a) => !ALERTAS_LIBERADOS_PELO_EMITIR.has(a.codigo));
  if (travam.length) b.push(`${travam.length} alerta(s) para conferir`);
  return b;
}

function formatarCompetencia(c: string | null) {
  if (!c) return "hoje";
  const [a, m, d] = c.slice(0, 10).split("-");
  return d ? `${d}/${m}/${a}` : c;
}

/** Resumo do pedido para a pessoa conferir — montado do banco, não pelo modelo. */
export function montarResumo(r: Awaited<ReturnType<typeof lerPedido>>, site: string): { texto: string; podeEmitir: boolean } {
  const { pedido, itens, empresaNome } = r;
  if (!pedido) return { texto: "Não encontrei o pedido de nota.", podeEmitir: false };
  const link = `${site}/admin/pedidos-nota/${pedido.id}`;
  const rascunhos = itens.filter((i) => i.status === "RASCUNHO" || i.status === "ERRO");
  if (!rascunhos.length) {
    return {
      texto: `📝 Pedido registrado, mas não saiu rascunho de nota${pedido.erro ? ` (${pedido.erro})` : ""}.\nConfira no painel: ${link}`,
      podeEmitir: false,
    };
  }

  const linhas = [`📝 *Rascunho de nota — ${empresaNome}*`];
  rascunhos.forEach((i, n) => {
    const tomador = i.customer
      ? `${i.customer.name}${i.customer.cpf_cnpj ? ` (${i.customer.cpf_cnpj})` : ""}`
      : `${i.tomador_nome ?? "?"}${i.tomador_documento ? ` (${i.tomador_documento})` : ""} — *sem cadastro*`;
    if (rascunhos.length > 1) linhas.push(`\n*Nota ${n + 1}*`);
    linhas.push(
      `• Tomador: ${tomador}`,
      `• Serviço: ${i.service?.name ?? "—"}`,
      `• Valor: ${i.valor == null ? "—" : brl(i.valor)}`,
      `• Competência: ${formatarCompetencia(i.competencia)}`,
      `• ISS retido: ${i.iss_retido == null ? "padrão do serviço" : i.iss_retido ? "sim" : "não"}`,
    );
    if (i.descricao) linhas.push(`• Descrição: ${i.descricao.slice(0, 300)}`);
    // pergunta_ao_cliente fica fora: é escrita para o cliente ("Olá! ..."),
    // e aqui quem lê é a equipe — os alertas já dizem o que falta.
    for (const a of i.alertas) linhas.push(`⚠️ ${a.mensagem}`);
  });

  const podeEmitir = rascunhos.every((i) => bloqueios(i).length === 0);
  const temAviso = rascunhos.some((i) => i.alertas.length > 0);
  linhas.push(
    podeEmitir
      ? `\n${temAviso ? "Leia os ⚠️ acima: responder *emitir* confirma que você conferiu.\n" : ""}Está certo? Responda *emitir* para emitir agora (vale por 30 min). Para mudar algo, me diga o quê.\nPainel: ${link}`
      : `\nPor ter ponto para conferir, essa nota só sai pelo painel: ${link}`,
  );
  return { texto: linhas.join("\n"), podeEmitir };
}

/**
 * Correção na conversa: o rascunho anterior sai do painel (senão ficam dois
 * pedidos da mesma nota). Só se nada dele foi aprovado/emitido.
 */
async function descartarSubstituido(db: SupabaseClient, pedidoId: string) {
  const { data: itens } = await db.from("pedido_nota_itens").select("status").eq("pedido_id", pedidoId);
  if ((itens ?? []).some((i) => i.status === "APROVADO" || i.status === "EMITIDO")) return;
  await cancelarAcoes(db, TIPO_ACAO_EMITIR, pedidoId, "Rascunho substituído na conversa.").catch(() => undefined);
  await db.from("pedido_nota_itens").update({ status: "DESCARTADO" }).eq("pedido_id", pedidoId).in("status", ["RASCUNHO", "ERRO"]);
  await db
    .from("pedidos_nota")
    .update({ status: "DESCARTADO", descartado_motivo: "Substituído por um rascunho corrigido na conversa do Assistente." })
    .eq("id", pedidoId)
    .eq("origem", "WHATSAPP_ASSISTENTE");
}

/** Pode emitir para a empresa? Global ou da própria empresa — espelha temPermissao. */
async function podeEmitirEmpresa(db: SupabaseClient, profileId: string, companyId: string) {
  const { data } = await db
    .from("usuario_permissoes")
    .select("company_id")
    .eq("user_id", profileId)
    .eq("permissao", "notas.emitir");
  return (data ?? []).some((p) => !p.company_id || p.company_id === companyId);
}

export type ContextoNota = {
  db: SupabaseClient;
  profileId: string;
  nomeUsuario: string;
  telefone: string;
  wamid: string;
  conversaId: string;
  site: string;
  /** Rascunho mostrado na última resposta (para substituir quando for correção). */
  pedidoAnterior: string | null;
  /** Pedidos criados nesta resposta — o responder guarda o último para o "emitir". */
  criados: { pedidoId: string; resumo: string; podeEmitir: boolean }[];
};

export function ferramentaPedirNota(ctx: ContextoNota) {
  return tool({
    description:
      "Monta o RASCUNHO de uma nota fiscal de serviço (NFS-e) a partir do pedido da pessoa. NÃO emite: a nota só sai depois que a pessoa conferir o resumo e responder 'emitir', ou pelo painel. Use quando pedirem para emitir/fazer/tirar uma nota. Antes, ache a empresa PRESTADORA com buscarEmpresa (se houver mais de uma parecida, pergunte qual). Se faltar valor ou tomador, pergunte antes de chamar.",
    inputSchema: z.object({
      substituiRascunhoAnterior: z
        .boolean()
        .describe("true quando é uma CORREÇÃO do rascunho que você acabou de mostrar (o anterior é descartado). false quando é outra nota."),
      companyId: z.string().describe("UUID da empresa prestadora (de buscarEmpresa)."),
      pedido: z
        .string()
        .min(5)
        .describe(
          "O pedido com as palavras da pessoa e tudo o que ela disse na conversa sobre esta nota: tomador (nome e CPF/CNPJ se houver), valor, serviço, descrição, competência, retenções. Não invente nada.",
        ),
    }),
    execute: async ({ companyId, pedido, substituiRascunhoAnterior }) => {
      const { db } = ctx;
      const { data: empresa } = await db.from("companies").select("id, ativa").eq("id", companyId).maybeSingle();
      if (!empresa) return { erro: "Empresa não encontrada. Use buscarEmpresa e passe o id." };
      if (!(await podeEmitirEmpresa(db, ctx.profileId, companyId))) {
        return { erro: "Essa pessoa não tem permissão para emitir notas dessa empresa no SOMA Gestão." };
      }

      if (substituiRascunhoAnterior && ctx.pedidoAnterior) await descartarSubstituido(db, ctx.pedidoAnterior);

      const agora = new Date().toISOString();
      const { data: criado, error } = await db
        .from("pedidos_nota")
        .insert({
          origem: "WHATSAPP_ASSISTENTE",
          origem_comando_message_id: `${ctx.wamid}#${ctx.criados.length + 1}`,
          origem_ticket_id: ctx.conversaId,
          origem_contact_id: ctx.telefone,
          origem_user_id: ctx.profileId,
          telefone: ctx.telefone,
          contato_nome: `Assistente WhatsApp — ${ctx.nomeUsuario || "equipe"}`,
          company_id: companyId,
          empresa_fonte: "ASSISTENTE",
          mensagens: [{ id: ctx.wamid, timestamp: agora, tipo: "chat", texto: pedido.slice(0, 8000), anexo_index: null }],
          status: "RECEBIDO",
        })
        .select("id")
        .single();
      if (error || !criado) return { erro: `Não consegui registrar o pedido: ${error?.message ?? "erro"}` };
      const pedidoId = criado.id as string;

      try {
        await extrairPedido(pedidoId);
      } catch (e) {
        console.error("[assistente-whatsapp] extração do pedido:", e instanceof Error ? e.message : e);
      }
      const { texto, podeEmitir } = montarResumo(await lerPedido(db, pedidoId), ctx.site);
      ctx.criados.push({ pedidoId, resumo: texto, podeEmitir });
      // Trava única: a emissão fica registrada como ação pendente (nível 2)
      // até o "emitir" — aparece no painel do Alfred. Falhar aqui não impede
      // o rascunho: o "emitir" cria a ação se ela não existir.
      if (podeEmitir) {
        await criarAcao(db, {
          agente: "alfred",
          tipo: TIPO_ACAO_EMITIR,
          nivel: 2,
          descricao: "Emitir a(s) nota(s) do rascunho mostrado no WhatsApp",
          entidade: "pedido_nota",
          entidadeId: pedidoId,
          companyId,
          canal: "WHATSAPP",
          pedidoPor: ctx.profileId,
          validadeMs: VALIDADE_CONFIRMACAO_MS,
        }).catch((e) => console.error("[assistente-whatsapp] ação pendente:", e instanceof Error ? e.message : e));
      }
      return {
        pedidoId,
        podeEmitirPeloWhatsApp: podeEmitir,
        resumoQueSeraMostrado: texto,
        instrucao:
          "O resumo acima vai ser enviado à pessoa automaticamente logo depois da sua resposta. Não repita os dados: escreva no máximo uma frase curta (ex.: 'Montei o rascunho, confere:').",
      };
    },
  });
}

/**
 * "emitir": emite o pedido mostrado na última resposta. Devolve o texto da
 * resposta (já enviada, com o PDF de cada nota).
 */
export async function emitirPedidoPendente(p: {
  db: SupabaseClient;
  pedidoId: string;
  email: string;
  profileId: string;
  telefone: string;
  site: string;
}): Promise<{ texto: string; emitidas: string[]; enviado: boolean }> {
  const { db, pedidoId, site } = p;
  const link = `${site}/admin/pedidos-nota/${pedidoId}`;
  const lido = await lerPedido(db, pedidoId);
  if (!lido.pedido?.company_id) return { texto: `Não achei esse pedido. Confira no painel: ${link}`, emitidas: [], enviado: false };
  const rascunhos = lido.itens.filter((i) => i.status === "RASCUNHO" || i.status === "ERRO");
  if (!rascunhos.length) return { texto: `Esse pedido não tem mais rascunho para emitir (já foi emitido ou descartado). Painel: ${link}`, emitidas: [], enviado: false };
  const travas = rascunhos.flatMap((i) => bloqueios(i));
  if (travas.length) return { texto: `Esse rascunho tem ponto para conferir (${[...new Set(travas)].join(", ")}). Emita pelo painel: ${link}`, emitidas: [], enviado: false };
  if (!(await podeEmitirEmpresa(db, p.profileId, lido.pedido.company_id as string))) {
    return { texto: "Você não tem permissão para emitir notas dessa empresa no SOMA Gestão.", emitidas: [], enviado: false };
  }

  await enviarTexto(p.telefone, "Emitindo… isso leva alguns segundos.");
  const resultados = await comoUsuario(p.email, async () => {
    const r: { itemId: string; ok: boolean; erro?: string; dpsId?: string }[] = [];
    for (const i of rascunhos) {
      const e = await emitirItemPedido(i.id, { cadastrarTomador: false });
      r.push(e.ok ? { itemId: i.id, ok: true, dpsId: e.dpsId } : { itemId: i.id, ok: false, erro: e.error });
    }
    return r;
  });

  const linhas: string[] = [];
  const emitidas: string[] = [];
  for (const r of resultados) {
    const item = rascunhos.find((i) => i.id === r.itemId)!;
    const tomador = item.customer?.name ?? "?";
    if (!r.ok) {
      linhas.push(`❌ ${tomador} — ${item.valor == null ? "" : brl(item.valor)}: ${r.erro}`);
      continue;
    }
    emitidas.push(r.dpsId!);
    const { data: nfse } = await db.from("nfse").select("xml_nfse, access_key").eq("dps_id", r.dpsId!).maybeSingle();
    if (!nfse?.xml_nfse) {
      linhas.push(`✅ Nota de ${tomador} (${brl(item.valor ?? 0)}) enviada para a prefeitura. O PDF fica no sistema assim que ela for autorizada.`);
      continue;
    }
    const resumo = resumirNota(nfse.xml_nfse as string, nfse.access_key as string | null);
    const rotulo = resumo.numero ? `nº ${resumo.numero}` : "";
    linhas.push(`✅ Nota ${rotulo} emitida — ${tomador}, ${brl(item.valor ?? 0)}.`);
    try {
      const pdf = await gerarDanfse(nfse.xml_nfse as string);
      await enviarDocumento(
        p.telefone,
        { dados: pdf, mime: "application/pdf", nome: `nfse-${resumo.numero ?? nfse.access_key ?? r.dpsId}.pdf` },
        `NFS-e ${rotulo} — ${tomador} — ${brl(resumo.valorServico ?? item.valor ?? 0)}`,
      );
    } catch (e) {
      console.error("[assistente-whatsapp] PDF da nota:", e instanceof Error ? e.message : e);
      linhas.push("(Não consegui mandar o PDF por aqui; ele está no sistema.)");
    }
  }
  if (resultados.some((r) => !r.ok)) linhas.push(`\nO que não saiu fica no painel para corrigir: ${link}`);
  const texto = linhas.join("\n");
  await enviarTexto(p.telefone, texto);
  return { texto, emitidas, enviado: true };
}
