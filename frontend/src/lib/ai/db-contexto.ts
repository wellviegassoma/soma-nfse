import "server-only";
import { AsyncLocalStorage } from "node:async_hooks";
import type { SupabaseClient } from "@supabase/supabase-js";
import { createClient } from "@/lib/supabase/server";

// As ferramentas de lib/ai/tools.ts nasceram para o chat da tela, onde há
// sessão (cookie) e o cliente com RLS do usuário logado. O Assistente do
// WhatsApp (docs/assistente-whatsapp.md) roda num webhook, sem cookie: ali o
// número já foi validado contra a lista de autorizados e o perfil precisa ter
// "empresas.ver" global, e as ferramentas recebem o cliente por este contexto.
// Fora de comDb() nada muda: continua createClient() com RLS.
const armazenamento = new AsyncLocalStorage<SupabaseClient>();

export function comDb<T>(db: SupabaseClient, fn: () => Promise<T>): Promise<T> {
  return armazenamento.run(db, fn);
}

export async function clienteDoContexto(): Promise<SupabaseClient> {
  return armazenamento.getStore() ?? (await createClient());
}
