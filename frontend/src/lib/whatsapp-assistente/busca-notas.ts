import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { syncAllCompanies, syncOneCompany, type ResultadoSincronizacao } from "@/lib/sync-notas";
import { enviarTexto } from "./meta";

// Fila da busca de notas (tabela busca_notas_trabalhos, migration fase_cy).
// A mesma busca dos botões "Buscar agora" / "Buscar todas agora" do
// Fechamento (syncOneCompany / syncAllCompanies), em lotes de 20 empresas.
//
// Por que fila: antes cada lote chamava o próximo por HTTP e, em produção,
// essa chamada às vezes nem saía (a busca do Assistente de 10/12/2026 parou
// no 5º lote; o cron diário só fazia o 1º). Agora o trabalho fica no banco e
// o cron /api/cron/busca-notas-fila, a cada minuto, pega UM lote: marca o
// trabalho como RODANDO, processa e devolve para PENDENTE com o novo offset.
// Se a função morrer no meio, depois de LOTE_TRAVADO_MS o lote é retomado do
// mesmo offset (até MAX_TENTATIVAS vezes).
//
// Origens: ASSISTENTE (pedido no WhatsApp do dono — andamento e resumo vão
// para o telefone) e CRON (busca diária desde o NSU zero, sem mensagem).

const TAMANHO_LOTE = 20;
const TIMEOUT_EMPRESA_UNICA_MS = 240_000;
const MAX_ERROS_LISTADOS = 15;
const LOTE_TRAVADO_MS = 6 * 60_000;
const MAX_TENTATIVAS = 3;
const TABELA = "busca_notas_trabalhos";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Db = SupabaseClient<any, any, any>;

type Acumulado = {
  processadas: number;
  sucessos: number;
  erros: number;
  pulados: number;
  notas: number;
  novas: number;
  retidas: number;
  divergentes: number;
  errosDetalhe: { nome: string; erro: string }[];
};

export type Trabalho = {
  id: string;
  origem: "ASSISTENTE" | "CRON";
  competencia: string | null;
  forcar_desde_zero: boolean;
  company_id: string | null;
  telefone: string | null;
  conversa_id: string | null;
  offset: number;
  total_empresas: number | null;
  estado: "PENDENTE" | "RODANDO" | "CONCLUIDO" | "ERRO" | "CANCELADO";
  tentativas: number;
  acumulado: Partial<Acumulado>;
  erro: string | null;
  lote_iniciado_em: string | null;
  criado_em: string;
  atualizado_em: string;
  concluido_em: string | null;
};

export function acumuladoVazio(): Acumulado {
  return { processadas: 0, sucessos: 0, erros: 0, pulados: 0, notas: 0, novas: 0, retidas: 0, divergentes: 0, errosDetalhe: [] };
}

const completo = (a: Partial<Acumulado> | null | undefined): Acumulado => ({ ...acumuladoVazio(), ...(a ?? {}) });

export const rotuloCompetencia = (c: string) => `${c.slice(5, 7)}/${c.slice(0, 4)}`;
export const num = (n: number) => n.toLocaleString("pt-BR");

// ---------------------------------------------------------------------------
// Criar / consultar (usado pelas ferramentas do Assistente e pelo cron diário)
// ---------------------------------------------------------------------------

/** Trabalho ainda em andamento (PENDENTE/RODANDO) com o mesmo escopo, se houver. */
export async function trabalhoAtivo(
  admin: Db,
  filtro: { origem: Trabalho["origem"]; competencia?: string | null; companyId?: string | null },
): Promise<Trabalho | null> {
  let q = admin.from(TABELA).select("*").eq("origem", filtro.origem).in("estado", ["PENDENTE", "RODANDO"]);
  if (filtro.origem === "ASSISTENTE") {
    q = q.eq("competencia", filtro.competencia ?? "");
    q = filtro.companyId ? q.eq("company_id", filtro.companyId) : q.is("company_id", null);
  }
  const { data } = await q.order("criado_em", { ascending: false }).limit(1);
  return (data?.[0] as Trabalho | undefined) ?? null;
}

export async function criarTrabalho(
  admin: Db,
  t: {
    origem: Trabalho["origem"];
    competencia?: string | null;
    forcarDesdeZero?: boolean;
    companyId?: string | null;
    telefone?: string | null;
    conversaId?: string | null;
  },
): Promise<{ trabalho: Trabalho; retomado: boolean } | { erro: string }> {
  // Uma busca de todas as empresas que parou com erro nas últimas 24h continua
  // de onde parou, em vez de recomeçar do zero.
  let offset = 0;
  let acumulado: Acumulado = acumuladoVazio();
  let retomado = false;
  if (t.origem === "ASSISTENTE" && !t.companyId && t.competencia) {
    const { data: ant } = await admin
      .from(TABELA)
      .select("offset, acumulado, estado, atualizado_em")
      .eq("origem", "ASSISTENTE")
      .eq("competencia", t.competencia)
      .is("company_id", null)
      .order("criado_em", { ascending: false })
      .limit(1);
    const a = ant?.[0];
    if (a && a.estado === "ERRO" && Date.now() - Date.parse(a.atualizado_em) < 24 * 3600_000 && a.offset > 0) {
      offset = a.offset;
      acumulado = completo(a.acumulado);
      retomado = true;
    }
  }

  const { data, error } = await admin
    .from(TABELA)
    .insert({
      origem: t.origem,
      competencia: t.competencia ?? null,
      forcar_desde_zero: t.forcarDesdeZero ?? false,
      company_id: t.companyId ?? null,
      telefone: t.telefone ?? null,
      conversa_id: t.conversaId ?? null,
      offset,
      acumulado,
    })
    .select("*")
    .single();
  if (error || !data) return { erro: error?.message ?? "não consegui criar o trabalho" };
  return { trabalho: data as Trabalho, retomado };
}

/** Resumo legível de um trabalho para a IA responder "como está a busca?". */
export function descreverTrabalho(t: Trabalho) {
  const a = completo(t.acumulado);
  const minutos = Math.max(0, Math.round(((t.concluido_em ? Date.parse(t.concluido_em) : Date.now()) - Date.parse(t.criado_em)) / 60_000));
  return {
    competencia: t.competencia ? rotuloCompetencia(t.competencia) : "mês corrente",
    escopo: t.company_id ? "uma empresa" : "todas as empresas ativas",
    estado: { PENDENTE: "rodando (entre lotes)", RODANDO: "rodando", CONCLUIDO: "concluída", ERRO: "parou com erro", CANCELADO: "cancelada" }[t.estado],
    empresasProcessadas: a.processadas,
    totalEmpresas: t.total_empresas,
    notasLidas: a.notas,
    notasNovas: a.novas,
    empresasComErro: a.erros,
    minutosDesdeOInicio: minutos,
    erro: t.erro,
  };
}

export async function ultimosTrabalhosDoTelefone(admin: Db, telefone: string) {
  const { data } = await admin
    .from(TABELA)
    .select("*")
    .eq("origem", "ASSISTENTE")
    .eq("telefone", telefone)
    .order("criado_em", { ascending: false })
    .limit(3);
  return (data ?? []) as Trabalho[];
}

// ---------------------------------------------------------------------------
// Processador (cron a cada minuto)
// ---------------------------------------------------------------------------

function somar(a: Acumulado, resultados: ResultadoSincronizacao[], nomes: Map<string, string>) {
  for (const r of resultados) {
    a.processadas += 1;
    if (r.status === "sucesso") {
      a.sucessos += 1;
      a.notas += r.notas ?? 0;
      a.novas += r.notasNovas ?? 0;
      a.retidas += r.notasRetidas ?? 0;
      a.divergentes += r.notasDivergentes?.length ?? 0;
    } else if (r.status === "pulado") {
      a.pulados += 1;
    } else {
      a.erros += 1;
      if (a.errosDetalhe.length < MAX_ERROS_LISTADOS) {
        a.errosDetalhe.push({ nome: nomes.get(r.companyId) ?? r.companyId, erro: (r.erro ?? "erro").slice(0, 140) });
      }
    }
  }
}

async function nomesDe(admin: Db, ids: string[]) {
  if (!ids.length) return new Map<string, string>();
  const { data } = await admin.from("companies").select("id, codigo_cliente, trade_name, legal_name").in("id", ids);
  return new Map(
    (data ?? []).map((c) => [
      c.id as string,
      `${c.codigo_cliente ? `#${c.codigo_cliente} ` : ""}${(c.trade_name as string | null) || (c.legal_name as string)}`,
    ]),
  );
}

function resumoFinal(t: Trabalho, a: Acumulado, total: number, site: string) {
  const minutos = Math.max(1, Math.round((Date.now() - Date.parse(t.criado_em)) / 60_000));
  const comp = t.competencia ? rotuloCompetencia(t.competencia) : "";
  const linhas = [
    `✅ *Busca de notas ${comp} concluída* (${minutos} min)`,
    `• Empresas: ${num(total)} (${num(a.sucessos)} ok${a.pulados ? `, ${num(a.pulados)} sem CNPJ/CPF ou certificado` : ""}${a.erros ? `, ${num(a.erros)} com erro` : ""})`,
    `• Notas lidas: ${num(a.notas)} — *${num(a.novas)} novas*`,
  ];
  if (a.retidas) linhas.push(`• ${num(a.retidas)} retida(s) na Auditoria (competência fechada)`);
  if (a.divergentes) linhas.push(`• ${num(a.divergentes)} com competência diferente da emissão (ver Fechamento)`);
  if (a.errosDetalhe.length) {
    linhas.push("", "*Erros:*", ...a.errosDetalhe.map((e) => `• ${e.nome}: ${e.erro}`));
    if (a.erros > a.errosDetalhe.length) linhas.push(`… e mais ${a.erros - a.errosDetalhe.length}.`);
  }
  if (t.competencia) linhas.push("", `Fechamento: ${site}/admin/fechamento?competencia=${t.competencia}`);
  return linhas.join("\n");
}

async function gravarNaConversa(admin: Db, conversaId: string | null, texto: string) {
  if (!conversaId) return;
  await admin
    .from("chat_ia_mensagens")
    .insert({ conversa_id: conversaId, role: "assistant", content: texto, tool_calls: { canal: "whatsapp", buscaNotas: true } })
    .then(
      () => undefined,
      () => undefined,
    );
}

async function avisar(t: Trabalho, texto: string) {
  if (!t.telefone) return;
  await enviarTexto(t.telefone, texto).catch((e) =>
    console.error("[busca-notas-fila] falha ao avisar no WhatsApp:", e instanceof Error ? e.message : e),
  );
}

/** Marca um trabalho como RODANDO (trava otimista). Devolve o trabalho travado ou null. */
async function pegarProximo(admin: Db): Promise<Trabalho | null> {
  const { data: candidatos } = await admin
    .from(TABELA)
    .select("*")
    .in("estado", ["PENDENTE", "RODANDO"])
    .order("criado_em")
    .limit(10);

  for (const c of (candidatos ?? []) as Trabalho[]) {
    const travado = c.estado === "RODANDO";
    if (travado && c.lote_iniciado_em && Date.now() - Date.parse(c.lote_iniciado_em) < LOTE_TRAVADO_MS) continue;

    const agora = new Date().toISOString();
    if (travado && c.tentativas + 1 >= MAX_TENTATIVAS) {
      const { data: marcou } = await admin
        .from(TABELA)
        .update({ estado: "ERRO", erro: "Lote travou repetidas vezes.", atualizado_em: agora, lote_iniciado_em: null })
        .eq("id", c.id)
        .eq("estado", "RODANDO")
        .eq("atualizado_em", c.atualizado_em)
        .select("id");
      if (marcou?.length) {
        const a = completo(c.acumulado);
        await avisar(
          c,
          `⚠️ A busca de notas ${c.competencia ? rotuloCompetencia(c.competencia) : ""} parou em ${num(a.processadas)}${c.total_empresas ? ` de ${num(c.total_empresas)}` : ""} empresas: um lote travou ${MAX_TENTATIVAS} vezes. Peça a busca de novo que ela continua de onde parou.`,
        );
      }
      continue;
    }

    const { data } = await admin
      .from(TABELA)
      .update({
        estado: "RODANDO",
        lote_iniciado_em: agora,
        atualizado_em: agora,
        tentativas: travado ? c.tentativas + 1 : c.tentativas,
      })
      .eq("id", c.id)
      .eq("estado", c.estado)
      .eq("atualizado_em", c.atualizado_em)
      .select("*");
    if (data?.length) return data[0] as Trabalho;
  }
  return null;
}

/** Processa um lote do próximo trabalho da fila. Devolve o que fez (para o log do cron). */
export async function processarProximoLote(admin: Db, site: string) {
  const t = await pegarProximo(admin);
  if (!t) return { trabalho: null };

  const a = completo(t.acumulado);
  try {
    // Uma empresa só: uma chamada, janela maior (igual ao botão da empresa).
    if (t.company_id) {
      const { data: company } = await admin
        .from("companies")
        .select("id, cnpj, cpf, nfse_ambiente, ultimo_nsu_distribuicao, certificates(encrypted_file, encrypted_password, expires_at)")
        .eq("id", t.company_id)
        .single();
      if (!company) throw new Error("Empresa não encontrada.");
      const r = await syncOneCompany(admin, company, t.competencia ?? undefined, undefined, t.forcar_desde_zero, TIMEOUT_EMPRESA_UNICA_MS);
      somar(a, [r], await nomesDe(admin, [t.company_id]));
      await concluir(admin, t, a, 1);
      const texto = resumoFinal(t, a, 1, site);
      await avisar(t, texto);
      await gravarNaConversa(admin, t.conversa_id, texto);
      return { trabalho: t.id, concluido: true };
    }

    const lote = await syncAllCompanies(
      admin,
      t.competencia ?? undefined,
      undefined,
      { offset: t.offset, limite: TAMANHO_LOTE },
      t.forcar_desde_zero,
    );
    const comErro = lote.resultados.filter((r) => r.status === "erro").map((r) => r.companyId);
    somar(a, lote.resultados, await nomesDe(admin, comErro));

    if (lote.temMais && lote.proximoOffset != null) {
      await admin
        .from(TABELA)
        .update({
          estado: "PENDENTE",
          offset: lote.proximoOffset,
          total_empresas: lote.totalEmpresas,
          acumulado: a,
          tentativas: 0,
          lote_iniciado_em: null,
          atualizado_em: new Date().toISOString(),
        })
        .eq("id", t.id);
      if (t.competencia) {
        await avisar(
          t,
          `🔎 Busca ${rotuloCompetencia(t.competencia)}: ${num(a.processadas)} de ${num(lote.totalEmpresas)} empresas · ${num(a.notas)} notas (${num(a.novas)} novas)${a.erros ? ` · ${num(a.erros)} com erro` : ""}`,
        );
      }
      return { trabalho: t.id, offset: lote.proximoOffset, total: lote.totalEmpresas };
    }

    await concluir(admin, t, a, lote.totalEmpresas);
    const texto = resumoFinal(t, a, lote.totalEmpresas, site);
    await avisar(t, texto);
    await gravarNaConversa(admin, t.conversa_id, texto);
    return { trabalho: t.id, concluido: true, total: lote.totalEmpresas };
  } catch (e) {
    // Erro do lote (não da empresa — esses já viram status "erro" no resultado):
    // devolve para a fila; pegarProximo conta as tentativas pelo lote travado.
    const msg = e instanceof Error ? e.message : String(e);
    console.error("[busca-notas-fila] lote falhou:", t.id, msg);
    const desiste = t.tentativas + 1 >= MAX_TENTATIVAS;
    await admin
      .from(TABELA)
      .update({
        estado: desiste ? "ERRO" : "PENDENTE",
        tentativas: t.tentativas + 1,
        erro: msg.slice(0, 500),
        lote_iniciado_em: null,
        atualizado_em: new Date().toISOString(),
      })
      .eq("id", t.id);
    if (desiste) {
      await avisar(
        t,
        `⚠️ A busca de notas ${t.competencia ? rotuloCompetencia(t.competencia) : ""} parou em ${num(completo(t.acumulado).processadas)}${t.total_empresas ? ` de ${num(t.total_empresas)}` : ""} empresas (${msg.slice(0, 140)}). Peça a busca de novo que ela continua de onde parou.`,
      );
    }
    return { trabalho: t.id, erro: msg };
  }
}

async function concluir(admin: Db, t: Trabalho, a: Acumulado, total: number) {
  const agora = new Date().toISOString();
  await admin
    .from(TABELA)
    .update({
      estado: "CONCLUIDO",
      acumulado: a,
      total_empresas: total,
      offset: total,
      lote_iniciado_em: null,
      atualizado_em: agora,
      concluido_em: agora,
    })
    .eq("id", t.id);
}
