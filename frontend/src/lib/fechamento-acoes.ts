import "server-only";
import { get, put } from "@vercel/blob";
import type { SupabaseClient } from "@supabase/supabase-js";
import { revisarComIa } from "@/lib/serena-revisor";
import { revisarComIaNewton } from "@/lib/newton-revisor";
import { conferirPetropolis } from "@/lib/serena-rotina";
import { carregarEsteira } from "@/lib/serena";
import { carregarEsteiraNewton } from "@/lib/newton";
import { aprovarConferenciaUmaCore } from "@/lib/simples-aprovacao";
import { acharPdfBase64 } from "@/lib/pagamentos-federais-core";
import { enviarTexto, servicoDoContato } from "@/lib/digisac/client";
import { casaObrigacao } from "@/lib/tarefas";
import { IBGE_PETROPOLIS, rotuloCompetencia, somarMeses } from "@/lib/tarefas-comum";

// Núcleo das ações de fechamento da Serena (Simples) e do Newton (Presumido)
// — docs/alfred-acoes.md, Lote C (21/12/2026). Tela e Alfred usam o mesmo
// código; Serena e Newton andam juntos (regra de paridade).

type Db = SupabaseClient;
export type Regime = "SIMPLES" | "PRESUMIDO";
export type Falha = { error: string };
const COMPETENCIA = /^\d{4}-\d{2}$/;
const TABELA: Record<Regime, string> = { SIMPLES: "serena_fechamentos", PRESUMIDO: "newton_fechamentos" };
export const ANALISTA: Record<Regime, string> = { SIMPLES: "Serena", PRESUMIDO: "Newton" };

const brl = (v: number) => v.toLocaleString("pt-BR", { style: "currency", currency: "BRL" });

// ------------------------------------------------------------------ revisão

/** Revisão com IA de até 10 empresas (antes, confere Petrópolis com a Prefeitura). */
export async function revisarFechamentoCore(
  db: Db,
  userId: string | null,
  regime: Regime,
  competencia: string,
  companyIds: string[],
): Promise<Falha | { ok: true; aprovadas: number; escaladas: number; custoUsd: number; resultados: { companyId: string; decisao: string; pergunta: string | null }[] }> {
  if (!COMPETENCIA.test(competencia)) return { error: "Competência inválida." };
  const ids = companyIds.slice(0, 10);
  const [{ data: emp }, { data: conf }] = await Promise.all([
    db.from("companies").select("id, municipality_ibge_code").in("id", ids),
    db.from("conferencia_prefeitura").select("company_id").eq("competencia", competencia).in("company_id", ids),
  ]);
  const ja = new Set((conf ?? []).map((c) => c.company_id as string));
  for (const e of emp ?? []) {
    if (e.municipality_ibge_code === IBGE_PETROPOLIS && !ja.has(e.id as string)) {
      await conferirPetropolis(db, e.id as string, competencia, userId).catch(() => null);
    }
  }
  const res = regime === "SIMPLES" ? await revisarComIa(db, competencia, ids) : await revisarComIaNewton(db, competencia, ids);
  return {
    ok: true,
    aprovadas: res.filter((r) => r.decisao === "APROVAR").length,
    escaladas: res.filter((r) => r.decisao === "ESCALAR").length,
    custoUsd: res.reduce((t, r) => t + (r.custoUsd ?? 0), 0),
    resultados: res.map((r) => ({ companyId: r.companyId, decisao: r.decisao, pergunta: r.pergunta })),
  };
}

// ---------------------------------------------------------------- aprovação

export type PreviaAprovacao = {
  aprovaveis: { companyId: string; nome: string; assinatura: string; valor: number }[];
  fora: { companyId: string; nome: string; motivo: string }[];
};

/**
 * Quem o Alfred pode aprovar: está em "Revisar" e o analista de IA recomendou
 * APROVAR para os números de agora. O resto fica para a tela (com o motivo).
 */
export async function previaAprovacao(db: Db, regime: Regime, competencia: string, companyIds: string[]): Promise<PreviaAprovacao> {
  const linhas = regime === "SIMPLES" ? await carregarEsteira(db, competencia) : await carregarEsteiraNewton(db, competencia);
  const porId = new Map(linhas.map((l) => [l.id, l]));
  const r: PreviaAprovacao = { aprovaveis: [], fora: [] };
  for (const id of companyIds) {
    const l = porId.get(id);
    if (!l) {
      r.fora.push({ companyId: id, nome: id, motivo: `não está na carteira do ${ANALISTA[regime]}` });
      continue;
    }
    const ia = regime === "SIMPLES" ? (l as Awaited<ReturnType<typeof carregarEsteira>>[number]).serena : (l as Awaited<ReturnType<typeof carregarEsteiraNewton>>[number]).newton;
    const valor = regime === "SIMPLES" ? (l as Awaited<ReturnType<typeof carregarEsteira>>[number]).das : (l as Awaited<ReturnType<typeof carregarEsteiraNewton>>[number]).calc.total;
    if (l.conferencia === "BLOQUEADO") r.fora.push({ companyId: id, nome: l.nome, motivo: "bloqueada — precisa corrigir antes" });
    else if (l.conferencia === "OK" || l.aprovada) r.fora.push({ companyId: id, nome: l.nome, motivo: "já está liberada" });
    else if (ia?.ia_decisao !== "APROVAR") r.fora.push({ companyId: id, nome: l.nome, motivo: ia?.ia_decisao === "ESCALAR" ? `o ${ANALISTA[regime]} pediu olhar humano: ${ia.ia_pergunta ?? "veja na tela"}` : `ainda sem revisão do ${ANALISTA[regime]}` });
    else if (ia.ia_assinatura !== l.assinatura) r.fora.push({ companyId: id, nome: l.nome, motivo: "os números mudaram desde a revisão — rode a revisão de novo" });
    else r.aprovaveis.push({ companyId: id, nome: l.nome, assinatura: l.assinatura, valor });
  }
  return r;
}

/** Aprova (só as que continuam com os mesmos números da prévia). */
export async function aprovarFechamentoCore(
  db: Db,
  userId: string,
  quem: string,
  regime: Regime,
  competencia: string,
  itens: { companyId: string; assinatura: string }[],
): Promise<{ aprovadas: string[]; recusadas: { companyId: string; erro: string }[] }> {
  const aprovadas: string[] = [];
  const recusadas: { companyId: string; erro: string }[] = [];
  if (regime === "SIMPLES") {
    for (const i of itens) {
      const r = await aprovarConferenciaUmaCore(db, userId, i.companyId, competencia, i.assinatura, `Aprovado pela revisão da Serena (IA), confirmado por ${quem}.`);
      if (r.ok) aprovadas.push(i.companyId);
      else recusadas.push({ companyId: i.companyId, erro: r.erro });
    }
    return { aprovadas, recusadas };
  }
  const linhas = await carregarEsteiraNewton(db, competencia);
  const atual = new Map(linhas.map((l) => [l.id, l]));
  const agora = new Date().toISOString();
  for (const i of itens) {
    const l = atual.get(i.companyId);
    if (!l || l.conferencia !== "REVISAR" || l.assinatura !== i.assinatura) {
      recusadas.push({ companyId: i.companyId, erro: "o cálculo mudou ou não está mais em Revisar" });
      continue;
    }
    const { error } = await db
      .from("newton_fechamentos")
      .upsert(
        { company_id: i.companyId, competencia, aprovado_assinatura: i.assinatura, aprovado_em: agora, aprovado_por: userId, atualizado_em: agora },
        { onConflict: "company_id,competencia" },
      );
    if (error) recusadas.push({ companyId: i.companyId, erro: error.message });
    else aprovadas.push(i.companyId);
  }
  return { aprovadas, recusadas };
}

// ------------------------------------------------------------- DAS / DARF

/**
 * Gera a guia na Receita uma vez (Simples: GERARDAS12; Presumido: GERARGUIA31
 * — ambas COBRADAS na Serpro) e guarda no Blob privado. Se já existia, só lê.
 */
export async function gerarGuiaCore(
  db: Db,
  regime: Regime,
  companyId: string,
  competencia: string,
): Promise<Falha | { ok: true; jaExistia: boolean; pdf: Buffer; nomeArquivo: string }> {
  if (!COMPETENCIA.test(competencia)) return { error: "Competência inválida." };
  const tabela = TABELA[regime];
  const coluna = regime === "SIMPLES" ? "das_blob_pathname" : "darf_blob_pathname";
  const nomeArquivo = `${regime === "SIMPLES" ? "DAS" : "DARF"}-${competencia}.pdf`;
  const { data: ja } = await db.from(tabela).select(coluna).eq("company_id", companyId).eq("competencia", competencia).maybeSingle();
  const salvo = (ja as Record<string, string | null> | null)?.[coluna];
  if (salvo) {
    const blob = await get(salvo, { access: "private" });
    if (blob && blob.statusCode === 200) return { ok: true, jaExistia: true, pdf: Buffer.from(await new Response(blob.stream).arrayBuffer()), nomeArquivo };
  }
  const { data: company } = await db.from("companies").select("cnpj").eq("id", companyId).single();
  if (!company?.cnpj) return { error: "Empresa sem CNPJ." };
  const [ano, mes] = competencia.split("-");
  const url =
    regime === "SIMPLES"
      ? `${process.env.INTEGRA_CONTADOR_URL}/contribuintes/${company.cnpj}/simples/pgdas-d/das/${ano}${mes}`
      : `${process.env.INTEGRA_CONTADOR_URL}/contribuintes/${company.cnpj}/dctfweb/guia/${ano}/${mes}`;
  let body: unknown = null;
  try {
    const r = await fetch(url, {
      headers: { "X-Internal-Token": process.env.INTEGRA_CONTADOR_INTERNAL_TOKEN ?? "" },
      cache: "no-store",
      signal: AbortSignal.timeout(60_000),
    });
    body = await r.json().catch(() => null);
    if (!r.ok) return { error: (body as { detail?: string } | null)?.detail ?? `Integra Contador respondeu HTTP ${r.status}.` };
  } catch {
    return { error: "Não foi possível gerar a guia agora." };
  }
  let pdf: string | null = null;
  if (regime === "SIMPLES") {
    const b = body as { resposta?: { dados?: string } } | null;
    const dados = b?.resposta?.dados ? JSON.parse(b.resposta.dados) : null;
    const das = Array.isArray(dados) ? dados[0] : dados;
    pdf = (das?.pdf as string | undefined) ?? null;
    if (!pdf) return { error: "A Receita não devolveu o PDF do DAS (a competência foi transmitida?)." };
  } else {
    pdf = acharPdfBase64(body);
    if (!pdf) return { error: "A Receita não devolveu o PDF da guia (a DCTFWeb foi transmitida?)." };
  }
  const pathname = `${regime === "SIMPLES" ? "serena/das" : "newton/darf"}/${competencia}/${companyId}.pdf`;
  const arquivo = Buffer.from(pdf, "base64");
  await put(pathname, arquivo, { access: "private", contentType: "application/pdf", allowOverwrite: true });
  const agora = new Date().toISOString();
  const campos = regime === "SIMPLES" ? { das_blob_pathname: pathname, das_gerado_em: agora } : { darf_blob_pathname: pathname, darf_gerado_em: agora };
  const { error } = await db.from(tabela).upsert({ company_id: companyId, competencia, ...campos, atualizado_em: agora }, { onConflict: "company_id,competencia" });
  if (error) return { error: error.message };
  return { ok: true, jaExistia: false, pdf: arquivo, nomeArquivo };
}

// ---------------------------------------------------------------- entrega

type EntregaAntes = { company_id: string; entregue_em: string | null; entregue_por: string | null };
/** serena_guias_iss tem chave (company_id, competencia). */
type GuiaIssChave = { company_id: string; competencia: string };

/** Marca como entregue no eContador (Serena: também as guias de ISS do Rio no mesmo ZIP). */
export async function marcarEntregueCore(
  db: Db,
  userId: string,
  regime: Regime,
  competencia: string,
  companyIds: string[],
): Promise<Falha | { ok: true; antes: EntregaAntes[]; guiasIss: GuiaIssChave[] }> {
  const tabela = TABELA[regime];
  const { data: antes } = await db.from(tabela).select("company_id, entregue_em, entregue_por").eq("competencia", competencia).in("company_id", companyIds);
  const agora = new Date().toISOString();
  const { error } = await db
    .from(tabela)
    .upsert(
      companyIds.map((id) => ({ company_id: id, competencia, entregue_em: agora, entregue_por: userId, atualizado_em: agora })),
      { onConflict: "company_id,competencia" },
    );
  if (error) return { error: error.message };
  let guiasIss: GuiaIssChave[] = [];
  if (regime === "SIMPLES") {
    // Guias de ISS do Rio emitidas que foram no mesmo ZIP.
    const { data: guias } = await db
      .from("serena_guias_iss")
      .select("company_id, competencia")
      .in("company_id", companyIds)
      .eq("status", "EMITIDA")
      .is("entregue_em", null);
    guiasIss = (guias ?? []) as GuiaIssChave[];
    if (guiasIss.length) {
      await db
        .from("serena_guias_iss")
        .update({ entregue_em: agora })
        .in("company_id", companyIds)
        .eq("status", "EMITIDA")
        .is("entregue_em", null);
    }
  }
  const mapa = new Map(((antes ?? []) as EntregaAntes[]).map((a) => [a.company_id, a]));
  return { ok: true, antes: companyIds.map((id) => mapa.get(id) ?? { company_id: id, entregue_em: null, entregue_por: null }), guiasIss };
}

export async function restaurarEntrega(db: Db, regime: Regime, competencia: string, antes: EntregaAntes[], guiasIss: GuiaIssChave[]): Promise<string | null> {
  for (const a of antes) {
    const { error } = await db
      .from(TABELA[regime])
      .update({ entregue_em: a.entregue_em, entregue_por: a.entregue_por, atualizado_em: new Date().toISOString() })
      .eq("company_id", a.company_id)
      .eq("competencia", competencia);
    if (error) return error.message;
  }
  for (const g of guiasIss) {
    await db.from("serena_guias_iss").update({ entregue_em: null }).eq("company_id", g.company_id).eq("competencia", g.competencia);
  }
  return null;
}

// ---------------------------------------------------- mensagens aos clientes

export async function vencimentoDas(db: Db, competencia: string): Promise<string> {
  const mes = somarMeses(competencia, 1);
  const { data } = await db.from("agenda_tributaria_itens").select("tipo, codigo, descricao, vencimento").eq("mes", `${mes}-01`);
  const item = (data ?? []).find((i) => i.vencimento && casaObrigacao(i as never, "DECLARACAO:pgdas-d"));
  const iso = (item?.vencimento as string | undefined) ?? `${mes}-20`;
  return `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}`;
}

/** Texto da mensagem da Serena (o mesmo da tela). */
export function textoMensagemSerena(tipo: "GUIA" | "COBRANCA", competencia: string, empresa: string, das: number, venc: string): string {
  const comp = rotuloCompetencia(competencia);
  return tipo === "GUIA"
    ? `Olá! O DAS do Simples Nacional de ${comp} da ${empresa} já está disponível no eContador. Valor: ${brl(das)} · vencimento ${venc}. Qualquer dúvida, estamos à disposição. — SOMA`
    : `Olá! Ainda não identificamos o pagamento do DAS do Simples Nacional de ${comp} da ${empresa} (${brl(das)}), que vence em ${venc}. A guia está no eContador. Se já pagou, pode desconsiderar. — SOMA`;
}

/** Texto da mensagem do Newton (o mesmo da tela). */
export function textoMensagemNewton(tipo: "GUIA" | "COBRANCA", competencia: string, empresa: string, total: number, comIrpj: boolean): string {
  const comp = rotuloCompetencia(competencia);
  const tributos = comIrpj ? "PIS, COFINS, IRPJ e CSLL" : "PIS e COFINS";
  return tipo === "GUIA"
    ? `Olá! A guia (DARF) dos impostos federais de ${comp} da ${empresa} — ${tributos}, ${brl(total)} — já está disponível no eContador. Confira o vencimento na guia. Qualquer dúvida, estamos à disposição. — SOMA`
    : `Olá! Ainda não identificamos o pagamento da guia (DARF) dos impostos federais de ${comp} da ${empresa} (${tributos}). A guia está no eContador. Se já pagou, pode desconsiderar. — SOMA`;
}

export type MensagemCliente = { companyId: string; empresa: string; grupo: string | null; texto: string };

/** Monta (não envia) as mensagens com os números atuais da esteira. */
export async function previaMensagensCore(db: Db, regime: Regime, competencia: string, tipo: "GUIA" | "COBRANCA", companyIds: string[]): Promise<MensagemCliente[]> {
  const { data: vinc } = await db.from("pedido_nota_vinculos").select("company_id, grupo_nome").in("company_id", companyIds);
  const grupo = new Map((vinc ?? []).map((v) => [v.company_id as string, (v.grupo_nome as string | null) ?? "grupo"]));
  if (regime === "SIMPLES") {
    const [linhas, venc] = await Promise.all([carregarEsteira(db, competencia), vencimentoDas(db, competencia)]);
    const porId = new Map(linhas.map((l) => [l.id, l]));
    return companyIds
      .filter((id) => porId.has(id))
      .map((id) => {
        const l = porId.get(id)!;
        return { companyId: id, empresa: l.nome, grupo: grupo.get(id) ?? null, texto: textoMensagemSerena(tipo, competencia, l.nome, l.das, venc) };
      });
  }
  const linhas = await carregarEsteiraNewton(db, competencia);
  const porId = new Map(linhas.map((l) => [l.id, l]));
  return companyIds
    .filter((id) => porId.has(id))
    .map((id) => {
      const l = porId.get(id)!;
      const comIrpj = l.calc.devido.irpj + l.calc.devido.csll > 0;
      return { companyId: id, empresa: l.nome, grupo: grupo.get(id) ?? null, texto: textoMensagemNewton(tipo, competencia, l.nome, l.calc.total, comIrpj) };
    });
}

/** Envia pelo Digisac, no grupo de cada cliente, e marca no fechamento. */
export async function enviarMensagensCore(
  db: Db,
  regime: Regime,
  competencia: string,
  tipo: "GUIA" | "COBRANCA",
  mensagens: { companyId: string; texto: string }[],
): Promise<{ enviadas: string[]; falhas: string[] }> {
  const { data: vinc } = await db.from("pedido_nota_vinculos").select("company_id, origem_contact_id").in("company_id", mensagens.map((m) => m.companyId));
  const contato = new Map<string, string>();
  for (const v of vinc ?? []) if (!contato.has(v.company_id as string)) contato.set(v.company_id as string, v.origem_contact_id as string);
  const enviadas: string[] = [];
  const falhas: string[] = [];
  const campo = tipo === "GUIA" ? "mensagem_guia_em" : "mensagem_cobranca_em";
  for (const m of mensagens) {
    const contactId = contato.get(m.companyId);
    if (!contactId) {
      falhas.push(m.companyId);
      continue;
    }
    try {
      await enviarTexto({ contactId, serviceId: await servicoDoContato(contactId), texto: m.texto.slice(0, 2000) });
      await db
        .from(TABELA[regime])
        .upsert({ company_id: m.companyId, competencia, [campo]: new Date().toISOString(), atualizado_em: new Date().toISOString() }, { onConflict: "company_id,competencia" });
      enviadas.push(m.companyId);
    } catch {
      falhas.push(m.companyId);
    }
  }
  return { enviadas, falhas };
}
