"use server";

// Ações do Módulo de Relacionamento (docs/relacionamento.md). O cliente é a
// empresa cadastrada. Permissão conferida aqui E pela RLS (o responsável de
// relacionamento da empresa passa pela policy pode_ver_ficha_empresa).

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { requirePermissao, requireUser } from "@/lib/auth";
import { logAudit } from "@/lib/audit";
import { atualizarQsaEmpresa } from "@/lib/receita-qsa";
import { normalizarNome } from "@/lib/relacionamento";
import { uuidLike } from "@/lib/zod-helpers";

type Resultado = { error?: string };

function revalidar(companyId?: string) {
  revalidatePath("/admin/relacionamento");
  if (companyId) {
    revalidatePath(`/admin/relacionamento/${companyId}`);
    revalidatePath(`/admin/empresas/${companyId}/relacionamento`);
  }
}

function textoOpcional(max: number) {
  return z
    .string()
    .trim()
    .max(max)
    .optional()
    .nullable()
    .transform((v) => (v ? v : null));
}

// ------------------------------------------------------------------ busca

export type EmpresaBusca = { id: string; codigo: string | null; nome: string; cnpj: string | null };

export async function buscarEmpresasParaRelacionamento(termo: string): Promise<EmpresaBusca[]> {
  await requirePermissao("relacionamento.ver");
  const t = termo.trim().replace(/[%,()]/g, " ");
  if (t.length < 2) return [];
  const supabase = await createClient();
  const digits = t.replace(/\D/g, "");
  const filtro =
    digits.length >= 2 && digits.length === t.replace(/[.\-/\s]/g, "").length
      ? `codigo_cliente.ilike.${digits}%,cnpj.ilike.${digits}%,cpf.ilike.${digits}%`
      : `legal_name.ilike.%${t}%,trade_name.ilike.%${t}%`;
  const { data } = await supabase
    .from("companies")
    .select("id, codigo_cliente, legal_name, trade_name, cnpj, cpf")
    .or(filtro)
    .eq("ativa", true)
    .order("legal_name")
    .limit(12);
  return (data ?? []).map((c) => ({
    id: c.id as string,
    codigo: c.codigo_cliente as string | null,
    nome: (c.trade_name as string | null) || (c.legal_name as string),
    cnpj: (c.cnpj as string | null) ?? (c.cpf as string | null),
  }));
}

// ------------------------------------------------------------------ ficha

const fichaSchema = z.object({
  companyId: uuidLike,
  classe: z.enum(["A", "B", "C"]).nullable().optional(),
  contexto: textoOpcional(4000),
  responsavelId: uuidLike.nullable().optional(),
});

export async function salvarFichaEmpresa(input: z.input<typeof fichaSchema>): Promise<Resultado> {
  const user = await requireUser();
  await requirePermissao("relacionamento.ver");
  const parsed = fichaSchema.safeParse(input);
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Dados inválidos." };
  const { companyId, classe, contexto, responsavelId } = parsed.data;
  const supabase = await createClient();
  const { data: atual } = await supabase
    .from("rel_empresa_ficha")
    .select("classe, contexto, responsavel_id")
    .eq("company_id", companyId)
    .maybeSingle();
  const { error } = await supabase.from("rel_empresa_ficha").upsert({
    company_id: companyId,
    classe: classe === undefined ? (atual?.classe ?? null) : classe,
    contexto: input.contexto === undefined ? (atual?.contexto ?? null) : contexto,
    responsavel_id: responsavelId === undefined ? (atual?.responsavel_id ?? null) : responsavelId,
    updated_by: user.id,
  });
  if (error) return { error: "Você não pode editar a ficha desta empresa." };
  if (responsavelId !== undefined && responsavelId !== (atual?.responsavel_id ?? null)) {
    await logAudit({ companyId, action: "UPDATE", entity: "relacionamento_responsavel", oldValue: atual?.responsavel_id, newValue: responsavelId });
  }
  revalidar(companyId);
  return {};
}

export async function atualizarQsaDaEmpresa(companyId: string): Promise<Resultado> {
  await requirePermissao("relacionamento.ver");
  if (!uuidLike.safeParse(companyId).success) return { error: "Empresa inválida." };
  const supabase = await createClient();
  const { data } = await supabase.from("companies").select("cnpj").eq("id", companyId).single();
  if (!data?.cnpj) return { error: "Empresa sem CNPJ: não há quadro societário." };
  const ok = await atualizarQsaEmpresa(companyId, data.cnpj);
  revalidar(companyId);
  return ok ? {} : { error: "A Receita não respondeu. Tente de novo em alguns minutos." };
}

// ---------------------------------------------------------------- pessoas

const pessoaSchema = z.object({
  companyId: uuidLike,
  pessoaId: uuidLike.optional(),
  nome: z.string().trim().min(2, "Informe o nome.").max(120),
  papel: textoOpcional(120),
  canal: z.enum(["WHATSAPP", "EMAIL", "TELEFONE"]).nullable().optional(),
  telefone: textoOpcional(40),
  email: textoOpcional(160).refine((v) => v === null || z.string().email().safeParse(v).success, "E-mail inválido."),
  principal: z.boolean().optional(),
  origem: z.enum(["RECEITA", "REUNIAO", "WHATSAPP", "MANUAL"]).optional(),
});

/** Acha a pessoa pelo nome (mesma pessoa em várias empresas) ou cria. */
async function pessoaPorNome(
  supabase: Awaited<ReturnType<typeof createClient>>,
  nome: string,
  extra: { origem: string; created_by: string },
): Promise<string | null> {
  const { data: candidatos } = await supabase.from("rel_pessoas").select("id, nome").ilike("nome", nome.trim());
  const igual = (candidatos ?? []).find((p) => normalizarNome(p.nome as string) === normalizarNome(nome));
  if (igual) return igual.id as string;
  const { data: nova } = await supabase.from("rel_pessoas").insert({ nome: nome.trim(), ...extra }).select("id").single();
  return (nova?.id as string | undefined) ?? null;
}

export async function salvarPessoa(input: z.input<typeof pessoaSchema>): Promise<Resultado> {
  const user = await requireUser();
  await requirePermissao("relacionamento.ver");
  const parsed = pessoaSchema.safeParse(input);
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Dados inválidos." };
  const p = parsed.data;
  const supabase = await createClient();

  let pessoaId = p.pessoaId ?? null;
  if (pessoaId) {
    const { error } = await supabase
      .from("rel_pessoas")
      .update({ nome: p.nome, telefone: p.telefone, email: p.email, canal_preferido: p.canal ?? null })
      .eq("id", pessoaId);
    if (error) return { error: "Não foi possível salvar a pessoa." };
  } else {
    pessoaId = await pessoaPorNome(supabase, p.nome, { origem: p.origem ?? "MANUAL", created_by: user.id });
    if (!pessoaId) return { error: "Não foi possível salvar a pessoa. Confira se você pode editar esta empresa." };
    const patch: Record<string, unknown> = {};
    if (p.telefone) patch.telefone = p.telefone;
    if (p.email) patch.email = p.email;
    if (p.canal) patch.canal_preferido = p.canal;
    if (Object.keys(patch).length) await supabase.from("rel_pessoas").update(patch).eq("id", pessoaId);
  }

  if (p.principal) {
    await supabase.from("rel_pessoa_empresas").update({ principal: false }).eq("company_id", p.companyId).neq("pessoa_id", pessoaId);
  }
  const { error } = await supabase.from("rel_pessoa_empresas").upsert({
    pessoa_id: pessoaId,
    company_id: p.companyId,
    papel: p.papel,
    principal: p.principal ?? false,
  });
  if (error) return { error: "Não foi possível ligar a pessoa à empresa." };
  revalidar(p.companyId);
  return {};
}

/** Liga uma pessoa já cadastrada a outra empresa dela (ex.: o sócio que também está em outra empresa). */
export async function ligarPessoaAEmpresa(pessoaNome: string, companyId: string): Promise<Resultado> {
  const user = await requireUser();
  await requirePermissao("relacionamento.ver");
  if (!uuidLike.safeParse(companyId).success) return { error: "Empresa inválida." };
  const supabase = await createClient();
  const pessoaId = await pessoaPorNome(supabase, pessoaNome, { origem: "RECEITA", created_by: user.id });
  if (!pessoaId) return { error: "Não foi possível ligar." };
  const { error } = await supabase.from("rel_pessoa_empresas").upsert({ pessoa_id: pessoaId, company_id: companyId }, { ignoreDuplicates: true });
  if (error) return { error: "Você não pode editar aquela empresa." };
  revalidar(companyId);
  return {};
}

export async function tirarPessoaDaEmpresa(companyId: string, pessoaId: string): Promise<Resultado> {
  await requirePermissao("relacionamento.ver");
  const supabase = await createClient();
  const { error } = await supabase.from("rel_pessoa_empresas").delete().eq("pessoa_id", pessoaId).eq("company_id", companyId);
  if (error) return { error: "Não foi possível remover." };
  // Pessoa sem nenhuma empresa some (com as particularidades dela).
  const { count } = await supabase.from("rel_pessoa_empresas").select("pessoa_id", { count: "exact", head: true }).eq("pessoa_id", pessoaId);
  if ((count ?? 0) === 0) await supabase.from("rel_pessoas").delete().eq("id", pessoaId);
  revalidar(companyId);
  return {};
}

// -------------------------------------------------------- particularidades

const partSchema = z.object({
  companyId: uuidLike,
  tipo: z.enum(["ETIQUETA", "NOTA"]),
  texto: z.string().trim().min(1, "Escreva algo.").max(1000),
});

export async function adicionarParticularidade(input: z.input<typeof partSchema>): Promise<Resultado> {
  const user = await requireUser();
  const parsed = partSchema.safeParse(input);
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Dados inválidos." };
  const { companyId, tipo, texto } = parsed.data;
  if (tipo === "ETIQUETA" && texto.length > 40) return { error: "Etiqueta curta: até 40 caracteres. Use uma nota para mais." };
  const supabase = await createClient();
  const { error } = await supabase.from("rel_particularidades").insert({ company_id: companyId, tipo, texto, created_by: user.id });
  if (error) return { error: "Você não pode editar a ficha desta empresa." };
  revalidar(companyId);
  return {};
}

export async function removerParticularidade(companyId: string, id: string): Promise<Resultado> {
  await requireUser();
  const supabase = await createClient();
  const { error } = await supabase.from("rel_particularidades").delete().eq("id", id);
  if (error) return { error: "Não foi possível remover." };
  revalidar(companyId);
  return {};
}
