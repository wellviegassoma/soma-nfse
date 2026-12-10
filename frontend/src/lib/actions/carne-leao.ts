"use server";

import { revalidatePath } from "next/cache";
import { get } from "@vercel/blob";
import { createClient } from "@/lib/supabase/server";
import { temPermissao } from "@/lib/auth";
import {
  acharDuplicado,
  chaveNome,
  competenciaDaData,
  lerCsvPagamentos,
  r2,
  soDigitos,
  validaCompetencia,
  type Alerta,
  type LinhaPagamento,
} from "@/lib/carne-leao/comum";
import {
  carregarContas,
  conferirCompetencia,
  garantirCompetencia,
  importarHistorico,
  lerArquivo,
  puxarNotasRecebidas,
  registrarEvento,
  tocarCompetencia,
} from "@/lib/carne-leao/processar";
import { lerDemonstrativo, lerEscrituracao, lerPlanoDoCliente, sugerirDepara } from "@/lib/carne-leao/leitura-core";

type Erro = { error: string };

// Sem redirect aqui (as actions rodam dentro de try/catch): erro com mensagem.
async function editor() {
  const db = await createClient();
  const {
    data: { user },
  } = await db.auth.getUser();
  if (!user) throw new Error("Sessão expirada: entre de novo.");
  if (!(await temPermissao("carne_leao.editar"))) throw new Error("Sem permissão para editar o Carnê-Leão.");
  return { user, db };
}

function revalidar(companyId?: string, competencia?: string) {
  revalidatePath("/carne-leao");
  if (companyId && competencia) revalidatePath(`/carne-leao/${companyId}/${competencia}`);
}

const msg = (e: unknown) => (e instanceof Error ? e.message : String(e));
const pathnameValido = (p: string) => /^carne-leao\/[A-Za-z0-9._\-/]+$/.test(p) && !p.includes("..");

// ------------------------------------------------------------------ arquivos

export async function registrarArquivosAction(input: {
  companyId: string;
  competencia: string;
  arquivos: { pathname: string; nome: string; tamanho: number; mime: string; sha256: string }[];
}): Promise<{ ids: string[]; repetidos: string[] } | Erro> {
  try {
    const { user, db } = await editor();
    if (!validaCompetencia(input.competencia)) return { error: "Competência inválida." };
    const competenciaId = await garantirCompetencia(db, input.companyId, input.competencia);
    const ids: string[] = [];
    const repetidos: string[] = [];
    for (const a of input.arquivos) {
      if (!pathnameValido(a.pathname)) return { error: "Arquivo inválido." };
      const { data, error } = await db
        .from("carne_leao_arquivos")
        .insert({
          competencia_id: competenciaId,
          origem: "UPLOAD",
          blob_pathname: a.pathname,
          nome_arquivo: a.nome.slice(0, 200),
          mime: a.mime || null,
          tamanho: a.tamanho,
          sha256: /^[0-9a-f]{64}$/.test(a.sha256) ? a.sha256 : null,
          uploaded_by: user.id,
        })
        .select("id")
        .single();
      if (error) {
        if (error.code === "23505") repetidos.push(a.nome);
        else return { error: error.message };
      } else ids.push(data.id as string);
    }
    if (ids.length) {
      await db.from("carne_leao_competencias").update({ sem_movimento: false }).eq("id", competenciaId);
      await tocarCompetencia(db, competenciaId);
      await registrarEvento(db, competenciaId, user.id, "UPLOAD", `${ids.length} arquivo(s) enviado(s)`);
    }
    revalidar(input.companyId, input.competencia);
    return { ids, repetidos };
  } catch (e) {
    return { error: msg(e) };
  }
}

export async function lerArquivoAction(input: { arquivoId: string; revisao?: boolean }) {
  try {
    const { user, db } = await editor();
    const r = await lerArquivo(db, input.arquivoId, { revisao: input.revisao, userId: user.id });
    revalidatePath("/carne-leao", "layout");
    return { ok: true as const, ...r };
  } catch (e) {
    return { error: msg(e) };
  }
}

export async function ignorarArquivoAction(input: { arquivoId: string; ignorar: boolean }): Promise<{ ok: true } | Erro> {
  try {
    const { db } = await editor();
    const { data: a } = await db.from("carne_leao_arquivos").select("competencia_id").eq("id", input.arquivoId).single();
    await db.from("carne_leao_arquivos").update({ status: input.ignorar ? "IGNORADO" : "LIDO" }).eq("id", input.arquivoId);
    if (input.ignorar) {
      await db.from("carne_leao_lancamentos").update({ situacao: "DESCARTADO", justificativa: "Arquivo ignorado pela equipe." }).eq("arquivo_id", input.arquivoId).neq("situacao", "HISTORICO");
    }
    if (a) await tocarCompetencia(db, a.competencia_id as string);
    revalidatePath("/carne-leao", "layout");
    return { ok: true };
  } catch (e) {
    return { error: msg(e) };
  }
}

/** Arquivos esperando leitura num mês (para o lote da tela). */
export async function filaDeLeituraAction(competencia: string): Promise<{ ids: string[] } | Erro> {
  try {
    const { db } = await editor();
    const { data, error } = await db
      .from("carne_leao_arquivos")
      .select("id, competencia:carne_leao_competencias!inner(competencia)")
      .eq("competencia.competencia", competencia)
      .in("status", ["ENVIADO", "ERRO"])
      .order("created_at")
      .limit(300);
    if (error) return { error: error.message };
    return { ids: (data ?? []).map((d) => d.id as string) };
  } catch (e) {
    return { error: msg(e) };
  }
}

// ------------------------------------------------------------------ notas

export async function puxarNotasAction(input: { companyId: string; competencia: string }): Promise<{ novas: number; ids: string[] } | Erro> {
  try {
    const { user, db } = await editor();
    const r = await puxarNotasRecebidas(db, input.companyId, input.competencia, user.id);
    revalidar(input.companyId, input.competencia);
    return r;
  } catch (e) {
    return { error: msg(e) };
  }
}

// ------------------------------------------------------------------ Aslan

export async function conferirAction(input: { competenciaId: string; revisao?: boolean }) {
  try {
    const { user, db } = await editor();
    const r = await conferirCompetencia(db, input.competenciaId, { revisao: input.revisao, userId: user.id });
    revalidatePath("/carne-leao", "layout");
    return { ok: true as const, ajustes: r.ajustes, faltando: r.faltando.length, custoUsd: r.custoUsd };
  } catch (e) {
    return { error: msg(e) };
  }
}

/** Meses do painel que mudaram desde a última conferência e não têm arquivo na fila. */
export async function paraConferirAction(competencia: string): Promise<{ ids: string[] } | Erro> {
  try {
    const { db } = await editor();
    const { data, error } = await db
      .from("carne_leao_competencias")
      .select("id, aslan_conferido_em, alterado_em, origem, lancado_em, arquivos:carne_leao_arquivos(status), lancamentos:carne_leao_lancamentos(id)")
      .eq("competencia", competencia)
      .eq("origem", "SISTEMA")
      .is("lancado_em", null);
    if (error) return { error: error.message };
    const ids = (data ?? [])
      .filter((c) => {
        const arqs = (c.arquivos ?? []) as { status: string }[];
        const lancs = (c.lancamentos ?? []) as { id: string }[];
        if (!lancs.length || arqs.some((a) => a.status === "ENVIADO" || a.status === "LENDO")) return false;
        return !c.aslan_conferido_em || (c.aslan_conferido_em as string) < (c.alterado_em as string);
      })
      .map((c) => c.id as string);
    return { ids };
  } catch (e) {
    return { error: msg(e) };
  }
}

// ------------------------------------------------------------------ lançamentos

type CampoRegra = { escopo: "CLIENTE" | "TODOS"; comValor: boolean } | null;

async function criarRegra(
  db: Awaited<ReturnType<typeof createClient>>,
  userId: string,
  companyId: string,
  l: { contraparte_documento: string | null; contraparte_nome: string | null; descricao: string; valor: number },
  contaId: string,
  regra: NonNullable<CampoRegra>,
) {
  const doc = soDigitos(l.contraparte_documento);
  const nome = chaveNome(l.contraparte_nome || l.descricao).split(" ").slice(0, 4).join(" ");
  if (!doc && nome.length < 3) return null;
  const { data } = await db
    .from("carne_leao_regras")
    .insert({
      company_id: regra.escopo === "CLIENTE" ? companyId : null,
      contraparte_documento: doc,
      nome_contem: doc ? null : nome,
      valor: regra.comValor ? l.valor : null,
      conta_id: contaId,
      descricao: `${l.contraparte_nome || l.descricao}${regra.comValor ? ` (R$ ${l.valor.toFixed(2)})` : ""}`,
      criada_por: userId,
    })
    .select("id")
    .single();
  return (data?.id as string | undefined) ?? null;
}

/**
 * A equipe decide um lançamento: confirma (com a conta sugerida ou outra),
 * manda para fora do livro, ou edita valores. Pode virar regra.
 */
export async function decidirLancamentoAction(input: {
  lancamentoId: string;
  contaId: string;
  regra?: CampoRegra;
  edicao?: { data: string; valor: number; descricao: string; contraparte_nome: string | null };
}): Promise<{ ok: true; regraCriada: boolean; aplicadaEm: number } | Erro> {
  try {
    const { user, db } = await editor();
    const { data: l, error } = await db
      .from("carne_leao_lancamentos")
      .select("id, competencia_id, data, valor, descricao, contraparte_nome, contraparte_documento, alertas, competencia:carne_leao_competencias!inner(company_id, competencia)")
      .eq("id", input.lancamentoId)
      .single();
    if (error || !l) return { error: error?.message ?? "Lançamento não encontrado." };
    const comp = (Array.isArray(l.competencia) ? l.competencia[0] : l.competencia) as { company_id: string; competencia: string };
    const ed = input.edicao;
    if (ed && (!/^\d{4}-\d{2}-\d{2}$/.test(ed.data) || !(ed.valor > 0) || !ed.descricao.trim())) return { error: "Confira data, valor e descrição." };
    const alertas = ((l.alertas ?? []) as Alerta[]).filter((a) => a.codigo === "DATA_FORA_COMPETENCIA" && (!ed || competenciaDaData(ed.data) !== comp.competencia));
    const { error: e2 } = await db
      .from("carne_leao_lancamentos")
      .update({
        conta_id: input.contaId,
        situacao: "CONFIRMADO_EQUIPE",
        alertas,
        sugestao: null,
        confirmado_por: user.id,
        confirmado_em: new Date().toISOString(),
        ...(ed ? { data: ed.data, valor: r2(ed.valor), descricao: ed.descricao.trim().slice(0, 300), contraparte_nome: ed.contraparte_nome?.trim() || null } : {}),
      })
      .eq("id", input.lancamentoId);
    if (e2) return { error: e2.message };

    let regraCriada = false;
    let aplicadaEm = 0;
    if (input.regra) {
      const base = {
        contraparte_documento: l.contraparte_documento as string | null,
        contraparte_nome: (ed?.contraparte_nome ?? l.contraparte_nome) as string | null,
        descricao: (ed?.descricao ?? l.descricao) as string,
        valor: Number(ed?.valor ?? l.valor),
      };
      const regraId = await criarRegra(db, user.id, comp.company_id, base, input.contaId, input.regra);
      regraCriada = !!regraId;
      // Aplica já nas outras pendências do mesmo mês que batem.
      if (regraId) {
        const { data: outras } = await db
          .from("carne_leao_lancamentos")
          .select("id, contraparte_documento, contraparte_nome, descricao, valor, alertas")
          .eq("competencia_id", l.competencia_id)
          .eq("situacao", "PENDENTE");
        const doc = soDigitos(base.contraparte_documento);
        const nome = chaveNome(base.contraparte_nome || base.descricao).split(" ").slice(0, 4).join(" ");
        for (const o of outras ?? []) {
          const bate = doc ? soDigitos(o.contraparte_documento as string | null) === doc : chaveNome(`${o.contraparte_nome ?? ""} ${o.descricao}`).includes(nome);
          const valorOk = !input.regra.comValor || Math.abs(Number(o.valor) - base.valor) < 0.005;
          const dup = ((o.alertas ?? []) as Alerta[]).some((a) => a.codigo === "DUPLICIDADE");
          if (!bate || !valorOk || dup) continue;
          await db.from("carne_leao_lancamentos").update({ conta_id: input.contaId, situacao: "CONFIRMADO_REGRA", regra_id: regraId, sugestao: null, origem: "REGRA" }).eq("id", o.id);
          aplicadaEm++;
        }
      }
    }
    await tocarCompetencia(db, l.competencia_id as string);
    await registrarEvento(db, l.competencia_id as string, user.id, "CORRECAO", `${ed?.descricao ?? l.descricao}: confirmado pela equipe${regraCriada ? " e virou regra" : ""}`);
    revalidar(comp.company_id, comp.competencia);
    return { ok: true, regraCriada, aplicadaEm };
  } catch (e) {
    return { error: msg(e) };
  }
}

/** Aceita a sugestão do Aslan em várias pendências de uma vez. */
export async function aceitarSugestoesAction(input: { lancamentoIds: string[] }): Promise<{ ok: true; aceitos: number } | Erro> {
  try {
    const { user, db } = await editor();
    const contas = await carregarContas(db);
    const porChave = new Map(contas.map((c) => [c.chave, c.id]));
    const { data } = await db.from("carne_leao_lancamentos").select("id, competencia_id, conta_id, sugestao, alertas").in("id", input.lancamentoIds).eq("situacao", "PENDENTE");
    let aceitos = 0;
    const comps = new Set<string>();
    for (const l of data ?? []) {
      const sug = l.sugestao as { conta_chave: string | null } | null;
      const contaId = (sug?.conta_chave && porChave.get(sug.conta_chave)) || (l.conta_id as string | null);
      if (!contaId) continue;
      await db
        .from("carne_leao_lancamentos")
        .update({
          conta_id: contaId,
          situacao: "CONFIRMADO_EQUIPE",
          sugestao: null,
          alertas: ((l.alertas ?? []) as Alerta[]).filter((a) => a.codigo === "DATA_FORA_COMPETENCIA"),
          confirmado_por: user.id,
          confirmado_em: new Date().toISOString(),
        })
        .eq("id", l.id);
      aceitos++;
      comps.add(l.competencia_id as string);
    }
    for (const c of comps) {
      await tocarCompetencia(db, c);
      await registrarEvento(db, c, user.id, "CORRECAO", `${aceitos} sugestão(ões) do Aslan aceita(s)`);
    }
    revalidatePath("/carne-leao", "layout");
    return { ok: true, aceitos };
  } catch (e) {
    return { error: msg(e) };
  }
}

export async function descartarLancamentoAction(input: { lancamentoId: string; restaurar?: boolean }): Promise<{ ok: true } | Erro> {
  try {
    const { user, db } = await editor();
    const { data: l } = await db.from("carne_leao_lancamentos").select("competencia_id").eq("id", input.lancamentoId).single();
    const { error } = await db
      .from("carne_leao_lancamentos")
      .update(
        input.restaurar
          ? { situacao: "PENDENTE", alertas: [] }
          : { situacao: "DESCARTADO", justificativa: "Descartado pela equipe.", confirmado_por: user.id, confirmado_em: new Date().toISOString() },
      )
      .eq("id", input.lancamentoId)
      .neq("situacao", "HISTORICO");
    if (error) return { error: error.message };
    if (l) await tocarCompetencia(db, l.competencia_id as string);
    revalidatePath("/carne-leao", "layout");
    return { ok: true };
  } catch (e) {
    return { error: msg(e) };
  }
}

/** Leva o lançamento para o mês da data de pagamento (regime de caixa). */
export async function moverParaMesDaDataAction(lancamentoId: string): Promise<{ ok: true; competencia: string } | Erro> {
  try {
    const { user, db } = await editor();
    const { data: l } = await db
      .from("carne_leao_lancamentos")
      .select("id, competencia_id, data, alertas, competencia:carne_leao_competencias!inner(company_id, competencia)")
      .eq("id", lancamentoId)
      .single();
    if (!l) return { error: "Lançamento não encontrado." };
    const comp = (Array.isArray(l.competencia) ? l.competencia[0] : l.competencia) as { company_id: string; competencia: string };
    const destino = competenciaDaData(l.data as string);
    if (destino === comp.competencia) return { error: "Já está no mês da data." };
    const novoId = await garantirCompetencia(db, comp.company_id, destino);
    await db
      .from("carne_leao_lancamentos")
      .update({ competencia_id: novoId, alertas: ((l.alertas ?? []) as Alerta[]).filter((a) => a.codigo !== "DATA_FORA_COMPETENCIA") })
      .eq("id", lancamentoId);
    await tocarCompetencia(db, l.competencia_id as string);
    await tocarCompetencia(db, novoId);
    await registrarEvento(db, novoId, user.id, "CORRECAO", `Lançamento movido de ${comp.competencia} pelo mês do pagamento`);
    revalidatePath("/carne-leao", "layout");
    return { ok: true, competencia: destino };
  } catch (e) {
    return { error: msg(e) };
  }
}

export async function lancamentoManualAction(input: {
  companyId: string;
  competencia: string;
  data: string;
  valor: number;
  descricao: string;
  contraparte_nome: string | null;
  contaId: string;
}): Promise<{ ok: true } | Erro> {
  try {
    const { user, db } = await editor();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(input.data) || !(input.valor > 0) || !input.descricao.trim()) return { error: "Preencha data, valor e descrição." };
    const competenciaId = await garantirCompetencia(db, input.companyId, input.competencia);
    const { data: existentes } = await db.from("carne_leao_lancamentos").select("id, data, valor, contraparte_documento, contraparte_nome, situacao").eq("competencia_id", competenciaId);
    const alertas: Alerta[] = [];
    if (competenciaDaData(input.data) !== input.competencia) alertas.push({ codigo: "DATA_FORA_COMPETENCIA", mensagem: "Data de outro mês." });
    if (acharDuplicado({ data: input.data, valor: input.valor, contraparte_documento: null, contraparte_nome: input.contraparte_nome }, (existentes ?? []) as never[]))
      alertas.push({ codigo: "DUPLICIDADE", mensagem: "Já existe um lançamento parecido no mês." });
    const { error } = await db.from("carne_leao_lancamentos").insert({
      competencia_id: competenciaId,
      data: input.data,
      valor: r2(input.valor),
      descricao: input.descricao.trim().slice(0, 300),
      contraparte_nome: input.contraparte_nome?.trim() || null,
      conta_id: input.contaId,
      origem: "MANUAL",
      situacao: "CONFIRMADO_EQUIPE",
      alertas,
      confirmado_por: user.id,
      confirmado_em: new Date().toISOString(),
    });
    if (error) return { error: error.message };
    await db.from("carne_leao_competencias").update({ sem_movimento: false }).eq("id", competenciaId);
    await tocarCompetencia(db, competenciaId);
    await registrarEvento(db, competenciaId, user.id, "CORRECAO", `Lançamento manual: ${input.descricao}`);
    revalidar(input.companyId, input.competencia);
    return { ok: true };
  } catch (e) {
    return { error: msg(e) };
  }
}

// ------------------------------------------------------------------ mês

export async function marcarMesAction(input: {
  companyId: string;
  competencia: string;
  marca: "SEM_MOVIMENTO" | "COM_MOVIMENTO" | "LANCADO" | "NAO_LANCADO" | "ANALISADO";
}): Promise<{ ok: true } | Erro> {
  try {
    const { user, db } = await editor();
    const id = await garantirCompetencia(db, input.companyId, input.competencia);
    const agora = new Date().toISOString();
    const campos: Record<string, unknown> =
      input.marca === "SEM_MOVIMENTO"
        ? { sem_movimento: true }
        : input.marca === "COM_MOVIMENTO"
          ? { sem_movimento: false }
          : input.marca === "LANCADO"
            ? { lancado_em: agora, lancado_por: user.id }
            : input.marca === "NAO_LANCADO"
              ? { lancado_em: null, lancado_por: null }
              : { analisado_em: agora, analisado_por: user.id };
    const { error } = await db.from("carne_leao_competencias").update(campos).eq("id", id);
    if (error) return { error: error.message };
    const rotulo = { SEM_MOVIMENTO: "Marcado sem movimento", COM_MOVIMENTO: "Desmarcado sem movimento", LANCADO: "Marcado como lançado no eCAC", NAO_LANCADO: "Desmarcado lançado no eCAC", ANALISADO: "Analisado pela equipe" }[input.marca];
    await registrarEvento(db, id, user.id, input.marca === "LANCADO" ? "LANCADO" : "ANALISADO", rotulo);
    revalidar(input.companyId, input.competencia);
    return { ok: true };
  } catch (e) {
    return { error: msg(e) };
  }
}

export async function marcarLancadosAction(input: { competenciaIds: string[] }): Promise<{ ok: true; n: number } | Erro> {
  try {
    const { user, db } = await editor();
    const { data, error } = await db
      .from("carne_leao_competencias")
      .update({ lancado_em: new Date().toISOString(), lancado_por: user.id })
      .in("id", input.competenciaIds)
      .is("lancado_em", null)
      .select("id");
    if (error) return { error: error.message };
    for (const c of data ?? []) await registrarEvento(db, c.id as string, user.id, "LANCADO", "Marcado como lançado no eCAC (lote)");
    revalidatePath("/carne-leao", "layout");
    return { ok: true, n: data?.length ?? 0 };
  } catch (e) {
    return { error: msg(e) };
  }
}

// ------------------------------------------------------------------ cadastro

export async function salvarClienteAction(input: {
  companyId: string;
  participa: boolean;
  codigoOcupacao: string | null;
  responsavelId: string | null;
  observacoes: string | null;
  dependentes?: number;
  cbsSituacao?: "AUTO" | "CONTRIBUINTE" | "NANOEMPREENDEDOR";
  cbsReducao?: number;
}): Promise<{ ok: true } | Erro> {
  try {
    const { db } = await editor();
    if (input.codigoOcupacao && !/^\d{3}$/.test(input.codigoOcupacao)) return { error: "Código de ocupação tem 3 dígitos." };
    if (input.dependentes != null && !(Number.isInteger(input.dependentes) && input.dependentes >= 0 && input.dependentes <= 20)) return { error: "Dependentes: de 0 a 20." };
    if (input.cbsReducao != null && ![0, 0.3, 0.6].includes(input.cbsReducao)) return { error: "Redução inválida." };
    const { error } = await db.from("carne_leao_clientes").upsert({
      company_id: input.companyId,
      participa: input.participa,
      codigo_ocupacao: input.codigoOcupacao || null,
      responsavel_id: input.responsavelId || null,
      observacoes: input.observacoes?.trim() || null,
      ...(input.dependentes != null ? { dependentes: input.dependentes } : {}),
      ...(input.cbsSituacao ? { cbs_situacao: input.cbsSituacao } : {}),
      ...(input.cbsReducao != null ? { cbs_reducao: input.cbsReducao } : {}),
    });
    if (error) return { error: error.message };
    revalidatePath("/carne-leao", "layout");
    return { ok: true };
  } catch (e) {
    return { error: msg(e) };
  }
}

export async function salvarContaAction(input: {
  id: string | null;
  descricao: string;
  lista: "P10" | "P11" | "FORA";
  codigoEcac: string | null;
  dica: string | null;
  ativa: boolean;
}): Promise<{ ok: true } | Erro> {
  try {
    const { db } = await editor();
    const descricao = input.descricao.trim();
    if (!descricao) return { error: "Informe a descrição." };
    const codigo = input.lista === "FORA" ? null : input.codigoEcac?.trim() || null;
    if (input.lista !== "FORA" && (!codigo || !/^\d{2}\.\d{5}$/.test(codigo))) return { error: "Código no formato 01.00031." };
    if (input.id) {
      const { data: atual } = await db.from("carne_leao_contas").select("oficial").eq("id", input.id).single();
      const campos = atual?.oficial ? { dica: input.dica?.trim() || null, ativa: input.ativa } : { descricao, lista: input.lista, codigo_ecac: codigo, dica: input.dica?.trim() || null, ativa: input.ativa };
      const { error } = await db.from("carne_leao_contas").update(campos).eq("id", input.id);
      if (error) return { error: error.message };
    } else {
      const { data: ultima } = await db.from("carne_leao_contas").select("ordem").eq("lista", input.lista).lt("ordem", 900).order("ordem", { ascending: false }).limit(1);
      const chave = `soma_${chaveNome(descricao).replace(/ /g, "_").slice(0, 30)}_${Date.now().toString(36).slice(-4)}`;
      const { error } = await db.from("carne_leao_contas").insert({
        chave,
        descricao,
        lista: input.lista,
        codigo_ecac: codigo,
        oficial: false,
        ordem: Math.min(Number(ultima?.[0]?.ordem ?? 30) + 1, 898),
        dica: input.dica?.trim() || null,
      });
      if (error) return { error: error.message };
    }
    revalidatePath("/carne-leao", "layout");
    return { ok: true };
  } catch (e) {
    return { error: msg(e) };
  }
}

export async function salvarDeparaAction(input: {
  companyId: string;
  itens: { contaId: string; modo: "PADRAO" | "CODIGO" | "NAO_EXISTE"; codigo: string | null }[];
  origem?: "MANUAL" | "PRINT_IA";
}): Promise<{ ok: true } | Erro> {
  try {
    const { user, db } = await editor();
    for (const i of input.itens) {
      if (i.modo === "PADRAO") {
        await db.from("carne_leao_depara").delete().eq("company_id", input.companyId).eq("conta_id", i.contaId);
        continue;
      }
      const codigo = i.modo === "CODIGO" ? (i.codigo?.trim() ?? "") : null;
      if (codigo !== null && !/^\d{2}\.\d{5}$/.test(codigo)) return { error: `Código inválido: ${codigo || "(vazio)"}` };
      const { error } = await db
        .from("carne_leao_depara")
        .upsert({ company_id: input.companyId, conta_id: i.contaId, codigo_ecac: codigo, origem: input.origem ?? "MANUAL", updated_by: user.id, updated_at: new Date().toISOString() });
      if (error) return { error: error.message };
    }
    revalidatePath("/carne-leao", "layout");
    return { ok: true };
  } catch (e) {
    return { error: msg(e) };
  }
}

async function baixarBlob(pathname: string) {
  const r = await get(pathname, { access: "private" });
  if (!r || r.statusCode !== 200) throw new Error("Arquivo não encontrado no Blob.");
  return { buf: Buffer.from(await new Response(r.stream).arrayBuffer()), contentType: r.blob.contentType ?? "" };
}

function docImagemOuPdf(nome: string, mime: string, buf: Buffer) {
  if (mime.includes("pdf") || /\.pdf$/i.test(nome)) return { tipo: "pdf" as const, dados: buf, nome };
  if (mime.startsWith("image/")) return { tipo: "imagem" as const, dados: buf, mediaType: mime, nome };
  throw new Error("Envie PDF ou imagem.");
}

/** Lê o print do plano de contas do cliente no eCAC e sugere o de-para (não grava). */
export async function lerPlanoClienteAction(input: { pathname: string; nome: string; mime: string }): Promise<
  | { ok: true; sugestao: { contaId: string; codigo: string | null }[]; lidas: number; observacao: string | null; custoUsd: number | null }
  | Erro
> {
  try {
    const { db } = await editor();
    if (!pathnameValido(input.pathname)) return { error: "Arquivo inválido." };
    const { buf, contentType } = await baixarBlob(input.pathname);
    const { plano, custoUsd } = await lerPlanoDoCliente(docImagemOuPdf(input.nome, input.mime || contentType, buf));
    const contas = await carregarContas(db);
    const sug = sugerirDepara(plano, contas);
    return { ok: true, sugestao: sug.map((s) => ({ contaId: s.conta_id, codigo: s.codigo_ecac })), lidas: plano.contas.length, observacao: plano.observacao, custoUsd };
  } catch (e) {
    return { error: msg(e) };
  }
}

export async function excluirRegraAction(regraId: string): Promise<{ ok: true } | Erro> {
  try {
    const { db } = await editor();
    const { error } = await db.from("carne_leao_regras").update({ ativa: false }).eq("id", regraId);
    if (error) return { error: error.message };
    revalidatePath("/carne-leao/regras");
    return { ok: true };
  } catch (e) {
    return { error: msg(e) };
  }
}

// ------------------------------------------------------------------ histórico

export async function importarHistoricoAction(input: {
  companyId: string;
  pathname: string;
  nome: string;
  mime: string;
  ano: number;
}): Promise<{ ok: true; meses: string[]; inseridos: number; repetidos: number; semConta: number; ignoradas: number; foraDoAno: number; observacao: string | null; custoUsd: number | null } | Erro> {
  try {
    const { user, db } = await editor();
    if (!pathnameValido(input.pathname)) return { error: "Arquivo inválido." };
    const { buf, contentType } = await baixarBlob(input.pathname);
    const mime = (input.mime || contentType).toLowerCase();
    let linhas: LinhaPagamento[];
    let ignoradas = 0;
    let observacao: string | null = null;
    let custoUsd: number | null = null;
    if (/\.(csv|txt)$/i.test(input.nome) || mime.includes("csv") || mime.startsWith("text/")) {
      const texto = buf.toString("utf8");
      const r = lerCsvPagamentos(texto.includes("�") ? buf.toString("latin1") : texto);
      linhas = r.linhas;
      ignoradas = r.ignoradas;
    } else {
      const r = await lerEscrituracao(docImagemOuPdf(input.nome, mime, buf));
      custoUsd = r.custoUsd;
      observacao = r.observacao;
      linhas = [];
      for (const l of r.lancamentos) {
        const codigo = l.codigo.trim().toUpperCase();
        if (!/^\d{4}-\d{2}-\d{2}$/.test(l.data) || !/^P1[01]\.\d{2}\.\d{5}$/.test(codigo) || !(l.valor > 0)) {
          ignoradas++;
          continue;
        }
        linhas.push({ data: l.data, codigo, valor: r2(l.valor), historico: l.historico, multa: null, juros: null });
      }
    }
    const doAno = linhas.filter((l) => l.data.startsWith(String(input.ano)));
    const r = await importarHistorico(db, input.companyId, doAno, { userId: user.id, arquivo: input.nome });
    revalidatePath("/carne-leao", "layout");
    return { ok: true, ...r, ignoradas, foraDoAno: linhas.length - doAno.length, observacao, custoUsd };
  } catch (e) {
    return { error: msg(e) };
  }
}

// ------------------------------------------------------------------ demonstrativo anual

/** Lê o demonstrativo de apuração do eCAC e grava os números oficiais do ano. */
export async function importarDemonstrativoAction(input: {
  companyId: string;
  ano: number;
  pathname: string;
  nome: string;
  mime: string;
}): Promise<{ ok: true; meses: number[]; custoUsd: number | null; observacao: string | null; avisoCpf: boolean } | Erro> {
  try {
    const { user, db } = await editor();
    if (!pathnameValido(input.pathname)) return { error: "Arquivo inválido." };
    const { buf, contentType } = await baixarBlob(input.pathname);
    const { demonstrativo, custoUsd } = await lerDemonstrativo(docImagemOuPdf(input.nome, (input.mime || contentType).toLowerCase(), buf));
    if (demonstrativo.ano && demonstrativo.ano !== input.ano) return { error: `O demonstrativo é de ${demonstrativo.ano}, não de ${input.ano}.` };
    const { data: emp } = await db.from("companies").select("cpf").eq("id", input.companyId).single();
    const cpfLido = (demonstrativo.cpf ?? "").replace(/\D/g, "");
    const avisoCpf = !!cpfLido && !!emp?.cpf && cpfLido !== emp.cpf;
    if (avisoCpf) return { error: "O CPF do demonstrativo não é o deste cliente. Confira o arquivo." };
    const linhas = demonstrativo.meses
      .filter((m) => m.mes >= 1 && m.mes <= 12 && Object.entries(m).some(([k, v]) => k !== "mes" && v != null && v !== 0))
      .map((m) => ({ company_id: input.companyId, ano: input.ano, ...m, arquivo_nome: input.nome.slice(0, 200), lido_por: user.id, lido_em: new Date().toISOString() }));
    if (!linhas.length) return { error: "Não encontrei meses com valores no arquivo." };
    const { error } = await db.from("carne_leao_apuracoes").upsert(linhas, { onConflict: "company_id,ano,mes" });
    if (error) return { error: error.message };
    revalidatePath("/carne-leao", "layout");
    return { ok: true, meses: linhas.map((l) => l.mes), custoUsd, observacao: demonstrativo.observacao, avisoCpf };
  } catch (e) {
    return { error: msg(e) };
  }
}
