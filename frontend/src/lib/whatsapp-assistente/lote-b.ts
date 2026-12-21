import "server-only";
import { tool } from "ai";
import { z } from "zod";
import type { SupabaseClient } from "@supabase/supabase-js";
import { ETAPAS } from "@/lib/certificado-acompanhamento";
import {
  atualizarAcompanhamentoCore,
  avaliarAchadoCore,
  desmarcarIssPorForaCore,
  marcarIssPorForaCore,
  resolverAchadoCore,
  restaurarAcompanhamentos,
  restaurarAchado,
} from "@/lib/acoes-lote-b";
import {
  comentarProcessoCore,
  concluirFasePeloAlfred,
  definirPrazoFaseCore,
  definirStatusFaseCore,
  reabrirFaseCore,
  salvarParecerCore,
  trocarResponsavelProcessoCore,
  type StatusManualFase,
} from "@/lib/legalizacao-acoes";
import { restaurarEntrega, type Regime } from "@/lib/fechamento-acoes";
import { ehDono } from "./integra";
import { nivel1 } from "./tarefas";
import type { ContextoDono } from "./acoes-dono";

// Ações do Lote B pelo WhatsApp (docs/alfred-acoes.md, 21/12/2026): achados dos
// agentes, acompanhamento de certificado, ISS emitido por fora e processos da
// Legalização. Todas nível 1: o Alfred faz direto, registra na trava e o
// "desfaz" (acoes_desfazer) volta a última. Só o número do dono.

const norm = (s: string) =>
  s
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .trim();

const STATUS_FASE = ["AGUARDANDO_DADOS", "A_CONFERIR", "PARALISADO", "NORMAL"] as const;
const dataHoje = () => new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo" }).format(new Date());

/** Desfaz uma ação do Lote B. Devolve o erro, null se deu certo, ou "desconhecido". */
export async function desfazerLoteB(db: SupabaseClient, userId: string, tipo: string, d: Record<string, unknown>): Promise<string | null | "desconhecido"> {
  switch (tipo) {
    case "ACHADO_AVALIAR":
    case "ACHADO_RESOLVER":
      return d.antes ? restaurarAchado(db, d.antes as Parameters<typeof restaurarAchado>[1]) : null;
    case "CERTIFICADO_ETAPA":
      return restaurarAcompanhamentos(db, userId, d.antes as Parameters<typeof restaurarAcompanhamentos>[2], d.novas as string[]);
    case "ISS_POR_FORA": {
      if (d.jaManual) return null; // já estava marcada antes: nada a desfazer
      const r = await desmarcarIssPorForaCore(db, d.companyId as string, d.competencia as string);
      return "error" in r ? r.error : null;
    }
    case "LEG_STATUS_FASE": {
      const r = await definirStatusFaseCore(db, userId, { faseId: d.faseId as string, processoId: d.processoId as string, status: d.antes as StatusManualFase });
      return "error" in r ? r.error : null;
    }
    case "LEG_PRAZO_FASE": {
      const r = await definirPrazoFaseCore(db, userId, { faseId: d.faseId as string, processoId: d.processoId as string, prazo: (d.antes as string | null) ?? null });
      return "error" in r ? r.error : null;
    }
    case "LEG_PARECER": {
      const r = await salvarParecerCore(db, userId, { processoId: d.processoId as string, texto: (d.antes as string | null) ?? "" });
      return "error" in r ? r.error : null;
    }
    case "LEG_COMENTAR": {
      const { error } = await db.from("legalizacao_processo_atividade").delete().eq("id", d.atividadeId as string);
      return error?.message ?? null;
    }
    case "LEG_CONCLUIR_FASE": {
      const r = await reabrirFaseCore(db, userId, { faseId: d.faseId as string, processoId: d.processoId as string });
      if ("error" in r) return r.error;
      if (d.antesStatus) await definirStatusFaseCore(db, userId, { faseId: d.faseId as string, processoId: d.processoId as string, status: d.antesStatus as StatusManualFase });
      return null;
    }
    case "LEG_RESPONSAVEL": {
      const r = await trocarResponsavelProcessoCore(db, d.processoId as string, (d.antes as string | null) ?? null, userId);
      return r.error ?? null;
    }
    case "FECHAMENTO_ENTREGUE":
      return restaurarEntrega(db, d.regime as Regime, d.competencia as string, d.antes as Parameters<typeof restaurarEntrega>[3], d.guiasIss as Parameters<typeof restaurarEntrega>[4]);
    default:
      return "desconhecido";
  }
}

export function ferramentasLoteB(ctx: ContextoDono) {
  const barrado = () => (ehDono(ctx.telefone) ? null : { erro: "Essas ações pelo WhatsApp estão liberadas só para o número do dono." });

  return {
    // ----------------------------------------------------------- achados
    achados_avaliar: tool({
      description:
        "Avalia um achado de agente (id de agentes_situacao com 'agente'): PROCEDE, NAO_PROCEDE (silencia: não volta e conta contra a precisão do agente) ou JA_SABIA. Faça direto e diga em uma linha.",
      inputSchema: z.object({ id: z.string().uuid(), feedback: z.enum(["PROCEDE", "NAO_PROCEDE", "JA_SABIA"]), nota: z.string().max(1000).optional() }),
      execute: async ({ id, feedback, nota }) => {
        const b = barrado();
        if (b) return b;
        return nivel1(ctx, { tipo: "ACHADO_AVALIAR", descricao: `Avaliar achado como ${feedback}`, entidade: "agente_achado", entidadeId: id }, async () => {
          const r = await avaliarAchadoCore(ctx.db, ctx.profileId, { id, feedback, nota });
          if ("error" in r) return r;
          return { saida: { avaliado: feedback, agente: r.antes.agente }, desfazer: { antes: r.antes } };
        });
      },
    }),

    achados_resolver: tool({
      description: "Marca um achado de agente como RESOLVIDO (o problema foi corrigido). Id de agentes_situacao com 'agente'. Faça direto.",
      inputSchema: z.object({ id: z.string().uuid() }),
      execute: async ({ id }) => {
        const b = barrado();
        if (b) return b;
        return nivel1(ctx, { tipo: "ACHADO_RESOLVER", descricao: "Marcar achado como resolvido", entidade: "agente_achado", entidadeId: id }, async () => {
          const r = await resolverAchadoCore(ctx.db, id);
          if ("error" in r) return r;
          if (!r.antes || r.antes.status !== "ABERTO") return { error: "Esse achado não está aberto." };
          return { saida: { resolvido: true, agente: r.antes.agente }, desfazer: { antes: r.antes } };
        });
      },
    }),

    // ------------------------------------------------------ certificados
    certificados_mudarEtapa: tool({
      description: `Muda a etapa do ACOMPANHAMENTO de certificado digital de uma ou mais empresas (companyId de buscarEmpresa; vencimentos em consultarCertificados). Etapas: ${ETAPAS.join(", ")}. Observação e próximo contato (AAAA-MM-DD) são opcionais. Faça direto.`,
      inputSchema: z.object({
        companyIds: z.array(z.string().uuid()).min(1).max(50),
        etapa: z.enum(ETAPAS),
        observacao: z.string().max(2000).optional(),
        proximoContato: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
      }),
      execute: async ({ companyIds, etapa, observacao, proximoContato }) => {
        const b = barrado();
        if (b) return b;
        return nivel1(
          ctx,
          { tipo: "CERTIFICADO_ETAPA", descricao: `Certificado: ${companyIds.length} empresa(s) para ${etapa}`, entidade: "certificado_acompanhamento", companyId: companyIds.length === 1 ? companyIds[0] : null },
          async () => {
            const r = await atualizarAcompanhamentoCore(ctx.db, ctx.profileId, { companyIds, status: etapa, observacao, proximoContato });
            if ("error" in r) return r;
            return { saida: { atualizadas: r.atualizadas, etapa }, desfazer: { antes: r.antes, novas: r.novas } };
          },
        );
      },
    }),

    // ----------------------------------------------------------------- ISS
    iss_marcarPorFora: tool({
      description:
        "Marca que a guia de ISS da empresa na competência foi emitida FORA do sistema (direto no site da Prefeitura/Nota Carioca), para a Central do ISS/fechamento. Não mexe em guia emitida pelo sistema. Faça direto.",
      inputSchema: z.object({ companyId: z.string().uuid(), competencia: z.string().regex(/^\d{4}-\d{2}$/), observacao: z.string().max(500).optional() }),
      execute: async ({ companyId, competencia, observacao }) => {
        const b = barrado();
        if (b) return b;
        return nivel1(ctx, { tipo: "ISS_POR_FORA", descricao: `ISS ${competencia} emitido por fora`, entidade: "iss_fechamento", companyId }, async () => {
          const r = await marcarIssPorForaCore(ctx.db, ctx.profileId, { companyId, competencia, observacao: observacao ?? null });
          if ("error" in r) return r;
          return { saida: { marcado: true, competencia }, desfazer: { companyId, competencia, jaManual: r.jaManual } };
        });
      },
    }),

    // ---------------------------------------------------------- legalização
    legalizacao_buscarProcessos: tool({
      description:
        "Procura processos da Legalização (abertura, alteração, encerramento, renovações). Para uma EMPRESA, ache-a antes com buscarEmpresa e passe o companyId (o código ou nome da empresa no texto NÃO funciona). texto = parte do nome do processo/fluxo; responsavel = nome da pessoa. Por padrão só os em andamento. Traz as fases (id, nome, situação, prazo) — use os ids nas ações de legalização.",
      inputSchema: z.object({
        companyId: z.string().uuid().optional(),
        texto: z.string().optional(),
        responsavel: z.string().optional().describe("Nome da pessoa."),
        incluirConcluidos: z.boolean().optional(),
      }),
      execute: async ({ companyId, texto, responsavel, incluirConcluidos }) => {
        const b = barrado();
        if (b) return b;
        let q = ctx.db
          .from("legalizacao_processos")
          .select("id, nome, tipo_processo, fluxo_nome, company_id, prazo_final, data_conclusao, responsavel_id, parecer, arquivado_em")
          .is("arquivado_em", null)
          .order("created_at", { ascending: false })
          .limit(200);
        if (companyId) q = q.eq("company_id", companyId);
        if (!incluirConcluidos) q = q.is("data_conclusao", null);
        const [{ data, error }, { data: perfis }] = await Promise.all([q, ctx.db.from("profiles").select("id, full_name").eq("ativo", true)]);
        if (error) return { erro: error.message };
        const nome = new Map((perfis ?? []).map((p) => [p.id as string, (p.full_name as string) ?? ""]));
        let lista = (data ?? []) as { id: string; nome: string; tipo_processo: string; fluxo_nome: string | null; prazo_final: string | null; data_conclusao: string | null; responsavel_id: string | null; parecer: string | null }[];
        if (texto) lista = lista.filter((p) => norm(`${p.nome} ${p.fluxo_nome ?? ""}`).includes(norm(texto)));
        if (responsavel) lista = lista.filter((p) => p.responsavel_id && norm(nome.get(p.responsavel_id) ?? "").includes(norm(responsavel)));
        const total = lista.length;
        lista = lista.slice(0, 10);
        const { data: fases } = lista.length
          ? await ctx.db
              .from("legalizacao_processo_fases")
              .select("id, processo_id, nome, ordem, acao, prazo, status_manual, data_conclusao")
              .in("processo_id", lista.map((p) => p.id))
              .order("ordem")
          : { data: [] };
        return {
          total,
          mostrando: lista.length,
          processos: lista.map((p) => ({
            id: p.id,
            nome: p.nome,
            tipo: p.tipo_processo,
            fluxo: p.fluxo_nome,
            prazoFinal: p.prazo_final,
            concluido: Boolean(p.data_conclusao),
            responsavel: p.responsavel_id ? nome.get(p.responsavel_id) ?? "—" : "ninguém",
            parecer: p.parecer,
            fases: (fases ?? [])
              .filter((f) => f.processo_id === p.id)
              .map((f) => ({ id: f.id, nome: f.nome, situacao: f.data_conclusao ? "CONCLUIDA" : (f.status_manual ?? "EM_ANDAMENTO"), prazo: f.prazo })),
            tela: `${ctx.site}/legalizacao/processos/${p.id}`,
          })),
        };
      },
    }),

    legalizacao_concluirFase: tool({
      description:
        "Conclui uma fase de processo da Legalização (data = hoje, se não disser). Fases de criar empresa, anexar licença e a última de uma alteração contratual só pela tela (a ferramenta avisa). Faça direto e diga qual fase concluiu.",
      inputSchema: z.object({ processoId: z.string().uuid(), faseId: z.string().uuid(), data: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional() }),
      execute: async ({ processoId, faseId, data }) => {
        const b = barrado();
        if (b) return b;
        return nivel1(ctx, { tipo: "LEG_CONCLUIR_FASE", descricao: "Concluir fase da Legalização", entidade: "legalizacao_fase", entidadeId: faseId }, async () => {
          const r = await concluirFasePeloAlfred(ctx.db, ctx.profileId, { faseId, processoId, dataConclusao: data ?? dataHoje() });
          if ("error" in r) return r;
          return { saida: { concluida: r.faseNome }, desfazer: { faseId, processoId, antesStatus: r.antesStatus } };
        });
      },
    }),

    legalizacao_statusFase: tool({
      description: "Marca a situação de uma fase em andamento: AGUARDANDO_DADOS, A_CONFERIR, PARALISADO ou NORMAL (tira a marcação). Faça direto.",
      inputSchema: z.object({ processoId: z.string().uuid(), faseId: z.string().uuid(), status: z.enum(STATUS_FASE) }),
      execute: async ({ processoId, faseId, status }) => {
        const b = barrado();
        if (b) return b;
        const novo = status === "NORMAL" ? null : status;
        return nivel1(ctx, { tipo: "LEG_STATUS_FASE", descricao: `Fase da Legalização: ${status}`, entidade: "legalizacao_fase", entidadeId: faseId }, async () => {
          const r = await definirStatusFaseCore(ctx.db, ctx.profileId, { faseId, processoId, status: novo });
          if ("error" in r) return r;
          return { saida: { status }, desfazer: { faseId, processoId, antes: r.antes } };
        });
      },
    }),

    legalizacao_prazoFase: tool({
      description: "Define (AAAA-MM-DD) ou tira (sem data) o prazo de uma fase da Legalização. Faça direto.",
      inputSchema: z.object({ processoId: z.string().uuid(), faseId: z.string().uuid(), prazo: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional() }),
      execute: async ({ processoId, faseId, prazo }) => {
        const b = barrado();
        if (b) return b;
        return nivel1(ctx, { tipo: "LEG_PRAZO_FASE", descricao: `Prazo da fase: ${prazo ?? "sem prazo"}`, entidade: "legalizacao_fase", entidadeId: faseId }, async () => {
          const r = await definirPrazoFaseCore(ctx.db, ctx.profileId, { faseId, processoId, prazo: prazo ?? null });
          if ("error" in r) return r;
          return { saida: { prazo: prazo ?? null }, desfazer: { faseId, processoId, antes: r.antes } };
        });
      },
    }),

    legalizacao_parecer: tool({
      description: "Grava o PARECER atual do processo (por que está parado, o que falta) — aparece no quadro. Texto vazio apaga. Faça direto.",
      inputSchema: z.object({ processoId: z.string().uuid(), texto: z.string().max(1000) }),
      execute: async ({ processoId, texto }) => {
        const b = barrado();
        if (b) return b;
        return nivel1(ctx, { tipo: "LEG_PARECER", descricao: "Parecer do processo", entidade: "legalizacao_processo", entidadeId: processoId }, async () => {
          const r = await salvarParecerCore(ctx.db, ctx.profileId, { processoId, texto });
          if ("error" in r) return r;
          return { saida: { parecer: texto || null }, desfazer: { processoId, antes: r.antes } };
        });
      },
    }),

    legalizacao_comentar: tool({
      description: "Deixa um comentário na Atividade do processo da Legalização. Faça direto.",
      inputSchema: z.object({ processoId: z.string().uuid(), texto: z.string().min(1).max(4000) }),
      execute: async ({ processoId, texto }) => {
        const b = barrado();
        if (b) return b;
        return nivel1(ctx, { tipo: "LEG_COMENTAR", descricao: "Comentar no processo", entidade: "legalizacao_processo", entidadeId: processoId }, async () => {
          const r = await comentarProcessoCore(ctx.db, ctx.profileId, { processoId, corpo: texto });
          if ("error" in r) return r;
          return { saida: { comentado: true }, desfazer: { atividadeId: r.atividadeId } };
        });
      },
    }),

    legalizacao_passarProcesso: tool({
      description: "Passa o processo da Legalização para outra pessoa (responsável = quem está com a próxima etapa). Pessoa pelo nome. Faça direto.",
      inputSchema: z.object({ processoId: z.string().uuid(), responsavel: z.string() }),
      execute: async ({ processoId, responsavel }) => {
        const b = barrado();
        if (b) return b;
        const { data: perfis } = await ctx.db.from("profiles").select("id, full_name").eq("ativo", true);
        const achados = (perfis ?? []).filter((p) => norm((p.full_name as string) ?? "").includes(norm(responsavel)));
        if (achados.length !== 1) {
          return { erro: achados.length ? `Mais de uma pessoa com "${responsavel}".` : `Não achei "${responsavel}".`, opcoes: achados.map((p) => p.full_name) };
        }
        const pessoa = achados[0];
        return nivel1(ctx, { tipo: "LEG_RESPONSAVEL", descricao: `Passar processo para ${pessoa.full_name}`, entidade: "legalizacao_processo", entidadeId: processoId }, async () => {
          const r = await trocarResponsavelProcessoCore(ctx.db, processoId, pessoa.id as string, ctx.profileId);
          if (r.error) return { error: r.error };
          return { saida: { passadoPara: pessoa.full_name }, desfazer: { processoId, antes: r.antes ?? null } };
        });
      },
    }),
  };
}
