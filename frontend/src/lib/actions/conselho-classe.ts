"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { requireLegalizacaoAccess, requirePermissao, requireUser } from "@/lib/auth";
import { uuidLike } from "@/lib/zod-helpers";
import { atualizarReceitaCarteira, gerarCampanha, recalcularPreviasReducao } from "@/lib/conselho-classe";
import { normalizarSigla, rotuloSigla, type PassoOuFim } from "@/lib/conselho-classe-regras";

const siglaSchema = z.string().transform((v, ctx) => {
  const s = normalizarSigla(v);
  if (!s) {
    ctx.addIssue({ code: "custom", message: "Sigla do conselho inválida (só letras, 2 a 10)." });
    return z.NEVER;
  }
  return s;
});

// Ações da aba Conselho de Classe. Cada passo só avança se o ciclo estiver
// no passo certo e com o que ele exige (boleto anexado, certificado anexado…).
// Tudo grava evento em legalizacao_ciclo_eventos.

export type ResultadoAcao = { ok: true; mensagem?: string } | { ok: false; erro: string };

const data = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Data inválida.");
const arquivo = z.object({ url: z.string().url(), pathname: z.string().min(1), nome: z.string().min(1).max(250) });

function revalidar(companyId?: string) {
  revalidatePath("/legalizacao/conselho");
  if (companyId) revalidatePath(`/legalizacao/empresas/${companyId}`);
}

type CicloBase = {
  id: string;
  company_id: string;
  periodo: number;
  passo: PassoOuFim;
  reducao_aplica: boolean;
  empresa_conselho_id: string | null;
  pendencia_motivo: string | null;
  boleto_blob_pathname: string | null;
};

async function carregar(cicloId: string) {
  const db = await createClient();
  const { data: c } = await db
    .from("legalizacao_ciclos")
    .select("id, company_id, periodo, passo, reducao_aplica, empresa_conselho_id, pendencia_motivo, boleto_blob_pathname")
    .eq("id", cicloId)
    .maybeSingle();
  return { db, ciclo: c as CicloBase | null };
}

async function mover(
  db: Awaited<ReturnType<typeof createClient>>,
  ciclo: CicloBase,
  autor: string,
  acao: string,
  para: PassoOuFim | null,
  campos: Record<string, unknown>,
  detalhe?: string | null,
): Promise<ResultadoAcao> {
  const update = para ? { ...campos, passo: para } : campos;
  const { error } = await db.from("legalizacao_ciclos").update(update).eq("id", ciclo.id).eq("passo", ciclo.passo);
  if (error) return { ok: false, erro: error.message.includes("check") ? "Dados incompletos para este passo." : "Não foi possível salvar." };
  await db.from("legalizacao_ciclo_eventos").insert({
    ciclo_id: ciclo.id,
    acao,
    passo_de: ciclo.passo,
    passo_para: para ?? ciclo.passo,
    detalhe: detalhe || null,
    autor,
  });
  revalidar(ciclo.company_id);
  return { ok: true };
}

const depoisDaAnalise = (c: CicloBase): PassoOuFim => (c.reducao_aplica ? "REDUCAO" : "BOLETO");

function exigirPasso(c: CicloBase | null, passo: PassoOuFim): ResultadoAcao | null {
  if (!c) return { ok: false, erro: "Obrigação não encontrada." };
  if (c.passo !== passo) return { ok: false, erro: "Esta obrigação já mudou de passo. Atualize a página." };
  return null;
}

// ---------------------------------------------------------------------------
// Campanha

export async function atualizarReceitaAction(): Promise<ResultadoAcao> {
  await requireLegalizacaoAccess();
  const r = await atualizarReceitaCarteira({ limiteMs: 240_000 });
  revalidatePath("/legalizacao/conselho/gerar");
  return {
    ok: true,
    mensagem:
      r.pendentesAntes === 0
        ? "Dados da Receita já estão em dia."
        : `${r.ok} empresa(s) atualizada(s)${r.falhas ? `, ${r.falhas} falha(s)` : ""}${r.restantes ? `, ${r.restantes} ficaram para a próxima rodada` : ""}.`,
  };
}

export async function gerarCampanhaAction(ano: number): Promise<ResultadoAcao> {
  await requirePermissao("legalizacao.editar");
  const user = await requireUser();
  if (!Number.isInteger(ano) || ano < 2025 || ano > 2100) return { ok: false, erro: "Ano inválido." };
  try {
    const r = await gerarCampanha(ano, user.id);
    await recalcularPreviasReducao(ano);
    revalidar();
    return { ok: true, mensagem: `${r.criados} obrigação(ões) criada(s); ${r.conselhosNovos} conselho(s) sugerido(s) pelo CNAE.` };
  } catch (e) {
    return { ok: false, erro: e instanceof Error ? e.message : "Falha ao gerar." };
  }
}

export async function recalcularReducaoAction(ano: number): Promise<ResultadoAcao> {
  await requireLegalizacaoAccess();
  const n = await recalcularPreviasReducao(ano);
  revalidar();
  return { ok: true, mensagem: `Pré-classificação refeita para ${n} empresa(s).` };
}

// ---------------------------------------------------------------------------
// Passo 1 — Análise

export async function confirmarAnalise(cicloIds: string[], observacao?: string): Promise<ResultadoAcao> {
  await requireLegalizacaoAccess();
  const user = await requireUser();
  const ids = z.array(uuidLike).min(1).max(500).safeParse(cicloIds);
  if (!ids.success) return { ok: false, erro: "Selecione ao menos uma obrigação." };

  let feitos = 0;
  let semConselho = 0;
  for (const id of ids.data) {
    const { db, ciclo } = await carregar(id);
    if (!ciclo || ciclo.passo !== "ANALISE") continue;
    if (!ciclo.empresa_conselho_id) {
      semConselho++;
      continue;
    }
    await db
      .from("empresa_conselhos")
      .update({ confirmado_em: new Date().toISOString(), confirmado_por: user.id })
      .eq("id", ciclo.empresa_conselho_id)
      .is("confirmado_em", null);
    const r = await mover(db, ciclo, user.id, "CONFIRMADO", depoisDaAnalise(ciclo), {}, observacao);
    if (r.ok) feitos++;
  }
  return {
    ok: true,
    mensagem: `${feitos} confirmada(s).${semConselho ? ` ${semConselho} sem conselho ficaram (escolha o conselho ou dispense).` : ""}`,
  };
}

export async function dispensar(cicloIds: string[], motivo: string, tirarDoCadastro: boolean): Promise<ResultadoAcao> {
  await requireLegalizacaoAccess();
  const user = await requireUser();
  const ids = z.array(uuidLike).min(1).max(500).safeParse(cicloIds);
  const m = motivo.trim();
  if (!ids.success) return { ok: false, erro: "Selecione ao menos uma obrigação." };
  if (m.length < 3) return { ok: false, erro: "Informe o motivo da dispensa." };

  let feitos = 0;
  for (const id of ids.data) {
    const { db, ciclo } = await carregar(id);
    if (!ciclo || ciclo.passo !== "ANALISE") continue;
    if (tirarDoCadastro && ciclo.empresa_conselho_id) {
      await db
        .from("empresa_conselhos")
        .update({ ativo: false, motivo_inativo: m })
        .eq("id", ciclo.empresa_conselho_id);
    }
    const r = await mover(db, ciclo, user.id, "DISPENSADO", "DISPENSADO", { dispensa_motivo: m }, m + (tirarDoCadastro ? " (tirado do cadastro)" : ""));
    if (r.ok) feitos++;
  }
  return { ok: true, mensagem: `${feitos} dispensada(s).` };
}

/** Linha "sem conselho": a equipe informa o conselho e a obrigação segue. */
export async function definirConselhoNaAnalise(cicloId: string, sigla: string, uf: string): Promise<ResultadoAcao> {
  return aplicarConselhoNaAnalise(cicloId, sigla, uf, { troca: false, tirarAntigo: false });
}

/**
 * Conselho errado na obrigação (ex.: CRM marcado por engano): troca pelo
 * certo e segue. Com `tirarAntigo`, o conselho anterior sai do cadastro da
 * empresa (não volta a ser sugerido). Só na Análise — se já andou, "Voltar
 * um passo" antes.
 */
export async function trocarConselhoNaAnalise(cicloId: string, sigla: string, uf: string, tirarAntigo: boolean): Promise<ResultadoAcao> {
  return aplicarConselhoNaAnalise(cicloId, sigla, uf, { troca: true, tirarAntigo });
}

async function aplicarConselhoNaAnalise(
  cicloId: string,
  sigla: string,
  uf: string,
  opcoes: { troca: boolean; tirarAntigo: boolean },
): Promise<ResultadoAcao> {
  await requireLegalizacaoAccess();
  const user = await requireUser();
  const s = siglaSchema.safeParse(sigla);
  const u = uf.trim().toUpperCase();
  if (!s.success) return { ok: false, erro: "Escolha o conselho (ou digite a sigla, só letras)." };
  if (!/^[A-Z]{2}$/.test(u)) return { ok: false, erro: "UF inválida." };

  const { db, ciclo } = await carregar(cicloId);
  const bloqueio = exigirPasso(ciclo, "ANALISE");
  if (bloqueio) return bloqueio;
  if (!opcoes.troca && ciclo!.empresa_conselho_id) return { ok: false, erro: "Esta obrigação já tem conselho. Use \"Trocar conselho\"." };

  type ConselhoAntigo = { id: string; sigla: string; uf: string };
  let antigo: ConselhoAntigo | null = null;
  if (opcoes.troca && ciclo!.empresa_conselho_id) {
    const { data } = await db.from("empresa_conselhos").select("id, sigla, uf").eq("id", ciclo!.empresa_conselho_id).maybeSingle();
    antigo = (data as ConselhoAntigo | null) ?? null;
    if (antigo && antigo.sigla === s.data && antigo.uf === u) return { ok: false, erro: "É o mesmo conselho que já está na obrigação." };
  }

  const { data: existente } = await db
    .from("empresa_conselhos")
    .select("id")
    .eq("company_id", ciclo!.company_id)
    .eq("sigla", s.data)
    .eq("uf", u)
    .maybeSingle();
  let conselhoId = existente?.id as string | undefined;
  if (conselhoId) {
    await db.from("empresa_conselhos").update({ ativo: true, motivo_inativo: null, confirmado_em: new Date().toISOString(), confirmado_por: user.id }).eq("id", conselhoId);
  } else {
    const { data: novo, error } = await db
      .from("empresa_conselhos")
      .insert({
        company_id: ciclo!.company_id,
        sigla: s.data,
        uf: u,
        origem: "MANUAL",
        confirmado_em: new Date().toISOString(),
        confirmado_por: user.id,
      })
      .select("id")
      .single();
    if (error || !novo) return { ok: false, erro: "Não foi possível cadastrar o conselho." };
    conselhoId = novo.id;
  }

  // A empresa já tem a obrigação desse conselho neste ano (ex.: CNAE gerou
  // CRM e CRO, e o CRM é engano): esta aqui é duplicada — dispensa e, se
  // pedido, tira o conselho errado do cadastro. A outra segue normal.
  const { data: jaExiste } = await db
    .from("legalizacao_ciclos")
    .select("id, passo")
    .eq("company_id", ciclo!.company_id)
    .eq("tipo", "CONSELHO")
    .eq("periodo", ciclo!.periodo)
    .eq("empresa_conselho_id", conselhoId!)
    .neq("id", cicloId)
    .maybeSingle();
  if (jaExiste) {
    const rotuloNovo = `${rotuloSigla(s.data)}-${u}`;
    if (antigo && opcoes.tirarAntigo) {
      await db
        .from("empresa_conselhos")
        .update({ ativo: false, motivo_inativo: `Engano: a empresa é ${rotuloNovo} (análise de ${ciclo!.periodo})` })
        .eq("id", antigo.id);
    }
    const motivo = antigo
      ? `Duplicada: ${rotuloSigla(antigo.sigla)}-${antigo.uf} era engano, a empresa já tem a obrigação ${rotuloNovo} deste ano${opcoes.tirarAntigo ? ` (${rotuloSigla(antigo.sigla)} tirado do cadastro)` : ""}`
      : `Duplicada: a empresa já tem a obrigação ${rotuloNovo} deste ano`;
    const r = await mover(db, ciclo!, user.id, "DISPENSADO", "DISPENSADO", { dispensa_motivo: motivo }, motivo);
    if (!r.ok) return r;
    return { ok: true, mensagem: `A empresa já tinha a obrigação ${rotuloNovo}; esta foi dispensada como duplicada.` };
  }

  const { error } = await db
    .from("legalizacao_ciclos")
    .update({
      empresa_conselho_id: conselhoId,
      // A pré-classificação da redução era do conselho anterior.
      reducao_aplica: false,
      reducao_previa: null,
      reducao_previa_motivos: [],
      reducao_situacao: null,
      reducao_protocolo: null,
      reducao_pedido_em: null,
    })
    .eq("id", cicloId);
  if (error) return { ok: false, erro: "Já existe uma obrigação deste conselho para a empresa neste ano." };

  if (antigo && opcoes.tirarAntigo) {
    // Inativa (não apaga): obrigações de anos anteriores continuam apontando para ele.
    await db
      .from("empresa_conselhos")
      .update({ ativo: false, motivo_inativo: `Trocado por ${rotuloSigla(s.data)}-${u} na análise de ${ciclo!.periodo}` })
      .eq("id", antigo.id);
  }

  await recalcularPreviasReducao(ciclo!.periodo, [cicloId]);
  const { ciclo: atualizado } = await carregar(cicloId);
  const texto = antigo
    ? `Conselho trocado: ${rotuloSigla(antigo.sigla)}-${antigo.uf} → ${rotuloSigla(s.data)}-${u}${opcoes.tirarAntigo ? ` (${rotuloSigla(antigo.sigla)} tirado do cadastro)` : ""}`
    : `Conselho definido: ${rotuloSigla(s.data)}-${u}`;
  return mover(db, atualizado!, user.id, "CONFIRMADO", depoisDaAnalise(atualizado!), {}, texto);
}

// ---------------------------------------------------------------------------
// Passo 2 — Redução

export async function registrarReducao(
  cicloId: string,
  situacao: "NAO_APTA" | "NAO_PEDIR" | "A_FAZER" | "PEDIDO" | "DEFERIDO" | "INDEFERIDO",
  protocolo: string,
  pedidoEm: string,
  observacao: string,
): Promise<ResultadoAcao> {
  await requireLegalizacaoAccess();
  const user = await requireUser();
  const sit = z.enum(["NAO_APTA", "NAO_PEDIR", "A_FAZER", "PEDIDO", "DEFERIDO", "INDEFERIDO"]).safeParse(situacao);
  if (!sit.success) return { ok: false, erro: "Escolha o resultado." };
  const { db, ciclo } = await carregar(cicloId);
  const bloqueio = exigirPasso(ciclo, "REDUCAO");
  if (bloqueio) return bloqueio;

  const campos: Record<string, unknown> = { reducao_situacao: sit.data };
  if (sit.data === "PEDIDO") {
    if (!protocolo.trim()) return { ok: false, erro: "Informe o protocolo do pedido." };
    if (!data.safeParse(pedidoEm).success) return { ok: false, erro: "Informe a data do pedido." };
    campos.reducao_protocolo = protocolo.trim();
    campos.reducao_pedido_em = pedidoEm;
  }
  if (sit.data === "NAO_PEDIR" && observacao.trim().length < 3) return { ok: false, erro: "Diga por que não vamos pedir." };

  // Pedido feito = fica no passo esperando o resultado; apta com o pedido ainda
  // por fazer também fica no passo; o resto segue para o boleto.
  const para: PassoOuFim | null = sit.data === "PEDIDO" || sit.data === "A_FAZER" ? null : "BOLETO";
  const textos: Record<string, string> = {
    NAO_APTA: "Não apta à redução",
    NAO_PEDIR: "Apta, não pedir",
    A_FAZER: "Apta à redução — pedido ainda não feito",
    PEDIDO: `Pedido de redução feito (protocolo ${protocolo.trim()})`,
    DEFERIDO: "Redução deferida",
    INDEFERIDO: "Redução indeferida",
  };
  return mover(db, ciclo!, user.id, "REDUCAO", para, campos, [textos[sit.data], observacao.trim()].filter(Boolean).join(" — "));
}

// ---------------------------------------------------------------------------
// Passo 3 — Boleto

export async function registrarBoleto(
  cicloId: string,
  valor: number,
  vencimento: string,
  arq: { url: string; pathname: string; nome: string },
): Promise<ResultadoAcao> {
  await requireLegalizacaoAccess();
  const user = await requireUser();
  if (!(valor > 0)) return { ok: false, erro: "Informe o valor do boleto." };
  if (!data.safeParse(vencimento).success) return { ok: false, erro: "Informe o vencimento do boleto." };
  const a = arquivo.safeParse(arq);
  if (!a.success) return { ok: false, erro: "Anexe o boleto." };
  const { db, ciclo } = await carregar(cicloId);
  const bloqueio = exigirPasso(ciclo, "BOLETO");
  if (bloqueio) return bloqueio;
  return mover(
    db,
    ciclo!,
    user.id,
    "BOLETO",
    "ENVIO",
    {
      boleto_valor: Math.round(valor * 100) / 100,
      boleto_vencimento: vencimento,
      boleto_blob_url: a.data.url,
      boleto_blob_pathname: a.data.pathname,
      boleto_nome_arquivo: a.data.nome,
    },
    `Boleto de R$ ${valor.toFixed(2).replace(".", ",")}, vence ${vencimento.split("-").reverse().join("/")}`,
  );
}

// ---------------------------------------------------------------------------
// Passo 4 — Envio (aceita lote)

export async function registrarEnvio(cicloIds: string[], enviadoEm: string, meio: string): Promise<ResultadoAcao> {
  await requireLegalizacaoAccess();
  const user = await requireUser();
  const ids = z.array(uuidLike).min(1).max(500).safeParse(cicloIds);
  const m = z.enum(["ECONTADOR", "EMAIL", "WHATSAPP", "OUTRO"]).safeParse(meio);
  if (!ids.success) return { ok: false, erro: "Selecione ao menos uma obrigação." };
  if (!m.success) return { ok: false, erro: "Escolha como foi enviado." };
  if (!data.safeParse(enviadoEm).success) return { ok: false, erro: "Data inválida." };
  let feitos = 0;
  for (const id of ids.data) {
    const { db, ciclo } = await carregar(id);
    if (!ciclo || ciclo.passo !== "ENVIO") continue;
    const r = await mover(db, ciclo, user.id, "ENVIADO", "PAGAMENTO", { enviado_em: enviadoEm, envio_meio: m.data }, `Enviado por ${m.data.toLowerCase()}`);
    if (r.ok) feitos++;
  }
  return { ok: true, mensagem: `${feitos} marcada(s) como enviada(s).` };
}

// ---------------------------------------------------------------------------
// Passo 5 — Pagamento

export async function registrarPagamento(
  cicloId: string,
  pagoEm: string,
  comprovante: { url: string; pathname: string; nome: string } | null,
): Promise<ResultadoAcao> {
  await requireLegalizacaoAccess();
  const user = await requireUser();
  if (!data.safeParse(pagoEm).success) return { ok: false, erro: "Informe a data do pagamento." };
  const a = comprovante ? arquivo.safeParse(comprovante) : null;
  if (a && !a.success) return { ok: false, erro: "Comprovante inválido." };
  const { db, ciclo } = await carregar(cicloId);
  const bloqueio = exigirPasso(ciclo, "PAGAMENTO");
  if (bloqueio) return bloqueio;
  return mover(
    db,
    ciclo!,
    user.id,
    "PAGO",
    "CERTIFICADO",
    {
      pago_em: pagoEm,
      ...(a?.success
        ? { comprovante_blob_url: a.data.url, comprovante_blob_pathname: a.data.pathname, comprovante_nome_arquivo: a.data.nome }
        : {}),
    },
    a?.success ? "Pago, com comprovante" : "Pago (cliente confirmou)",
  );
}

// ---------------------------------------------------------------------------
// Passo 6 — Certificado (conclui)

export async function registrarCertificado(
  cicloId: string,
  validade: string,
  arq: { url: string; pathname: string; nome: string },
): Promise<ResultadoAcao> {
  await requireLegalizacaoAccess();
  const user = await requireUser();
  const a = arquivo.safeParse(arq);
  if (!a.success) return { ok: false, erro: "Anexe o certificado de regularidade." };
  if (validade && !data.safeParse(validade).success) return { ok: false, erro: "Validade inválida." };
  const { db, ciclo } = await carregar(cicloId);
  const bloqueio = exigirPasso(ciclo, "CERTIFICADO");
  if (bloqueio) return bloqueio;
  return mover(
    db,
    ciclo!,
    user.id,
    "CONCLUIDO",
    "CONCLUIDO",
    {
      certificado_blob_url: a.data.url,
      certificado_blob_pathname: a.data.pathname,
      certificado_nome_arquivo: a.data.nome,
      certificado_validade: validade || null,
      concluido_em: new Date().toISOString(),
      pendencia_motivo: null,
      pendencia_desde: null,
    },
    "Certificado de regularidade anexado",
  );
}

// ---------------------------------------------------------------------------
// Pendência e correção

export async function marcarPendencia(cicloId: string, motivo: string): Promise<ResultadoAcao> {
  await requireLegalizacaoAccess();
  const user = await requireUser();
  const m = motivo.trim();
  if (m.length < 3) return { ok: false, erro: "Informe o motivo da pendência." };
  const { db, ciclo } = await carregar(cicloId);
  if (!ciclo) return { ok: false, erro: "Obrigação não encontrada." };
  if (ciclo.passo === "CONCLUIDO" || ciclo.passo === "DISPENSADO") return { ok: false, erro: "Obrigação já encerrada." };
  return mover(db, ciclo, user.id, "PENDENCIA", null, { pendencia_motivo: m, pendencia_desde: new Date().toISOString() }, m);
}

export async function resolverPendencia(cicloId: string, observacao: string): Promise<ResultadoAcao> {
  await requireLegalizacaoAccess();
  const user = await requireUser();
  const { db, ciclo } = await carregar(cicloId);
  if (!ciclo?.pendencia_motivo) return { ok: false, erro: "Não há pendência aberta." };
  return mover(
    db,
    ciclo,
    user.id,
    "PENDENCIA_RESOLVIDA",
    null,
    { pendencia_motivo: null, pendencia_desde: null },
    [`Resolvida: ${ciclo.pendencia_motivo}`, observacao.trim()].filter(Boolean).join(" — "),
  );
}

const ANTERIOR: Partial<Record<PassoOuFim, PassoOuFim>> = {
  REDUCAO: "ANALISE",
  BOLETO: "REDUCAO",
  ENVIO: "BOLETO",
  PAGAMENTO: "ENVIO",
  CERTIFICADO: "PAGAMENTO",
  CONCLUIDO: "CERTIFICADO",
  DISPENSADO: "ANALISE",
};

/** Corrige um passo registrado errado: volta um passo (com motivo). */
export async function voltarPasso(cicloId: string, motivo: string): Promise<ResultadoAcao> {
  await requireLegalizacaoAccess();
  const user = await requireUser();
  const m = motivo.trim();
  if (m.length < 3) return { ok: false, erro: "Diga por que está voltando o passo." };
  const { db, ciclo } = await carregar(cicloId);
  if (!ciclo) return { ok: false, erro: "Obrigação não encontrada." };
  let para = ANTERIOR[ciclo.passo];
  if (para === "REDUCAO" && !ciclo.reducao_aplica) para = "ANALISE";
  if (!para) return { ok: false, erro: "Este passo não tem anterior." };
  const limpar: Record<string, unknown> = {};
  if (ciclo.passo === "CONCLUIDO") Object.assign(limpar, { concluido_em: null, certificado_blob_url: null, certificado_blob_pathname: null, certificado_nome_arquivo: null, certificado_validade: null });
  if (ciclo.passo === "DISPENSADO") Object.assign(limpar, { dispensa_motivo: null });
  if (para === "REDUCAO") Object.assign(limpar, { reducao_situacao: null });
  return mover(db, ciclo, user.id, "VOLTOU", para, limpar, m);
}

// ---------------------------------------------------------------------------
// Cadastro: conselhos da empresa

const conselhoSchema = z.object({
  id: uuidLike.optional(),
  companyId: uuidLike,
  sigla: siglaSchema,
  uf: z.string().trim().toUpperCase().regex(/^[A-Z]{2}$/, "UF inválida."),
  inscricao: z.string().trim().max(60).optional(),
  rtNome: z.string().trim().max(200).optional(),
  rtRegistro: z.string().trim().max(60).optional(),
  senhaCofreId: uuidLike.optional(),
  observacao: z.string().trim().max(1000).optional(),
});

export async function salvarConselhoEmpresa(_prev: ResultadoAcao | undefined, form: FormData): Promise<ResultadoAcao> {
  await requireLegalizacaoAccess();
  const user = await requireUser();
  const val = (k: string) => {
    const v = form.get(k);
    return typeof v === "string" && v.trim() ? v : undefined;
  };
  const p = conselhoSchema.safeParse({
    id: val("id"),
    companyId: val("companyId"),
    sigla: val("sigla"),
    uf: val("uf"),
    inscricao: val("inscricao"),
    rtNome: val("rtNome"),
    rtRegistro: val("rtRegistro"),
    senhaCofreId: val("senhaCofreId"),
    observacao: val("observacao"),
  });
  if (!p.success) return { ok: false, erro: p.error.issues[0]?.message ?? "Dados inválidos." };

  const db = await createClient();
  const dados = {
    company_id: p.data.companyId,
    sigla: p.data.sigla,
    nome_outro: null,
    uf: p.data.uf,
    inscricao: p.data.inscricao ?? null,
    rt_nome: p.data.rtNome ?? null,
    rt_registro: p.data.rtRegistro ?? null,
    senha_cofre_id: p.data.senhaCofreId ?? null,
    observacao: p.data.observacao ?? null,
    ativo: true,
    motivo_inativo: null,
    confirmado_em: new Date().toISOString(),
    confirmado_por: user.id,
  };
  const { error } = p.data.id
    ? await db.from("empresa_conselhos").update(dados).eq("id", p.data.id)
    : await db.from("empresa_conselhos").insert({ ...dados, origem: "MANUAL" });
  if (error) return { ok: false, erro: error.code === "23505" ? "Esta empresa já tem esse conselho nessa UF." : "Não foi possível salvar." };
  revalidar(p.data.companyId);
  revalidatePath(`/legalizacao/empresas/${p.data.companyId}/conselho`);
  return { ok: true, mensagem: "Conselho salvo." };
}

export async function inativarConselhoEmpresa(id: string, companyId: string, motivo: string): Promise<ResultadoAcao> {
  await requireLegalizacaoAccess();
  if (motivo.trim().length < 3) return { ok: false, erro: "Informe o motivo." };
  const db = await createClient();
  const { error } = await db.from("empresa_conselhos").update({ ativo: false, motivo_inativo: motivo.trim() }).eq("id", id);
  if (error) return { ok: false, erro: "Não foi possível salvar." };
  revalidar(companyId);
  revalidatePath(`/legalizacao/empresas/${companyId}/conselho`);
  return { ok: true };
}

// ---------------------------------------------------------------------------
// Calendários

const calendarioSchema = z
  .object({
    id: uuidLike.optional(),
    sigla: siglaSchema,
    uf: z.string().trim().toUpperCase().regex(/^[A-Z]{2}$/, "UF inválida."),
    ano: z.coerce.number().int().min(2025).max(2100),
    nome: z.string().trim().max(80).optional(),
    vencimento: data,
    reducaoInicio: data.optional(),
    reducaoFim: data.optional(),
    linkPortal: z.string().trim().url("Link do portal inválido.").optional(),
    observacao: z.string().trim().max(1000).optional(),
  })
  .refine((v) => !!v.reducaoInicio === !!v.reducaoFim, { message: "Informe início e fim da redução (ou nenhum)." })
  .refine((v) => !v.reducaoInicio || !v.reducaoFim || v.reducaoFim >= v.reducaoInicio, { message: "O fim da redução é antes do início." });

export async function salvarCalendario(_prev: ResultadoAcao | undefined, form: FormData): Promise<ResultadoAcao> {
  await requirePermissao("legalizacao.editar");
  const val = (k: string) => {
    const v = form.get(k);
    return typeof v === "string" && v.trim() ? v : undefined;
  };
  const p = calendarioSchema.safeParse({
    id: val("id"),
    sigla: val("sigla"),
    uf: val("uf"),
    ano: val("ano"),
    nome: val("nome"),
    vencimento: val("vencimento"),
    reducaoInicio: val("reducaoInicio"),
    reducaoFim: val("reducaoFim"),
    linkPortal: val("linkPortal"),
    observacao: val("observacao"),
  });
  if (!p.success) return { ok: false, erro: p.error.issues[0]?.message ?? "Dados inválidos." };
  const db = await createClient();
  const dados = {
    sigla: p.data.sigla,
    uf: p.data.uf,
    ano: p.data.ano,
    nome: p.data.nome ?? null,
    vencimento: p.data.vencimento,
    reducao_inicio: p.data.reducaoInicio ?? null,
    reducao_fim: p.data.reducaoFim ?? null,
    link_portal: p.data.linkPortal ?? null,
    observacao: p.data.observacao ?? null,
  };
  const { error } = p.data.id
    ? await db.from("conselho_calendarios").update(dados).eq("id", p.data.id)
    : await db.from("conselho_calendarios").insert(dados);
  if (error) return { ok: false, erro: error.code === "23505" ? "Já existe calendário desse conselho nesse ano." : "Não foi possível salvar." };
  // Mudou a janela de redução: refaz quem entra no passo 2 (só ciclos ainda na análise).
  await recalcularPreviasReducao(p.data.ano);
  revalidatePath("/legalizacao/conselho/calendarios");
  revalidar();
  return { ok: true, mensagem: "Calendário salvo." };
}

export async function apagarCalendario(id: string): Promise<ResultadoAcao> {
  await requirePermissao("legalizacao.editar");
  const db = await createClient();
  const { error } = await db.from("conselho_calendarios").delete().eq("id", id);
  if (error) return { ok: false, erro: "Não foi possível apagar." };
  revalidatePath("/legalizacao/conselho/calendarios");
  revalidar();
  return { ok: true };
}
