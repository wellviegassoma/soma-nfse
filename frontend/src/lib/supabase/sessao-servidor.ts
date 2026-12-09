import "server-only";
import { AsyncLocalStorage } from "node:async_hooks";
import { createClient as createSupabaseClient, type SupabaseClient } from "@supabase/supabase-js";
import { createAdminClient } from "@/lib/supabase/admin";
import { fetchComAlertaLimite } from "@/lib/supabase/alerta-limite";

// Sessão de usuário aberta pelo servidor, para quem não chega por navegador.
//
// Hoje só o Assistente da SOMA no WhatsApp usa: quando a pessoa responde
// "emitir", a nota sai pelo mesmo issueNfse da tela, que pede usuário logado
// (permissões, RLS, auditoria). Aqui o servidor abre uma sessão de verdade
// para AQUELE usuário (link mágico gerado e trocado na hora, sem e-mail) e
// createClient() (lib/supabase/server.ts) devolve esse cliente enquanto o
// callback roda. Assim a emissão enxerga exatamente o que a pessoa enxerga
// no sistema — nem mais (não é service role), nem menos.
//
// Quem chama é responsável por ter identificado a pessoa antes (no WhatsApp:
// assinatura da Meta + número na lista + perfil ativo). A sessão é encerrada
// no fim.

const armazenamento = new AsyncLocalStorage<SupabaseClient>();

export function clienteDaSessaoServidor(): SupabaseClient | null {
  return armazenamento.getStore() ?? null;
}

export async function comoUsuario<T>(email: string, fn: () => Promise<T>): Promise<T> {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL!;
  const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!;
  const opcoes = {
    auth: { autoRefreshToken: false, persistSession: false, detectSessionInUrl: false },
    global: { fetch: fetchComAlertaLimite },
  };

  // generateLink não manda e-mail: só devolve o token, trocado logo abaixo.
  const { data: link, error: erroLink } = await createAdminClient().auth.admin.generateLink({ type: "magiclink", email });
  const tokenHash = link?.properties?.hashed_token;
  if (erroLink || !tokenHash) throw new Error(`Não abriu a sessão do usuário: ${erroLink?.message ?? "sem token"}`);

  const cliente = createSupabaseClient(url, anonKey, opcoes);
  const { data: sessao, error: erroOtp } = await cliente.auth.verifyOtp({ token_hash: tokenHash, type: "magiclink" });
  if (erroOtp || !sessao.session) throw new Error(`Não abriu a sessão do usuário: ${erroOtp?.message ?? "sem sessão"}`);

  try {
    return await armazenamento.run(cliente, fn);
  } finally {
    await cliente.auth.signOut({ scope: "local" }).catch(() => undefined);
  }
}
