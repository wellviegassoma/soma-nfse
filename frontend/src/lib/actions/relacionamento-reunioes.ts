"use server";

// Revisão das reuniões do Relacionamento (Fase 2, docs/relacionamento.md).
// Aprovar transforma itens em tarefas avulsas (com reuniao_id) e sinais em
// ficha (particularidades, pessoas). A reunião vale para todas as empresas
// ligadas a ela (reuniao_empresas). Permissão: RLS pode_ver_ficha_reuniao
// (relacionamento.ficha ou responsável de alguma empresa ligada).

import { revalidatePath } from "next/cache";
import { after } from "next/server";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { requirePermissao, requireUser } from "@/lib/auth";
import { normalizarNome } from "@/lib/relacionamento";
import { processarReuniao } from "@/lib/relacionamento-gemini";
import { textoDaAta } from "@/lib/relacionamento-ata";
import { uuidLike } from "@/lib/zod-helpers";

type Resultado = { error?: string };

async function revalidar(reuniaoId: string) {
  revalidatePath("/admin/relacionamento", "layout");
  revalidatePath(`/admin/relacionamento/reunioes/${reuniaoId}`);
  const supabase = await createClient();
  const { data } = await supabase.from("reuniao_empresas").select("company_id").eq("reuniao_id", reuniaoId);
  for (const e of data ?? []) revalidatePath(`/admin/empresas/${e.company_id}/relacionamento`);
}

// ---------------------------------------------------------------- empresas

export async function adicionarEmpresaNaReuniao(reuniaoId: string, companyId: string): Promise<Resultado> {
  await requirePermissao("relacionamento.ver");
  if (!uuidLike.safeParse(reuniaoId).success || !uuidLike.safeParse(companyId).success) return { error: "Dados inválidos." };
  const supabase = await createClient();
  const { count } = await supabase.from("reuniao_empresas").select("company_id", { count: "exact", head: true }).eq("reuniao_id", reuniaoId);
  const { error } = await supabase
    .from("reuniao_empresas")
    .upsert({ reuniao_id: reuniaoId, company_id: companyId, principal: (count ?? 0) === 0 }, { ignoreDuplicates: true });
  if (error) return { error: "Você não pode revisar esta reunião." };
  if ((count ?? 0) === 0) await supabase.from("reunioes").update({ company_principal_id: companyId }).eq("id", reuniaoId);
  // Itens ainda sem empresa passam a apontar para a primeira escolhida.
  await supabase.from("reuniao_itens").update({ company_id: companyId }).eq("reuniao_id", reuniaoId).is("company_id", null).neq("tipo", "DECISAO");
  await revalidar(reuniaoId);
  return {};
}

export async function removerEmpresaDaReuniao(reuniaoId: string, companyId: string): Promise<Resultado> {
  await requirePermissao("relacionamento.ver");
  const supabase = await createClient();
  await revalidar(reuniaoId);
  const { error } = await supabase.from("reuniao_empresas").delete().eq("reuniao_id", reuniaoId).eq("company_id", companyId);
  if (error) return { error: "Você não pode revisar esta reunião." };
  await supabase.from("reuniao_itens").update({ company_id: null }).eq("reuniao_id", reuniaoId).eq("company_id", companyId).eq("status", "PROPOSTO");
  return {};
}

export async function definirEmpresaPrincipal(reuniaoId: string, companyId: string): Promise<Resultado> {
  await requirePermissao("relacionamento.ver");
  const supabase = await createClient();
  await supabase.from("reuniao_empresas").update({ principal: false }).eq("reuniao_id", reuniaoId);
  const { error } = await supabase.from("reuniao_empresas").update({ principal: true }).eq("reuniao_id", reuniaoId).eq("company_id", companyId);
  if (error) return { error: "Você não pode revisar esta reunião." };
  await supabase.from("reunioes").update({ company_principal_id: companyId }).eq("id", reuniaoId);
  await revalidar(reuniaoId);
  return {};
}

// ---------------------------------------------------------------- itens

const itemSchema = z.object({
  itemId: uuidLike,
  tipo: z.enum(["TAREFA_EQUIPE", "PENDENCIA_CLIENTE", "COMPROMISSO_SOCIO", "DECISAO"]).optional(),
  texto: z.string().trim().min(2).max(300).optional(),
  companyId: uuidLike.nullable().optional(),
  departamentoId: uuidLike.nullable().optional(),
  responsavelId: uuidLike.nullable().optional(),
  prazo: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),
  status: z.enum(["PROPOSTO", "DESCARTADO"]).optional(),
});

export async function atualizarItemReuniao(input: z.input<typeof itemSchema>): Promise<Resultado> {
  await requirePermissao("relacionamento.ver");
  const p = itemSchema.safeParse(input);
  if (!p.success) return { error: p.error.issues[0]?.message ?? "Dados inválidos." };
  const d = p.data;
  const patch: Record<string, unknown> = {};
  if (d.tipo !== undefined) patch.tipo = d.tipo;
  if (d.texto !== undefined) patch.texto = d.texto;
  if (d.companyId !== undefined) patch.company_id = d.companyId;
  if (d.departamentoId !== undefined) patch.departamento_id = d.departamentoId;
  if (d.responsavelId !== undefined) patch.responsavel_id = d.responsavelId;
  if (d.prazo !== undefined) patch.prazo = d.prazo;
  if (d.status !== undefined) patch.status = d.status;
  const supabase = await createClient();
  // Item já aprovado virou tarefa: muda-se pela tarefa, não aqui.
  const { data, error } = await supabase.from("reuniao_itens").update(patch).eq("id", d.itemId).neq("status", "APROVADO").select("id");
  if (error || !data?.length) return { error: "Você não pode revisar esta reunião." };
  return {};
}

const sinalSchema = z.object({
  sinalId: uuidLike,
  texto: z.string().trim().min(2).max(400).optional(),
  etiqueta: z.string().trim().max(40).nullable().optional(),
  status: z.enum(["PROPOSTO", "DESCARTADO", "RESOLVIDO"]).optional(),
});

export async function atualizarSinalReuniao(input: z.input<typeof sinalSchema>): Promise<Resultado> {
  await requireUser();
  const p = sinalSchema.safeParse(input);
  if (!p.success) return { error: p.error.issues[0]?.message ?? "Dados inválidos." };
  const patch: Record<string, unknown> = {};
  if (p.data.texto !== undefined) patch.texto = p.data.texto;
  if (p.data.etiqueta !== undefined) patch.etiqueta = p.data.etiqueta;
  if (p.data.status !== undefined) patch.status = p.data.status;
  const supabase = await createClient();
  const { data, error } = await supabase.from("reuniao_sinais").update(patch).eq("id", p.data.sinalId).select("reuniao_id");
  if (error || !data?.length) return { error: "Você não pode revisar esta reunião." };
  if (p.data.status === "RESOLVIDO") await revalidar(data[0].reuniao_id as string);
  return {};
}

// ---------------------------------------------------------------- aprovar

function maisDiasUteis(base: Date, dias: number): string {
  const d = new Date(base);
  let n = 0;
  while (n < dias) {
    d.setDate(d.getDate() + 1);
    if (d.getDay() !== 0 && d.getDay() !== 6) n++;
  }
  return d.toISOString().slice(0, 10);
}

function mesmaPessoa(a: string, b: string): boolean {
  const x = normalizarNome(a).split(" ");
  const y = normalizarNome(b).split(" ");
  return x[0] === y[0] && (x.length === 1 || y.length === 1 || x[x.length - 1] === y[y.length - 1]);
}

export async function aprovarReuniao(reuniaoId: string): Promise<Resultado & { tarefas?: number }> {
  await requirePermissao("relacionamento.ver");
  const user = await requireUser();
  if (!uuidLike.safeParse(reuniaoId).success) return { error: "Reunião inválida." };
  const supabase = await createClient();

  const { data: r } = await supabase.from("reunioes").select("id, status, titulo, realizada_em").eq("id", reuniaoId).single();
  if (!r) return { error: "Reunião não encontrada." };
  if (r.status !== "PARA_REVISAR") return { error: "Esta reunião não está esperando revisão." };
  const { data: empresasRows } = await supabase.from("reuniao_empresas").select("company_id").eq("reuniao_id", reuniaoId);
  const empresas = (empresasRows ?? []).map((e) => e.company_id as string);
  if (empresas.length === 0) return { error: "Escolha pelo menos uma empresa antes de aprovar." };

  const [{ data: itens }, { data: sinais }] = await Promise.all([
    supabase.from("reuniao_itens").select("id, tipo, texto, quem, company_id, departamento_id, responsavel_id, prazo, trecho, minuto").eq("reuniao_id", reuniaoId).eq("status", "PROPOSTO").order("ordem"),
    supabase.from("reuniao_sinais").select("id, tipo, texto, etiqueta, pessoa_nome, minuto").eq("reuniao_id", reuniaoId).eq("status", "PROPOSTO").order("ordem"),
  ]);

  const acoes = (itens ?? []).filter((i) => i.tipo !== "DECISAO");
  const faltando = acoes.filter((i) => !i.company_id || !i.departamento_id);
  if (faltando.length) {
    return { error: `Falta empresa ou departamento em ${faltando.length} item(ns). Complete ou descarte antes de aprovar.` };
  }

  const dataReuniao = r.realizada_em ? new Date(r.realizada_em).toLocaleDateString("pt-BR") : "";
  const padrao = maisDiasUteis(new Date(), 5);
  let criadas = 0;
  for (const i of itens ?? []) {
    if (i.tipo === "DECISAO") {
      await supabase.from("reuniao_itens").update({ status: "APROVADO" }).eq("id", i.id);
      continue;
    }
    const prazo = (i.prazo as string | null) ?? padrao;
    const titulo = i.tipo === "PENDENCIA_CLIENTE" ? `Cobrar do cliente: ${i.texto}` : (i.texto as string);
    const descricao = [`Saiu da reunião de ${dataReuniao} (${r.titulo ?? "Relacionamento"}).`, i.trecho ? `Trecho: “${i.trecho}”${i.minuto ? ` (${i.minuto})` : ""}` : null]
      .filter(Boolean)
      .join("\n");
    const { data: t, error } = await supabase
      .from("tarefas")
      .insert({
        modelo_id: null,
        titulo: titulo.slice(0, 200),
        descricao,
        company_id: i.company_id,
        competencia: prazo.slice(0, 7),
        departamento_id: i.departamento_id,
        responsavel_id: i.tipo === "COMPROMISSO_SOCIO" ? (i.responsavel_id ?? user.id) : i.responsavel_id,
        prazo_meta: prazo,
        prazo_legal: prazo,
        criada_por: user.id,
        reuniao_id: reuniaoId,
        aguardando_cliente: i.tipo === "PENDENCIA_CLIENTE",
      })
      .select("id")
      .single();
    if (error || !t) return { error: `Não foi possível criar a tarefa "${(i.texto as string).slice(0, 40)}": ${error?.message ?? ""}` };
    await supabase.from("tarefa_eventos").insert({ tarefa_id: t.id, user_id: user.id, tipo: "CRIADA" });
    await supabase.from("reuniao_itens").update({ status: "APROVADO", tarefa_id: t.id }).eq("id", i.id);
    criadas++;
  }

  // Sinais → ficha. Sobre uma pessoa: fica na pessoa (vale em todas as empresas dela).
  // Sobre o negócio: fica na reunião (vale em todas as empresas da reunião).
  const { data: vinc } = await supabase.from("rel_pessoa_empresas").select("pessoa_id, rel_pessoas(nome)").in("company_id", empresas);
  const pessoas = ((vinc ?? []) as unknown as { pessoa_id: string; rel_pessoas: { nome: string } | null }[])
    .filter((v) => v.rel_pessoas)
    .map((v) => ({ id: v.pessoa_id, nome: v.rel_pessoas!.nome }));
  const pessoaDe = (nome: string | null) => (nome ? (pessoas.find((p) => mesmaPessoa(p.nome, nome)) ?? null) : null);

  for (const s of sinais ?? []) {
    const alvo = pessoaDe(s.pessoa_nome as string | null);
    if (s.tipo === "PAPEL_PESSOA" && s.pessoa_nome) {
      let pessoaId = alvo?.id ?? null;
      if (!pessoaId) {
        const { data: nova } = await supabase
          .from("rel_pessoas")
          .insert({ nome: s.pessoa_nome, origem: "REUNIAO", created_by: user.id })
          .select("id")
          .single();
        pessoaId = (nova?.id as string | undefined) ?? null;
      }
      if (pessoaId) {
        for (const companyId of empresas) {
          const { data: atual } = await supabase.from("rel_pessoa_empresas").select("papel").eq("pessoa_id", pessoaId).eq("company_id", companyId).maybeSingle();
          if (!atual) await supabase.from("rel_pessoa_empresas").insert({ pessoa_id: pessoaId, company_id: companyId, papel: (s.texto as string).slice(0, 120) });
          else if (!atual.papel) await supabase.from("rel_pessoa_empresas").update({ papel: (s.texto as string).slice(0, 120) }).eq("pessoa_id", pessoaId).eq("company_id", companyId);
        }
      }
    } else if (s.tipo === "PREFERENCIA" || s.tipo === "INFO_ESTRATEGICA" || s.tipo === "ELOGIO") {
      await supabase.from("rel_particularidades").insert({
        pessoa_id: alvo?.id ?? null,
        reuniao_id: reuniaoId,
        tipo: s.tipo === "PREFERENCIA" ? "ETIQUETA" : "NOTA",
        texto:
          s.tipo === "PREFERENCIA"
            ? ((s.etiqueta as string | null) || (s.texto as string)).slice(0, 40)
            : `${s.tipo === "ELOGIO" ? "Elogio: " : ""}${s.texto}`,
        origem: "REUNIAO",
        minuto: s.minuto,
        created_by: user.id,
      });
    }
    // OPORTUNIDADE, RISCO e RECLAMACAO ficam abertos em "Para a próxima reunião" até alguém resolver.
    await supabase.from("reuniao_sinais").update({ status: "APROVADO" }).eq("id", s.id);
  }

  const { error } = await supabase.from("reunioes").update({ status: "APROVADA", revisada_por: user.id, revisada_em: new Date().toISOString() }).eq("id", reuniaoId);
  if (error) return { error: "Não foi possível concluir a aprovação." };
  await revalidar(reuniaoId);
  revalidatePath("/admin/tarefas");
  return { tarefas: criadas };
}

export async function descartarReuniao(reuniaoId: string): Promise<Resultado> {
  await requirePermissao("relacionamento.ver");
  const user = await requireUser();
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("reunioes")
    .update({ status: "DESCARTADA", revisada_por: user.id, revisada_em: new Date().toISOString() })
    .eq("id", reuniaoId)
    .in("status", ["PARA_REVISAR", "ERRO", "IGNORADA"])
    .select("id");
  if (error || !data?.length) return { error: "Não foi possível descartar." };
  await revalidar(reuniaoId);
  return {};
}

/** Lê de novo pela IA (erro, ou empresa errada). Mantém o que já foi aprovado. */
export async function reprocessarReuniao(reuniaoId: string): Promise<Resultado> {
  await requirePermissao("relacionamento.ficha");
  const admin = createAdminClient();
  const { data } = await admin.from("reunioes").select("id, texto, status").eq("id", reuniaoId).single();
  if (!data?.texto) return { error: "Esta reunião não tem o texto guardado." };
  if (data.status === "APROVADA") return { error: "Reunião já aprovada." };
  await admin.from("reunioes").update({ status: "PROCESSANDO", erro: null }).eq("id", reuniaoId);
  after(() => processarReuniao(admin, reuniaoId));
  await revalidar(reuniaoId);
  return {};
}

// ------------------------------------------------- registrar à mão (Fase 2b)

const registrarSchema = z.object({
  companyId: uuidLike,
  realizadaEm: z.string().regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/, "Data inválida."),
  formato: z.enum(["PRESENCIAL", "MEET", "TELEFONE", "VIDEO"]),
  participantes: z.array(z.string().trim().min(2).max(80)).max(20),
  texto: z.string().trim().max(400_000).optional(),
  blobPathname: z.string().startsWith("reunioes/").max(500).optional(),
  nomeArquivo: z.string().trim().max(200).optional(),
});

/**
 * Reunião registrada na página da empresa, com a ata (arquivo e/ou texto colado).
 * A empresa vem fixada; a IA lê a ata depois de responder e a reunião fica PARA_REVISAR.
 */
export async function registrarReuniao(input: z.input<typeof registrarSchema>): Promise<Resultado & { id?: string }> {
  await requirePermissao("relacionamento.ver");
  const user = await requireUser();
  const p = registrarSchema.safeParse(input);
  if (!p.success) return { error: p.error.issues[0]?.message ?? "Dados inválidos." };
  const d = p.data;
  if (!d.texto && !d.blobPathname) return { error: "Anexe a ata ou cole o texto." };

  const supabase = await createClient();
  const { data: pode } = await supabase.rpc("pode_ver_ficha_empresa", { p_company_id: d.companyId });
  if (!pode) return { error: "Só os sócios e o responsável do cliente registram reuniões." };

  let texto = d.texto ?? "";
  if (d.blobPathname) {
    const lido = await textoDaAta(d.blobPathname, d.nomeArquivo ?? "");
    if ("error" in lido) {
      if (!texto) return { error: lido.error };
    } else {
      texto = texto ? `${lido.texto}\n\n--- Observações de quem registrou ---\n${texto}` : lido.texto;
    }
  }
  if (texto.replace(/\s+/g, " ").length < 40) return { error: "A ata está curta demais para a IA ler." };

  const admin = createAdminClient();
  const { data: empresa } = await admin.from("companies").select("trade_name, legal_name").eq("id", d.companyId).single();
  const formatoNome = { PRESENCIAL: "presencial", MEET: "Google Meet", TELEFONE: "telefone", VIDEO: "vídeo" }[d.formato];
  const { data: r, error } = await admin
    .from("reunioes")
    .insert({
      origem: "MANUAL",
      formato: d.formato,
      titulo_original: `Reunião ${formatoNome} — ${empresa?.trade_name || empresa?.legal_name || "cliente"}`,
      realizada_em: `${d.realizadaEm}:00-03:00`,
      participantes: d.participantes,
      texto,
      company_principal_id: d.companyId,
      ata_blob_pathname: d.blobPathname ?? null,
      ata_nome_arquivo: d.blobPathname ? (d.nomeArquivo ?? "ata") : null,
      criada_por: user.id,
      status: "PROCESSANDO",
    })
    .select("id")
    .single();
  if (error || !r) return { error: `Não foi possível registrar: ${error?.message ?? ""}` };
  await admin.from("reuniao_empresas").insert({ reuniao_id: r.id, company_id: d.companyId, principal: true });

  after(() => processarReuniao(admin, r.id));
  revalidatePath(`/admin/relacionamento/${d.companyId}`);
  revalidatePath(`/admin/empresas/${d.companyId}/relacionamento`);
  return { id: r.id };
}

// ------------------------------------------------------------- parecer

const parecerSchema = z.object({
  reuniaoId: uuidLike,
  termometro: z.enum(["SATISFEITO", "NEUTRO", "ATENCAO", "RISCO"]).nullable(),
  parecer: z.string().trim().max(5000).nullable(),
  proximaEm: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable(),
  proximaPauta: z.string().trim().max(2000).nullable(),
});

/** Parecer do sócio sobre a reunião. RLS: só quem vê a ficha (pode_ver_ficha_reuniao). */
export async function salvarParecerReuniao(input: z.input<typeof parecerSchema>): Promise<Resultado> {
  await requirePermissao("relacionamento.ver");
  const user = await requireUser();
  const p = parecerSchema.safeParse(input);
  if (!p.success) return { error: p.error.issues[0]?.message ?? "Dados inválidos." };
  const d = p.data;
  const supabase = await createClient();
  const { error } = await supabase.from("reuniao_pareceres").upsert({
    reuniao_id: d.reuniaoId,
    termometro: d.termometro,
    parecer: d.parecer || null,
    proxima_em: d.proximaEm,
    proxima_pauta: d.proximaPauta || null,
    autor_id: user.id,
  });
  if (error) return { error: "Só os sócios e o responsável do cliente escrevem o parecer." };
  await revalidar(d.reuniaoId);
  return {};
}
