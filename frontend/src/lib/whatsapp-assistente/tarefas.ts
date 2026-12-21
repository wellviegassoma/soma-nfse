import "server-only";
import { tool } from "ai";
import { z } from "zod";
import { criarAcao, executarAcao } from "@/lib/agentes/acoes";
import { listarEquipe, nomeEmpresa } from "@/lib/tarefas";
import { STATUS_ROTULO, type StatusTarefa } from "@/lib/tarefas-comum";
import {
  comentarTarefaCore,
  criarTarefaAvulsaCore,
  marcarEtapaAtualCore,
  marcarEtapaCore,
  mudarStatusTarefasCore,
  reatribuirTarefasCore,
} from "@/lib/tarefas-acoes";
import { ehDono } from "./integra";
import { desfazerLoteB } from "./lote-b";
import type { ContextoDono } from "./acoes-dono";

// Ações de tarefa do Alfred pelo WhatsApp (docs/alfred-acoes.md, Lote A, 20/12/2026).
// Todas são nível 1 (internas e reversíveis): o Alfred faz direto, cada uma
// fica registrada em acoes_pendentes e "desfaz" volta a última (até 30 min).
// Só o número do dono, por enquanto.

const DESFAZ_MS = 30 * 60 * 1000;

const norm = (s: string) =>
  s
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .trim();

type Empresa = { legal_name: string; trade_name: string | null; codigo_cliente: string | null };
const umDe = <T,>(v: T | T[] | null | undefined) => (Array.isArray(v) ? v[0] : v) ?? null;

async function acharPessoa(nome: string) {
  const equipe = await listarEquipe();
  const alvo = norm(nome);
  const achados = equipe.filter((p) => norm(p.nome).split(/\s+/).some((parte) => parte === alvo) || norm(p.nome).includes(alvo));
  return { achados, equipe };
}

/**
 * Faz uma ação de nível 1 pela trava única: registra, executa e guarda o que
 * for preciso para desfazer. A mensagem da pessoa é a ordem (nível 1 é livre).
 */
export async function nivel1<T extends Record<string, unknown>>(
  ctx: ContextoDono,
  a: { tipo: string; descricao: string; entidadeId?: string; companyId?: string | null; entidade?: string },
  fazer: () => Promise<{ error: string } | { saida: T; desfazer: Record<string, unknown> }>,
): Promise<T | { erro: string }> {
  const acao = await criarAcao(ctx.db, {
    agente: "alfred",
    tipo: a.tipo,
    nivel: 1,
    descricao: a.descricao,
    entidade: a.entidade ?? "tarefa",
    entidadeId: a.entidadeId,
    companyId: a.companyId ?? null,
    canal: "WHATSAPP",
    pedidoPor: ctx.profileId,
  });
  const r = await executarAcao(ctx.db, acao, { por: ctx.profileId, via: "WHATSAPP_PALAVRA" }, async () => {
    const feito = await fazer();
    if ("error" in feito) return { saida: { erro: feito.error }, registro: { executou: false, erro: feito.error } };
    return { saida: feito.saida as T | { erro: string }, registro: { executou: true, resultado: { desfazer: feito.desfazer } } };
  });
  if (r.estado === "EXECUTADA" || r.estado === "FALHOU") return r.saida;
  return { erro: "Não consegui registrar a ação. Tente de novo." };
}

export function ferramentasTarefas(ctx: ContextoDono) {
  const barrado = () => (ehDono(ctx.telefone) ? null : { erro: "Ações de tarefa pelo WhatsApp estão liberadas só para o número do dono." });

  return {
    tarefas_buscar: tool({
      description:
        "Procura tarefas da rotina (o módulo Tarefas). Use antes de mudar qualquer tarefa, para achar o id certo. Filtre por empresa (companyId de buscarEmpresa), competência, responsável (nome) e/ou texto do título. Por padrão só as abertas. Devolve até 20, com a etapa atual de cada uma.",
      inputSchema: z.object({
        companyId: z.string().optional(),
        competencia: z.string().regex(/^\d{4}-\d{2}$/).optional().describe("AAAA-MM"),
        responsavel: z.string().optional().describe("Nome (ou primeiro nome) da pessoa responsável."),
        texto: z.string().optional().describe("Parte do título, ex.: 'DCTFWeb', 'extrato'."),
        incluirFechadas: z.boolean().optional(),
      }),
      execute: async ({ companyId, competencia, responsavel, texto, incluirFechadas }) => {
        const b = barrado();
        if (b) return b;
        let q = ctx.db
          .from("tarefas")
          .select(
            "id, titulo, modelo_id, competencia, status, etapa_atual, aguardando_cliente, prazo_meta, responsavel_id, tarefa_modelos(nome), companies(legal_name, trade_name, codigo_cliente)",
          )
          .order("prazo_meta", { ascending: true })
          .limit(300);
        if (companyId) q = q.eq("company_id", companyId);
        if (competencia) q = q.eq("competencia", competencia);
        if (!incluirFechadas) q = q.in("status", ["A_FAZER", "EM_ANDAMENTO"]);
        const equipe = await listarEquipe();
        if (responsavel) {
          const { achados } = await acharPessoa(responsavel);
          if (!achados.length) return { erro: `Não achei "${responsavel}" na equipe.`, equipe: equipe.map((p) => p.nome) };
          q = q.in("responsavel_id", achados.map((p) => p.id));
        }
        const { data, error } = await q;
        if (error) return { erro: error.message };
        type Linha = {
          id: string;
          titulo: string | null;
          modelo_id: string | null;
          competencia: string;
          status: StatusTarefa;
          etapa_atual: number | null;
          aguardando_cliente: boolean | null;
          prazo_meta: string | null;
          responsavel_id: string | null;
          tarefa_modelos: { nome: string } | { nome: string }[] | null;
          companies: Empresa | Empresa[] | null;
        };
        let linhas = ((data ?? []) as unknown as Linha[]).map((t) => ({ ...t, nome: t.titulo ?? umDe(t.tarefa_modelos)?.nome ?? "—" }));
        if (texto) linhas = linhas.filter((t) => norm(t.nome).includes(norm(texto)));
        const total = linhas.length;
        linhas = linhas.slice(0, 20);
        // Nome da etapa atual (modelo + ordem).
        const modelos = [...new Set(linhas.map((t) => t.modelo_id).filter(Boolean))] as string[];
        const { data: etapas } = modelos.length
          ? await ctx.db.from("tarefa_modelo_etapas").select("modelo_id, ordem, nome").in("modelo_id", modelos)
          : { data: [] };
        const nomeEtapa = new Map((etapas ?? []).map((e) => [`${e.modelo_id}:${e.ordem}`, e.nome as string]));
        const pessoa = new Map(equipe.map((p) => [p.id, p.nome]));
        return {
          total,
          mostrando: linhas.length,
          tarefas: linhas.map((t) => ({
            id: t.id,
            tarefa: t.nome,
            empresa: umDe(t.companies) ? nomeEmpresa(umDe(t.companies)!) : "—",
            competencia: t.competencia,
            status: STATUS_ROTULO[t.status] ?? t.status,
            etapaAtual: t.modelo_id && t.etapa_atual != null ? nomeEtapa.get(`${t.modelo_id}:${t.etapa_atual}`) ?? `etapa ${t.etapa_atual}` : null,
            aguardandoCliente: Boolean(t.aguardando_cliente),
            prazo: t.prazo_meta,
            responsavel: t.responsavel_id ? pessoa.get(t.responsavel_id) ?? "—" : "ninguém",
          })),
        };
      },
    }),

    tarefas_criar: tool({
      description:
        "Cria uma tarefa avulsa (fora da rotina) para alguém da equipe. Precisa da empresa (companyId de buscarEmpresa), título, departamento e prazo (AAAA-MM-DD; converta 'sexta', 'amanhã' pela data de hoje). Responsável é opcional: sem ele, vai para o responsável da empresa naquele departamento.",
      inputSchema: z.object({
        companyId: z.string(),
        titulo: z.string().min(3).max(200),
        descricao: z.string().max(2000).optional(),
        departamento: z.string().describe("Nome do departamento (ex.: Fiscal, DP, Contábil)."),
        responsavel: z.string().optional().describe("Nome da pessoa."),
        prazo: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
      }),
      execute: async ({ companyId, titulo, descricao, departamento, responsavel, prazo }) => {
        const b = barrado();
        if (b) return b;
        const { data: deptos } = await ctx.db.from("atendimento_departamentos").select("id, nome").eq("ativo", true);
        const depto = (deptos ?? []).find((d) => norm(d.nome as string) === norm(departamento)) ??
          (deptos ?? []).find((d) => norm(d.nome as string).includes(norm(departamento)));
        if (!depto) return { erro: `Não achei o departamento "${departamento}".`, departamentos: (deptos ?? []).map((d) => d.nome) };
        let responsavelId: string | null = null;
        if (responsavel) {
          const { achados, equipe } = await acharPessoa(responsavel);
          if (achados.length !== 1) {
            return { erro: achados.length ? `Mais de uma pessoa com "${responsavel}".` : `Não achei "${responsavel}" na equipe.`, equipe: (achados.length ? achados : equipe).map((p) => p.nome) };
          }
          responsavelId = achados[0].id;
        }
        const equipe = await listarEquipe();
        return nivel1(ctx, { tipo: "TAREFA_CRIAR", descricao: `Criar tarefa avulsa: ${titulo}`, companyId }, async () => {
          const r = await criarTarefaAvulsaCore(ctx.db, ctx.profileId, {
            companyId,
            titulo,
            descricao: descricao ?? null,
            departamentoId: depto.id as string,
            responsavelId,
            prazo,
            prazoLegal: null,
          });
          if ("error" in r) return r;
          const quem = r.responsavelId ? equipe.find((p) => p.id === r.responsavelId)?.nome ?? "—" : "ninguém (sem responsável cadastrado)";
          return {
            saida: { criada: true, tarefaId: r.id, titulo, departamento: depto.nome, responsavel: quem, prazo, tela: `${ctx.site}/admin/tarefas` },
            desfazer: { tarefaId: r.id },
          };
        });
      },
    }),

    tarefas_concluirEtapa: tool({
      description:
        "Marca como feita a ETAPA ATUAL de uma tarefa da rotina (ex.: 'marca a DCTFWeb da 088 como feita'). A tarefa avança para a próxima etapa e o dono muda sozinho. Para tarefa sem etapas, use tarefas_mudarStatus com CONCLUIDA. Etapa de pagamento só se conclui pela verificação de pagamento na tela.",
      inputSchema: z.object({ tarefaId: z.string().uuid() }),
      execute: async ({ tarefaId }) => {
        const b = barrado();
        if (b) return b;
        const { count } = await ctx.db.from("tarefa_etapas").select("tarefa_id", { count: "exact", head: true }).eq("tarefa_id", tarefaId);
        if (!count) return { erro: "Essa tarefa não tem etapas: use tarefas_mudarStatus com CONCLUIDA." };
        return nivel1(ctx, { tipo: "TAREFA_ETAPA", descricao: "Concluir a etapa atual da tarefa", entidadeId: tarefaId }, async () => {
          const r = await marcarEtapaAtualCore(ctx.db, ctx.profileId, tarefaId);
          if ("error" in r) return r;
          const { data: t } = await ctx.db.from("tarefas").select("status, etapa_atual, modelo_id").eq("id", tarefaId).maybeSingle();
          let proxima: string | null = null;
          if (t?.etapa_atual != null) {
            const { data: e } = await ctx.db.from("tarefa_modelo_etapas").select("nome").eq("modelo_id", t.modelo_id).eq("ordem", t.etapa_atual).maybeSingle();
            proxima = (e?.nome as string | undefined) ?? null;
          }
          return {
            saida: { etapaConcluida: r.etapaNome, statusAgora: STATUS_ROTULO[t?.status as StatusTarefa] ?? t?.status, proximaEtapa: proxima },
            desfazer: { tarefaId, etapaId: r.etapaId },
          };
        });
      },
    }),

    tarefas_mudarStatus: tool({
      description:
        "Muda o status de tarefas: CONCLUIDA (só as sem etapas), NAO_SE_APLICA (exige o motivo em comentario) ou A_FAZER (reabrir). Pode receber várias de uma vez (ids de tarefas_buscar).",
      inputSchema: z.object({
        ids: z.array(z.string().uuid()).min(1).max(50),
        status: z.enum(["CONCLUIDA", "NAO_SE_APLICA", "A_FAZER"]),
        comentario: z.string().max(1000).optional(),
      }),
      execute: async ({ ids, status, comentario }) => {
        const b = barrado();
        if (b) return b;
        return nivel1(ctx, { tipo: "TAREFA_STATUS", descricao: `Mudar ${ids.length} tarefa(s) para ${STATUS_ROTULO[status]}`, entidadeId: ids.length === 1 ? ids[0] : undefined }, async () => {
          const r = await mudarStatusTarefasCore(ctx.db, ctx.profileId, { ids, status, comentario });
          if ("error" in r) return r;
          return { saida: { atualizadas: r.antes.length, status: STATUS_ROTULO[status], aviso: r.mensagem ?? null }, desfazer: { antes: r.antes } };
        });
      },
    }),

    tarefas_reatribuir: tool({
      description: "Passa tarefas para outra pessoa da equipe (ids de tarefas_buscar; responsável pelo nome).",
      inputSchema: z.object({ ids: z.array(z.string().uuid()).min(1).max(50), responsavel: z.string() }),
      execute: async ({ ids, responsavel }) => {
        const b = barrado();
        if (b) return b;
        const { achados, equipe } = await acharPessoa(responsavel);
        if (achados.length !== 1) {
          return { erro: achados.length ? `Mais de uma pessoa com "${responsavel}".` : `Não achei "${responsavel}" na equipe.`, equipe: (achados.length ? achados : equipe).map((p) => p.nome) };
        }
        const pessoa = achados[0];
        return nivel1(ctx, { tipo: "TAREFA_REATRIBUIR", descricao: `Passar ${ids.length} tarefa(s) para ${pessoa.nome}`, entidadeId: ids.length === 1 ? ids[0] : undefined }, async () => {
          const r = await reatribuirTarefasCore(ctx.db, ctx.profileId, { ids, responsavelId: pessoa.id });
          if ("error" in r) return r;
          return { saida: { reatribuidas: r.antes.length, para: pessoa.nome }, desfazer: { antes: r.antes } };
        });
      },
    }),

    tarefas_comentar: tool({
      description: "Deixa um comentário no histórico de uma tarefa (ex.: 'comenta na tarefa da 064 que o cliente mandou o extrato').",
      inputSchema: z.object({ tarefaId: z.string().uuid(), texto: z.string().min(1).max(4000) }),
      execute: async ({ tarefaId, texto }) => {
        const b = barrado();
        if (b) return b;
        const { data: antes } = await ctx.db.from("tarefas").select("comentario").eq("id", tarefaId).maybeSingle();
        return nivel1(ctx, { tipo: "TAREFA_COMENTAR", descricao: "Comentar na tarefa", entidadeId: tarefaId }, async () => {
          const r = await comentarTarefaCore(ctx.db, ctx.profileId, { tarefaId, texto });
          if ("error" in r) return r;
          return { saida: { comentado: true }, desfazer: { tarefaId, eventoId: r.eventoId, comentarioAntes: (antes?.comentario as string | null) ?? null } };
        });
      },
    }),

    acoes_desfazer: tool({
      description:
        "Desfaz a ÚLTIMA ação que você fez por pedido desta pessoa (tarefas, achados, certificados, ISS por fora, legalização), se foi nos últimos 30 min. Use quando ela disser 'desfaz', 'volta', 'não era isso'. Diga o que foi desfeito.",
      inputSchema: z.object({}),
      execute: async () => {
        const b = barrado();
        if (b) return b;
        const desde = new Date(Date.now() - DESFAZ_MS).toISOString();
        const { data } = await ctx.db
          .from("acoes_pendentes")
          .select("id, tipo, descricao, resultado")
          .eq("agente", "alfred")
          .eq("nivel", 1)
          .eq("pedido_por", ctx.profileId)
          .eq("status", "EXECUTADA")
          .gte("criado_em", desde)
          .order("criado_em", { ascending: false })
          .limit(10);
        type A = { id: string; tipo: string; descricao: string; resultado: { desfazer?: Record<string, unknown>; desfeita?: boolean } | null };
        const alvo = ((data ?? []) as A[]).find((a) => a.resultado?.desfazer && !a.resultado.desfeita);
        if (!alvo) return { erro: "Não há ação minha dos últimos 30 minutos para desfazer." };
        const d = alvo.resultado!.desfazer!;
        let erro: string | null = null;
        if (alvo.tipo === "TAREFA_CRIAR") {
          const { error } = await ctx.db.from("tarefas").delete().eq("id", d.tarefaId as string).is("modelo_id", null);
          erro = error?.message ?? null;
        } else if (alvo.tipo === "TAREFA_ETAPA") {
          const r = await marcarEtapaCore(ctx.db, ctx.profileId, { tarefaId: d.tarefaId as string, etapaId: d.etapaId as string, feita: false });
          erro = "error" in r ? r.error : null;
        } else if (alvo.tipo === "TAREFA_STATUS") {
          const antes = d.antes as { id: string; status: StatusTarefa }[];
          for (const st of new Set(antes.map((a) => a.status))) {
            const r = await mudarStatusTarefasCore(ctx.db, ctx.profileId, {
              ids: antes.filter((a) => a.status === st).map((a) => a.id),
              status: st,
              comentario: st === "NAO_SE_APLICA" ? "Desfeito pelo Alfred" : null,
            });
            if ("error" in r) erro = r.error;
          }
        } else if (alvo.tipo === "TAREFA_REATRIBUIR") {
          const antes = d.antes as { id: string; responsavel_id: string | null }[];
          for (const resp of new Set(antes.map((a) => a.responsavel_id))) {
            const r = await reatribuirTarefasCore(ctx.db, ctx.profileId, { ids: antes.filter((a) => a.responsavel_id === resp).map((a) => a.id), responsavelId: resp });
            if ("error" in r) erro = r.error;
          }
        } else if (alvo.tipo === "TAREFA_COMENTAR") {
          await ctx.db.from("tarefa_eventos").delete().eq("id", d.eventoId as string);
          const { error } = await ctx.db.from("tarefas").update({ comentario: (d.comentarioAntes as string | null) ?? null }).eq("id", d.tarefaId as string);
          erro = error?.message ?? null;
        } else {
          const r = await desfazerLoteB(ctx.db, ctx.profileId, alvo.tipo, d);
          if (r === "desconhecido") return { erro: "Essa ação não tem como ser desfeita por aqui." };
          erro = r;
        }
        if (erro) return { erro: `Não consegui desfazer: ${erro}` };
        await ctx.db
          .from("acoes_pendentes")
          .update({ resultado: { ...(alvo.resultado ?? {}), desfeita: true, desfeita_em: new Date().toISOString() } })
          .eq("id", alvo.id);
        return { desfeito: alvo.descricao };
      },
    }),
  };
}
