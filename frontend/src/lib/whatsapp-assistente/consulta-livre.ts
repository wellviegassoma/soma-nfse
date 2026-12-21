import "server-only";
import { tool } from "ai";
import { z } from "zod";
import { ehDono } from "./integra";
import type { ContextoDono } from "./acoes-dono";

// Consulta livre do Alfred (docs/alfred-poderes.md, B — 20/12/2026). Só o dono.
// A segurança está no banco (fase_du): papel alfred_leitor sem colunas de
// segredo, transação só leitura, uma consulta SELECT por vez, limite de linhas.

const MAX_CARACTERES = 20000;

async function auditar(ctx: ContextoDono, consulta: string, linhas: number | null, erro: string | null) {
  try {
    await ctx.db.from("audit_logs").insert({
      user_id: ctx.profileId,
      action: "ALFRED_CONSULTA_LIVRE",
      entity: "banco",
      entity_id: null,
      new_value: { consulta: consulta.slice(0, 4000), linhas, erro },
      user_agent: "whatsapp-cloud-api",
    });
  } catch {
    // auditoria nunca derruba a resposta
  }
}

export function ferramentasConsultaLivre(ctx: ContextoDono) {
  return {
    sistema_consultaLivre: tool({
      description:
        "Consulta LIVRE (só leitura) no banco do SOMA Gestão (Postgres, schema public), para o que as outras ferramentas não cobrem. Escreva UM SELECT (ou WITH). Não sabe a tabela/coluna? Descubra antes com: select table_name, column_name, data_type from information_schema.columns where table_schema = 'public' and table_name ilike '%parte%' (só aparecem as tabelas e colunas que você pode ler). Tabelas principais: companies (empresas: legal_name, trade_name, codigo_cliente, tax_regime, ativa), notas_distribuidas (notas), tarefas, certificates, legalizacao_*, extratos_mensais, fin_* (financeiro da SOMA), irpf_*, carne_leao_*. Prefira agregar (count, sum, group by) a trazer linhas cruas. Até 500 linhas. Senhas, credenciais e arquivos cifrados não são acessíveis. Gratuito.",
      inputSchema: z.object({
        consulta: z.string().min(8).max(8000).describe("Um único SELECT/WITH, sem ponto e vírgula no meio."),
        limite: z.number().int().min(1).max(500).optional().describe("Máximo de linhas (padrão 200)."),
      }),
      execute: async ({ consulta, limite }) => {
        if (!ehDono(ctx.telefone)) return { erro: "Consulta livre liberada só para o número do dono." };
        const { data, error } = await ctx.db.rpc("alfred_consulta_livre", { consulta, limite: limite ?? 200 });
        if (error) {
          await auditar(ctx, consulta, null, error.message);
          return { erro: error.message, dica: "Confira nomes de tabela/coluna no information_schema e tente de novo." };
        }
        const linhas = Array.isArray(data) ? data : [];
        await auditar(ctx, consulta, linhas.length, null);
        // Resultado grande: manda as primeiras linhas que cabem e avisa.
        let tamanho = 2;
        const amostra: unknown[] = [];
        for (const l of linhas) {
          tamanho += JSON.stringify(l).length + 1;
          if (tamanho > MAX_CARACTERES) break;
          amostra.push(l);
        }
        return amostra.length < linhas.length
          ? { linhas: linhas.length, cortado: true, aviso: "Resultado grande: só as primeiras linhas. Agregue ou filtre mais.", amostra }
          : { linhas: linhas.length, resultado: linhas };
      },
    }),
  };
}
