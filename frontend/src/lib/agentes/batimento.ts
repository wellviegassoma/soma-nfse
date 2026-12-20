import "server-only";
import { createAdminClient } from "@/lib/supabase/admin";
import { autorizarChamadaInterna } from "@/lib/internal-auth";

// Prova de vida dos crons (docs/orquestrador.md, F0). Cada rota de
// /api/cron/* é exportada como `export const GET = comBatimento(executar)`:
// grava em cron_batimentos quando começou, quando terminou, o status HTTP e o
// erro. O Heimdall compara com o vercel.json — cron que não bateu na hora,
// que falhou ou que nunca terminou (a Vercel matou no maxDuration) vira achado.
//
// Chamada sem o CRON_SECRET não grava nada (senão qualquer um "provaria vida"
// batendo na URL); a rota responde 401 como sempre.
// Falha ao gravar o batimento nunca derruba o cron.

export function comBatimento(handler: (request: Request) => Promise<Response>) {
  return async function GET(request: Request): Promise<Response> {
    if (!autorizarChamadaInterna(request)) return handler(request);

    const url = new URL(request.url);
    const rota = url.pathname + url.search;
    const inicio = Date.now();
    const admin = createAdminClient();
    let id: string | null = null;
    try {
      const { data } = await admin.from("cron_batimentos").insert({ rota }).select("id").single();
      id = (data?.id as string | undefined) ?? null;
    } catch {
      id = null;
    }

    let status = 500;
    let erro: string | null = null;
    try {
      const resposta = await handler(request);
      status = resposta.status;
      if (status >= 400) erro = await lerErro(resposta);
      return resposta;
    } catch (e) {
      erro = e instanceof Error ? e.message : String(e);
      throw e;
    } finally {
      if (id) {
        await admin
          .from("cron_batimentos")
          .update({
            finalizado_em: new Date().toISOString(),
            http_status: status,
            ok: status < 400 && !erro,
            duracao_ms: Date.now() - inicio,
            erro: erro?.slice(0, 2000) ?? null,
          })
          .eq("id", id)
          .then(
            () => undefined,
            () => undefined,
          );
      }
    }
  };
}

/** Lê o corpo de uma cópia da resposta (a original segue intacta para a Vercel). */
async function lerErro(resposta: Response): Promise<string> {
  try {
    const texto = await resposta.clone().text();
    return texto.slice(0, 2000) || `HTTP ${resposta.status}`;
  } catch {
    return `HTTP ${resposta.status}`;
  }
}
