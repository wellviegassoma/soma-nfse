import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { hojeBrasilia } from "@/lib/competencia";
import { diaUtil } from "@/lib/feriados";
import { TIPOS } from "@/lib/agentes/rui";

// Achado novo vira tarefa de quem cuida do agente (docs/orquestrador.md,
// "Avisos", etapa 2). Roda de hora em hora no cron agentes-avisos.
//
// - Só ALTA/CRITICA, com empresa, e surgido depois de agentes.distribuir_desde.
// - Rui: a tarefa nasce da MENSAGEM. O achado dele é por empresa × tipo, então
//   uma intimação nova em empresa com estoque não abriria achado novo.
// - SITFIS: só pendência nova em relação ao mês anterior (o 1º relatório da
//   carteira não vira tarefa).
// - O problema sumiu: a tarefa conclui sozinha. "Não se aplica" na tarefa =
//   "Não procede" no achado (menos no Rui, que silenciaria a empresa).
// - Atrasada, ou concluída com o problema ainda lá: volta no resumo do dono.

const SITE = process.env.WHATSAPP_ASSISTENTE_SITE_URL || "https://nfse.somaintegrada.com.br";
const DEPARTAMENTO: Record<string, string> = { sherlock: "Fiscal", rui: "Fiscal", norma: "Legalização" };
export const AGENTES_DISTRIBUIDOS = Object.keys(DEPARTAMENTO);
/** Teto do dia, para uma leva grande não soterrar a pessoa. Crítica não espera. */
const MAX_POR_DIA = 15;
const PRAZO_DIAS_UTEIS: Record<string, number> = { CRITICA: 2, ALTA: 5 };
const ABERTAS = ["A_FAZER", "EM_ANDAMENTO"];

type Db = SupabaseClient;

export type TarefaProposta = {
  agente: string;
  gravidade: "CRITICA" | "ALTA";
  companyId: string;
  titulo: string;
  descricao: string;
  prazoLegal: string | null;
  links: { chave: string; achado_id: string | null; mensagem_id: string | null }[];
};

async function paginar<T>(fn: (de: number, ate: number) => PromiseLike<{ data: unknown; error: { message: string } | null }>): Promise<T[]> {
  const out: T[] = [];
  for (let de = 0; ; de += 1000) {
    const { data, error } = await fn(de, de + 999);
    if (error) throw new Error(error.message);
    const l = (data ?? []) as T[];
    out.push(...l);
    if (l.length < 1000) return out;
  }
}

export function somarDiasUteis(iso: string, n: number): string {
  let d = iso;
  for (let faltam = n; faltam > 0; ) {
    d = new Date(Date.parse(`${d}T12:00:00Z`) + 86_400_000).toISOString().slice(0, 10);
    if (diaUtil(d)) faltam--;
  }
  return d;
}

const dataBr = (iso: string | null | undefined) => (iso ? iso.slice(0, 10).split("-").reverse().join("/") : "—");

type NotaEv = { numero?: string; data?: string; valor?: number; descricao?: string };

/** As notas do achado do Sherlock, uma por linha (pares vêm aninhados). */
function linhasNotas(evidencia: Record<string, unknown> | null): string {
  const notas = ((evidencia?.notas as unknown[]) ?? []).flat() as NotaEv[];
  if (!notas.length) return "";
  const linhas = notas
    .slice(0, 12)
    .map((n) => `• nº ${n.numero ?? "?"}, ${dataBr(n.data)}, R$ ${Number(n.valor ?? 0).toLocaleString("pt-BR", { minimumFractionDigits: 2 })}${n.descricao ? ` — ${n.descricao.replace(/\s+/g, " ").slice(0, 80)}` : ""}`);
  return `\n\nNotas:\n${linhas.join("\n")}${notas.length > 12 ? `\n… e mais ${notas.length - 12}` : ""}`;
}

type Achado = {
  id: string;
  agente: string;
  chave: string;
  categoria: string;
  gravidade: "CRITICA" | "ALTA";
  titulo: string;
  detalhe: string | null;
  evidencia: Record<string, unknown> | null;
  company_id: string;
  primeira_vez: string;
  ultima_vez: string;
};
type Mensagem = {
  mensagem_id: string;
  tipo: string;
  prioridade: "CRITICA" | "ALTA";
  prazo_em: string | null;
  classificado_em: string;
  caixa_postal_mensagens: { company_id: string; assunto: string | null; enviada_em: string | null };
};

/** O que é novo e ainda não virou tarefa. Só lê. */
export async function proporTarefas(db: Db): Promise<TarefaProposta[]> {
  const { data: agentes, error } = await db
    .from("agentes")
    .select("chave, distribuir_desde")
    .in("chave", AGENTES_DISTRIBUIDOS)
    .not("dono_id", "is", null)
    .not("distribuir_desde", "is", null)
    .in("status_carreira", ["ESTAGIO", "EFETIVO"]);
  if (error) throw new Error(error.message);
  const desde = new Map((agentes ?? []).map((a) => [a.chave as string, a.distribuir_desde as string]));
  if (!desde.size) return [];
  const inicio = [...desde.values()].sort()[0];

  const [links, achados, mensagens] = await Promise.all([
    paginar<{ chave: string }>((a, b) => db.from("agente_tarefas").select("chave").order("chave").range(a, b)),
    paginar<Achado>((a, b) =>
      db
        .from("agente_achados")
        .select("id, agente, chave, categoria, gravidade, titulo, detalhe, evidencia, company_id, primeira_vez, ultima_vez, companies!inner(ativa)")
        .eq("status", "ABERTO")
        .eq("companies.ativa", true)
        .in("agente", [...desde.keys()])
        .in("gravidade", ["CRITICA", "ALTA"])
        .gte("ultima_vez", inicio)
        .order("id")
        .range(a, b),
    ),
    desde.has("rui")
      ? paginar<Mensagem>((a, b) =>
          db
            .from("rui_classificacoes")
            .select("mensagem_id, tipo, prioridade, prazo_em, classificado_em, caixa_postal_mensagens!inner(company_id, assunto, enviada_em, status, excluida_em, companies!inner(ativa))")
            .in("prioridade", ["CRITICA", "ALTA"])
            .gt("classificado_em", desde.get("rui")!)
            .eq("caixa_postal_mensagens.status", "nova")
            .is("caixa_postal_mensagens.excluida_em", null)
            .eq("caixa_postal_mensagens.companies.ativa", true)
            .order("mensagem_id")
            .range(a, b),
        )
      : Promise.resolve([]),
  ]);
  const ja = new Set(links.map((l) => l.chave));
  const propostas: TarefaProposta[] = [];

  // Rui: mensagens novas, agrupadas por empresa × tipo.
  const grupos = new Map<string, Mensagem[]>();
  for (const m of mensagens) {
    if (ja.has(`msg:${m.mensagem_id}`)) continue;
    const k = `${m.caixa_postal_mensagens.company_id}:${m.tipo}`;
    grupos.set(k, [...(grupos.get(k) ?? []), m]);
  }
  for (const [k, ms] of grupos) {
    const [companyId, tipo] = k.split(":");
    const nome = TIPOS[tipo]?.nome ?? tipo;
    const achado = achados.find((a) => a.agente === "rui" && a.chave === `M:${k}`);
    propostas.push({
      agente: "rui",
      gravidade: ms.some((m) => m.prioridade === "CRITICA") ? "CRITICA" : "ALTA",
      companyId,
      titulo: `Rui: ${nome}${ms.length > 1 ? ` (${ms.length} mensagens)` : ""}`,
      descricao:
        ms
          .slice(0, 12)
          .map((m) => `• ${dataBr(m.caixa_postal_mensagens.enviada_em)} — ${m.caixa_postal_mensagens.assunto ?? "sem assunto"}${m.prazo_em ? ` (prazo estimado ${dataBr(m.prazo_em)})` : ""}`)
          .join("\n") +
        `\n\nTrate em ${SITE}/admin/intimacoes. Ao resolver a mensagem lá, esta tarefa conclui sozinha.\nAbrir o conteúdo no e-CAC dá ciência e começa a contar o prazo.`,
      prazoLegal: ms.map((m) => m.prazo_em).filter((p): p is string => Boolean(p)).sort()[0] ?? null,
      links: ms.map((m) => ({ chave: `msg:${m.mensagem_id}`, achado_id: achado?.id ?? null, mensagem_id: m.mensagem_id })),
    });
  }

  for (const a of achados) {
    if (!a.company_id) continue;
    const corte = desde.get(a.agente)!;
    let chave: string;
    if (a.agente === "rui") {
      // Mensagens já saíram acima; daqui, só pendência nova da Situação Fiscal.
      const novos = (a.evidencia?.novos as unknown[]) ?? [];
      if (a.categoria !== "sitfis" || !novos.length || a.ultima_vez <= corte) continue;
      chave = `sitfis:${a.id}:${a.evidencia?.competencia ?? ""}`;
    } else {
      if (a.primeira_vez <= corte) continue;
      chave = `achado:${a.id}`;
    }
    if (ja.has(chave)) continue;
    const nome = AGENTE_NOME[a.agente] ?? a.agente;
    // Norma e SITFIS começam o título com "#254 NOME: "; a tarefa já mostra a empresa.
    const titulo = a.titulo.replace(/^#\S+ .*?: /, "");
    propostas.push({
      agente: a.agente,
      gravidade: a.gravidade,
      companyId: a.company_id,
      titulo: `${nome}: ${titulo.charAt(0).toUpperCase()}${titulo.slice(1)}`,
      descricao: `${a.detalhe ?? ""}${a.agente === "sherlock" ? linhasNotas(a.evidencia) : ""}\n\nDetalhes: ${SITE}/admin/agentes/${a.agente}\nQuando o problema sumir, esta tarefa conclui sozinha. Se não for problema, marque "Não se aplica".`.trim(),
      prazoLegal: null,
      links: [{ chave, achado_id: a.id, mensagem_id: null }],
    });
  }
  return propostas.sort((x, y) => (x.gravidade === y.gravidade ? 0 : x.gravidade === "CRITICA" ? -1 : 1));
}

const AGENTE_NOME: Record<string, string> = { sherlock: "Sherlock", rui: "Rui", norma: "Norma" };

/** Meta em dias úteis; o prazo legal (Rui) só vale se ainda estiver à frente. */
export function prazos(p: Pick<TarefaProposta, "gravidade" | "prazoLegal">, hoje: string): { prazo_meta: string; prazo_legal: string } {
  const meta = somarDiasUteis(hoje, PRAZO_DIAS_UTEIS[p.gravidade]);
  if (!p.prazoLegal || p.prazoLegal <= hoje) return { prazo_meta: meta, prazo_legal: meta };
  return { prazo_meta: p.prazoLegal < meta ? p.prazoLegal : meta, prazo_legal: p.prazoLegal };
}

async function criar(db: Db): Promise<{ criadas: number; adiadas: number }> {
  const propostas = await proporTarefas(db);
  if (!propostas.length) return { criadas: 0, adiadas: 0 };
  const hoje = hojeBrasilia();
  const [{ data: agentes }, { data: deps }, { data: deHoje }] = await Promise.all([
    db.from("agentes").select("chave, dono_id").in("chave", AGENTES_DISTRIBUIDOS),
    db.from("atendimento_departamentos").select("id, nome").in("nome", [...new Set(Object.values(DEPARTAMENTO))]),
    db.from("agente_tarefas").select("tarefa_id").gte("criado_em", `${hoje}T03:00:00Z`).limit(1000),
  ]);
  const dono = new Map((agentes ?? []).map((a) => [a.chave as string, a.dono_id as string | null]));
  const dep = new Map((deps ?? []).map((d) => [d.nome as string, d.id as string]));
  let feitasHoje = new Set((deHoje ?? []).map((l) => l.tarefa_id as string)).size;
  let criadas = 0;
  let adiadas = 0;
  for (const p of propostas) {
    if (feitasHoje >= MAX_POR_DIA && p.gravidade !== "CRITICA") {
      adiadas++;
      continue;
    }
    const departamento = dep.get(DEPARTAMENTO[p.agente]);
    if (!departamento) throw new Error(`Departamento "${DEPARTAMENTO[p.agente]}" não existe.`);
    const pz = prazos(p, hoje);
    const { data: t, error } = await db
      .from("tarefas")
      .insert({
        modelo_id: null,
        titulo: p.titulo.slice(0, 200),
        descricao: p.descricao.slice(0, 5000),
        company_id: p.companyId,
        competencia: pz.prazo_meta.slice(0, 7),
        departamento_id: departamento,
        responsavel_id: dono.get(p.agente) ?? null,
        ...pz,
      })
      .select("id")
      .single();
    if (error) throw new Error(`tarefas: ${error.message}`);
    const { error: eLink } = await db.from("agente_tarefas").insert(p.links.map((l) => ({ ...l, agente: p.agente, tarefa_id: t.id })));
    if (eLink) {
      // Sem o vínculo ela seria criada de novo a cada hora.
      await db.from("tarefas").delete().eq("id", t.id);
      throw new Error(`agente_tarefas: ${eLink.message}`);
    }
    await db.from("tarefa_eventos").insert({ tarefa_id: t.id, tipo: "CRIADA", comentario: AGENTE_NOME[p.agente] });
    feitasHoje++;
    criadas++;
  }
  return { criadas, adiadas };
}

export type VinculoTarefa = {
  chave: string;
  agente: string;
  tarefa_id: string;
  achado_id: string | null;
  mensagem_id: string | null;
  silenciado_em: string | null;
  tarefas: {
    status: string;
    titulo: string;
    prazo_meta: string | null;
    responsavel_id: string | null;
    concluida_em: string | null;
    concluida_por: string | null;
    companies: { codigo_cliente: string | null; trade_name: string | null; legal_name: string } | null;
  };
  agente_achados: { status: string } | null;
  caixa_postal_mensagens: { status: string } | null;
};

/** Tarefas dos agentes com a situação do problema de origem. */
export async function lerVinculos(db: Db): Promise<Map<string, VinculoTarefa[]>> {
  const linhas = await paginar<VinculoTarefa>((a, b) =>
    db
      .from("agente_tarefas")
      .select(
        "chave, agente, tarefa_id, achado_id, mensagem_id, silenciado_em, tarefas!inner(status, titulo, prazo_meta, responsavel_id, concluida_em, concluida_por, companies(codigo_cliente, trade_name, legal_name)), agente_achados(status), caixa_postal_mensagens(status)",
      )
      .order("chave")
      .range(a, b),
  );
  const m = new Map<string, VinculoTarefa[]>();
  for (const l of linhas) m.set(l.tarefa_id, [...(m.get(l.tarefa_id) ?? []), l]);
  return m;
}

/** O problema de origem ainda existe? Origem apagada conta como resolvida. */
export function problemaAberto(v: Pick<VinculoTarefa, "mensagem_id" | "agente_achados" | "caixa_postal_mensagens">): boolean {
  if (v.mensagem_id) return Boolean(v.caixa_postal_mensagens) && v.caixa_postal_mensagens!.status !== "resolvida";
  return v.agente_achados?.status === "ABERTO";
}

/** Fecha a tarefa cujo problema sumiu e leva o "Não se aplica" da pessoa para o achado. */
async function sincronizar(db: Db): Promise<{ concluidas: number; silenciados: number }> {
  let concluidas = 0;
  let silenciados = 0;
  const agora = new Date().toISOString();
  for (const [id, vs] of await lerVinculos(db)) {
    const t = vs[0].tarefas;
    if (ABERTAS.includes(t.status) && vs.every((v) => !problemaAberto(v))) {
      const nome = AGENTE_NOME[vs[0].agente] ?? vs[0].agente;
      const { data, error } = await db
        .from("tarefas")
        .update({ status: "CONCLUIDA", concluida_em: agora, concluida_por: null, concluida_por_fonte: `${nome}: o problema sumiu` })
        .eq("id", id)
        .in("status", ABERTAS)
        .select("id");
      if (error) throw new Error(`tarefas: ${error.message}`);
      if (!data?.length) continue;
      await db.from("tarefa_eventos").insert({ tarefa_id: id, tipo: "AUTOMATICO", de: t.status, para: "CONCLUIDA", comentario: `${nome}: o problema sumiu` });
      concluidas++;
    } else if (t.status === "NAO_SE_APLICA" && vs[0].agente !== "rui" && !vs[0].silenciado_em) {
      const ids = vs.filter(problemaAberto).map((v) => v.achado_id).filter((x): x is string => Boolean(x));
      if (!ids.length) continue;
      const { error } = await db
        .from("agente_achados")
        .update({
          status: "SILENCIADO",
          resolvido_por: "PESSOA",
          resolvido_em: agora,
          feedback: "NAO_PROCEDE",
          feedback_por: t.responsavel_id,
          feedback_em: agora,
          feedback_nota: 'Tarefa marcada como "Não se aplica".',
        })
        .in("id", ids)
        .eq("status", "ABERTO");
      if (error) throw new Error(`agente_achados: ${error.message}`);
      await db.from("agente_tarefas").update({ silenciado_em: agora }).eq("tarefa_id", id);
      silenciados += ids.length;
    }
  }
  return { concluidas, silenciados };
}

export async function distribuirAchados(db: Db) {
  const s = await sincronizar(db);
  return { ...s, ...(await criar(db)) };
}

// --------------------------------------------------------- para o resumo das 8h

export type SituacaoEquipe = { linhas: string[]; achadosComTarefa: Set<string> };

const DIAS_CONFERIR = 3;

/** O que está com a equipe e o que voltou: atrasada, ou concluída com o problema ainda lá. */
export async function situacaoEquipe(db: Db): Promise<SituacaoEquipe> {
  const hoje = hojeBrasilia();
  const vinculos = await lerVinculos(db);
  const achadosComTarefa = new Set<string>();
  const porPessoa = new Map<string, number>();
  const voltaram: string[] = [];
  const limite = Date.now() - DIAS_CONFERIR * 86_400_000;
  for (const vs of vinculos.values()) {
    const t = vs[0].tarefas;
    const empresa = t.companies ? `${t.companies.codigo_cliente ? `#${t.companies.codigo_cliente} ` : ""}${t.companies.trade_name || t.companies.legal_name}` : "";
    const rotulo = `${t.titulo}${empresa ? ` — ${empresa}` : ""}`.replace(/[*_~`]/g, "").replace(/\s+/g, " ").slice(0, 140);
    const aberta = ABERTAS.includes(t.status);
    for (const v of vs) if (v.achado_id && (aberta || problemaAberto(v))) achadosComTarefa.add(v.achado_id);
    if (aberta) {
      porPessoa.set(t.responsavel_id ?? "", (porPessoa.get(t.responsavel_id ?? "") ?? 0) + 1);
      if (t.prazo_meta && t.prazo_meta < hoje) voltaram.push(`• ${rotulo} _(atrasada desde ${dataBr(t.prazo_meta).slice(0, 5)})_`);
    } else if (t.status === "CONCLUIDA" && t.concluida_por && t.concluida_em && Date.parse(t.concluida_em) < limite && vs.some(problemaAberto)) {
      voltaram.push(`• ${rotulo} _(concluída, mas o problema continua)_`);
    }
  }
  const linhas: string[] = [];
  if (porPessoa.size) {
    const { data: perfis } = await db.from("profiles").select("id, full_name").in("id", [...porPessoa.keys()].filter(Boolean));
    const nomes = new Map((perfis ?? []).map((p) => [p.id as string, ((p.full_name as string | null) ?? "").split(" ")[0]]));
    linhas.push(`👥 *Com a equipe:* ${[...porPessoa].map(([id, n]) => `${nomes.get(id) || "sem responsável"} ${n}`).join(", ")} tarefa(s) dos agentes.`);
  }
  if (voltaram.length) linhas.push(`*Precisam de cobrança (${voltaram.length}):*`, ...voltaram.slice(0, 5), ...(voltaram.length > 5 ? [`… e mais ${voltaram.length - 5} em ${SITE}/admin/tarefas`] : []));
  return { linhas, achadosComTarefa };
}

/** Bloco do resumo de quem recebe as tarefas (não do dono). Vazio = null. */
export async function blocoMinhasTarefas(db: Db, profileId: string): Promise<string | null> {
  const hoje = hojeBrasilia();
  const minhas = [...(await lerVinculos(db)).values()].map((vs) => vs[0].tarefas).filter((t) => t.responsavel_id === profileId && ABERTAS.includes(t.status));
  if (!minhas.length) return null;
  minhas.sort((a, b) => (a.prazo_meta ?? "9").localeCompare(b.prazo_meta ?? "9"));
  const atrasadas = minhas.filter((t) => t.prazo_meta && t.prazo_meta < hoje).length;
  return [
    `🔎 *Tarefas dos agentes com você:* ${minhas.length}${atrasadas ? `, ${atrasadas} atrasada(s)` : ""}`,
    ...minhas.slice(0, 5).map((t) => `• ${t.titulo.replace(/[*_~`]/g, "").slice(0, 90)} — ${(t.companies?.trade_name || t.companies?.legal_name || "").slice(0, 32)} _(até ${dataBr(t.prazo_meta).slice(0, 5)})_`),
    `${SITE}/admin/tarefas`,
  ].join("\n");
}
