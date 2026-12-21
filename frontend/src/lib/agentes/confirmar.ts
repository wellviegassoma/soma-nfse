import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { acaoAtualOuNova, executarAcao, type AcaoGravada, type NivelAcao } from "@/lib/agentes/acoes";
import { aplicarFicha, type Ficha } from "@/lib/agentes/fabrica";

// "Confirmar" genérico do Alfred (docs/alfred-acoes.md, nível 2; decisão de
// 20/12/2026: uma palavra só; "emitir" segue valendo para nota).
// O modelo só PROPÕE: cria a ação pendente e o resumo vai para a pessoa. Quem
// executa é o código, aqui, depois do "confirmar" — e só a ação mostrada na
// última resposta, dentro da validade.

export const VALIDADE_CONFIRMAR_MS = 30 * 60 * 1000;
const COMANDO = /^(confirm(ar|o|a|ado|ada)?|pode confirmar)[.!\s]*$/i;

export function ehComandoConfirmar(texto: string): boolean {
  return COMANDO.test(texto.trim().replace(/[.!?…]+$/, ""));
}

type Executor = (db: SupabaseClient, payload: Record<string, unknown>, por: string) => Promise<{ texto: string; resultado: Record<string, unknown> }>;

/** O que cada tipo de ação faz depois do "confirmar". */
const EXECUTORES: Record<string, Executor> = {
  AGENTE_FICHA: async (db, payload, por) => {
    const ficha = payload.ficha as Ficha;
    const r = await aplicarFicha(db, ficha, por);
    return {
      texto: r.criado
        ? `Pronto, Sr. Wellington. *${ficha.nome}* foi contratado e está em estágio (chave: ${r.chave}). Ele aparece no painel de agentes.`
        : `Ajuste aplicado na ficha de *${ficha.nome}*.`,
      resultado: r,
    };
  },
};

/** Cria a ação pendente que espera o "confirmar". */
export async function proporAcao(
  db: SupabaseClient,
  a: { tipo: string; nivel: NivelAcao; descricao: string; payload: Record<string, unknown>; pedidoPor: string; entidadeId: string },
): Promise<AcaoGravada> {
  if (!EXECUTORES[a.tipo]) throw new Error(`Ação sem executor: ${a.tipo}`);
  return acaoAtualOuNova(db, {
    agente: "alfred",
    tipo: a.tipo,
    nivel: a.nivel,
    descricao: a.descricao,
    entidade: "alfred_proposta",
    entidadeId: a.entidadeId,
    payload: a.payload,
    canal: "WHATSAPP",
    pedidoPor: a.pedidoPor,
    validadeMs: VALIDADE_CONFIRMAR_MS,
  });
}

/** Executa a ação confirmada. Devolve o texto para a pessoa. */
export async function confirmarAcao(db: SupabaseClient, acaoId: string, por: string): Promise<string> {
  const { data } = await db
    .from("acoes_pendentes")
    .select("id, status, nivel, expira_em, executado_em, tipo, payload, pedido_por")
    .eq("id", acaoId)
    .maybeSingle();
  if (!data) return "Não achei a proposta para confirmar. Peça de novo.";
  if (data.pedido_por !== por) return "Essa proposta não é sua para confirmar.";
  const executor = EXECUTORES[data.tipo as string];
  if (!executor) return "Essa proposta não tem como ser executada por aqui.";
  const acao = data as unknown as AcaoGravada;
  // Nível 3 pelo WhatsApp foi liberado para o dono (20/12/2026), mas ainda não
  // há ação de nível 3 aqui: quando houver, a exceção do dono entra em
  // executarAcao (hoje ele recusa nível 3 fora do sistema) — sem mascarar a via.
  const r = await executarAcao(db, acao, { por, via: "WHATSAPP_PALAVRA" }, async () => {
    const saida = await executor(db, (data.payload as Record<string, unknown>) ?? {}, por);
    return { saida, registro: { executou: true, resultado: saida.resultado } };
  });
  if (r.estado === "EXECUTADA" || r.estado === "FALHOU") return r.saida.texto;
  if (r.estado === "EM_ANDAMENTO") return "Já estou executando isso, um instante.";
  if (r.estado === "VENCIDA") return "A confirmação venceu (vale 30 min). Peça de novo.";
  return "Essa proposta já foi tratada. Peça de novo se precisar.";
}
