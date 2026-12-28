import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { situacaoEquipe } from "@/lib/agentes/distribuir";
import { blocoDrucker } from "@/lib/agentes/drucker";
import { TIPOS } from "@/lib/agentes/rui";
import { emailConfigurado, enviarEmail } from "@/lib/email";
import { enviarModelo, enviarTexto } from "@/lib/whatsapp-assistente/meta";
import { MODELO_ALERTA, MODELO_RESUMO } from "@/lib/whatsapp-assistente/modelos";

// Os agentes avisam (docs/orquestrador.md, "Avisos", 21/12/2026).
//
// - RESUMO: entra na mensagem das 8h do Alfred (cron alfred-resumo). Diz o que
//   mudou desde o último e traz até 3 achados para decidir; quando há poucos
//   novos, completa com o estoque, sem repetir o mesmo por 7 dias.
// - URGENTE: na hora (cron agentes-avisos, 8h50–20h50), só o que não espera:
//   intimação fiscal, CNPJ fora de ATIVA, emissão/fila parada, ação travada,
//   falha de segurança. Uma vez por problema.
//
// Só para o dono: os achados têm segurança do sistema e dados de clientes.

const SITE = process.env.WHATSAPP_ASSISTENTE_SITE_URL || "https://nfse.somaintegrada.com.br";
const MAX_DECISOES = 3;
const NAO_REPETIR_DIAS = 7;
/** A Meta só entrega texto livre até 24 h depois da última mensagem da pessoa (folga de 30 min). */
const JANELA_MS = 23.5 * 3600_000;
const CONTEXTO_MS = 48 * 3600_000;
const TIPOS_URGENTES_RUI = ["INTIMACAO_FISCAL", "CNPJ_SITUACAO"];

export type ItemAviso = { n: number; chave: string; achado_id: string | null; titulo: string };
export type DestinoAviso = { telefone: string; email: string; profileId: string };

/** Uma linha, sem marcação do WhatsApp e sem colchetes (que delimitam a nota interna). */
function limpar(t: string, max = 150): string {
  const s = t.replace(/[*_~`]/g, "").replace(/\[/g, "(").replace(/\]/g, ")").replace(/\s+/g, " ").trim();
  return s.length <= max ? s : `${s.slice(0, max - 1).trimEnd()}…`;
}

const dataBr = (iso: string | null | undefined) => (iso ? iso.slice(0, 10).split("-").reverse().join("/") : null);

// ---------------------------------------------------------------- resumo das 8h

export type AchadoResumo = {
  id: string;
  agente: string;
  chave: string;
  gravidade: string;
  titulo: string;
  primeira_vez: string;
  feedback: string | null;
  tipo: string | null;
  /** Prazo estimado (achados do Rui). */
  prazo: string | null;
  company_id: string | null;
};

/**
 * Escolhe até 3: novos antes do estoque, mais grave antes, prazo mais recente
 * antes (intimação de anos atrás é a que menos muda hoje) e um por agente
 * antes de repetir agente.
 */
export function escolherDecisoes(abertos: AchadoResumo[], desde: string, jaMostrados: Set<string>): AchadoResumo[] {
  const novo = (a: AchadoResumo) => a.primeira_vez > desde;
  const peso = (a: AchadoResumo) =>
    (novo(a) ? 0 : 100) + (TIPOS_URGENTES_RUI.includes(a.tipo ?? "") ? 0 : 10) + (a.gravidade === "CRITICA" ? 0 : 1);
  const fila = abertos
    .filter((a) => (a.gravidade === "CRITICA" || a.gravidade === "ALTA") && !a.feedback && !jaMostrados.has(a.id))
    .sort((a, b) => peso(a) - peso(b) || (b.prazo ?? "").localeCompare(a.prazo ?? "") || a.primeira_vez.localeCompare(b.primeira_vez) || a.id.localeCompare(b.id));
  const escolhidos: AchadoResumo[] = [];
  const agentes = new Set<string>();
  for (const a of fila) {
    if (escolhidos.length >= MAX_DECISOES) break;
    if (agentes.has(a.agente)) continue;
    agentes.add(a.agente);
    escolhidos.push(a);
  }
  for (const a of fila) {
    if (escolhidos.length >= MAX_DECISOES) break;
    if (!escolhidos.includes(a)) escolhidos.push(a);
  }
  return escolhidos;
}

export async function blocoAgentes(db: SupabaseClient, profileId: string): Promise<{ texto: string; itens: ItemAviso[]; curto: string }> {
  const agora = Date.now();
  const [{ data: resumos }, { data: equipe }, { data: base }] = await Promise.all([
    db
      .from("agente_avisos")
      .select("itens, criado_em")
      .eq("tipo", "RESUMO")
      .eq("destinatario_id", profileId)
      .order("criado_em", { ascending: false })
      .limit(20),
    db.from("agentes").select("chave, nome"),
    db.from("agente_avisos").select("criado_em").eq("tipo", "BASE").limit(1),
  ]);
  // No primeiro resumo, conta desde que os avisos foram ligados: o que veio
  // antes é estoque.
  const desde = (resumos?.[0]?.criado_em as string | undefined) ?? (base?.[0]?.criado_em as string | undefined) ?? new Date(agora - 24 * 3600_000).toISOString();
  const corte = new Date(agora - NAO_REPETIR_DIAS * 86_400_000).toISOString();
  const jaMostrados = new Set(
    (resumos ?? [])
      .filter((r) => (r.criado_em as string) > corte)
      .flatMap((r) => ((r.itens as ItemAviso[]) ?? []).map((i) => i.achado_id ?? "")),
  );
  const nomes = new Map((equipe ?? []).map((a) => [a.chave as string, a.nome as string]));

  const abertos: AchadoResumo[] = [];
  for (let de = 0; ; de += 1000) {
    const { data, error } = await db
      .from("agente_achados")
      .select("id, agente, chave, gravidade, titulo, primeira_vez, feedback, company_id, tipo:evidencia->>tipo, prazo:evidencia->>prazo_mais_proximo")
      .eq("status", "ABERTO")
      .order("id")
      .range(de, de + 999);
    if (error) throw new Error(`agente_achados: ${error.message}`);
    abertos.push(...((data ?? []) as unknown as AchadoResumo[]));
    if (!data || data.length < 1000) break;
  }
  const { count: sumiram } = await db
    .from("agente_achados")
    .select("id", { count: "exact", head: true })
    .eq("status", "RESOLVIDO")
    .eq("resolvido_por", "AGENTE")
    .gt("resolvido_em", desde);

  const novos = abertos.filter((a) => a.primeira_vez > desde);
  const porAgente = new Map<string, number>();
  for (const a of novos) porAgente.set(a.agente, (porAgente.get(a.agente) ?? 0) + 1);
  const quem = [...porAgente].sort((a, b) => b[1] - a[1]).map(([k, n]) => `${nomes.get(k) ?? k} ${n}`).join(", ");
  const graves = abertos.filter((a) => a.gravidade === "CRITICA" || a.gravidade === "ALTA").length;

  // O que já é tarefa de alguém não volta para o dono decidir; volta só se
  // atrasar ou se a tarefa fechar e o problema continuar.
  const equipeNoCaso = await situacaoEquipe(db);
  const pool = abertos.filter((a) => !equipeNoCaso.achadosComTarefa.has(a.id) && !a.chave.endsWith(":/api/cron/alfred-resumo")); // se este resumo saiu, a rotina dele está viva
  const decisoes = escolherDecisoes(pool, desde, jaMostrados);
  // O título de alguns agentes (Sherlock) não traz a empresa.
  const ids = decisoes.map((a) => a.company_id).filter((x): x is string => Boolean(x));
  const { data: empresas } = ids.length ? await db.from("companies").select("id, codigo_cliente, trade_name, legal_name").in("id", ids) : { data: [] };
  const itens = decisoes.map((a, i) => {
    const e = (empresas ?? []).find((x) => x.id === a.company_id);
    const nome = e ? ((e.trade_name || e.legal_name) as string) : "";
    const titulo = nome && !a.titulo.includes(nome) ? `${e!.codigo_cliente ? `#${e!.codigo_cliente} ` : ""}${nome}: ${a.titulo}` : a.titulo;
    return { n: i + 1, chave: `achado:${a.id}`, achado_id: a.id, titulo: limpar(titulo, 170) };
  });

  const linhas = [
    `🔎 *Seus agentes, desde o último resumo:* ${novos.length ? `${novos.length} novo(s) (${quem})` : "nada novo"}${sumiram ? `, ${sumiram} resolvido(s) sozinho(s)` : ""}.`,
    "",
  ];
  if (itens.length) {
    linhas.push("*Para o senhor decidir:*");
    decisoes.forEach((a, i) => linhas.push(`*${i + 1}.* ${nomes.get(a.agente) ?? a.agente}: ${itens[i].titulo}${a.primeira_vez > desde ? " 🆕" : ""}`));
    linhas.push("", "Responda por aqui, por exemplo: “1 procede”, “2 já sabia” ou “me explica o 3”.");
  } else linhas.push("Nada alto ou crítico para decidir hoje.");
  if (equipeNoCaso.linhas.length) linhas.push("", ...equipeNoCaso.linhas, "");
  // O parecer do Drucker é texto, não achado: entra à parte quando há um novo.
  const parecer = await blocoDrucker(db, desde).catch(() => "");
  if (parecer) linhas.push("", parecer, "");
  linhas.push(`Em aberto: ${abertos.length}, sendo ${graves} altos ou críticos. ${SITE}/admin/agentes`);

  const curto = `${novos.length} achado(s) novo(s) dos agentes e ${itens.length} para decidir`;
  return { texto: linhas.join("\n").replace(/\n{3,}/g, "\n\n"), itens, curto };
}

// ---------------------------------------------------------------- alerta na hora

async function chavesAvisadas(db: SupabaseClient): Promise<Set<string>> {
  const chaves = new Set<string>();
  for (let de = 0; ; de += 1000) {
    const { data, error } = await db.from("agente_avisos").select("itens").in("tipo", ["URGENTE", "BASE"]).order("id").range(de, de + 999);
    if (error) throw new Error(`agente_avisos: ${error.message}`);
    for (const a of data ?? []) for (const i of (a.itens as ItemAviso[]) ?? []) chaves.add(i.chave);
    if (!data || data.length < 1000) break;
  }
  return chaves;
}

function urgenteHeimdall(a: { chave: string; categoria: string; gravidade: string }): boolean {
  if (a.gravidade === "CRITICA") return true;
  if (a.gravidade !== "ALTA") return false;
  return a.categoria === "seguranca" || a.categoria === "acoes" || a.categoria === "fila" || a.chave === "emissao:pico";
}

/** O que é urgente e ainda não foi avisado. */
export async function urgentesPendentes(db: SupabaseClient): Promise<Omit<ItemAviso, "n">[]> {
  // As intimações vêm da mensagem, não do achado: o achado do Rui é por
  // empresa × tipo, então a 2ª intimação da mesma empresa não abriria outro.
  const [ja, { data: msgs, error: e1 }, { data: sis, error: e2 }] = await Promise.all([
    chavesAvisadas(db),
    db
      .from("rui_classificacoes")
      .select("mensagem_id, tipo, prazo_em, caixa_postal_mensagens!inner(assunto, status, excluida_em, companies!inner(codigo_cliente, trade_name, legal_name, ativa))")
      .in("tipo", TIPOS_URGENTES_RUI)
      .eq("caixa_postal_mensagens.status", "nova")
      .is("caixa_postal_mensagens.excluida_em", null)
      .eq("caixa_postal_mensagens.companies.ativa", true)
      .order("mensagem_id")
      .limit(1000),
    db.from("agente_achados").select("id, chave, categoria, gravidade, titulo").eq("agente", "heimdall").eq("status", "ABERTO").limit(1000),
  ]);
  if (e1 || e2) throw new Error(`urgentes: ${(e1 ?? e2)!.message}`);

  type Msg = {
    mensagem_id: string;
    tipo: string;
    prazo_em: string | null;
    caixa_postal_mensagens: { assunto: string | null; companies: { codigo_cliente: string | null; trade_name: string | null; legal_name: string } };
  };
  const doRui = ((msgs ?? []) as unknown as Msg[]).map((m) => {
    const c = m.caixa_postal_mensagens.companies;
    const prazo = dataBr(m.prazo_em);
    return {
      chave: `msg:${m.mensagem_id}`,
      achado_id: null,
      titulo: limpar(
        `Rui: ${c.codigo_cliente ? `#${c.codigo_cliente} ` : ""}${c.trade_name || c.legal_name} — ${TIPOS[m.tipo]?.nome ?? m.tipo}: ${m.caixa_postal_mensagens.assunto ?? "sem assunto"}${prazo ? ` (prazo estimado ${prazo})` : ""}`,
        260,
      ),
    };
  });
  const doHeimdall = (sis ?? [])
    .filter((a) => urgenteHeimdall(a as { chave: string; categoria: string; gravidade: string }))
    .map((a) => ({ chave: `achado:${a.id}`, achado_id: a.id as string, titulo: limpar(`Heimdall: ${a.titulo}`, 260) }));
  return [...doRui, ...doHeimdall].filter((i) => !ja.has(i.chave));
}

export function textoUrgente(pendentes: Omit<ItemAviso, "n">[]): { texto: string; itens: ItemAviso[]; curto: string } {
  // Todos entram em `itens` (foram avisados); o texto lista os 5 primeiros.
  const itens = pendentes.map((p, i) => ({ ...p, n: i + 1 }));
  const linhas = [`🚨 *Alerta dos agentes*`, "", ...itens.slice(0, 5).map((i) => `*${i.n}.* ${i.titulo}`)];
  if (itens.length > 5) linhas.push(`… e mais ${itens.length - 5}.`);
  const temMsg = itens.some((i) => i.chave.startsWith("msg:"));
  const temSis = itens.some((i) => i.chave.startsWith("achado:"));
  linhas.push("");
  if (temMsg) linhas.push(`Intimações: ${SITE}/admin/intimacoes`);
  if (temSis) linhas.push(`Sistema: ${SITE}/admin/agentes/heimdall`);
  return { texto: linhas.join("\n"), itens, curto: itens.length === 1 ? limpar(itens[0].titulo, 200) : `${itens.length} alertas novos` };
}

// ------------------------------------------------------------------------ envio

/** A pessoa escreveu para o Alfred nas últimas 24 h? Fora disso a Meta aceita o envio e descarta depois. */
export async function janelaAberta(db: SupabaseClient, profileId: string): Promise<boolean> {
  const { data } = await db
    .from("chat_ia_mensagens")
    .select("created_at, chat_ia_conversas!inner(user_id)")
    .eq("chat_ia_conversas.user_id", profileId)
    .eq("role", "user")
    .eq("tool_calls->>canal", "whatsapp")
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  return data ? Date.now() - Date.parse(data.created_at as string) < JANELA_MS : false;
}

export type EntregaAviso = { canal: "WHATSAPP" | "MODELO" | "EMAIL" | "NENHUM"; erro?: string };

/**
 * Manda e registra. Janela aberta: o texto. Fechada: o modelo aprovado pela
 * Meta, e o texto vai quando a pessoa tocar em "Ver". Por último, e-mail.
 * Se nada sair, não registra — a próxima rodada tenta de novo.
 */
export async function enviarAviso(
  db: SupabaseClient,
  dest: DestinoAviso,
  a: { tipo: "RESUMO" | "URGENTE"; texto: string; itens: ItemAviso[]; saudacao: string; curto: string; html: string; assunto: string },
): Promise<EntregaAviso> {
  const erros: string[] = [];
  const anotar = (e: unknown) => erros.push((e instanceof Error ? e.message : String(e)).slice(0, 200));
  let canal: EntregaAviso["canal"] = "NENHUM";

  if (await janelaAberta(db, dest.profileId)) {
    try {
      await enviarTexto(dest.telefone, a.texto);
      canal = "WHATSAPP";
    } catch (e) {
      anotar(e);
    }
  } else erros.push("fora da janela de 24 h");
  if (canal === "NENHUM") {
    try {
      if (a.tipo === "RESUMO") await enviarModelo(dest.telefone, MODELO_RESUMO, [a.saudacao, a.curto]);
      else await enviarModelo(dest.telefone, MODELO_ALERTA, [a.curto]);
      canal = "MODELO";
    } catch (e) {
      anotar(e);
    }
  }
  if (canal === "NENHUM" && emailConfigurado()) {
    try {
      await enviarEmail({ para: dest.email, assunto: a.assunto, texto: a.texto, html: a.html });
      canal = "EMAIL";
    } catch (e) {
      anotar(e);
    }
  }
  if (canal !== "NENHUM") {
    const { error } = await db
      .from("agente_avisos")
      .insert({ tipo: a.tipo, destinatario_id: dest.profileId, texto: a.texto, itens: a.itens, canal, entregue: canal !== "MODELO" });
    if (error) erros.push(`registro: ${error.message}`);
  }
  return { canal, ...(erros.length ? { erro: erros.join(" | ") } : {}) };
}

// -------------------------------------------------------------------- na conversa

export function ehVerAviso(texto: string): boolean {
  return /^ver( o| os)? (resumo|alerta|aviso)s?[.!\s]*$/i.test(texto.trim());
}

/** Avisos que saíram pelo modelo e ainda esperam o toque em "Ver". */
export async function avisosPorEntregar(db: SupabaseClient, profileId: string): Promise<{ id: string; texto: string }[]> {
  const { data } = await db
    .from("agente_avisos")
    .select("id, texto")
    .eq("destinatario_id", profileId)
    .eq("canal", "MODELO")
    .eq("entregue", false)
    .gt("criado_em", new Date(Date.now() - CONTEXTO_MS).toISOString())
    .order("criado_em")
    .limit(5);
  return (data ?? []) as { id: string; texto: string }[];
}

export async function marcarEntregue(db: SupabaseClient, id: string) {
  await db.from("agente_avisos").update({ entregue: true }).eq("id", id);
}

/**
 * Nota que vai junto com a mensagem da pessoa, para "1 procede" virar o achado
 * certo. Os avisos não entram no histórico da conversa: ali a última mensagem
 * do Alfred é o que "emitir" e "confirmar" aprovam.
 */
export async function contextoAvisos(db: SupabaseClient, profileId: string): Promise<string> {
  const { data } = await db
    .from("agente_avisos")
    .select("tipo, itens, criado_em")
    .eq("destinatario_id", profileId)
    .in("tipo", ["RESUMO", "URGENTE"])
    .gt("criado_em", new Date(Date.now() - CONTEXTO_MS).toISOString())
    .order("criado_em", { ascending: false })
    .limit(3);
  const avisos = (data ?? []).filter((a) => ((a.itens as ItemAviso[]) ?? []).length);
  if (!avisos.length) return "";
  const partes = avisos.map((a, i) => {
    const itens = (a.itens as ItemAviso[]).slice(0, 5).map((x) => `${x.n}) ${x.titulo} {${x.achado_id ? `id ${x.achado_id}` : "sem achado: tratar em /admin/intimacoes"}}`);
    const quando = new Date(a.criado_em as string).toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo", dateStyle: "short", timeStyle: "short" });
    return `${i === 0 ? "MAIS RECENTE — " : ""}${a.tipo === "RESUMO" ? "resumo das 8h" : "alerta"} de ${quando}: ${itens.join("; ")}`;
  });
  return `[nota interna: avisos que você (Alfred) já mandou a esta pessoa. ${partes.join(" || ")}. Se ela responder por número ("1 procede", "2 já sabia", "3 resolvido"), vale o mais recente: use achados_avaliar ou achados_resolver com o id, sem pedir confirmação. Achado do Rui é por empresa e tipo de mensagem: nunca use NAO_PROCEDE nele, porque silenciaria as próximas intimações da empresa; explique e ofereça JA_SABIA. Ao marcar resolvido, lembre que ele volta se o problema continuar. Se a mensagem não for sobre os avisos, ignore esta nota e não a mencione.]\n\n`;
}
