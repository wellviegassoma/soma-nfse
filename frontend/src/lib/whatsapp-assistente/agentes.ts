import "server-only";
import { tool } from "ai";
import { z } from "zod";
import { createAdminClient } from "@/lib/supabase/admin";
import { carregarBoletins } from "@/lib/agentes/boletim";
import { ehDono } from "./integra";

// O Alfred lendo o painel /admin/agentes pelo WhatsApp (20/12/2026).
// Só leitura e só para o dono: o painel é de super admin (RLS) e os achados
// de segurança não devem circular para outros números.

const COR: Record<string, string> = { VERDE: "verde", AMARELO: "amarelo", VERMELHO: "vermelho", CINZA: "sem dados" };

export function ferramentasAgentes(telefone: string) {
  return {
    agentes_situacao: tool({
      description:
        "Situação da equipe de agentes de IA da SOMA (o mesmo painel /admin/agentes): para cada agente, estágio de carreira, semáforo geral, se rodou em dia, última rodada, cobertura, precisão, custo do mês e achados abertos. Com 'agente' preenchido, traz também a lista dos achados abertos dele (com o id, para achados_avaliar/achados_resolver). Use para 'como estão os agentes?', 'o Heimdall achou algo?', 'tem alerta?'. Gratuito.",
      inputSchema: z.object({
        agente: z.string().optional().describe("Chave do agente para detalhar os achados (ex.: heimdall). Omitir para o resumo de todos."),
      }),
      execute: async ({ agente }) => {
        if (!ehDono(telefone)) return { erro: "Painel dos agentes liberado só para o número do dono." };
        const db = createAdminClient();
        const boletins = await carregarBoletins(db);
        const equipe = boletins.map((b) => ({
          chave: b.agente.chave,
          nome: b.agente.nome,
          missao: b.agente.missao,
          estagio: b.agente.status_carreira,
          semaforo: COR[b.geral],
          pontualidade: b.pontualidade.texto,
          ultimoSinal: b.ultimoSinal,
          ultimaRodada: b.ultimaExecucao
            ? { em: b.ultimaExecucao.iniciado_em, status: b.ultimaExecucao.status, achadosNovos: b.ultimaExecucao.achados_novos, erro: b.ultimaExecucao.erro }
            : null,
          cobertura: b.cobertura.texto,
          precisao: b.precisao.texto,
          custoMes: b.custo.texto,
          achadosAbertos: b.abertos,
        }));

        let achados: unknown[] | undefined;
        if (agente) {
          const { data, error } = await db
            .from("agente_achados")
            .select("id, gravidade, categoria, titulo, detalhe, ocorrencias, primeira_vez, ultima_vez")
            .eq("agente", agente.toLowerCase())
            .eq("status", "ABERTO")
            .order("ultima_vez", { ascending: false })
            .limit(15);
          if (error) return { erro: error.message, equipe };
          achados = data ?? [];
        }
        return { agora: new Date().toISOString(), equipe, ...(achados ? { achadosAbertos: achados } : {}), painel: "/admin/agentes" };
      },
    }),
  };
}
