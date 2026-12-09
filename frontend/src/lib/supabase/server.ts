import { createServerClient } from "@supabase/ssr";
import { cookies } from "next/headers";
import { fetchComAlertaLimite } from "@/lib/supabase/alerta-limite";
import { clienteDaSessaoServidor } from "@/lib/supabase/sessao-servidor";

function clienteDoCookie(cookieStore: Awaited<ReturnType<typeof cookies>>) {
  return createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    {
      global: { fetch: fetchComAlertaLimite },
      cookies: {
        getAll() {
          return cookieStore.getAll();
        },
        setAll(cookiesToSet) {
          try {
            cookiesToSet.forEach(({ name, value, options }) =>
              cookieStore.set(name, value, options),
            );
          } catch {
            // Chamado de um Server Component — o proxy.ts já cuida de renovar a sessão.
          }
        },
      },
    },
  );
}

export async function createClient(): Promise<ReturnType<typeof clienteDoCookie>> {
  // Sessão aberta pelo servidor (lib/supabase/sessao-servidor.ts — "emitir"
  // pelo WhatsApp). Fora dela, nada muda: cookie do navegador, como sempre.
  const daSessaoServidor = clienteDaSessaoServidor();
  if (daSessaoServidor) return daSessaoServidor as unknown as ReturnType<typeof clienteDoCookie>;

  return clienteDoCookie(await cookies());
}
