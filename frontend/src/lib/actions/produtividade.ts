"use server";

// Dispositivos da Produtividade (docs/produtividade.md). Só sócios
// (produtividade.ver); a RLS das tabelas repete a mesma regra.

import crypto from "node:crypto";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { rodarDrucker } from "@/lib/agentes/drucker";
import { requirePermissao, requireUser } from "@/lib/auth";
import { uuidLike } from "@/lib/zod-helpers";
import { novoCodigoInstalacao, sha256 } from "@/lib/produtividade-servidor";

const Novo = z.object({
  userId: uuidLike,
  apelido: z.string().trim().min(2, "Dê um nome para a máquina.").max(80),
});

/**
 * Cria o dispositivo e devolve o código de instalação (30 minutos, uso único).
 * O token nasce só quando o instalador troca o código, em
 * /api/produtividade/parear; até lá o dispositivo tem um hash que nenhum token
 * produz, então não aceita envio.
 */
export async function criarDispositivo(input: { userId: string; apelido: string }): Promise<{ error?: string; codigo?: string }> {
  await requirePermissao("produtividade.ver");
  const user = await requireUser();
  const parsed = Novo.safeParse(input);
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Dados inválidos." };

  const novo = novoCodigoInstalacao();
  const supabase = await createClient();
  const { error } = await supabase.from("produtividade_dispositivos").insert({
    user_id: parsed.data.userId,
    apelido: parsed.data.apelido,
    token_hash: sha256(crypto.randomBytes(32).toString("base64url")),
    codigo_hash: novo.hash,
    codigo_expira: novo.expira,
    created_by: user.id,
  });
  if (error) return { error: "Não consegui criar o dispositivo." };
  revalidatePath("/admin/produtividade", "layout");
  return { codigo: novo.codigo };
}

/**
 * Novo código para uma máquina que já existe (reinstalação, troca de Windows).
 * O token atual continua valendo até o código ser usado; aí é trocado.
 */
export async function gerarCodigoInstalacao(id: string): Promise<{ error?: string; codigo?: string }> {
  await requirePermissao("produtividade.ver");
  if (!uuidLike.safeParse(id).success) return { error: "Dispositivo inválido." };
  const novo = novoCodigoInstalacao();
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("produtividade_dispositivos")
    .update({ codigo_hash: novo.hash, codigo_expira: novo.expira })
    .eq("id", id)
    .eq("ativo", true)
    .select("id");
  if (error || !data?.length) return { error: "Não consegui gerar o código." };
  revalidatePath("/admin/produtividade", "layout");
  return { codigo: novo.codigo };
}

/** Revogar não apaga o histórico: só faz o servidor recusar o token dali em diante. */
export async function revogarDispositivo(id: string): Promise<{ error?: string }> {
  await requirePermissao("produtividade.ver");
  if (!uuidLike.safeParse(id).success) return { error: "Dispositivo inválido." };
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("produtividade_dispositivos")
    .update({ ativo: false, revogado_em: new Date().toISOString(), codigo_hash: null, codigo_expira: null })
    .eq("id", id)
    .eq("ativo", true)
    .select("id");
  if (error || !data?.length) return { error: "Não consegui revogar o dispositivo." };
  revalidatePath("/admin/produtividade", "layout");
  return {};
}

// ------------------------------------------------------- categorias (fase 2)

type Resultado = { error?: string };

const valorRegra = z
  .string()
  .trim()
  .toLowerCase()
  .min(2, "Informe o programa ou o site.")
  .max(200)
  // Aceita colar o endereço inteiro: fica só o domínio.
  .transform((v) => v.replace(/^[a-z]+:\/\//, "").replace(/^www\./, "").split(/[/?#]/)[0]);

const RegraInput = z.object({
  tipo: z.enum(["programa", "dominio"]),
  valor: z.string(),
  classe: z.enum(["produtivo", "improdutivo", "neutro"]),
  userId: uuidLike.nullish(),
});

/** Cria ou troca a classe de um programa/site (geral, ou exceção de uma pessoa). */
export async function definirRegra(input: z.input<typeof RegraInput>): Promise<Resultado> {
  await requirePermissao("produtividade.ver");
  const user = await requireUser();
  const parsed = RegraInput.safeParse(input);
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Dados inválidos." };
  const { tipo, classe } = parsed.data;
  const userId = parsed.data.userId ?? null;
  // Domínio passa pela limpeza de endereço; nome de programa fica como veio.
  const valor = tipo === "dominio" ? valorRegra.safeParse(parsed.data.valor) : z.string().trim().toLowerCase().min(2).max(200).safeParse(parsed.data.valor);
  if (!valor.success || valor.data.length < 2) return { error: "Informe o programa ou o site." };

  const supabase = await createClient();
  let busca = supabase.from("produtividade_regras").select("id").eq("tipo", tipo).eq("valor", valor.data);
  busca = userId ? busca.eq("user_id", userId) : busca.is("user_id", null);
  const { data: existente } = await busca.maybeSingle();
  const { error } = existente
    ? await supabase.from("produtividade_regras").update({ classe }).eq("id", existente.id)
    : await supabase.from("produtividade_regras").insert({ tipo, valor: valor.data, classe, user_id: userId, created_by: user.id });
  if (error) return { error: "Não consegui gravar a regra." };
  revalidatePath("/admin/produtividade", "layout");
  return {};
}

export async function removerRegra(id: string): Promise<Resultado> {
  await requirePermissao("produtividade.ver");
  if (!uuidLike.safeParse(id).success) return { error: "Regra inválida." };
  const supabase = await createClient();
  const { error } = await supabase.from("produtividade_regras").delete().eq("id", id);
  if (error) return { error: "Não consegui remover a regra." };
  revalidatePath("/admin/produtividade", "layout");
  return {};
}

const ExclusaoInput = z.object({
  tipo: z.enum(["programa", "dominio", "titulo"]),
  valor: z.string(),
  ocultar: z.boolean(),
  observacao: z.string().trim().max(200).optional(),
});

/** Põe um programa, site ou trecho de título na lista do que nunca é capturado. */
export async function adicionarExclusao(input: z.input<typeof ExclusaoInput>): Promise<Resultado> {
  await requirePermissao("produtividade.ver");
  const user = await requireUser();
  const parsed = ExclusaoInput.safeParse(input);
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Dados inválidos." };
  const valor =
    parsed.data.tipo === "dominio" ? valorRegra.safeParse(parsed.data.valor) : z.string().trim().toLowerCase().min(2).max(200).safeParse(parsed.data.valor);
  if (!valor.success || valor.data.length < 2) return { error: "Informe o programa, o site ou o trecho do título." };
  const supabase = await createClient();
  const { error } = await supabase.from("produtividade_exclusoes").upsert(
    {
      tipo: parsed.data.tipo,
      valor: valor.data,
      ocultar: parsed.data.ocultar,
      observacao: parsed.data.observacao || null,
      created_by: user.id,
    },
    { onConflict: "tipo,valor" },
  );
  if (error) return { error: "Não consegui gravar a exclusão." };
  revalidatePath("/admin/produtividade", "layout");
  return {};
}

export async function removerExclusao(id: string): Promise<Resultado> {
  await requirePermissao("produtividade.ver");
  if (!uuidLike.safeParse(id).success) return { error: "Exclusão inválida." };
  const supabase = await createClient();
  const { error } = await supabase.from("produtividade_exclusoes").delete().eq("id", id);
  if (error) return { error: "Não consegui remover a exclusão." };
  revalidatePath("/admin/produtividade", "layout");
  return {};
}

// --------------------------------------------------------------- configuração

const hhmm = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Hora inválida.");
const ConfigInput = z
  .object({
    expediente_inicio: hhmm,
    expediente_fim: hhmm,
    expediente_dias: z.array(z.number().int().min(1).max(7)).min(1, "Marque ao menos um dia."),
    almoco_minutos: z.number().int().min(0).max(240),
    ocioso_segundos: z.number().int().min(30).max(3600),
    print_ativo: z.boolean(),
    print_primeiro_s: z.number().int().min(10).max(3600),
    print_intervalo_s: z.number().int().min(30).max(3600),
    print_max_dia: z.number().int().min(0).max(500),
  })
  .refine((c) => c.expediente_inicio < c.expediente_fim, "O expediente precisa terminar depois de começar.");

/** Vale em todas as máquinas no envio seguinte de cada agente (até 5 min). */
export async function salvarConfiguracao(input: z.input<typeof ConfigInput>): Promise<Resultado> {
  await requirePermissao("produtividade.ver");
  const parsed = ConfigInput.safeParse(input);
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Dados inválidos." };
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("produtividade_configuracao")
    .update({ ...parsed.data, updated_at: new Date().toISOString() })
    .eq("id", true)
    .select("id");
  if (error || !data?.length) return { error: "Não consegui salvar a configuração." };
  revalidatePath("/admin/produtividade", "layout");
  return {};
}

// ------------------------------------------------------------------ Drucker
// Gestor de produtividade (lib/agentes/drucker.ts). Os achados ficam no
// registro único dos agentes (RLS de super admin); aqui o sócio os trata pela
// própria Produtividade, por isso a gravação é com a service role, depois da
// checagem de permissão e sempre presa a agente = 'drucker'.

/** Pede o parecer agora: roda as regras até hoje e escreve a análise (IA, ~1 min). */
export async function pedirAnaliseDrucker(): Promise<{ error?: string; ok?: string }> {
  await requirePermissao("produtividade.ver");
  const user = await requireUser();
  const r = await rodarDrucker(createAdminClient(), "MANUAL", { pedidoPor: user.id, parecer: true });
  revalidatePath("/admin/produtividade", "layout");
  if (r.status === "ERRO") return { error: `A análise deu erro: ${r.erro ?? "veja as execuções do Drucker"}` };
  if (r.semParecer) return { error: r.semParecer };
  if (!r.parecerId) return { error: `As regras rodaram, mas o parecer não foi escrito: ${r.erro ?? "erro na IA"}` };
  return { ok: "Análise pronta." };
}

const TratarAchado = z.object({ id: uuidLike, decisao: z.enum(["TRATADO", "NAO_PROCEDE"]) });

/**
 * "Tratado": fecha o achado (volta se o problema continuar na próxima rodada).
 * "Não procede": silencia — o Drucker não aponta mais isso para essa pessoa ou máquina.
 */
export async function tratarAchadoDrucker(input: z.input<typeof TratarAchado>): Promise<Resultado> {
  await requirePermissao("produtividade.ver");
  const user = await requireUser();
  const p = TratarAchado.safeParse(input);
  if (!p.success) return { error: "Achado inválido." };
  const agora = new Date().toISOString();
  const { data, error } = await createAdminClient()
    .from("agente_achados")
    .update({
      status: p.data.decisao === "TRATADO" ? "RESOLVIDO" : "SILENCIADO",
      resolvido_por: "PESSOA",
      resolvido_em: agora,
      feedback: p.data.decisao === "TRATADO" ? "PROCEDE" : "NAO_PROCEDE",
      feedback_por: user.id,
      feedback_em: agora,
    })
    .eq("id", p.data.id)
    .eq("agente", "drucker")
    .eq("status", "ABERTO")
    .select("id")
    .maybeSingle();
  if (error) return { error: error.message };
  if (!data) return { error: "Esse achado já foi tratado. Atualize a página." };
  revalidatePath("/admin/produtividade", "layout");
  revalidatePath("/admin/agentes/drucker");
  return {};
}
