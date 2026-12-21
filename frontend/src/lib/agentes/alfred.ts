import "server-only";
import { createAdminClient } from "@/lib/supabase/admin";
import { finalizarExecucao, iniciarExecucao } from "@/lib/agentes/registro";
import { responderMensagem, type MensagemRecebida, type Telemetria } from "@/lib/whatsapp-assistente/responder";

// Alfred = o assistente do WhatsApp (docs/orquestrador.md, decisão de 19/12).
// Cada mensagem respondida vira uma execução do Alfred: quem pediu, o que
// usou, quanto custou, se deu erro. Número fora da lista e mensagem repetida
// não entram (não houve atendimento). Falha no registro nunca afeta a resposta.

export async function responderComRegistro(m: MensagemRecebida): Promise<string> {
  const t: Telemetria = {};
  const inicio = new Date();
  let resultado = "erro";
  let erro: string | null = null;
  try {
    resultado = await responderMensagem(m, t);
    return resultado;
  } catch (e) {
    erro = e instanceof Error ? e.message : String(e);
    throw e;
  } finally {
    if (t.profileId) await registrar(t, inicio, resultado, erro ?? t.erro ?? null).catch(() => undefined);
  }
}

async function registrar(t: Telemetria, inicio: Date, resultado: string, erro: string | null) {
  const db = createAdminClient();
  const id = await iniciarExecucao(db, "alfred", "PEDIDO", t.profileId);
  // O início real foi antes (a resposta já terminou): corrige para medir a duração.
  await db.from("agente_execucoes").update({ iniciado_em: inicio.toISOString() }).eq("id", id);
  await finalizarExecucao(db, id, {
    status: erro ? "ERRO" : "OK",
    custoUsd: t.custoUsd ?? 0,
    resumo: {
      canal: "whatsapp",
      tipo: t.tipo ?? null,
      resultado,
      ferramentas: t.ferramentas ?? [],
      modelo: t.modelo ?? null,
      ...(t.emitidas != null ? { emitidas: t.emitidas } : {}),
      ...(t.transcricao ? { transcricao: t.transcricao } : {}),
    },
    erro,
  });
}
