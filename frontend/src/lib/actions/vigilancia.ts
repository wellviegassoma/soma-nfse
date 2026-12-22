"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { get } from "@vercel/blob";
import { lerLicenca } from "@/lib/legalizacao-leitura-licenca";
import { createClient } from "@/lib/supabase/server";
import { requireLegalizacaoAccess, requirePermissao, requireUser } from "@/lib/auth";
import { uuidLike } from "@/lib/zod-helpers";
import { anoCampanhaPadrao } from "@/lib/conselho-classe";
import {
  gerarVigilancia,
  passoPeloSei,
  recalcularVencimentos,
  sincronizarSeiVigilancia,
  textoSei,
} from "@/lib/vigilancia";
import { CFG, type PassoVigOuFim, type TipoCiclo } from "@/lib/vigilancia-regras";

// Ações da aba Vigilância Sanitária. Cada passo só avança do passo certo e
// com o que ele exige; concluir exige a licença anexada. Tudo grava evento.

type Resultado = { ok: true; mensagem?: string } | { ok: false; erro: string };
const data = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const arquivo = z.object({ url: z.string().url(), pathname: z.string().min(1), nome: z.string().min(1).max(250) });

type Ciclo = {
  id: string;
  tipo: TipoCiclo;
  company_id: string;
  periodo: number;
  passo: PassoVigOuFim;
  taxa_aplica: boolean;
  exigencia_aplica: boolean;
  pendencia_motivo: string | null;
};

function revalidar() {
  revalidatePath("/legalizacao/vigilancia");
  revalidatePath("/legalizacao/alvara");
  revalidatePath("/legalizacao/cnes");
}

async function carregar(id: string) {
  const db = await createClient();
  const { data: c } = await db
    .from("legalizacao_ciclos")
    .select("id, tipo, company_id, periodo, passo, taxa_aplica, exigencia_aplica, pendencia_motivo")
    .eq("id", id)
    .in("tipo", ["VIGILANCIA", "ALVARA", "CNES"])
    .maybeSingle();
  return { db, ciclo: c as Ciclo | null };
}

async function mover(
  db: Awaited<ReturnType<typeof createClient>>,
  c: Ciclo,
  autor: string,
  acao: string,
  para: PassoVigOuFim | null,
  campos: Record<string, unknown>,
  detalhe?: string | null,
): Promise<Resultado> {
  const { error } = await db
    .from("legalizacao_ciclos")
    .update(para ? { ...campos, passo: para } : campos)
    .eq("id", c.id)
    .eq("passo", c.passo);
  if (error) return { ok: false, erro: error.message.includes("check") ? "Dados incompletos para este passo." : "Não foi possível salvar." };
  await db.from("legalizacao_ciclo_eventos").insert({
    ciclo_id: c.id,
    acao,
    passo_de: c.passo,
    passo_para: para ?? c.passo,
    detalhe: detalhe || null,
    autor,
  });
  revalidar();
  return { ok: true };
}

function exigir(c: Ciclo | null, passo: PassoVigOuFim): Resultado | null {
  if (!c) return { ok: false, erro: "Obrigação não encontrada." };
  if (c.passo !== passo) return { ok: false, erro: "Esta obrigação já mudou de passo. Atualize a página." };
  return null;
}

const br = (d: string) => d.split("-").reverse().join("/");

// ---------------------------------------------------------------------------
// Campanha

export async function gerarVigilanciaAction(ano: number, tipo: TipoCiclo = "VIGILANCIA"): Promise<Resultado> {
  await requirePermissao("legalizacao.editar");
  const user = await requireUser();
  if (!Number.isInteger(ano) || ano < 2025 || ano > 2100) return { ok: false, erro: "Ano inválido." };
  try {
    const n = await gerarVigilancia(ano, user.id, tipo);
    revalidar();
    return { ok: true, mensagem: `${n} obrigação(ões) criada(s).` };
  } catch (e) {
    return { ok: false, erro: e instanceof Error ? e.message : "Falha ao gerar." };
  }
}

export async function sincronizarSeiAction(ano: number, tipo: TipoCiclo = "VIGILANCIA"): Promise<Resultado> {
  await requireLegalizacaoAccess();
  const n = await sincronizarSeiVigilancia(ano, tipo);
  revalidar();
  return { ok: true, mensagem: n ? `${n} obrigação(ões) atualizada(s) pelo SEI.` : "Nada novo no SEI." };
}

// ---------------------------------------------------------------------------
// Processo do SEI (Petrópolis): vínculo manual. A partir daí a sincronia usa
// sempre este processo, e o passo anda pela situação dele.

export async function vincularSeiVig(cicloId: string, processoIdOuNumero: string): Promise<Resultado> {
  await requireLegalizacaoAccess();
  const user = await requireUser();
  const busca = processoIdOuNumero.trim();
  if (busca.length < 3) return { ok: false, erro: "Escolha o processo ou digite o número." };
  const { db, ciclo } = await carregar(cicloId);
  if (!ciclo) return { ok: false, erro: "Obrigação não encontrada." };
  if (ciclo.passo === "CONCLUIDO" || ciclo.passo === "DISPENSADO") return { ok: false, erro: "Obrigação já encerrada." };

  const porId = uuidLike.safeParse(busca).success;
  const { data: procs } = porId
    ? await db.from("sei_processos").select("id, numero, situacao, data_geracao, company_id, company:companies(codigo_cliente, legal_name)").eq("id", busca)
    : await db
        .from("sei_processos")
        .select("id, numero, situacao, data_geracao, company_id, company:companies(codigo_cliente, legal_name)")
        .ilike("numero", `%${busca.replace(/[%_]/g, "")}%`)
        .limit(5);
  if (!procs?.length) return { ok: false, erro: "Processo não encontrado no SEI. Confira o número (ou se a extensão já sincronizou)." };
  if (procs.length > 1) return { ok: false, erro: `Mais de um processo com esse número: ${procs.map((p) => p.numero).join(", ")}. Digite o número completo.` };
  const p = procs[0];
  if (p.company_id && p.company_id !== ciclo.company_id) {
    const e = p.company as unknown as { codigo_cliente: string | null; legal_name: string } | null;
    return { ok: false, erro: `O processo ${p.numero} está ligado a outro cliente${e ? ` (${e.codigo_cliente ? `#${e.codigo_cliente} ` : ""}${e.legal_name})` : ""}. Corrija na tela do SEI.` };
  }
  if (!p.company_id) {
    await db.from("sei_processos").update({ company_id: ciclo.company_id, vinculo_origem: "MANUAL", updated_at: new Date().toISOString() }).eq("id", p.id);
  }

  const { para, exigencia } = passoPeloSei(ciclo.passo, p.situacao as string);
  const r = await mover(
    db,
    ciclo,
    user.id,
    "SEI_VINCULADO",
    para === ciclo.passo ? null : para,
    {
      sei_processo_id: p.id,
      processo_numero: p.numero,
      protocolado_em: p.data_geracao,
      ...(exigencia ? { exigencia_aplica: true } : {}),
    },
    `Vinculado ao processo do SEI. ${textoSei(p.numero as string, p.situacao as string)}`,
  );
  revalidatePath("/legalizacao/sei");
  return r.ok ? { ok: true, mensagem: `Vinculado ao ${p.numero}.` } : r;
}

export async function desvincularSeiVig(cicloId: string): Promise<Resultado> {
  await requireLegalizacaoAccess();
  const user = await requireUser();
  const { db, ciclo } = await carregar(cicloId);
  if (!ciclo) return { ok: false, erro: "Obrigação não encontrada." };
  return mover(db, ciclo, user.id, "SEI_DESVINCULADO", null, { sei_processo_id: null }, "Processo do SEI desvinculado");
}

// ---------------------------------------------------------------------------
// 1 Análise

export async function confirmarAnaliseVig(ids: string[]): Promise<Resultado> {
  await requireLegalizacaoAccess();
  const user = await requireUser();
  const p = z.array(uuidLike).min(1).max(500).safeParse(ids);
  if (!p.success) return { ok: false, erro: "Selecione ao menos uma obrigação." };
  let n = 0;
  for (const id of p.data) {
    const { db, ciclo } = await carregar(id);
    if (!ciclo || ciclo.passo !== "ANALISE") continue;
    const texto =
      ciclo.tipo === "ALVARA"
        ? "Precisa de alvará (novo ou renovação)"
        : ciclo.tipo === "CNES"
          ? "Precisa cadastrar o CNES"
          : "Precisa de licença sanitária este ano";
    if ((await mover(db, ciclo, user.id, "CONFIRMADO", "DOCUMENTOS", {}, texto)).ok) n++;
  }
  return { ok: true, mensagem: `${n} confirmada(s).` };
}

export async function dispensarVig(ids: string[], motivo: string): Promise<Resultado> {
  await requireLegalizacaoAccess();
  const user = await requireUser();
  const p = z.array(uuidLike).min(1).max(500).safeParse(ids);
  const m = motivo.trim();
  if (!p.success) return { ok: false, erro: "Selecione ao menos uma obrigação." };
  if (m.length < 3) return { ok: false, erro: "Informe o motivo da dispensa." };
  let n = 0;
  for (const id of p.data) {
    const { db, ciclo } = await carregar(id);
    if (!ciclo || ciclo.passo !== "ANALISE") continue;
    if ((await mover(db, ciclo, user.id, "DISPENSADO", "DISPENSADO", { dispensa_motivo: m }, m)).ok) n++;
  }
  return { ok: true, mensagem: `${n} dispensada(s).` };
}

// ---------------------------------------------------------------------------
// 2 Documentos

export async function registrarDocumentos(id: string, pedidosEm: string, recebidosEm: string): Promise<Resultado> {
  await requireLegalizacaoAccess();
  const user = await requireUser();
  if (!data.safeParse(recebidosEm).success) return { ok: false, erro: "Informe quando os documentos chegaram." };
  if (pedidosEm && !data.safeParse(pedidosEm).success) return { ok: false, erro: "Data do pedido inválida." };
  const { db, ciclo } = await carregar(id);
  const b = exigir(ciclo, "DOCUMENTOS");
  if (b) return b;
  return mover(
    db,
    ciclo!,
    user.id,
    "DOCUMENTOS",
    ciclo!.taxa_aplica ? "TAXA" : "PROTOCOLO",
    { docs_pedidos_em: pedidosEm || null, docs_recebidos_em: recebidosEm },
    `Documentos recebidos em ${br(recebidosEm)}`,
  );
}

// ---------------------------------------------------------------------------
// 3 Taxa

export async function registrarTaxa(
  id: string,
  valor: number | null,
  pagoEm: string,
  guia: { url: string; pathname: string; nome: string } | null,
): Promise<Resultado> {
  await requireLegalizacaoAccess();
  const user = await requireUser();
  if (!data.safeParse(pagoEm).success) return { ok: false, erro: "Informe a data do pagamento da taxa." };
  const g = guia ? arquivo.safeParse(guia) : null;
  if (g && !g.success) return { ok: false, erro: "Guia inválida." };
  const { db, ciclo } = await carregar(id);
  const b = exigir(ciclo, "TAXA");
  if (b) return b;
  return mover(
    db,
    ciclo!,
    user.id,
    "TAXA",
    "PROTOCOLO",
    {
      boleto_valor: valor && valor > 0 ? Math.round(valor * 100) / 100 : null,
      pago_em: pagoEm,
      ...(g?.success ? { boleto_blob_url: g.data.url, boleto_blob_pathname: g.data.pathname, boleto_nome_arquivo: g.data.nome } : {}),
    },
    `Taxa paga em ${br(pagoEm)}${valor ? ` (R$ ${valor.toFixed(2).replace(".", ",")})` : ""}`,
  );
}

// ---------------------------------------------------------------------------
// 4 Protocolo

export async function registrarProtocolo(id: string, numero: string, em: string): Promise<Resultado> {
  await requireLegalizacaoAccess();
  const user = await requireUser();
  if (numero.trim().length < 3) return { ok: false, erro: "Informe o número do processo." };
  if (!data.safeParse(em).success) return { ok: false, erro: "Informe a data do protocolo." };
  const { db, ciclo } = await carregar(id);
  const b = exigir(ciclo, "PROTOCOLO");
  if (b) return b;
  return mover(db, ciclo!, user.id, "PROTOCOLO", "LICENCA", { processo_numero: numero.trim(), protocolado_em: em }, `Protocolado: ${numero.trim()}`);
}

// ---------------------------------------------------------------------------
// 5 Exigência (só se o órgão pedir; entra a partir do passo Licença)

export async function registrarExigencia(id: string, descricao: string): Promise<Resultado> {
  await requireLegalizacaoAccess();
  const user = await requireUser();
  if (descricao.trim().length < 3) return { ok: false, erro: "Descreva o que o órgão pediu." };
  const { db, ciclo } = await carregar(id);
  const b = exigir(ciclo, "LICENCA");
  if (b) return b;
  return mover(db, ciclo!, user.id, "EXIGENCIA", "EXIGENCIA", { exigencia_aplica: true, exigencia_descricao: descricao.trim() }, `Exigência: ${descricao.trim()}`);
}

export async function responderExigencia(id: string, em: string, observacao: string): Promise<Resultado> {
  await requireLegalizacaoAccess();
  const user = await requireUser();
  if (!data.safeParse(em).success) return { ok: false, erro: "Informe quando a exigência foi respondida." };
  const { db, ciclo } = await carregar(id);
  const b = exigir(ciclo, "EXIGENCIA");
  if (b) return b;
  return mover(db, ciclo!, user.id, "EXIGENCIA_RESPONDIDA", "LICENCA", { exigencia_respondida_em: em }, [`Exigência respondida em ${br(em)}`, observacao.trim()].filter(Boolean).join(" — "));
}

// ---------------------------------------------------------------------------
// 6 Licença (conclui) — vira também a licença vigente do cliente

export type LeituraLicencaResultado =
  | { ok: true; numero: string | null; emissao: string | null; validade: string | null; validadeIndeterminada: boolean; aviso: string | null }
  | { ok: false; erro: string };

/** Lê o alvará/licença recém-anexado e devolve número, emissão e validade para preencher o formulário. */
export async function lerLicencaAnexada(id: string, pathname: string): Promise<LeituraLicencaResultado> {
  await requireLegalizacaoAccess();
  const { db, ciclo } = await carregar(id);
  if (!ciclo || ciclo.tipo === "CNES") return { ok: false, erro: "Obrigação não encontrada." };
  // Só lê arquivo enviado para esta obrigação (o caminho leva o cliente e o ciclo).
  if (!new RegExp(`^legalizacao/(alvara|vigilancia)/${ciclo.company_id}/${ciclo.id}-`).test(pathname)) return { ok: false, erro: "Arquivo inválido." };
  try {
    const blob = await get(pathname, { access: "private" });
    if (!blob || blob.statusCode !== 200) return { ok: false, erro: "Não foi possível abrir o arquivo para leitura." };
    const mediaType = blob.blob.contentType.split(";")[0].trim();
    if (!["application/pdf", "image/jpeg", "image/png"].includes(mediaType)) return { ok: false, erro: "Tipo de arquivo não lido automaticamente." };
    const dados = Buffer.from(await new Response(blob.stream).arrayBuffer());
    const l = await lerLicenca({ dados, mediaType, nome: pathname.split("/").pop() ?? "documento" }, ciclo.tipo);

    const avisos: string[] = [];
    if (!l.ehODocumento) avisos.push(`O arquivo não parece ser ${ciclo.tipo === "ALVARA" ? "um alvará" : "uma licença sanitária"}.`);
    if (l.documentoTitular) {
      const { data: emp } = await db.from("companies").select("cnpj, cpf").eq("id", ciclo.company_id).maybeSingle();
      const docs = [emp?.cnpj, emp?.cpf].map((d) => (d ?? "").replace(/\D/g, "")).filter(Boolean);
      if (docs.length && !docs.includes(l.documentoTitular)) avisos.push("O CNPJ/CPF do documento é diferente do deste cliente.");
    }
    if (!l.emissao) avisos.push("Não achei a data de emissão: preencha à mão.");
    return { ok: true, numero: l.numero, emissao: l.emissao, validade: l.validade, validadeIndeterminada: l.validadeIndeterminada, aviso: avisos.join(" ") || null };
  } catch {
    return { ok: false, erro: "Não consegui ler o documento. Preencha os campos à mão." };
  }
}

export async function registrarLicenca(
  id: string,
  numero: string,
  emissao: string,
  validade: string,
  arq: { url: string; pathname: string; nome: string },
): Promise<Resultado> {
  await requireLegalizacaoAccess();
  const user = await requireUser();
  const a = arquivo.safeParse(arq);
  if (!a.success) return { ok: false, erro: "Anexe o documento: sem ele a obrigação não fica concluída." };
  if (!emissao) return { ok: false, erro: "Informe a data de emissão." };
  if (!data.safeParse(emissao).success) return { ok: false, erro: `Data de emissão inválida (${emissao.split("-").reverse().join("/")}): confira o ano, que deve ter 4 dígitos.` };
  if (validade && !data.safeParse(validade).success) return { ok: false, erro: "Validade inválida." };
  if (validade && validade < emissao) return { ok: false, erro: "A validade não pode ser antes da emissão." };
  const { db, ciclo } = await carregar(id);
  const b = exigir(ciclo, "LICENCA");
  if (b) return b;

  const r = await mover(
    db,
    ciclo!,
    user.id,
    "CONCLUIDO",
    "CONCLUIDO",
    {
      licenca_numero: numero.trim() || null,
      licenca_emissao: emissao,
      licenca_validade: validade || null,
      licenca_blob_url: a.data.url,
      licenca_blob_pathname: a.data.pathname,
      licenca_nome_arquivo: a.data.nome,
      concluido_em: new Date().toISOString(),
      pendencia_motivo: null,
      pendencia_desde: null,
    },
    `${CFG[ciclo!.tipo].Doc} anexad${ciclo!.tipo === "ALVARA" ? "o" : "a"}${numero.trim() ? ` nº ${numero.trim()}` : ""}, emitid${ciclo!.tipo === "ALVARA" ? "o" : "a"} em ${br(emissao)}${validade ? `, válid${ciclo!.tipo === "ALVARA" ? "o" : "a"} até ${br(validade)}` : ciclo!.tipo === "ALVARA" ? ", validade indeterminada" : ""}`,
  );
  if (!r.ok) return r;

  // Licença vigente do cliente (a anterior vai para o histórico).
  const { data: tipo } = await db.from("legalizacao_tipos_documento").select("id").eq("nome", CFG[ciclo!.tipo].tipoDocNome).maybeSingle();
  if (tipo) {
    const { data: atual } = await db
      .from("legalizacao_documentos")
      .select("numero, orgao, data_emissao, data_vencimento, blob_url, blob_pathname, nome_arquivo, uploaded_by, created_at, updated_at")
      .eq("company_id", ciclo!.company_id)
      .eq("tipo_id", tipo.id)
      .maybeSingle();
    if (atual?.blob_pathname && atual.blob_pathname !== a.data.pathname) {
      await db.from("legalizacao_documentos_historico").insert({
        company_id: ciclo!.company_id,
        tipo_id: tipo.id,
        numero: atual.numero,
        orgao: atual.orgao,
        data_emissao: atual.data_emissao,
        data_vencimento: atual.data_vencimento,
        blob_url: atual.blob_url,
        blob_pathname: atual.blob_pathname,
        nome_arquivo: atual.nome_arquivo,
        uploaded_by: atual.uploaded_by,
        enviado_em: atual.updated_at ?? atual.created_at,
        substituido_por: user.id,
      });
    }
    await db.from("legalizacao_documentos").upsert(
      {
        company_id: ciclo!.company_id,
        tipo_id: tipo.id,
        numero: numero.trim() || null,
        orgao: ciclo!.tipo === "ALVARA" ? "Prefeitura" : "Vigilância Sanitária",
        data_emissao: emissao,
        data_vencimento: validade || null,
        blob_url: a.data.url,
        blob_pathname: a.data.pathname,
        nome_arquivo: a.data.nome,
        uploaded_by: user.id,
        origem: "MANUAL",
      },
      { onConflict: "company_id,tipo_id" },
    );
  }
  return { ok: true };
}

// ---------------------------------------------------------------------------
// Pendência e correção

export async function marcarPendenciaVig(id: string, motivo: string): Promise<Resultado> {
  await requireLegalizacaoAccess();
  const user = await requireUser();
  const m = motivo.trim();
  if (m.length < 3) return { ok: false, erro: "Informe o motivo da pendência." };
  const { db, ciclo } = await carregar(id);
  if (!ciclo) return { ok: false, erro: "Obrigação não encontrada." };
  if (ciclo.passo === "CONCLUIDO" || ciclo.passo === "DISPENSADO") return { ok: false, erro: "Obrigação já encerrada." };
  return mover(db, ciclo, user.id, "PENDENCIA", null, { pendencia_motivo: m, pendencia_desde: new Date().toISOString() }, m);
}

export async function resolverPendenciaVig(id: string, obs: string): Promise<Resultado> {
  await requireLegalizacaoAccess();
  const user = await requireUser();
  const { db, ciclo } = await carregar(id);
  if (!ciclo?.pendencia_motivo) return { ok: false, erro: "Não há pendência aberta." };
  return mover(db, ciclo, user.id, "PENDENCIA_RESOLVIDA", null, { pendencia_motivo: null, pendencia_desde: null }, [`Resolvida: ${ciclo.pendencia_motivo}`, obs.trim()].filter(Boolean).join(" — "));
}

export async function voltarPassoVig(id: string, motivo: string): Promise<Resultado> {
  await requireLegalizacaoAccess();
  const user = await requireUser();
  const m = motivo.trim();
  if (m.length < 3) return { ok: false, erro: "Diga por que está voltando o passo." };
  const { db, ciclo } = await carregar(id);
  if (!ciclo) return { ok: false, erro: "Obrigação não encontrada." };
  const anterior: Partial<Record<PassoVigOuFim, PassoVigOuFim>> = {
    DOCUMENTOS: "ANALISE",
    TAXA: "DOCUMENTOS",
    PROTOCOLO: ciclo.taxa_aplica ? "TAXA" : "DOCUMENTOS",
    LICENCA: "PROTOCOLO",
    EXIGENCIA: "LICENCA",
    CONCLUIDO: "LICENCA",
    DISPENSADO: "ANALISE",
    EM_DIA: "ANALISE",
  };
  const para = anterior[ciclo.passo];
  if (!para) return { ok: false, erro: "Este passo não tem anterior." };
  const limpar: Record<string, unknown> = {};
  if (ciclo.passo === "CONCLUIDO")
    Object.assign(limpar, { concluido_em: null, licenca_blob_url: null, licenca_blob_pathname: null, licenca_nome_arquivo: null });
  if (ciclo.passo === "DISPENSADO") limpar.dispensa_motivo = null;
  if (ciclo.passo === "EXIGENCIA") Object.assign(limpar, { exigencia_aplica: false, exigencia_descricao: null });
  return mover(db, ciclo, user.id, "VOLTOU", para, limpar, m);
}

// ---------------------------------------------------------------------------
// Calendário do município

const regraSchema = z
  .object({
    ibge: z.string().regex(/^\d{7}$/),
    nome: z.string().trim().max(120),
    uf: z.string().trim().max(2).optional(),
    modo: z.enum(["AFAZER", "DATA_FIXA", "MESES_APOS_EMISSAO", "INDETERMINADO", "VALIDADE_PROPRIA"]),
    tipo: z.enum(["VIGILANCIA", "ALVARA"]).default("VIGILANCIA"),
    dia: z.coerce.number().int().min(1).max(31).optional(),
    mes: z.coerce.number().int().min(1).max(12).optional(),
    meses: z.coerce.number().int().min(1).max(120).optional(),
    antecedencia: z.coerce.number().int().min(0).max(365).default(60),
    temTaxa: z.boolean(),
    observacao: z.string().trim().max(500).optional(),
  })
  .refine((v) => v.modo !== "DATA_FIXA" || (v.dia && v.mes), { message: "Informe dia e mês do vencimento." })
  .refine((v) => v.modo !== "MESES_APOS_EMISSAO" || v.meses, { message: "Informe quantos meses após a emissão." });

export async function salvarRegraVig(_prev: Resultado | undefined, form: FormData): Promise<Resultado> {
  await requirePermissao("legalizacao.editar");
  const val = (k: string) => {
    const v = form.get(k);
    return typeof v === "string" && v.trim() ? v : undefined;
  };
  const p = regraSchema.safeParse({
    ibge: val("ibge"),
    nome: val("nome") ?? "",
    uf: val("uf"),
    modo: val("modo"),
    tipo: val("tipo"),
    dia: val("dia"),
    mes: val("mes"),
    meses: val("meses"),
    antecedencia: val("antecedencia"),
    temTaxa: form.get("temTaxa") === "on",
    observacao: val("observacao"),
  });
  if (!p.success) return { ok: false, erro: p.error.issues[0]?.message ?? "Dados inválidos." };
  const db = await createClient();
  const { data: tipo } = await db.from("legalizacao_tipos_documento").select("id").eq("nome", CFG[p.data.tipo].tipoDocNome).maybeSingle();
  if (!tipo) return { ok: false, erro: `Tipo ${CFG[p.data.tipo].tipoDocNome} não encontrado.` };

  if (p.data.modo === "AFAZER") {
    await db.from("legalizacao_regras_vencimento").delete().eq("tipo_id", tipo.id).eq("municipality_ibge_code", p.data.ibge);
  } else {
    const dados = {
      tipo_id: tipo.id,
      municipality_ibge_code: p.data.ibge,
      municipality_name: p.data.nome,
      state: p.data.uf ?? null,
      modo: p.data.modo,
      dia: p.data.modo === "DATA_FIXA" ? p.data.dia : null,
      mes: p.data.modo === "DATA_FIXA" ? p.data.mes : null,
      meses: p.data.modo === "MESES_APOS_EMISSAO" ? p.data.meses : null,
      antecedencia_dias: p.data.antecedencia,
      tem_taxa: p.data.temTaxa,
      observacao: p.data.observacao ?? null,
    };
    const { data: existe } = await db
      .from("legalizacao_regras_vencimento")
      .select("id")
      .eq("tipo_id", tipo.id)
      .eq("municipality_ibge_code", p.data.ibge)
      .maybeSingle();
    const { error } = existe
      ? await db.from("legalizacao_regras_vencimento").update(dados).eq("id", existe.id)
      : await db.from("legalizacao_regras_vencimento").insert(dados);
    if (error) return { ok: false, erro: "Não foi possível salvar o calendário." };
  }
  // As obrigações abertas do município ganham o vencimento novo.
  const ano = anoCampanhaPadrao();
  let n = 0;
  for (const a of [ano - 1, ano, ano + 1]) n += await recalcularVencimentos(a, p.data.tipo);
  revalidatePath(`${CFG[p.data.tipo].rota}/calendarios`);
  revalidar();
  return { ok: true, mensagem: `Calendário salvo.${n ? ` ${n} obrigação(ões) com vencimento atualizado.` : ""}` };
}

// ---------------------------------------------------------------------------
// Alvará: atalhos da Análise e reabertura por alteração contratual

/** Já tem alvará válido (ex.: indeterminado no Rio): fica "em dia", fora da fila. */
export async function marcarEmDia(id: string, observacao: string): Promise<Resultado> {
  await requireLegalizacaoAccess();
  const user = await requireUser();
  const { db, ciclo } = await carregar(id);
  const b = exigir(ciclo, "ANALISE");
  if (b) return b;
  if (ciclo!.tipo !== "ALVARA") return { ok: false, erro: "Só no Alvará." };
  return mover(db, ciclo!, user.id, "EM_DIA", "EM_DIA", { motivo_abertura: "EM_DIA" }, ["Alvará em dia", observacao.trim()].filter(Boolean).join(" — "));
}

/** Já existe alvará, só falta anexar: vai direto para o último passo. */
export async function anexarExistente(id: string): Promise<Resultado> {
  await requireLegalizacaoAccess();
  const user = await requireUser();
  const { db, ciclo } = await carregar(id);
  const b = exigir(ciclo, "ANALISE");
  if (b) return b;
  return mover(db, ciclo!, user.id, "ANEXAR_EXISTENTE", "LICENCA", {}, `${CFG[ciclo!.tipo].Doc} já existe: só anexar`);
}

/** Alteração contratual feita fora do sistema: reabre a obrigação. */
export async function reabrirPorAlteracao(id: string, motivo: string): Promise<Resultado> {
  await requireLegalizacaoAccess();
  const user = await requireUser();
  const m = motivo.trim();
  if (m.length < 3) return { ok: false, erro: "Diga qual alteração (ex.: mudou de endereço em 10/01)." };
  const { db, ciclo } = await carregar(id);
  if (!ciclo) return { ok: false, erro: "Obrigação não encontrada." };
  if (!["EM_DIA", "CONCLUIDO", "DISPENSADO"].includes(ciclo.passo)) return { ok: false, erro: "A obrigação já está em andamento." };
  return mover(
    db,
    ciclo,
    user.id,
    "ALTERACAO",
    "ANALISE",
    { motivo_abertura: "ALTERACAO", analise_sugestao: "CONFIRMAR", analise_alertas: [`Alteração contratual: ${m}`], dispensa_motivo: null },
    `Reaberta por alteração contratual: ${m}`,
  );
}

// ---------------------------------------------------------------------------
// CNES: atualização enviada (pela SOMA ou pela empresa parceira)

export async function registrarEnvioCnes(
  id: string,
  executor: "SOMA" | "PARCEIRO",
  parceiro: string,
  em: string,
  protocolo: string,
): Promise<Resultado> {
  await requireLegalizacaoAccess();
  const user = await requireUser();
  if (executor !== "SOMA" && executor !== "PARCEIRO") return { ok: false, erro: "Diga quem fez a atualização." };
  if (executor === "PARCEIRO" && parceiro.trim().length < 2) return { ok: false, erro: "Informe a empresa parceira." };
  if (!data.safeParse(em).success) return { ok: false, erro: "Informe a data do envio." };
  const { db, ciclo } = await carregar(id);
  const b = exigir(ciclo, "PROTOCOLO");
  if (b) return b;
  if (ciclo!.tipo !== "CNES") return { ok: false, erro: "Só no CNES." };
  return mover(
    db,
    ciclo!,
    user.id,
    "PROTOCOLO",
    "LICENCA",
    {
      cnes_executor: executor,
      cnes_parceiro: executor === "PARCEIRO" ? parceiro.trim() : null,
      protocolado_em: em,
      processo_numero: protocolo.trim() || null,
    },
    `Atualização enviada em ${br(em)} ${executor === "SOMA" ? "pela SOMA" : `pela ${parceiro.trim()}`}${protocolo.trim() ? ` (protocolo ${protocolo.trim()})` : ""}`,
  );
}
