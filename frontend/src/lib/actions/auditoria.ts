"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requireSomaStaff, requireSuperAdmin, requireUser } from "@/lib/auth";
import { logAudit } from "@/lib/audit";
import { createAdminClient } from "@/lib/supabase/admin";
import { uuidLike } from "@/lib/zod-helpers";
import { situacaoNoSistema } from "@/lib/auditoria";
import { documentoEmpresa } from "@/lib/formatters";
import { classificarDirecao, corrigirDirecaoRetida, documentosDaNota, notaEhDaEmpresa } from "@/lib/notas-distribuidas";
import { carregarTrava, competenciaDaNota, competenciaFechada } from "@/lib/competencias-fechadas";

// Auditoria — trava de competências e aprovação das notas retidas
// (ver lib/competencias-fechadas.ts e a migration fase_cu).

type Resultado = { ok: true; mensagem?: string } | { error: string };

const competenciaSchema = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, "Competência inválida (use AAAA-MM).");

const definirSchema = z.object({
  companyId: uuidLike.nullable(),
  fechadoAte: competenciaSchema.nullable(),
  observacao: z.string().trim().max(500).optional(),
});

/**
 * Define a data de fechamento. companyId nulo = global; com companyId =
 * exceção da empresa. fechadoAte nulo = remove (global: desliga a trava;
 * empresa: volta a seguir a global). Só Super Admin.
 */
export async function definirFechamentoAction(input: {
  companyId: string | null;
  fechadoAte: string | null;
  observacao?: string;
}): Promise<Resultado> {
  await requireSuperAdmin();
  const user = await requireUser();
  const parsed = definirSchema.safeParse(input);
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Dados inválidos." };
  const { companyId, fechadoAte, observacao } = parsed.data;

  const admin = createAdminClient();
  let busca = admin.from("competencias_fechadas").select("id, fechado_ate, observacao");
  busca = companyId ? busca.eq("company_id", companyId) : busca.is("company_id", null);
  const { data: atual, error: erroBusca } = await busca.maybeSingle();
  if (erroBusca) return { error: `Não foi possível ler a trava: ${erroBusca.message}` };

  if (!fechadoAte) {
    if (atual) {
      const { error } = await admin.from("competencias_fechadas").delete().eq("id", atual.id);
      if (error) return { error: `Não foi possível remover: ${error.message}` };
    }
  } else {
    const valores = {
      fechado_ate: fechadoAte,
      observacao: observacao || null,
      atualizado_em: new Date().toISOString(),
      atualizado_por: user.id,
    };
    const { error } = atual
      ? await admin.from("competencias_fechadas").update(valores).eq("id", atual.id)
      : await admin.from("competencias_fechadas").insert({ ...valores, company_id: companyId });
    if (error) return { error: `Não foi possível salvar: ${error.message}` };
  }

  await logAudit({
    companyId,
    action: "DEFINIR_FECHAMENTO",
    entity: "competencias_fechadas",
    entityId: atual?.id ?? null,
    oldValue: atual ? { fechado_ate: atual.fechado_ate, observacao: atual.observacao } : null,
    newValue: fechadoAte ? { fechado_ate: fechadoAte, observacao: observacao || null } : null,
  });
  revalidatePath("/admin/auditoria");
  return { ok: true };
}

const decisaoSchema = z.object({
  ids: z.array(uuidLike).min(1, "Selecione ao menos uma nota.").max(300),
  observacao: z.string().trim().max(1000).optional(),
});

type Pendente = {
  id: string;
  company_id: string;
  tipo: "nota" | "cancelamento";
  chave_acesso: string;
  competencia: string;
  valor_servico: unknown;
  motivo_cancelamento: string | null;
  dados: Record<string, unknown> | null;
};

async function carregarPendentes(ids: string[]): Promise<Pendente[]> {
  const { data, error } = await createAdminClient()
    .from("auditoria_notas_pendentes")
    .select("id, company_id, tipo, chave_acesso, competencia, valor_servico, motivo_cancelamento, dados")
    .in("id", ids)
    .eq("status", "pendente");
  if (error) throw new Error(error.message);
  return (data ?? []) as Pendente[];
}

/** Aprova: grava a nota (ou o cancelamento) e registra quem aprovou. */
export async function aprovarPendenciasAction(input: { ids: string[]; observacao?: string }): Promise<Resultado> {
  await requireSomaStaff();
  const user = await requireUser();
  const parsed = decisaoSchema.safeParse(input);
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Dados inválidos." };
  const { ids, observacao } = parsed.data;

  const admin = createAdminClient();
  let pendentes: Pendente[];
  try {
    pendentes = await carregarPendentes(ids);
  } catch (e) {
    return { error: `Não foi possível ler as pendências: ${e instanceof Error ? e.message : String(e)}` };
  }
  if (pendentes.length === 0) return { error: "Nenhuma pendência em aberto entre as selecionadas." };

  // Documento das empresas, para refazer pelo XML a direção de nota retida
  // como "indefinida" antes da leitura do CPF (mesma correção do painel).
  const idsEmpresa = [...new Set(pendentes.map((p) => p.company_id))];
  const { data: empresas, error: erroEmpresas } = await admin.from("companies").select("id, cnpj, cpf").in("id", idsEmpresa);
  if (erroEmpresas) return { error: `Não foi possível ler as empresas: ${erroEmpresas.message}` };
  const documentoPorEmpresa = new Map(
    ((empresas ?? []) as { id: string; cnpj: string | null; cpf: string | null }[]).map((e) => [e.id, documentoEmpresa(e)]),
  );

  let aprovadas = 0;
  const falhas: string[] = [];
  for (const p of pendentes) {
    if (p.tipo === "nota") {
      // A chave vem dos dados (nota sem chave fica retida como "NSU-…", que
      // não é chave de verdade e não vai para o faturamento).
      const linha = {
        ...corrigirDirecaoRetida(p.dados ?? {}, documentoPorEmpresa.get(p.company_id)),
        company_id: p.company_id,
      };
      const { error } = await admin
        .from("notas_distribuidas")
        .upsert(linha, { onConflict: "company_id,chave_acesso", ignoreDuplicates: true });
      if (error) {
        falhas.push(`${p.chave_acesso.slice(-10)}: ${error.message}`);
        continue;
      }
    } else {
      const { error } = await admin
        .from("notas_distribuidas")
        .update({ cancelada: true, motivo_cancelamento: p.motivo_cancelamento })
        .eq("company_id", p.company_id)
        .eq("chave_acesso", p.chave_acesso);
      if (error) {
        falhas.push(`${p.chave_acesso.slice(-10)}: ${error.message}`);
        continue;
      }
    }
    const { error: erroStatus } = await admin
      .from("auditoria_notas_pendentes")
      .update({
        status: "aprovada",
        decidido_em: new Date().toISOString(),
        decidido_por: user.id,
        observacao: observacao || null,
      })
      .eq("id", p.id)
      .eq("status", "pendente");
    if (erroStatus) {
      falhas.push(`${p.chave_acesso.slice(-10)}: ${erroStatus.message}`);
      continue;
    }
    aprovadas += 1;
    await logAudit({
      companyId: p.company_id,
      action: p.tipo === "nota" ? "AUDITORIA_APROVAR_NOTA" : "AUDITORIA_APROVAR_CANCELAMENTO",
      entity: "auditoria_notas_pendentes",
      entityId: p.id,
      newValue: { chave_acesso: p.chave_acesso, competencia: p.competencia, valor: p.valor_servico, observacao },
    });
  }

  revalidatePath("/admin/auditoria");
  revalidatePath("/admin", "layout");
  if (falhas.length) {
    return { error: `${aprovadas} aprovada(s); falharam ${falhas.length}: ${falhas.slice(0, 3).join(" | ")}` };
  }
  return { ok: true, mensagem: `${aprovadas} aprovada(s)/ciente(s) — as que ainda não estavam no sistema foram importadas.` };
}

/** Recusa: fica registrada com o motivo e a nota não entra. */
export async function recusarPendenciasAction(input: { ids: string[]; observacao?: string }): Promise<Resultado> {
  await requireSomaStaff();
  const user = await requireUser();
  const parsed = decisaoSchema
    .extend({ observacao: z.string().trim().min(5, "Informe o motivo da recusa (mínimo 5 caracteres).").max(1000) })
    .safeParse(input);
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Dados inválidos." };
  const { ids, observacao } = parsed.data;

  let pendentes: Pendente[];
  try {
    pendentes = await carregarPendentes(ids);
  } catch (e) {
    return { error: `Não foi possível ler as pendências: ${e instanceof Error ? e.message : String(e)}` };
  }
  if (pendentes.length === 0) return { error: "Nenhuma pendência em aberto entre as selecionadas." };

  // O que já está no faturamento (nota cancelada que entrou direto, ou mês
  // reaberto) não pode ser "recusado" — a recusa diria que não entrou.
  const noSistema = await situacaoNoSistema(
    createAdminClient(),
    pendentes.map((p) => ({ companyId: p.company_id, chave: p.chave_acesso })),
  );
  const jaNoSistema = pendentes.filter((p) => {
    const cancelada = noSistema.get(`${p.company_id}|${p.chave_acesso}`);
    return p.tipo === "nota" ? cancelada !== undefined : cancelada === true;
  });
  if (jaNoSistema.length > 0) {
    return {
      error: `${jaNoSistema.length} das selecionadas já estão no sistema (nota cancelada ou competência reaberta) e não podem ser recusadas — use "Ciente".`,
    };
  }

  const { error } = await createAdminClient()
    .from("auditoria_notas_pendentes")
    .update({
      status: "recusada",
      decidido_em: new Date().toISOString(),
      decidido_por: user.id,
      observacao,
    })
    .in(
      "id",
      pendentes.map((p) => p.id),
    )
    .eq("status", "pendente");
  if (error) return { error: `Não foi possível recusar: ${error.message}` };

  for (const p of pendentes) {
    await logAudit({
      companyId: p.company_id,
      action: p.tipo === "nota" ? "AUDITORIA_RECUSAR_NOTA" : "AUDITORIA_RECUSAR_CANCELAMENTO",
      entity: "auditoria_notas_pendentes",
      entityId: p.id,
      newValue: { chave_acesso: p.chave_acesso, competencia: p.competencia, valor: p.valor_servico, observacao },
    });
  }
  revalidatePath("/admin/auditoria");
  revalidatePath("/admin", "layout");
  return { ok: true, mensagem: `${pendentes.length} recusada(s).` };
}

export type ResultadoCorrecaoCpf = {
  analisadas: number;
  entradas: number;
  saidasAbertas: number;
  /** Viram "emitida" em competência FECHADA: não mexidas — mudariam o faturamento. */
  saidasFechadas: { empresa: string; numero: string | null; competencia: string | null; valor: number | null }[];
  continuamIndefinidas: number;
  /** As que o XML não resolve: o CPF da pessoa não está em nenhum dos lados. */
  indefinidas: {
    empresa: string;
    documentoEmpresa: string | null;
    numero: string | null;
    competencia: string | null;
    valor: number | null;
    prestador: string | null;
    prestadorDoc: string | null;
    tomador: string | null;
    tomadorDoc: string | null;
    semXml: boolean;
    /** Onde o documento da pessoa aparece no XML (blocos em volta), se aparece. */
    ondeAparece: string | null;
    origem: string | null;
    nsu: number | null;
    gravadaEm: string | null;
    chave: string;
    /** Outras empresas que têm a mesma nota (mesma chave), com a direção lá. */
    tambemEm: string[];
  }[];
  /** Por empresa com indefinidas: checkpoint da busca e de quem é o certificado (mesma impressão digital). */
  empresasIndefinidas: { empresa: string; ultimoNsu: number | null; certificado: string }[];
  /** Indefinidas que não são da empresa (documento fora do XML) e já estão na empresa certa. */
  alheias: number;
  alheiasRemovidas: boolean;
  aplicado: boolean;
  /** As emitidas de competência fechada também foram corrigidas (decisão explícita do Super Admin). */
  fechadasAplicadas: boolean;
};

const correcaoSchema = z.object({
  aplicar: z.boolean(),
  incluirFechadas: z.boolean().optional(),
  removerAlheias: z.boolean().optional(),
});

/**
 * Notas de empresas com CPF (Livro Caixa/CEI) gravadas antes da leitura do
 * CPF ficaram com direção "indefinida". Refaz pelo XML:
 * - virou nota tomada → corrige (não mexe em faturamento);
 * - virou nota emitida em competência aberta → corrige (o mês ainda está aberto);
 * - virou nota emitida em competência FECHADA → não mexe, só lista, porque
 *   mudaria o faturamento de mês fechado sem passar pela Auditoria.
 * Com incluirFechadas=true (decisão explícita) corrige também essas — a
 * lista vai para o log. Com aplicar=false só simula. Só Super Admin.
 */
export async function corrigirDirecaoCpfAction(input: {
  aplicar: boolean;
  incluirFechadas?: boolean;
  /** Apaga as notas de outra empresa gravadas aqui (ver notaEhDaEmpresa). Não aplica as correções. */
  removerAlheias?: boolean;
}): Promise<
  { ok: true; resultado: ResultadoCorrecaoCpf } | { error: string }
> {
  await requireSuperAdmin();
  const parsed = correcaoSchema.safeParse(input);
  if (!parsed.success) return { error: "Dados inválidos." };
  const { aplicar } = parsed.data;
  const incluirFechadas = parsed.data.incluirFechadas === true;
  const removerAlheias = parsed.data.removerAlheias === true;
  const admin = createAdminClient();

  let trava: Awaited<ReturnType<typeof carregarTrava>>;
  try {
    trava = await carregarTrava(admin);
  } catch (e) {
    return { error: e instanceof Error ? e.message : String(e) };
  }

  const { data: empresas, error: erroEmpresas } = await admin
    .from("companies")
    .select("id, cpf, cnpj, legal_name, trade_name, codigo_cliente")
    .not("cpf", "is", null);
  if (erroEmpresas) return { error: `Não foi possível ler as empresas: ${erroEmpresas.message}` };
  type Empresa = {
    id: string;
    cpf: string | null;
    cnpj: string | null;
    legal_name: string;
    trade_name: string | null;
    codigo_cliente: string | null;
  };
  const porId = new Map(((empresas ?? []) as Empresa[]).map((e) => [e.id, e]));
  const ids = [...porId.keys()];

  type Nota = {
    id: string;
    company_id: string;
    numero: string | null;
    competencia: string | null;
    data_emissao: string | null;
    valor_servico: unknown;
    prestador_cnpj: string | null;
    prestador_nome: string | null;
    tomador_cnpj: string | null;
    tomador_nome: string | null;
    xml: string | null;
    origem: string | null;
    nsu: number | null;
    created_at: string | null;
    chave_acesso: string;
  };
  const notas: Nota[] = [];
  for (let i = 0; i < ids.length; i += 150) {
    const lote = ids.slice(i, i + 150);
    for (let de = 0; ; de += 300) {
      const { data, error } = await admin
        .from("notas_distribuidas")
        .select(
          "id, company_id, numero, competencia, data_emissao, valor_servico, prestador_cnpj, prestador_nome, tomador_cnpj, tomador_nome, xml, origem, nsu, created_at, chave_acesso",
        )
        .in("company_id", lote)
        .eq("direcao", "indefinida")
        .order("id")
        .range(de, de + 299);
      if (error) return { error: `Não foi possível ler as notas: ${error.message}` };
      notas.push(...((data ?? []) as Nota[]));
      if (!data || data.length < 300) break;
    }
  }

  const resultado: ResultadoCorrecaoCpf = {
    analisadas: notas.length,
    entradas: 0,
    saidasAbertas: 0,
    saidasFechadas: [],
    continuamIndefinidas: 0,
    indefinidas: [],
    empresasIndefinidas: [],
    alheias: 0,
    alheiasRemovidas: false,
    aplicado: aplicar,
    fechadasAplicadas: aplicar && incluirFechadas,
  };
  const correcoes: { id: string; direcao: "entrada" | "saida"; prestador_cnpj: string | null; tomador_cnpj: string | null }[] = [];
  for (const n of notas) {
    const empresa = porId.get(n.company_id)!;
    const docs = documentosDaNota(n.prestador_cnpj, n.tomador_cnpj, n.xml, documentoEmpresa(empresa));
    const direcao = classificarDirecao(docs.prestador, docs.tomador, documentoEmpresa(empresa));
    if (direcao === "indefinida") {
      resultado.continuamIndefinidas += 1;
      resultado.indefinidas.push({
        empresa: `${empresa.codigo_cliente ? `${empresa.codigo_cliente} — ` : ""}${empresa.trade_name || empresa.legal_name}`,
        documentoEmpresa: documentoEmpresa(empresa),
        numero: n.numero,
        competencia: competenciaDaNota(n.competencia, n.data_emissao),
        valor: n.valor_servico == null ? null : Number(n.valor_servico),
        prestador: n.prestador_nome,
        prestadorDoc: docs.prestador,
        tomador: n.tomador_nome,
        tomadorDoc: docs.tomador,
        semXml: !n.xml,
        ondeAparece: ondeApareceNoXml(n.xml, documentoEmpresa(empresa)),
        origem: n.origem,
        nsu: n.nsu,
        gravadaEm: n.created_at,
        chave: n.chave_acesso,
        tambemEm: [],
      });
      continue;
    }
    if (direcao === "saida" && competenciaFechada(trava, n.company_id, competenciaDaNota(n.competencia, n.data_emissao))) {
      resultado.saidasFechadas.push({
        empresa: `${empresa.codigo_cliente ? `${empresa.codigo_cliente} — ` : ""}${empresa.trade_name || empresa.legal_name}`,
        numero: n.numero,
        competencia: competenciaDaNota(n.competencia, n.data_emissao),
        valor: n.valor_servico == null ? null : Number(n.valor_servico),
      });
      if (incluirFechadas) correcoes.push({ id: n.id, direcao, prestador_cnpj: docs.prestador, tomador_cnpj: docs.tomador });
      continue;
    }
    if (direcao === "entrada") resultado.entradas += 1;
    else resultado.saidasAbertas += 1;
    correcoes.push({ id: n.id, direcao, prestador_cnpj: docs.prestador, tomador_cnpj: docs.tomador });
  }

  // Diagnóstico: a mesma nota (chave) existe em outra empresa?
  const chaves = resultado.indefinidas.map((i) => i.chave);
  const outras: { company_id: string; chave_acesso: string; direcao: string }[] = [];
  for (let i = 0; i < chaves.length; i += 150) {
    const { data } = await admin
      .from("notas_distribuidas")
      .select("company_id, chave_acesso, direcao")
      .in("chave_acesso", chaves.slice(i, i + 150));
    outras.push(...((data ?? []) as typeof outras));
  }
  const idsOutras = [...new Set(outras.map((o) => o.company_id))];
  const nomesOutras = new Map<string, string>();
  if (idsOutras.length > 0) {
    const { data } = await admin.from("companies").select("id, codigo_cliente, legal_name, trade_name").in("id", idsOutras);
    for (const c of (data ?? []) as { id: string; codigo_cliente: string | null; legal_name: string; trade_name: string | null }[]) {
      nomesOutras.set(c.id, `${c.codigo_cliente ? `${c.codigo_cliente} — ` : ""}${c.trade_name || c.legal_name}`);
    }
  }
  for (const ind of resultado.indefinidas) {
    const dona = notas.find((n) => n.chave_acesso === ind.chave)?.company_id;
    ind.tambemEm = outras
      .filter((o) => o.chave_acesso === ind.chave && o.company_id !== dona)
      .map((o) => `${nomesOutras.get(o.company_id) ?? o.company_id} (${o.direcao})`);
  }

  const idsComIndefinidas = [...new Set(notas.filter((n) => resultado.indefinidas.some((i) => i.chave === n.chave_acesso)).map((n) => n.company_id))];
  if (idsComIndefinidas.length > 0) {
    const [{ data: certs }, { data: checkpoints }] = await Promise.all([
      admin.from("certificates").select("company_id, fingerprint, created_at, expires_at"),
      admin.from("companies").select("id, ultimo_nsu_distribuicao").in("id", idsComIndefinidas),
    ]);
    const todosCerts = (certs ?? []) as { company_id: string; fingerprint: string; created_at: string; expires_at: string }[];
    const idsCompartilhados = [...new Set(todosCerts.map((c) => c.company_id))];
    const nomesCert = new Map<string, string>();
    for (let i = 0; i < idsCompartilhados.length; i += 150) {
      const { data } = await admin.from("companies").select("id, codigo_cliente, legal_name, trade_name").in("id", idsCompartilhados.slice(i, i + 150));
      for (const c of (data ?? []) as { id: string; codigo_cliente: string | null; legal_name: string; trade_name: string | null }[]) {
        nomesCert.set(c.id, `${c.codigo_cliente ?? ""} ${c.trade_name || c.legal_name}`.trim());
      }
    }
    for (const id of idsComIndefinidas) {
      const meu = todosCerts.find((c) => c.company_id === id);
      const mesmos = meu ? todosCerts.filter((c) => c.fingerprint === meu.fingerprint && c.company_id !== id) : [];
      const e = porId.get(id)!;
      resultado.empresasIndefinidas.push({
        empresa: `${e.codigo_cliente ? `${e.codigo_cliente} — ` : ""}${e.trade_name || e.legal_name}`,
        ultimoNsu: ((checkpoints ?? []) as { id: string; ultimo_nsu_distribuicao: number | null }[]).find((c) => c.id === id)?.ultimo_nsu_distribuicao ?? null,
        certificado: !meu
          ? "sem certificado próprio"
          : `enviado em ${meu.created_at.slice(0, 10)}, vence ${meu.expires_at.slice(0, 10)}; ${mesmos.length ? `mesmo certificado de: ${mesmos.map((m) => nomesCert.get(m.company_id) ?? m.company_id).join(", ")}` : "não é o de outra empresa"}`,
      });
    }
  }

  // Notas de outra empresa gravadas aqui (ADN devolvia as do titular do
  // certificado até 02/11/2026): o documento da empresa não está no XML e a
  // mesma chave já existe em outra empresa. Não contam em nada (indefinidas).
  const alheias = notas.filter((n) => {
    const ind = resultado.indefinidas.find((i) => i.chave === n.chave_acesso);
    return !!ind && !!n.xml && ind.tambemEm.length > 0 && !notaEhDaEmpresa(n.xml, documentoEmpresa(porId.get(n.company_id)!));
  });
  resultado.alheias = alheias.length;
  if (removerAlheias && alheias.length > 0) {
    let removidas = 0;
    for (let i = 0; i < alheias.length; i += 150) {
      const lote = alheias.slice(i, i + 150).map((n) => n.id);
      const { error } = await admin.from("notas_distribuidas").delete().in("id", lote).eq("direcao", "indefinida");
      if (error) return { error: `Removidas ${removidas} de ${alheias.length}; falhou: ${error.message}` };
      removidas += lote.length;
    }
    resultado.alheiasRemovidas = true;
    await logAudit({
      companyId: null,
      action: "REMOVER_NOTAS_DE_OUTRA_EMPRESA",
      entity: "notas_distribuidas",
      entityId: null,
      newValue: {
        removidas,
        notas: alheias.map((n) => ({ company_id: n.company_id, chave_acesso: n.chave_acesso, numero: n.numero, nsu: n.nsu })),
      },
    });
    revalidatePath("/admin", "layout");
    return { ok: true, resultado: { ...resultado, aplicado: false, fechadasAplicadas: false } };
  }

  if (aplicar && correcoes.length > 0) {
    // Agrupa por valores iguais para atualizar em lote (.in nos ids).
    const grupos = new Map<string, { valores: Omit<(typeof correcoes)[number], "id">; ids: string[] }>();
    for (const { id, ...valores } of correcoes) {
      const chave = `${valores.direcao}|${valores.prestador_cnpj}|${valores.tomador_cnpj}`;
      const g = grupos.get(chave) ?? { valores, ids: [] };
      g.ids.push(id);
      grupos.set(chave, g);
    }
    let feitas = 0;
    for (const g of grupos.values()) {
      for (let i = 0; i < g.ids.length; i += 150) {
        const lote = g.ids.slice(i, i + 150);
        const { error } = await admin
          .from("notas_distribuidas")
          .update(g.valores)
          .in("id", lote)
          .eq("direcao", "indefinida");
        if (error) return { error: `Corrigidas ${feitas} de ${correcoes.length}; falhou: ${error.message}` };
        feitas += lote.length;
      }
    }
    await logAudit({
      companyId: null,
      action: "CORRIGIR_DIRECAO_NOTAS_CPF",
      entity: "notas_distribuidas",
      entityId: null,
      newValue: {
        entradas: resultado.entradas,
        saidasAbertas: resultado.saidasAbertas,
        saidasFechadas: resultado.saidasFechadas.length,
        saidasFechadasCorrigidas: incluirFechadas,
        ...(incluirFechadas ? { listaFechadas: resultado.saidasFechadas } : {}),
      },
    });
    revalidatePath("/admin", "layout");
  }
  return { ok: true, resultado };
}

/** Blocos XML em volta da primeira ocorrência do documento (ex.: "interm > CPF"). */
function ondeApareceNoXml(xml: string | null, documento: string | null): string | null {
  if (!xml || !documento) return null;
  const i = xml.indexOf(documento);
  if (i < 0) return "não aparece no XML";
  const abertos: string[] = [];
  for (const m of xml.slice(0, i).matchAll(/<(\/?)([\w:]+)[^>]*?(\/?)>/g)) {
    if (m[3]) continue;
    if (m[1]) abertos.pop();
    else abertos.push(m[2]);
  }
  return abertos.slice(-3).join(" > ");
}
