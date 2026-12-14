"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { requireSomaStaff, requireUser } from "@/lib/auth";
import { logAudit } from "@/lib/audit";
import { uuidLike } from "@/lib/zod-helpers";
import { CAMPOS_ENTRADA_SALVOS } from "@/lib/reforma-tributaria/analise";

const CAMINHO = "/admin/reforma-tributaria";

export type ReformaAcaoState = { error?: string; ok?: string } | undefined;

const status = z.enum(["PENDENTE", "DECIDIR_REUNIAO", "SEM_MUDANCA", "COM_MUDANCA"]);
const regime = z.enum(["SIMPLES", "SIMPLES_HIBRIDO", "LUCRO_PRESUMIDO"]);
const dinheiro = z.number().finite().min(0).max(1e10);
const fracao = z.number().finite().min(0).max(1);
const reuniao = z.enum(["A_MARCAR", "AGENDADA", "INFORMADO", "RESOLVIDO"]);
const dataIso = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

const entradaSchema = z
  .object({
    receitaAnual: dinheiro,
    receitaHospitalarAnual: dinheiro,
    percentualHospitalar: fracao,
    salariosAnual: dinheiro,
    proLaboreAnual: dinheiro,
    fgtsAnual: dinheiro,
    sujeitoFatorR: z.boolean(),
    anexoIV: z.boolean(),
    aliquotaIss: fracao,
    reducaoCbsIbs: fracao,
    custosCreditaveisPct: fracao,
    percentualB2b: fracao,
    // Simulador pessoa física × PJ (CPF) — ver lib/reforma-tributaria/pessoa-fisica.ts.
    pf: z
      .object({
        receitaAnual: dinheiro,
        despesasAnual: dinheiro,
        dependentes: z.number().int().min(0).max(20),
        issAutonomoAnual: dinheiro,
        reducaoCbsIbs: fracao,
        custosCreditaveisPct: fracao,
        percentualB2b: fracao,
        sujeitoFatorR: z.boolean(),
        aliquotaIssPj: fracao,
        custoManterPjAnual: dinheiro,
        percentualHospitalar: fracao,
      })
      .partial(),
  })
  .partial();

const analiseSchema = z.object({
  companyId: uuidLike,
  status,
  observacao: z.string().trim().max(4000).nullable(),
  temLivroCaixa: z.boolean(),
  livroCaixaMediaMensal: dinheiro.nullable(),
  livroCaixaMeses: z.record(z.string().regex(/^\d{4}-\d{2}$/), dinheiro),
  entrada: entradaSchema,
  // Mudança decidida (só vale com status COM_MUDANCA) — gravada em regime_recomendado.
  mudancaPara: regime.nullable(),
  anoReferencia: z.number().int().min(2026).max(2033).nullable(),
  // Conversa com o cliente (só com COM_MUDANCA). Ausente = não mexe no que está gravado.
  reuniao: reuniao.nullable().optional(),
  reuniaoData: dataIso.nullable().optional(),
});

export type SalvarAnaliseInput = z.infer<typeof analiseSchema>;

const msgErroTabela = (e: { message?: string; code?: string }) =>
  e.code === "23514" || /status_check/.test(e.message ?? "")
    ? "O status 'a decidir em reunião' ainda não existe no banco — aplique a migration fase_df_reforma_decidir_reuniao."
    : e.code === "42703" || /reuniao_/.test(e.message ?? "")
    ? "As colunas da reunião ainda não existem no banco — aplique a migration fase_cs_reforma_reuniao."
    : e.code === "42P01" || /reforma_analises/.test(e.message ?? "")
      ? "A tabela de análises ainda não existe no banco — aplique a migration fase_bt_reforma_analises."
      : `Não foi possível salvar: ${e.message ?? "erro desconhecido"}`;

/**
 * Colunas da reunião a gravar junto com o status. Fora de COM_MUDANCA a
 * reunião é apagada (não há o que comunicar). Com COM_MUDANCA: `reuniao`
 * undefined = não mexe; null = volta a "a marcar" (gravado como null).
 */
function camposReuniao(
  status: string,
  novoInformado: string | null | undefined,
  data: string | null | undefined,
  userId: string,
): Record<string, unknown> {
  let novo = novoInformado;
  if (status !== "COM_MUDANCA" && status !== "DECIDIR_REUNIAO") {
    return { reuniao_status: null, reuniao_data: null };
  }
  if (novo === undefined) return {};
  // Reunião para decidir só vai até "agendada".
  if (status === "DECIDIR_REUNIAO" && novo !== null && novo !== "A_MARCAR" && novo !== "AGENDADA") novo = null;
  return {
    reuniao_status: novo,
    reuniao_data: data ?? null,
    reuniao_atualizado_por: userId,
    reuniao_atualizado_em: new Date().toISOString(),
  };
}

/** Salva a análise completa do simulador individual (dados editados + livro caixa + status). */
export async function salvarAnaliseReforma(input: SalvarAnaliseInput): Promise<ReformaAcaoState> {
  await requireSomaStaff();
  const user = await requireUser();
  const p = analiseSchema.safeParse(input);
  if (!p.success) return { error: "Dados inválidos na análise." };
  const d = p.data;

  // Só guarda os campos editáveis conhecidos.
  const entrada: Record<string, unknown> = {};
  for (const campo of CAMPOS_ENTRADA_SALVOS) {
    if (d.entrada[campo] !== undefined) entrada[campo] = d.entrada[campo];
  }
  if (d.entrada.pf) entrada.pf = d.entrada.pf;
  const meses = Object.fromEntries(Object.entries(d.livroCaixaMeses).filter(([, v]) => v > 0));

  const supabase = await createClient();
  const linha: Record<string, unknown> = {
    company_id: d.companyId,
    status: d.status,
    observacao: d.observacao || null,
    tem_livro_caixa: d.temLivroCaixa,
    livro_caixa_media_mensal: d.temLivroCaixa ? d.livroCaixaMediaMensal : null,
    livro_caixa_meses: d.temLivroCaixa ? meses : {},
    entrada,
    regime_recomendado: d.status === "COM_MUDANCA" ? d.mudancaPara : null,
    ano_referencia: d.anoReferencia,
    analisado_por: user.id,
    analisado_em: new Date().toISOString(),
    updated_at: new Date().toISOString(),
  };
  Object.assign(linha, camposReuniao(d.status, d.reuniao, d.reuniaoData, user.id));
  const { error } = await supabase.from("reforma_analises").upsert(linha, { onConflict: "company_id" });
  if (error) return { error: msgErroTabela(error) };

  await logAudit({
    companyId: d.companyId,
    action: "reforma.analise_salva",
    entity: "reforma_analises",
    entityId: d.companyId,
    newValue: linha,
  });
  revalidatePath(CAMINHO);
  revalidatePath(`${CAMINHO}/${d.companyId}`);
  return { ok: "Análise salva." };
}

/** Apaga a análise salva: a empresa volta a usar só os dados do sistema. */
export async function descartarAnaliseReforma(companyId: string): Promise<ReformaAcaoState> {
  await requireSomaStaff();
  const p = uuidLike.safeParse(companyId);
  if (!p.success) return { error: "Empresa inválida." };
  const supabase = await createClient();
  const { error } = await supabase.from("reforma_analises").delete().eq("company_id", p.data);
  if (error) return { error: msgErroTabela(error) };
  await logAudit({ companyId: p.data, action: "reforma.analise_descartada", entity: "reforma_analises", entityId: p.data });
  revalidatePath(CAMINHO);
  revalidatePath(`${CAMINHO}/${p.data}`);
  return { ok: "Análise descartada." };
}

/**
 * Status + mudança decidida (seletores da coluna Análise na carteira).
 * `mudancaPara`: undefined = não mexe na mudança já gravada; null = "a definir".
 * Fora de COM_MUDANCA a mudança é sempre apagada.
 */
export async function marcarStatusReforma(
  companyId: string,
  novo: string,
  mudancaPara?: string | null,
): Promise<ReformaAcaoState> {
  await requireSomaStaff();
  const user = await requireUser();
  const p = z
    .object({ companyId: uuidLike, status, mudancaPara: regime.nullable().optional() })
    .safeParse({ companyId, status: novo, mudancaPara });
  if (!p.success) return { error: "Status inválido." };

  const linha: Record<string, unknown> = {
    company_id: p.data.companyId,
    status: p.data.status,
    analisado_por: user.id,
    analisado_em: new Date().toISOString(),
    updated_at: new Date().toISOString(),
  };
  if (p.data.status !== "COM_MUDANCA") linha.regime_recomendado = null;
  else if (p.data.mudancaPara !== undefined) linha.regime_recomendado = p.data.mudancaPara;
  Object.assign(linha, camposReuniao(p.data.status, undefined, undefined, user.id));

  const supabase = await createClient();
  const { error } = await supabase.from("reforma_analises").upsert(linha, { onConflict: "company_id" });
  if (error) return { error: msgErroTabela(error) };

  await logAudit({
    companyId: p.data.companyId,
    action: "reforma.status",
    entity: "reforma_analises",
    entityId: p.data.companyId,
    newValue: { status: p.data.status, mudancaPara: linha.regime_recomendado },
  });
  revalidatePath(CAMINHO);
  return { ok: "Status salvo." };
}

/**
 * Andamento da conversa com o cliente (seletor da carteira e do simulador):
 * a marcar → agendada (com data) → cliente informado → resolvido.
 * Só existe para análise COM_MUDANCA já gravada.
 */
export async function marcarReuniaoReforma(
  companyId: string,
  novo: string | null,
  data: string | null,
): Promise<ReformaAcaoState> {
  await requireSomaStaff();
  const user = await requireUser();
  const p = z
    .object({ companyId: uuidLike, reuniao: reuniao.nullable(), data: dataIso.nullable() })
    .safeParse({ companyId, reuniao: novo, data: data || null });
  if (!p.success) return { error: "Status da reunião inválido." };

  const supabase = await createClient();
  const { data: atual } = await supabase
    .from("reforma_analises")
    .select("status")
    .eq("company_id", p.data.companyId)
    .maybeSingle();
  const st = atual?.status as string | undefined;
  if (st !== "COM_MUDANCA" && st !== "DECIDIR_REUNIAO") {
    return { error: "Marque a análise como 'com mudança' ou 'a decidir em reunião' antes de registrar a reunião." };
  }
  const { error } = await supabase
    .from("reforma_analises")
    .update(camposReuniao(st, p.data.reuniao, p.data.data, user.id))
    .eq("company_id", p.data.companyId)
    .eq("status", st);
  if (error) return { error: msgErroTabela(error) };

  await logAudit({
    companyId: p.data.companyId,
    action: "reforma.reuniao",
    entity: "reforma_analises",
    entityId: p.data.companyId,
    newValue: { reuniao: p.data.reuniao, data: p.data.data },
  });
  revalidatePath(CAMINHO);
  revalidatePath(`${CAMINHO}/${p.data.companyId}`);
  return { ok: "Reunião atualizada." };
}

/**
 * Marca (ou desmarca) que a análise — imagem + texto — já foi enviada ao
 * cliente. Só para análise já salva (com ou sem mudança).
 */
export async function marcarComunicadoEnviado(companyId: string, enviado: boolean): Promise<ReformaAcaoState> {
  await requireSomaStaff();
  const user = await requireUser();
  const p = uuidLike.safeParse(companyId);
  if (!p.success) return { error: "Empresa inválida." };

  const supabase = await createClient();
  const { data: linhas, error } = await supabase
    .from("reforma_analises")
    .update(
      enviado
        ? { comunicado_enviado_em: new Date().toISOString(), comunicado_enviado_por: user.id }
        : { comunicado_enviado_em: null, comunicado_enviado_por: null },
    )
    .eq("company_id", p.data)
    .in("status", ["SEM_MUDANCA", "COM_MUDANCA"])
    .select("company_id");
  if (error) {
    return {
      error:
        error.code === "42703" || /comunicado_enviado/.test(error.message ?? "")
          ? "A coluna de envio ainda não existe no banco — aplique a migration fase_ct_reforma_comunicado_enviado."
          : `Não foi possível salvar: ${error.message}`,
    };
  }
  if (!linhas?.length) return { error: "Conclua a análise (com ou sem mudança) antes de marcar como enviada." };

  await logAudit({
    companyId: p.data,
    action: enviado ? "reforma.comunicado_enviado" : "reforma.comunicado_desmarcado",
    entity: "reforma_analises",
    entityId: p.data,
  });
  revalidatePath(CAMINHO);
  revalidatePath(`${CAMINHO}/${p.data}`);
  return { ok: enviado ? "Marcado como enviado ao cliente." : "Envio desmarcado." };
}

/**
 * Parecer / observação livre do contador sobre o cliente (botão "Parecer" da
 * carteira). Grava só `observacao` — não mexe no status nem nos dados da
 * análise; sem análise ainda, cria a linha como "não analisado".
 */
export async function salvarParecerReforma(companyId: string, texto: string): Promise<ReformaAcaoState> {
  await requireSomaStaff();
  const p = z
    .object({ companyId: uuidLike, texto: z.string().max(4000) })
    .safeParse({ companyId, texto });
  if (!p.success) return { error: "Parecer inválido (máximo de 4.000 caracteres)." };
  const observacao = p.data.texto.trim() || null;

  const supabase = await createClient();
  const { error } = await supabase
    .from("reforma_analises")
    .upsert(
      { company_id: p.data.companyId, observacao, updated_at: new Date().toISOString() },
      { onConflict: "company_id" },
    );
  if (error) return { error: msgErroTabela(error) };

  await logAudit({
    companyId: p.data.companyId,
    action: "reforma.parecer",
    entity: "reforma_analises",
    entityId: p.data.companyId,
    newValue: { observacao },
  });
  revalidatePath(CAMINHO);
  revalidatePath(`${CAMINHO}/${p.data.companyId}`);
  return { ok: "Parecer salvo." };
}

// ---------------------------------------------------------------------------
// Grupo de decisão: clientes decididos em conjunto (clínica + sócios etc.)
// ---------------------------------------------------------------------------

const msgErroGrupo = (e: { message?: string; code?: string }) =>
  e.code === "42P01" || /reforma_grupo/.test(e.message ?? "")
    ? "As tabelas de grupo ainda não existem no banco — aplique a migration fase_dg_reforma_grupos."
    : `Não foi possível salvar o grupo: ${e.message ?? "erro desconhecido"}`;

/**
 * Vincula ao grupo da empresa os clientes pelos códigos ("557, 556").
 * Sem grupo, cria um com o nome da empresa. Cliente que já estava em outro
 * grupo traz o grupo inteiro junto (os grupos se juntam).
 */
export async function vincularEmpresasReforma(
  companyId: string,
  codigos: string,
  ids: string[] = [],
): Promise<ReformaAcaoState> {
  await requireSomaStaff();
  const user = await requireUser();
  const p = z
    .object({ companyId: uuidLike, codigos: z.string().trim().max(500), ids: z.array(uuidLike).max(50) })
    .safeParse({ companyId, codigos, ids });
  if (!p.success || (!p.data.codigos && !p.data.ids.length)) {
    return { error: "Escolha os clientes na busca ou informe os códigos (ex.: 557, 556)." };
  }

  const pedidos = [...new Set(p.data.codigos.split(/[\s,;]+/).map((c) => c.replace(/^#/, "").trim()).filter(Boolean))];
  const supabase = await createClient();
  const { data: empresas, error: errEmp } = await supabase
    .from("companies")
    .select("id, codigo_cliente, trade_name, legal_name")
    .eq("ativa", true);
  if (errEmp) return { error: `Não foi possível buscar os clientes: ${errEmp.message}` };

  const mesmoCodigo = (a: string | null, b: string) =>
    a != null && (a === b || (/^\d+$/.test(a) && /^\d+$/.test(b) && Number(a) === Number(b)));
  const alvos: string[] = [];
  const naoAchados: string[] = [];
  for (const cod of pedidos) {
    const e = (empresas ?? []).find((x) => mesmoCodigo(x.codigo_cliente as string | null, cod));
    if (!e) naoAchados.push(cod);
    else if (e.id !== p.data.companyId) alvos.push(e.id as string);
  }
  // Clientes escolhidos na busca (por id).
  for (const id of p.data.ids) {
    if (id !== p.data.companyId && (empresas ?? []).some((x) => x.id === id) && !alvos.includes(id)) alvos.push(id);
  }
  if (naoAchados.length) return { error: `Código(s) não encontrado(s) entre os clientes ativos: ${naoAchados.join(", ")}.` };
  if (!alvos.length) return { error: "Informe o código de outro cliente (não o desta empresa)." };

  const todos = [p.data.companyId, ...alvos];
  const { data: atuais, error: errM } = await supabase
    .from("reforma_grupo_membros")
    .select("company_id, grupo_id")
    .in("company_id", todos);
  if (errM) return { error: msgErroGrupo(errM) };

  let grupoId = atuais?.find((m) => m.company_id === p.data.companyId)?.grupo_id as string | undefined;
  if (!grupoId) {
    const propria = (empresas ?? []).find((x) => x.id === p.data.companyId);
    const { data: novo, error } = await supabase
      .from("reforma_grupos")
      .insert({ nome: (propria?.trade_name || propria?.legal_name || "Grupo") as string, criado_por: user.id })
      .select("id")
      .single();
    if (error || !novo) return { error: msgErroGrupo(error ?? {}) };
    grupoId = novo.id as string;
  }

  // Outros grupos envolvidos: todos os membros deles vêm para este.
  const outrosGrupos = [...new Set((atuais ?? []).map((m) => m.grupo_id as string).filter((g) => g !== grupoId))];
  if (outrosGrupos.length) {
    const { error } = await supabase.from("reforma_grupo_membros").update({ grupo_id: grupoId }).in("grupo_id", outrosGrupos);
    if (error) return { error: msgErroGrupo(error) };
    await supabase.from("reforma_grupos").delete().in("id", outrosGrupos);
  }
  const { error: errUp } = await supabase.from("reforma_grupo_membros").upsert(
    todos.map((id) => ({ company_id: id, grupo_id: grupoId, adicionado_por: user.id })),
    { onConflict: "company_id", ignoreDuplicates: true },
  );
  if (errUp) return { error: msgErroGrupo(errUp) };

  await logAudit({
    companyId: p.data.companyId,
    action: "reforma.grupo_vincular",
    entity: "reforma_grupos",
    entityId: grupoId,
    newValue: { vinculados: alvos },
  });
  revalidatePath(CAMINHO);
  for (const id of todos) revalidatePath(`${CAMINHO}/${id}`);
  return { ok: "Clientes vinculados ao grupo." };
}

/** Tira a empresa do grupo; grupo que fica com menos de 2 empresas é desfeito. */
export async function desvincularEmpresaReforma(companyId: string): Promise<ReformaAcaoState> {
  await requireSomaStaff();
  const p = uuidLike.safeParse(companyId);
  if (!p.success) return { error: "Empresa inválida." };
  const supabase = await createClient();
  const { data: m, error } = await supabase
    .from("reforma_grupo_membros")
    .select("grupo_id")
    .eq("company_id", p.data)
    .maybeSingle();
  if (error) return { error: msgErroGrupo(error) };
  if (!m) return { ok: "Empresa não está em grupo." };

  await supabase.from("reforma_grupo_membros").delete().eq("company_id", p.data);
  const { data: resto } = await supabase.from("reforma_grupo_membros").select("company_id").eq("grupo_id", m.grupo_id);
  if ((resto ?? []).length < 2) await supabase.from("reforma_grupos").delete().eq("id", m.grupo_id);

  await logAudit({ companyId: p.data, action: "reforma.grupo_desvincular", entity: "reforma_grupos", entityId: m.grupo_id as string });
  revalidatePath(CAMINHO);
  revalidatePath(`${CAMINHO}/${p.data}`);
  for (const r of resto ?? []) revalidatePath(`${CAMINHO}/${r.company_id}`);
  return { ok: "Empresa retirada do grupo." };
}

/** Aplica o mesmo status a todas as empresas do grupo (ex.: "a decidir em reunião"). */
export async function marcarStatusGrupoReforma(companyId: string, novo: string): Promise<ReformaAcaoState> {
  await requireSomaStaff();
  const p = z.object({ companyId: uuidLike, status }).safeParse({ companyId, status: novo });
  if (!p.success) return { error: "Status inválido." };
  const supabase = await createClient();
  const { data: m } = await supabase
    .from("reforma_grupo_membros")
    .select("grupo_id")
    .eq("company_id", p.data.companyId)
    .maybeSingle();
  if (!m) return { error: "Empresa não está em grupo." };
  const { data: membros } = await supabase.from("reforma_grupo_membros").select("company_id").eq("grupo_id", m.grupo_id);
  for (const r of membros ?? []) {
    const res = await marcarStatusReforma(r.company_id as string, p.data.status);
    if (res?.error) return res;
  }
  for (const r of membros ?? []) revalidatePath(`${CAMINHO}/${r.company_id}`);
  return { ok: "Status aplicado ao grupo." };
}
