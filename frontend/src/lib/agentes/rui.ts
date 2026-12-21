import "server-only";
import { generateText, Output } from "ai";
import { anthropic } from "@ai-sdk/anthropic";
import { z } from "zod";
import { PDFParse } from "pdf-parse";
import type { SupabaseClient } from "@supabase/supabase-js";
import { custoDaResposta } from "@/lib/whatsapp-assistente/custo";
import { criarAcao, executarAcao } from "@/lib/agentes/acoes";
import { chaveItem, lerTextoSitfis, type SecaoSitfis } from "@/lib/agentes/sitfis-leitura";
import {
  finalizarExecucao,
  iniciarExecucao,
  registrarAchados,
  type Achado,
  type Gravidade,
  type OrigemExecucao,
} from "@/lib/agentes/registro";

// Rui — caixa postal, intimações e Situação Fiscal (docs/rui.md).
//
// Todo dia: classifica as mensagens novas da central (tipo, prioridade,
// prazo estimado), resolve sozinho o que é só informativo (reabrível) e
// julga no banco o que está em aberto (rui_julgar). Nos primeiros dias do
// mês: pede a Situação Fiscal de toda a carteira PJ (Integra, pago), lê o
// PDF em seções/itens e aponta pendência cobrável, marcando o que é novo
// em relação ao mês anterior. Nunca dá ciência nem abre mensagem.

const AGENTE = "rui";
const MODELO_IA = process.env.RUI_MODELO || "claude-haiku-5-5";
const CIENCIA_TACITA_DIAS = 15; // Decreto 70.235/72, art. 23, § 2º, III, "a"

type Prioridade = "BAIXA" | "MEDIA" | "ALTA" | "CRITICA";
type Tipo = { tipo: string; nome: string; prioridade: Prioridade; prazoDias: number | null };

export const TIPOS: Record<string, Tipo> = {
  CNPJ_SITUACAO: { tipo: "CNPJ_SITUACAO", nome: "Situação do CNPJ fora de ATIVA", prioridade: "CRITICA", prazoDias: null },
  INTIMACAO_FISCAL: { tipo: "INTIMACAO_FISCAL", nome: "Intimação fiscal", prioridade: "CRITICA", prazoDias: 20 },
  PAINEL_CONFORMIDADE: { tipo: "PAINEL_CONFORMIDADE", nome: "Painel de Conformidade", prioridade: "ALTA", prazoDias: 30 },
  SIMPLES: { tipo: "SIMPLES", nome: "Simples Nacional (exclusão, indeferimento, ADE)", prioridade: "ALTA", prazoDias: 30 },
  PARCELAMENTO: { tipo: "PARCELAMENTO", nome: "Parcelamento em atraso", prioridade: "ALTA", prazoDias: 30 },
  COBRANCA: { tipo: "COBRANCA", nome: "Cobrança, Cadin ou dívida", prioridade: "ALTA", prazoDias: 30 },
  PROCURACAO: { tipo: "PROCURACAO", nome: "Procuração ou profissional contábil", prioridade: "MEDIA", prazoDias: null },
  PROCESSO: { tipo: "PROCESSO", nome: "Andamento de processo (e-Processo)", prioridade: "MEDIA", prazoDias: null },
  NEGOCIACAO: { tipo: "NEGOCIACAO", nome: "Negociação / transação", prioridade: "MEDIA", prazoDias: null },
  OUTRA_ACAO: { tipo: "OUTRA_ACAO", nome: "Outra mensagem que pede ação", prioridade: "MEDIA", prazoDias: null },
  INFORMATIVO: { tipo: "INFORMATIVO", nome: "Informativo, sem ação", prioridade: "BAIXA", prazoDias: null },
};

// Ordem importa: a primeira que casar vale.
const REGRAS: [RegExp, string][] = [
  [/termo\(?s?\)? de intima|auto de infra|\[e-processo\]\s*intima|intima[çc][ãa]o do processo|lan[çc]amento de of[ií]cio|notifica[çc][ãa]o de lan[çc]amento|termo de in[íi]cio/i, "INTIMACAO_FISCAL"],
  [/painel de conformidade/i, "PAINEL_CONFORMIDADE"],
  [/parcelamento.*(atraso|perder)|perder o seu parcelamento|rescis[ãa]o.*parcelamento/i, "PARCELAMENTO"],
  [/exclus[ãa]o|indeferid|ato declarat[óo]rio|\bADE\b|termo de exclus|impedimento/i, "SIMPLES"],
  [/cobran[çc]a|cadin|d[ée]bito|d[íi]vida ativa|inscri[çc][ãa]o em d/i, "COBRANCA"],
  [/procura[çc][ãa]o|ren[úu]ncia do profissional cont[áa]bil/i, "PROCURACAO"],
  [/negocia[çc][ãa]o|transa[çc][ãa]o tribut/i, "NEGOCIACAO"],
  [/\[e-processo\]|processo n[ºo°]/i, "PROCESSO"],
  [/cbs e ibs|bem-vindo|fraude|golpe|painel receita|e-bef|formul[áa]rio conclu[íi]do|newsletter|pesquisa de satisfa/i, "INFORMATIVO"],
  [/op[çc][ãa]o pelo simples|solicita[çc][ãa]o de op[çc][ãa]o/i, "SIMPLES"],
  [/notifica|intima|regulariza|omiss|pend[êe]ncia|malha|aviso de/i, "OUTRA_ACAO"],
];

function classificarPorRegra(isn: string, assunto: string): string | null {
  if (isn.startsWith("CNPJ:")) return "CNPJ_SITUACAO";
  for (const [r, tipo] of REGRAS) if (r.test(assunto)) return tipo;
  return null;
}

const RespostaIA = z.object({
  mensagens: z.array(z.object({ n: z.number().int(), tipo: z.enum(Object.keys(TIPOS) as [string, ...string[]]), motivo: z.string() })),
});

async function classificarPorIA(lote: { n: number; assunto: string; remetente: string | null }[]) {
  const tipos = Object.values(TIPOS)
    .map((t) => `${t.tipo}: ${t.nome}`)
    .join("\n");
  const r = await generateText({
    model: anthropic(MODELO_IA),
    output: Output.object({ schema: RespostaIA }),
    instructions: `Você classifica mensagens oficiais (Caixa Postal do e-CAC da Receita Federal e Domicílio Eletrônico da SEFAZ-RJ) recebidas por empresas clientes de um escritório de contabilidade. Escolha UM tipo para cada mensagem, só pelo assunto e remetente:\n${tipos}\nNa dúvida entre informativo e algo que pede ação, escolha OUTRA_ACAO. Motivo curto em português.`,
    messages: [{ role: "user", content: lote.map((m) => `#${m.n} | ${m.remetente ?? "?"} | ${m.assunto}`).join("\n") }],
    maxOutputTokens: 6000,
  });
  return { itens: r.output.mensagens, custo: custoDaResposta(MODELO_IA, r.totalUsage).usd ?? 0 };
}

function prazoEstimado(tipo: Tipo, enviadaEm: string | null, cienciaEm: string | null): string | null {
  if (tipo.prazoDias == null) return null;
  const base = cienciaEm ? Date.parse(cienciaEm) : enviadaEm ? Date.parse(enviadaEm) + CIENCIA_TACITA_DIAS * 86400_000 : null;
  if (base == null || Number.isNaN(base)) return null;
  return new Date(base + tipo.prazoDias * 86400_000).toISOString().slice(0, 10);
}

/** Classifica as mensagens ainda sem classificação. */
export async function classificar(admin: SupabaseClient) {
  const pendentes: { id: string; isn: string; assunto: string; sistema_remetente: string | null; enviada_em: string | null; ciencia_em: string | null; status: string }[] = [];
  const ja = new Set<string>();
  for (let de = 0; ; de += 1000) {
    const { data: feitas } = await admin.from("rui_classificacoes").select("mensagem_id").order("mensagem_id").range(de, de + 999);
    for (const f of feitas ?? []) ja.add(f.mensagem_id as string);
    if (!feitas || feitas.length < 1000) break;
  }
  for (let de = 0; ; de += 1000) {
    const { data, error } = await admin
      .from("caixa_postal_mensagens")
      .select("id, isn, assunto, sistema_remetente, enviada_em, ciencia_em, status")
      .order("id")
      .range(de, de + 999);
    if (error) throw new Error(`caixa_postal_mensagens: ${error.message}`);
    pendentes.push(...(data ?? []).filter((m) => !ja.has(m.id as string)));
    if (!data || data.length < 1000) break;
  }

  const linhas: Record<string, unknown>[] = [];
  const paraIA: typeof pendentes = [];
  for (const m of pendentes) {
    const tipo = classificarPorRegra(String(m.isn), String(m.assunto ?? ""));
    if (!tipo) {
      paraIA.push(m);
      continue;
    }
    const t = TIPOS[tipo];
    linhas.push({ mensagem_id: m.id, tipo, prioridade: t.prioridade, prazo_dias: t.prazoDias, prazo_em: prazoEstimado(t, m.enviada_em, m.ciencia_em), fonte: "REGRA" });
  }

  let custo = 0;
  for (let i = 0; i < paraIA.length; i += 20) {
    const lote = paraIA.slice(i, i + 20);
    try {
      const r = await classificarPorIA(lote.map((m, k) => ({ n: k + 1, assunto: String(m.assunto ?? ""), remetente: m.sistema_remetente })));
      custo += r.custo;
      for (const it of r.itens) {
        const m = lote[it.n - 1];
        const t = TIPOS[it.tipo];
        if (!m || !t) continue;
        linhas.push({ mensagem_id: m.id, tipo: t.tipo, prioridade: t.prioridade, prazo_dias: t.prazoDias, prazo_em: prazoEstimado(t, m.enviada_em, m.ciencia_em), fonte: "IA", motivo: it.motivo.slice(0, 200) });
      }
    } catch (e) {
      console.error("[rui] IA:", e instanceof Error ? e.message : e);
    }
  }
  // A IA às vezes responde a mesma mensagem duas vezes: fica a primeira.
  const unicas = [...new Map(linhas.map((l) => [l.mensagem_id as string, l])).values()].reverse();
  for (let i = 0; i < unicas.length; i += 500) {
    const { error } = await admin.from("rui_classificacoes").upsert(unicas.slice(i, i + 500), { onConflict: "mensagem_id" });
    if (error) throw new Error(`rui_classificacoes: ${error.message}`);
  }
  return { classificadas: unicas.length, porIA: unicas.filter((l) => l.fonte === "IA").length, custo };
}

/** Informativo novo sai da fila sozinho (nível 1, reabrível na tela de Intimações). */
async function resolverInformativos(admin: SupabaseClient) {
  const { data } = await admin
    .from("rui_classificacoes")
    .select("mensagem_id, caixa_postal_mensagens!inner(status)")
    .eq("tipo", "INFORMATIVO")
    .eq("caixa_postal_mensagens.status", "nova")
    .limit(500);
  const ids = (data ?? []).map((d) => d.mensagem_id as string);
  if (!ids.length) return 0;
  const acao = await criarAcao(admin, {
    agente: AGENTE,
    tipo: "CAIXA_POSTAL_RESOLVER_INFORMATIVO",
    nivel: 1,
    descricao: `Resolver ${ids.length} mensagem(ns) informativa(s) da central de intimações (sem ação)`,
    canal: "CRON",
    payload: { mensagens: ids },
  });
  const obs = "Resolvida pelo Rui: mensagem informativa, sem ação. Reabra se precisar.";
  const r = await executarAcao(admin, acao, { por: null, via: "SISTEMA" }, async () => {
    const agora = new Date().toISOString();
    const { error } = await admin
      .from("caixa_postal_mensagens")
      .update({ status: "resolvida", observacao: obs, tratamento_em: agora })
      .in("id", ids)
      .eq("status", "nova");
    if (error) return { saida: 0, registro: { executou: false, erro: error.message } };
    await admin.from("caixa_postal_tratamentos").insert(ids.map((id) => ({ mensagem_id: id, status: "resolvida", observacao: obs })));
    return { saida: ids.length, registro: { executou: true, resultado: { resolvidas: ids.length } } };
  });
  return r.estado === "EXECUTADA" ? r.saida : 0;
}

// ---------------------------------------------------------------------------
// Situação Fiscal (SITFIS) — uma vez por mês, pago
// ---------------------------------------------------------------------------

export function competenciaAtual(agora = new Date()): string {
  const br = new Date(agora.getTime() - 3 * 3600_000);
  return `${br.getUTCFullYear()}-${String(br.getUTCMonth() + 1).padStart(2, "0")}`;
}

async function textoDoPdf(base64: string): Promise<string> {
  const parser = new PDFParse({ data: new Uint8Array(Buffer.from(base64, "base64")) });
  try {
    return (await parser.getText()).text;
  } finally {
    await parser.destroy().catch(() => {});
  }
}

const MAX_TENTATIVAS_SITFIS = 3;

/** Busca e lê a Situação Fiscal de quem ainda não tem a do mês. */
export async function buscarSitfisDoMes(admin: SupabaseClient, limiteMs: number, inicio: number, maxEmpresas = Infinity) {
  const comp = competenciaAtual();
  const [{ data: empresas }, { data: feitos }] = await Promise.all([
    admin.from("companies").select("id, cnpj, person_type").eq("ativa", true),
    admin.from("sitfis_relatorios").select("company_id, ok, tentativas").eq("competencia", comp),
  ]);
  const porEmpresa = new Map((feitos ?? []).map((f) => [f.company_id as string, f]));
  const fila = (empresas ?? []).filter((e) => {
    if (e.person_type === "PF" || String(e.cnpj ?? "").replace(/\D/g, "").length !== 14) return false;
    const f = porEmpresa.get(e.id as string);
    return !f || (!f.ok && Number(f.tentativas) < MAX_TENTATIVAS_SITFIS);
  });

  let ok = 0;
  let falhas = 0;
  for (const e of fila.slice(0, maxEmpresas)) {
    if (Date.now() - inicio > limiteMs) break;
    const cnpj = String(e.cnpj).replace(/\D/g, "");
    const anterior = porEmpresa.get(e.id as string);
    const tentativas = Number(anterior?.tentativas ?? 0) + 1;
    try {
      const resp = await fetch(`${process.env.INTEGRA_CONTADOR_URL}/contribuintes/${cnpj}/situacao-fiscal`, {
        headers: { "X-Internal-Token": process.env.INTEGRA_CONTADOR_INTERNAL_TOKEN ?? "" },
        cache: "no-store",
        signal: AbortSignal.timeout(90_000),
      });
      const body = (await resp.json().catch(() => null)) as { detail?: string; resposta?: { dados?: string } } | null;
      if (!resp.ok) throw new Error(body?.detail ?? `Integra Contador HTTP ${resp.status}`);
      const dados = JSON.parse(String(body?.resposta?.dados ?? "{}")) as { pdf?: string };
      if (!dados.pdf) throw new Error("A Serpro não devolveu o PDF do relatório.");
      const leitura = lerTextoSitfis(await textoDoPdf(dados.pdf));
      await admin
        .from("sitfis_relatorios")
        .upsert(
          { company_id: e.id, competencia: comp, ok: true, erro: null, tentativas, certidao: leitura.certidao, pendencias: leitura.pendencias, obtido_em: new Date().toISOString() },
          { onConflict: "company_id,competencia" },
        );
      ok += 1;
    } catch (err) {
      falhas += 1;
      await admin
        .from("sitfis_relatorios")
        .upsert(
          { company_id: e.id, competencia: comp, ok: false, erro: (err instanceof Error ? err.message : String(err)).slice(0, 500), tentativas, obtido_em: new Date().toISOString() },
          { onConflict: "company_id,competencia" },
        );
    }
  }
  return { competencia: comp, naFila: fila.length, ok, falhas, restantes: Math.max(0, fila.length - ok - falhas) };
}

type Relatorio = { company_id: string; competencia: string; pendencias: SecaoSitfis[]; companies: { codigo_cliente: string | null; trade_name: string | null; legal_name: string } };

export async function achadosSitfis(admin: SupabaseClient): Promise<Achado[]> {
  const comp = competenciaAtual();
  const [a, m] = comp.split("-").map(Number);
  const anterior = `${m === 1 ? a - 1 : a}-${String(m === 1 ? 12 : m - 1).padStart(2, "0")}`;
  const antes2 = `${m <= 2 ? a - 1 : a}-${String(m <= 2 ? m + 10 : m - 2).padStart(2, "0")}`;
  const { data } = await admin
    .from("sitfis_relatorios")
    .select("company_id, competencia, pendencias, companies!inner(codigo_cliente, trade_name, legal_name, ativa)")
    .eq("ok", true)
    .eq("companies.ativa", true)
    .in("competencia", [comp, anterior, antes2]);
  const porEmpresa = new Map<string, Relatorio[]>();
  for (const r of (data ?? []) as unknown as Relatorio[]) {
    const l = porEmpresa.get(r.company_id) ?? [];
    l.push(r);
    porEmpresa.set(r.company_id, l);
  }
  const achados: Achado[] = [];
  for (const [companyId, rels] of porEmpresa) {
    rels.sort((x, y) => y.competencia.localeCompare(x.competencia));
    const [ultimo, penultimo] = rels;
    // Só vale o relatório deste mês ou do anterior (o de 2 meses atrás serve de comparação).
    if (ultimo.competencia !== comp && ultimo.competencia !== anterior) continue;
    const antes = new Set((penultimo?.pendencias ?? []).flatMap((p) => p.itens.map((i) => `${p.categoria}|${chaveItem(i)}`)));
    const e = ultimo.companies;
    const nome = `${e.codigo_cliente ? `#${e.codigo_cliente} ` : ""}${e.trade_name || e.legal_name}`;
    for (const p of ultimo.pendencias.filter((x) => x.cobravel)) {
      const novos = penultimo ? p.itens.filter((i) => !antes.has(`${p.categoria}|${chaveItem(i)}`)) : [];
      const pgfn = p.orgao === "PGFN";
      const omissao = /^Omiss/i.test(p.categoria);
      achados.push({
        chave: `SITFIS:${companyId}:${p.categoria}`,
        categoria: "sitfis",
        gravidade: pgfn && /Inscri/i.test(p.categoria) ? "CRITICA" : "ALTA",
        titulo: `${nome}: ${p.categoria} — ${p.itens.length} item(ns)${novos.length ? `, ${novos.length} novo(s)` : ""}`,
        detalhe: `${omissao ? "Declaração não entregue segundo a Receita." : pgfn ? "Pendência na Procuradoria (PGFN)." : "Pendência na Receita Federal."} Situação Fiscal de ${ultimo.competencia}${penultimo ? ` comparada com ${penultimo.competencia}` : " (primeiro relatório lido — sem comparação)"}.\n${p.itens.map((i) => `${novos.includes(i) ? "🆕 " : "• "}${i}`).join("\n").slice(0, 2500)}`,
        evidencia: { regra: "SITFIS", competencia: ultimo.competencia, orgao: p.orgao, itens: p.itens, novos, empresas: [{ id: companyId, codigo: e.codigo_cliente, nome: e.trade_name || e.legal_name }] },
        companyId,
      });
    }
  }
  return achados;
}

// ---------------------------------------------------------------------------
// Julgamento da central + fontes
// ---------------------------------------------------------------------------

type Linha = { regra: string; chave: string; company_id: string | null; qtd: number; empresas: { id: string; codigo: string | null; nome: string }[]; extra: Record<string, unknown> | null };

const FONTES: Record<string, { gravidade: Gravidade; titulo: (l: Linha) => string; detalhe: (l: Linha) => string }> = {
  F1: { gravidade: "ALTA", titulo: (l) => `DeC da SEFAZ-RJ sem leitura em ${l.qtd} empresa(s)`, detalhe: (l) => `Última leitura falhou. Erros: ${((l.extra?.erros as string[]) ?? []).join(" | ")}` },
  F2: { gravidade: "BAIXA", titulo: (l) => `${l.qtd} empresa(s) com DeC ativo e sem certificado digital no SOMA`, detalhe: () => "O DeC só abre com o certificado da própria empresa; sem ele, as mensagens da SEFAZ-RJ não chegam aqui." },
  F3: { gravidade: "ALTA", titulo: (l) => `${l.qtd} empresa(s) sem procuração para a Caixa Postal do e-CAC (00006)`, detalhe: () => "Sem a procuração, nenhuma intimação dessas empresas chega à central." },
  F4: { gravidade: "MEDIA", titulo: (l) => `Caixa Postal do e-CAC com erro na última leitura de ${l.qtd} empresa(s)`, detalhe: (l) => `Erros: ${((l.extra?.erros as string[]) ?? []).join(" | ")}` },
  F5: { gravidade: "MEDIA", titulo: (l) => `${l.qtd} empresa(s) sem leitura da Caixa Postal há mais de 9 dias`, detalhe: () => "A rotina é semanal (segunda). Empresa fora dela não tem intimação vigiada." },
  F6: { gravidade: "MEDIA", titulo: (l) => `Situação Fiscal de ${l.extra?.competencia} falhou em ${l.qtd} empresa(s)`, detalhe: (l) => `Erros: ${((l.extra?.erros as string[]) ?? []).join(" | ")}` },
};

const fmtData = (d: unknown) => (typeof d === "string" && d ? d.split("-").reverse().join("/") : "—");

function achadoMensagens(l: Linha): Achado {
  const x = l.extra ?? {};
  const t = TIPOS[String(x.tipo)] ?? TIPOS.OUTRA_ACAO;
  const e = l.empresas?.[0];
  const nome = e ? `${e.codigo ? `#${e.codigo} ` : ""}${e.nome}` : "";
  const vencidas = Number(x.vencidas ?? 0);
  const msgs = (x.mensagens as { assunto: string; enviada_em: string; status: string; prazo_em: string | null }[]) ?? [];
  return {
    chave: l.chave,
    categoria: "caixa_postal",
    gravidade: t.prioridade === "BAIXA" ? "BAIXA" : vencidas && t.prioridade === "ALTA" ? "CRITICA" : t.prioridade,
    titulo: `${nome}: ${l.qtd} ${t.nome.toLowerCase()} em aberto${vencidas ? ` — ${vencidas} com prazo estimado vencido` : ""}`,
    detalhe:
      `${x.novas} sem ninguém tratando, ${x.em_tratamento} em tratamento. Mais antiga: ${fmtData(x.mais_antiga)}.` +
      `${x.prazo_mais_proximo ? ` Prazo estimado mais próximo: ${fmtData(x.prazo_mais_proximo)} (ciência tácita 15 dias após o envio + prazo típico).` : ""}\n` +
      msgs
        .slice(0, 12)
        .map((m) => `• ${fmtData(m.enviada_em)} — ${m.assunto}${m.prazo_em ? ` (prazo ~${fmtData(m.prazo_em)})` : ""}${m.status === "em_tratamento" ? " [em tratamento]" : ""}`)
        .join("\n") +
      "\nTrate em /admin/intimacoes — ao resolver lá, este achado some sozinho.",
    evidencia: { regra: "M", ...x, empresas: l.empresas },
    companyId: l.company_id,
  };
}

export async function julgar(admin: SupabaseClient): Promise<Achado[]> {
  const { data, error } = await admin.rpc("rui_julgar");
  if (error) throw new Error(`rui_julgar: ${error.message}`);
  return ((data ?? []) as Linha[]).map((l) => {
    if (l.regra === "M") return achadoMensagens(l);
    const f = FONTES[l.regra];
    return {
      chave: l.chave,
      categoria: "fontes",
      gravidade: f?.gravidade ?? "MEDIA",
      titulo: f ? f.titulo(l) : l.regra,
      detalhe: f ? f.detalhe(l) : "",
      evidencia: { regra: l.regra, ...(l.extra ?? {}), empresas: l.empresas },
      companyId: l.company_id,
    };
  });
}

// ---------------------------------------------------------------------------
// Rodada
// ---------------------------------------------------------------------------

export type ResultadoRui = {
  execucaoId: string;
  status: "OK" | "COM_FALHAS" | "ERRO";
  classificadas: number;
  informativosResolvidos: number;
  sitfis: { competencia: string; naFila: number; ok: number; falhas: number; restantes: number } | null;
  achados: number;
  novos: number;
  resolvidos: number;
  erro?: string;
};

/** `sitfis`: também busca a Situação Fiscal do mês (dias 1–4 pelo cron, ou à mão). */
export async function rodarRui(
  admin: SupabaseClient,
  origem: OrigemExecucao,
  opcoes: { pedidoPor?: string | null; sitfis?: boolean; orcamentoMs?: number } = {},
): Promise<ResultadoRui> {
  const inicio = Date.now();
  const orcamento = opcoes.orcamentoMs ?? 240_000;
  const execucaoId = await iniciarExecucao(admin, AGENTE, origem, opcoes.pedidoPor);
  let custo = 0;
  try {
    const cls = await classificar(admin);
    custo += cls.custo;
    const informativos = await resolverInformativos(admin);
    const sitfis = opcoes.sitfis ? await buscarSitfisDoMes(admin, orcamento * 0.8, inicio) : null;
    const achados = [...(await julgar(admin)), ...(await achadosSitfis(admin))];
    const reg = await registrarAchados(admin, AGENTE, execucaoId, achados, ["caixa_postal", "fontes", "sitfis"]);

    const { count: abertas } = await admin
      .from("caixa_postal_mensagens")
      .select("id", { count: "exact", head: true })
      .in("status", ["nova", "em_tratamento"]);
    const { count: semClasse } = await admin.from("caixa_postal_mensagens").select("id", { count: "exact", head: true });
    const { count: classificadas } = await admin.from("rui_classificacoes").select("mensagem_id", { count: "exact", head: true });
    const status = sitfis?.falhas ? "COM_FALHAS" : "OK";
    await finalizarExecucao(admin, execucaoId, {
      status,
      universo: semClasse ?? 0,
      verificados: classificadas ?? 0,
      pulados: Math.max(0, (semClasse ?? 0) - (classificadas ?? 0)),
      motivoPulo: (semClasse ?? 0) > (classificadas ?? 0) ? "Mensagens ainda sem classificação (IA falhou ou rodada curta)." : null,
      achadosNovos: reg.novos,
      achadosResolvidos: reg.resolvidos,
      custoUsd: custo,
      resumo: { classificadas: cls.classificadas, porIA: cls.porIA, informativosResolvidos: informativos, emAberto: abertas, sitfis, achados: achados.length },
    });
    return { execucaoId, status, classificadas: cls.classificadas, informativosResolvidos: informativos, sitfis, achados: achados.length, novos: reg.novos, resolvidos: reg.resolvidos };
  } catch (e) {
    const erro = e instanceof Error ? e.message : String(e);
    await finalizarExecucao(admin, execucaoId, { status: "ERRO", erro, custoUsd: custo });
    return { execucaoId, status: "ERRO", classificadas: 0, informativosResolvidos: 0, sitfis: null, achados: 0, novos: 0, resolvidos: 0, erro };
  }
}
