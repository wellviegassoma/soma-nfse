import "server-only";
import { tool } from "ai";
import { z } from "zod";
import { anotarMemoria, arquivarMemoria, contarPropostas, curto, memoriasAtivas } from "@/lib/agentes/memoria";
import { ehDono } from "./integra";
import type { ContextoDono } from "./acoes-dono";

// Memória do Alfred pelo WhatsApp (docs/alfred-memoria.md). Só o Wellington
// ensina (decisão de 20/12): estas ferramentas só existem para o número do dono.

// Nada de segredo ou documento na memória: ela vai para o prompt a cada conversa.
const SENSIVEL = /\b(senha|password|token|api[\s_-]?key|chave pix|cart[aã]o de cr[eé]dito|cvv)\b|\d{11,}/i;

async function auditar(ctx: ContextoDono, acao: string, detalhe: Record<string, unknown>) {
  try {
    await ctx.db.from("audit_logs").insert({
      user_id: ctx.profileId,
      action: "ALFRED_MEMORIA",
      entity: "agente_memoria",
      entity_id: (detalhe.id as string | undefined) ?? null,
      new_value: { acao, ...detalhe },
      user_agent: "whatsapp-cloud-api",
    });
  } catch {
    // auditoria nunca derruba a resposta
  }
}

export function ferramentasMemoria(ctx: ContextoDono) {
  const barrado = () => (ehDono(ctx.telefone) ? null : { erro: "Só o Wellington ensina o Alfred." });

  return {
    memoria_anotar: tool({
      description:
        "Guarda na memória algo que o Wellington ensinou (\"anota\", \"guarda isso\", \"lembra que…\", ou \"sim\" quando você perguntou se devia guardar). Vale na hora. Escreva o conteúdo como uma regra curta e autoexplicativa, em 1ª pessoa do Wellington quando for preferência dele (ex.: \"Relatório para mim: pendências primeiro\"). Depois confirme em uma linha o que guardou. Nunca guarde senha, token, dado bancário ou número de documento.",
      inputSchema: z.object({
        conteudo: z.string().min(3).max(500).describe("A memória, numa frase curta e completa."),
        tipo: z.enum(["PREFERENCIA", "DECISAO", "REGRA", "FATO"]),
        escopo: z
          .enum(["WELLINGTON", "GERAL"])
          .describe("WELLINGTON = como ele quer as coisas para ele; GERAL = vale para a SOMA toda."),
      }),
      execute: async ({ conteudo, tipo, escopo }) => {
        const b = barrado();
        if (b) return b;
        if (SENSIVEL.test(conteudo)) return { erro: "Parece senha, token ou número de documento: isso não vai para a memória." };
        try {
          const m = await anotarMemoria(ctx.db, {
            conteudo,
            tipo,
            escopo,
            profileId: ctx.profileId,
            origemRef: { conversaId: ctx.conversaId },
          });
          await auditar(ctx, "anotar", { id: m.id, conteudo: m.conteudo });
          return { guardada: true, codigo: curto(m.id), conteudo: m.conteudo, tipo: m.tipo, escopo: m.escopo };
        } catch (e) {
          return { erro: `Não consegui guardar: ${e instanceof Error ? e.message : String(e)}` };
        }
      },
    }),

    memoria_listar: tool({
      description:
        "Lista o que está guardado na memória (ativas) e quantas propostas esperam aprovação no painel. Use para \"o que você sabe de mim?\", \"o que você lembra?\" ou para achar o código antes de esquecer algo.",
      inputSchema: z.object({}),
      execute: async () => {
        const b = barrado();
        if (b) return b;
        const [ativas, propostas] = await Promise.all([memoriasAtivas(ctx.db), contarPropostas(ctx.db)]);
        return {
          ativas: ativas.map((m) => ({ codigo: curto(m.id), conteudo: m.conteudo, tipo: m.tipo, escopo: m.escopo })),
          propostasParaAprovar: propostas,
          painel: `${ctx.site}/admin/agentes/memoria`,
        };
      },
    }),

    memoria_esquecer: tool({
      description:
        "Arquiva uma memória (\"esquece aquilo de…\", \"isso não vale mais\"). Use o código entre colchetes da memória; se não tiver certeza de qual é, chame memoria_listar e confirme com ele antes. Arquivar não apaga: dá para reativar pelo painel.",
      inputSchema: z.object({ codigo: z.string().min(4).describe("Código curto (8 caracteres) ou id da memória.") }),
      execute: async ({ codigo }) => {
        const b = barrado();
        if (b) return b;
        try {
          const m = await arquivarMemoria(ctx.db, codigo.trim());
          if (!m) return { erro: "Não achei memória ativa com esse código." };
          await auditar(ctx, "esquecer", { id: m.id, conteudo: m.conteudo });
          return { arquivada: true, conteudo: m.conteudo };
        } catch (e) {
          return { erro: `Não consegui arquivar: ${e instanceof Error ? e.message : String(e)}` };
        }
      },
    }),
  };
}
