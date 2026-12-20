import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import vercelConfig from "../../../vercel.json";
import { ultimaExecucaoPrevista } from "@/lib/agentes/agenda-cron";
import {
  finalizarExecucao,
  iniciarExecucao,
  registrarAchados,
  type Achado,
  type OrigemExecucao,
} from "@/lib/agentes/registro";

// Heimdall — saúde do sistema e segurança (docs/orquestrador.md).
// F0: só regras (SQL), sem IA, custo zero. Cada checagem é uma "categoria";
// se ela falhar (tabela não existe, timeout), entra como pulada e os achados
// dela não são dados como resolvidos.

const MIN = 60_000;
const TOLERANCIA_CRON_MS = 10 * MIN; // cron da Vercel pode atrasar alguns minutos
const FOLGA_ANTES_MS = 2 * MIN;
const TRAVADO_APOS_MS = 15 * MIN; // maior maxDuration dos crons é 300 s

type CronConfig = { path: string; schedule: string };
const CRONS: CronConfig[] = (vercelConfig as { crons?: CronConfig[] }).crons ?? [];

export type SituacaoCron = "OK" | "SEM_SINAL" | "FALHOU" | "TRAVOU" | "AGUARDANDO" | "RODANDO";

export type EstadoCron = {
  rota: string;
  agenda: string;
  prevista: string | null;
  situacao: SituacaoCron;
  ultimo: {
    iniciado_em: string;
    finalizado_em: string | null;
    ok: boolean | null;
    http_status: number | null;
    duracao_ms: number | null;
    erro: string | null;
  } | null;
};

type Batimento = NonNullable<EstadoCron["ultimo"]>;

/** Situação de cada cron do vercel.json pelos batimentos (usado pelo Heimdall e pelo painel). */
export async function estadoDosCrons(admin: SupabaseClient, agora = new Date()): Promise<EstadoCron[]> {
  const { data: primeiro, error } = await admin
    .from("cron_batimentos")
    .select("iniciado_em")
    .order("iniciado_em", { ascending: true })
    .limit(1)
    .maybeSingle();
  if (error) throw new Error(`cron_batimentos: ${error.message}`);
  // Antes do primeiro batimento gravado não dá para cobrar ninguém.
  const desde = primeiro ? new Date(primeiro.iniciado_em as string).getTime() : Infinity;

  return Promise.all(
    CRONS.map(async (c): Promise<EstadoCron> => {
      const { data } = await admin
        .from("cron_batimentos")
        .select("iniciado_em, finalizado_em, ok, http_status, duracao_ms, erro")
        .eq("rota", c.path)
        .order("iniciado_em", { ascending: false })
        .limit(3);
      const ultimos = (data ?? []) as Batimento[];
      const prevista = ultimaExecucaoPrevista(c.schedule, new Date(agora.getTime() - TOLERANCIA_CRON_MS));
      const ultimo = ultimos[0] ?? null;
      let situacao: SituacaoCron = "OK";

      const bateuNaHora = prevista
        ? ultimos.some((b) => new Date(b.iniciado_em).getTime() >= prevista.getTime() - FOLGA_ANTES_MS)
        : true;
      const travado = ultimos.find(
        (b) => !b.finalizado_em && agora.getTime() - new Date(b.iniciado_em).getTime() > TRAVADO_APOS_MS,
      );
      const ultimoTerminado = ultimos.find((b) => b.finalizado_em);

      if (!bateuNaHora) {
        situacao = prevista && prevista.getTime() >= desde ? "SEM_SINAL" : "AGUARDANDO";
      } else if (travado) {
        situacao = "TRAVOU";
      } else if (ultimoTerminado && ultimoTerminado.ok === false) {
        situacao = "FALHOU";
      } else if (ultimo && !ultimo.finalizado_em) {
        situacao = "RODANDO";
      } else if (!ultimo) {
        situacao = "AGUARDANDO";
      }
      return { rota: c.path, agenda: c.schedule, prevista: prevista?.toISOString() ?? null, situacao, ultimo };
    }),
  );
}

// ---------------------------------------------------------------------------
// Checagens
// ---------------------------------------------------------------------------

type Checagem = { categoria: string; rodar: (admin: SupabaseClient, agora: Date) => Promise<Achado[]> };

const horasAtras = (agora: Date, h: number) => new Date(agora.getTime() - h * 3600_000).toISOString();

function hash(texto: string): string {
  let h = 5381;
  for (let i = 0; i < texto.length; i++) h = ((h << 5) + h + texto.charCodeAt(i)) | 0;
  return (h >>> 0).toString(16);
}

/** Tira números, ids e datas para agrupar o mesmo erro com valores diferentes. */
function normalizarMensagem(m: string): string {
  return m
    .replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi, "<id>")
    .replace(/\d+/g, "#")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 160);
}

const checarCrons: Checagem = {
  categoria: "cron",
  async rodar(admin, agora) {
    const estados = await estadoDosCrons(admin, agora);
    const achados: Achado[] = [];
    for (const e of estados) {
      const evidencia = { rota: e.rota, agenda_utc: e.agenda, prevista: e.prevista, ultimo: e.ultimo };
      if (e.situacao === "SEM_SINAL") {
        achados.push({
          chave: `cron:sem_sinal:${e.rota}`,
          categoria: "cron",
          gravidade: "ALTA",
          titulo: `Cron sem sinal: ${e.rota}`,
          detalhe: "Deveria ter rodado e não registrou batimento. Pode ter sido desligado, removido ou a Vercel não chamou.",
          evidencia,
        });
      } else if (e.situacao === "FALHOU") {
        achados.push({
          chave: `cron:falhou:${e.rota}`,
          categoria: "cron",
          gravidade: "ALTA",
          titulo: `Cron falhou: ${e.rota} (HTTP ${e.ultimo?.http_status ?? "?"})`,
          detalhe: e.ultimo?.erro?.slice(0, 500) ?? undefined,
          evidencia,
        });
      } else if (e.situacao === "TRAVOU") {
        achados.push({
          chave: `cron:travou:${e.rota}`,
          categoria: "cron",
          gravidade: "MEDIA",
          titulo: `Cron não terminou: ${e.rota}`,
          detalhe: "Começou e não registrou o fim — provavelmente a Vercel encerrou no tempo máximo (maxDuration).",
          evidencia,
        });
      }
    }
    // Faxina: batimento com mais de 30 dias não serve mais para nada.
    await admin.from("cron_batimentos").delete().lt("iniciado_em", horasAtras(agora, 24 * 30));
    return achados;
  },
};

const checarFilaBuscaNotas: Checagem = {
  categoria: "fila",
  async rodar(admin, agora) {
    const { data, error } = await admin
      .from("busca_notas_trabalhos")
      .select("id, origem, competencia, estado, tentativas, erro, lote_iniciado_em, criado_em, atualizado_em, total_empresas")
      .or(`estado.in.(PENDENTE,RODANDO),and(estado.eq.ERRO,atualizado_em.gte.${horasAtras(agora, 24)})`)
      .limit(200);
    if (error) throw new Error(`busca_notas_trabalhos: ${error.message}`);
    const achados: Achado[] = [];
    const agoraMs = agora.getTime();
    for (const t of data ?? []) {
      if (t.estado === "RODANDO" && t.lote_iniciado_em && agoraMs - new Date(t.lote_iniciado_em).getTime() > 15 * MIN) {
        achados.push({
          chave: `fila:busca_notas:travado:${t.id}`,
          categoria: "fila",
          gravidade: "ALTA",
          titulo: "Busca de notas travada num lote há mais de 15 min",
          detalhe: `Trabalho ${t.origem} ${t.competencia ?? ""} (${t.total_empresas ?? "?"} empresas) sem avançar.`,
          evidencia: t,
        });
      }
      if (t.estado === "PENDENTE" && agoraMs - new Date(t.criado_em).getTime() > 30 * MIN) {
        achados.push({
          chave: `fila:busca_notas:parado:${t.id}`,
          categoria: "fila",
          gravidade: "ALTA",
          titulo: "Busca de notas esperando na fila há mais de 30 min",
          detalhe: "O cron /api/cron/busca-notas-fila (a cada minuto) não pegou o trabalho.",
          evidencia: t,
        });
      }
    }
    const comErro = (data ?? []).filter((t) => t.estado === "ERRO");
    if (comErro.length) {
      achados.push({
        chave: "fila:busca_notas:erros_24h",
        categoria: "fila",
        gravidade: "MEDIA",
        titulo: `${comErro.length} busca(s) de notas terminaram com erro nas últimas 24h`,
        detalhe: comErro[0].erro ? `Último erro: ${String(comErro[0].erro).slice(0, 300)}` : undefined,
        evidencia: { trabalhos: comErro.slice(0, 10) },
      });
    }
    return achados;
  },
};

const checarErrosEmissao: Checagem = {
  categoria: "emissao",
  async rodar(admin, agora) {
    const { data, error } = await admin
      .from("nfse_errors")
      .select("technical_message, company_id, created_at")
      .gte("created_at", horasAtras(agora, 24 * 8))
      .order("created_at", { ascending: false })
      .limit(5000);
    if (error) throw new Error(`nfse_errors: ${error.message}`);
    const limite24h = agora.getTime() - 24 * 3600_000;
    const ultimas24 = (data ?? []).filter((e) => new Date(e.created_at).getTime() >= limite24h);
    const anteriores = (data ?? []).length - ultimas24.length;
    const mediaDia = anteriores / 7;

    const achados: Achado[] = [];
    if (ultimas24.length >= 10 && ultimas24.length >= 3 * Math.max(mediaDia, 1)) {
      achados.push({
        chave: "emissao:pico",
        categoria: "emissao",
        gravidade: "ALTA",
        titulo: `Pico de erros de emissão: ${ultimas24.length} nas últimas 24h`,
        detalhe: `Média dos 7 dias anteriores: ${mediaDia.toFixed(1)} por dia.`,
        evidencia: { ultimas24h: ultimas24.length, media7d: Number(mediaDia.toFixed(1)) },
      });
    }

    const grupos = new Map<string, { exemplo: string; empresas: Set<string>; n: number }>();
    for (const e of ultimas24) {
      const msg = normalizarMensagem(String(e.technical_message ?? ""));
      const g = grupos.get(msg) ?? { exemplo: String(e.technical_message ?? ""), empresas: new Set<string>(), n: 0 };
      g.n += 1;
      if (e.company_id) g.empresas.add(e.company_id as string);
      grupos.set(msg, g);
    }
    for (const [msg, g] of grupos) {
      if (g.n < 3) continue;
      achados.push({
        chave: `emissao:repetido:${hash(msg)}`,
        categoria: "emissao",
        gravidade: g.empresas.size >= 3 ? "ALTA" : "MEDIA",
        titulo: `Erro de emissão repetido ${g.n}x em ${g.empresas.size} empresa(s)`,
        detalhe: g.exemplo.slice(0, 500),
        evidencia: { padrao: msg, ocorrencias24h: g.n, empresas: [...g.empresas].slice(0, 20) },
        companyId: g.empresas.size === 1 ? [...g.empresas][0] : null,
      });
    }
    return achados;
  },
};

const checarRotinaFechamento: Checagem = {
  categoria: "rotina",
  async rodar(admin, agora) {
    const { data, error } = await admin
      .from("rotina_fechamento_execucoes")
      .select("id, etapa, competencia, status, total_empresas, sucessos, falhas, iniciado_em, finalizado_em")
      .gte("iniciado_em", horasAtras(agora, 48))
      .in("status", ["FALHOU", "RODANDO"]);
    if (error) throw new Error(`rotina_fechamento_execucoes: ${error.message}`);
    const achados: Achado[] = [];
    for (const r of data ?? []) {
      if (r.status === "FALHOU") {
        achados.push({
          chave: `rotina:falhou:${r.id}`,
          categoria: "rotina",
          gravidade: "ALTA",
          titulo: `Rotina de fechamento falhou: ${r.etapa} (${r.competencia})`,
          detalhe: `${r.sucessos} ok, ${r.falhas} falha(s) de ${r.total_empresas} empresas.`,
          evidencia: r,
        });
      } else if (agora.getTime() - new Date(r.iniciado_em).getTime() > 2 * 3600_000) {
        achados.push({
          chave: `rotina:travada:${r.id}`,
          categoria: "rotina",
          gravidade: "MEDIA",
          titulo: `Rotina de fechamento "rodando" há mais de 2h: ${r.etapa} (${r.competencia})`,
          evidencia: r,
        });
      }
    }
    return achados;
  },
};

const checarSei: Checagem = {
  categoria: "sei",
  async rodar(admin, agora) {
    const { data, error } = await admin
      .from("sei_sincronizacoes")
      .select("id, status, iniciado_em, finalizado_em, processos, erros")
      .gte("iniciado_em", horasAtras(agora, 48))
      .in("status", ["COM_ERROS", "INTERROMPIDA", "EM_ANDAMENTO"]);
    if (error) throw new Error(`sei_sincronizacoes: ${error.message}`);
    const achados: Achado[] = [];
    const ruins = (data ?? []).filter((s) => s.status !== "EM_ANDAMENTO");
    if (ruins.length) {
      achados.push({
        chave: "sei:erros_48h",
        categoria: "sei",
        gravidade: "MEDIA",
        titulo: `${ruins.length} sincronização(ões) do SEI com erro ou interrompida(s) em 48h`,
        evidencia: { sincronizacoes: ruins.slice(0, 5) },
      });
    }
    for (const s of data ?? []) {
      if (s.status === "EM_ANDAMENTO" && agora.getTime() - new Date(s.iniciado_em).getTime() > 3600_000) {
        achados.push({
          chave: `sei:travada:${s.id}`,
          categoria: "sei",
          gravidade: "BAIXA",
          titulo: "Sincronização do SEI em andamento há mais de 1h",
          evidencia: s,
        });
      }
    }
    return achados;
  },
};

const checarNfeCompras: Checagem = {
  categoria: "nfe_compras",
  async rodar(admin, agora) {
    const { data, error } = await admin
      .from("nfe_sync_execucoes")
      .select("company_id, status, cstat, mensagem, iniciado_em")
      .eq("ok", false)
      .gte("iniciado_em", horasAtras(agora, 24))
      .limit(2000);
    if (error) throw new Error(`nfe_sync_execucoes: ${error.message}`);
    const grupos = new Map<string, { exemplo: string; empresas: Set<string> }>();
    for (const e of data ?? []) {
      const chave = normalizarMensagem(`${e.cstat ?? e.status ?? ""} ${e.mensagem ?? ""}`);
      const g = grupos.get(chave) ?? { exemplo: `${e.cstat ?? e.status ?? ""} ${e.mensagem ?? ""}`, empresas: new Set<string>() };
      g.empresas.add(e.company_id as string);
      grupos.set(chave, g);
    }
    const achados: Achado[] = [];
    for (const [msg, g] of grupos) {
      if (g.empresas.size < 5) continue; // falha de uma empresa só costuma ser certificado dela
      achados.push({
        chave: `nfe_compras:falha:${hash(msg)}`,
        categoria: "nfe_compras",
        gravidade: "MEDIA",
        titulo: `Consulta de NF-e de compras falhando em ${g.empresas.size} empresas`,
        detalhe: g.exemplo.slice(0, 500),
        evidencia: { padrao: msg, empresas: [...g.empresas].slice(0, 20) },
      });
    }
    return achados;
  },
};

type RelatorioSeguranca = {
  tabelas_sem_rls: string[];
  politicas_abertas: { schema: string; tabela: string; politica: string; comando: string; papeis: string[]; using: string | null; with_check: string | null }[];
  funcoes_definer_sem_search_path: string[];
  buckets_publicos: string[];
  permissoes_sensiveis_24h: { usuario: string; permissao: string; concedido_por: string; em: string }[];
};

const checarSeguranca: Checagem = {
  categoria: "seguranca",
  async rodar(admin) {
    const { data, error } = await admin.rpc("heimdall_seguranca");
    if (error) throw new Error(`heimdall_seguranca: ${error.message}`);
    const r = data as RelatorioSeguranca;
    const achados: Achado[] = [];
    for (const t of r.tabelas_sem_rls ?? []) {
      achados.push({
        chave: `seguranca:rls:${t}`,
        categoria: "seguranca",
        gravidade: "CRITICA",
        titulo: `Tabela sem RLS: ${t}`,
        detalhe: "Sem Row Level Security, qualquer usuário logado (inclusive cliente) consegue ler e alterar a tabela inteira pela API.",
        evidencia: { tabela: t },
      });
    }
    for (const p of r.politicas_abertas ?? []) {
      achados.push({
        chave: `seguranca:politica:${p.schema}.${p.tabela}.${p.politica}`,
        categoria: "seguranca",
        gravidade: p.papeis?.some((x) => x === "anon" || x === "public") ? "ALTA" : "MEDIA",
        titulo: `Política aberta (true) em ${p.schema}.${p.tabela}: ${p.politica}`,
        detalhe: `Comando ${p.comando} liberado para ${p.papeis?.join(", ")} sem condição. Se for tabela de consulta pública (ex.: lista de serviços), marque "Não procede".`,
        evidencia: p,
      });
    }
    for (const f of r.funcoes_definer_sem_search_path ?? []) {
      achados.push({
        chave: `seguranca:definer:${f}`,
        categoria: "seguranca",
        gravidade: "MEDIA",
        titulo: `Função security definer sem search_path: ${f}`,
        detalhe: "Roda com privilégio do dono; sem search_path fixo, dá para desviar para objetos de outro schema.",
        evidencia: { funcao: f },
      });
    }
    for (const b of r.buckets_publicos ?? []) {
      achados.push({
        chave: `seguranca:bucket_publico:${b}`,
        categoria: "seguranca",
        gravidade: "MEDIA",
        titulo: `Bucket de arquivos público: ${b}`,
        detalhe: "Quem tiver o link baixa o arquivo sem login.",
        evidencia: { bucket: b },
      });
    }
    for (const p of r.permissoes_sensiveis_24h ?? []) {
      achados.push({
        chave: `seguranca:permissao:${p.usuario}:${p.permissao}:${p.em.slice(0, 10)}`,
        categoria: "seguranca",
        gravidade: p.permissao === "configuracoes.editar" ? "ALTA" : "MEDIA",
        titulo: `${p.usuario} recebeu ${p.permissao} (global)`,
        detalhe: `Concedido por ${p.concedido_por}. Confira se foi intencional.`,
        evidencia: p,
      });
    }
    return achados;
  },
};

// Ação da trava (lib/agentes/acoes.ts) que começou e não terminou: a função
// morreu no meio — pode ter emitido nota sem resposta para a pessoa.
const checarAcoes: Checagem = {
  categoria: "acoes",
  async rodar(admin, agora) {
    const { data, error } = await admin
      .from("acoes_pendentes")
      .select("id, agente, tipo, descricao, entidade, entidade_id, executado_em, pedido_por")
      .eq("status", "EXECUTANDO")
      .lt("executado_em", new Date(agora.getTime() - 10 * MIN).toISOString())
      .limit(50);
    if (error) throw new Error(`acoes_pendentes: ${error.message}`);
    return (data ?? []).map((a) => ({
      chave: `acoes:travada:${a.id}`,
      categoria: "acoes",
      gravidade: "ALTA" as const,
      titulo: `Ação "${a.tipo}" começou e não terminou`,
      detalhe: `${a.descricao}. Confira se saiu (ex.: nota emitida sem resposta no WhatsApp).`,
      evidencia: a,
    }));
  },
};

const CHECAGENS: Checagem[] = [
  checarCrons,
  checarFilaBuscaNotas,
  checarErrosEmissao,
  checarRotinaFechamento,
  checarSei,
  checarNfeCompras,
  checarSeguranca,
  checarAcoes,
];

export type ResultadoHeimdall = {
  execucaoId: string;
  status: "OK" | "COM_FALHAS" | "ERRO";
  achados: number;
  novos: number;
  resolvidos: number;
  pulados: { categoria: string; erro: string }[];
};

export async function rodarHeimdall(
  admin: SupabaseClient,
  origem: OrigemExecucao,
  pedidoPor?: string | null,
): Promise<ResultadoHeimdall> {
  const agora = new Date();
  const execucaoId = await iniciarExecucao(admin, "heimdall", origem, pedidoPor);
  const pulados: { categoria: string; erro: string }[] = [];
  const checadas: string[] = [];
  const achados: Achado[] = [];
  const porCategoria: Record<string, number> = {};

  try {
    const resultados = await Promise.allSettled(CHECAGENS.map((c) => c.rodar(admin, agora)));
    resultados.forEach((r, i) => {
      const cat = CHECAGENS[i].categoria;
      if (r.status === "fulfilled") {
        checadas.push(cat);
        achados.push(...r.value);
        porCategoria[cat] = r.value.length;
      } else {
        pulados.push({ categoria: cat, erro: r.reason instanceof Error ? r.reason.message : String(r.reason) });
      }
    });

    const reg = await registrarAchados(admin, "heimdall", execucaoId, achados, checadas);
    const status = pulados.length ? "COM_FALHAS" : "OK";
    await finalizarExecucao(admin, execucaoId, {
      status,
      universo: CHECAGENS.length,
      verificados: checadas.length,
      pulados: pulados.length,
      motivoPulo: pulados.map((p) => `${p.categoria}: ${p.erro}`).join(" | ") || null,
      achadosNovos: reg.novos,
      achadosResolvidos: reg.resolvidos,
      resumo: { porCategoria, crons: CRONS.length, repetidos: reg.repetidos, silenciados: reg.silenciados, pulados },
    });
    return { execucaoId, status, achados: achados.length, novos: reg.novos, resolvidos: reg.resolvidos, pulados };
  } catch (e) {
    const erro = e instanceof Error ? e.message : String(e);
    await finalizarExecucao(admin, execucaoId, {
      status: "ERRO",
      universo: CHECAGENS.length,
      verificados: checadas.length,
      pulados: pulados.length,
      erro,
    });
    return { execucaoId, status: "ERRO", achados: achados.length, novos: 0, resolvidos: 0, pulados };
  }
}
