import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";

// A migração do Nibo entra aqui como rota EXATA, e não como prefixo
// /api/financeiro/: prefixo abriria de graça qualquer rota futura criada
// naquela pasta, que é exatamente o tipo de brecha que ninguém revisa depois.
// Ela se autentica sozinha por CRON_SECRET, igual aos crons.
const PUBLIC_ROUTES = [
  "/login",
  "/esqueci-senha",
  "/redefinir-senha",
  "/api/financeiro/migrar-nibo",
  // Webhook do Digisac — se autentica por DIGISAC_WEBHOOK_SECRET na URL
  // (ver app/api/digisac/webhook/route.ts). Rota exata, mesmo motivo acima.
  "/api/digisac/webhook",
  // Assistente da SOMA no WhatsApp (Cloud API da Meta) — se autentica pela
  // assinatura X-Hub-Signature-256 (ver app/api/whatsapp-assistente/webhook/route.ts).
  "/api/whatsapp-assistente/webhook",
  // Inscrição do app na conta do WhatsApp — protegida pelo verify token no cabeçalho.
  "/api/whatsapp-assistente/inscrever",
  // Política de privacidade — pública, exigida pela Meta para publicar o app do WhatsApp.
  "/privacidade",
  // Anotações do Gemini vindas do Apps Script (Relacionamento) — se autentica por
  // RELACIONAMENTO_GEMINI_SECRET (ver app/api/relacionamento/gemini/route.ts).
  "/api/relacionamento/gemini",
  // Blocos de uso enviados pelo agente de cada máquina (Produtividade) — se
  // autentica pelo token do dispositivo (ver app/api/produtividade/ingest/route.ts).
  "/api/produtividade/ingest",
  // Prints enviados pelo agente — mesmo token do dispositivo.
  "/api/produtividade/captura",
  // Instalação do agente: troca o código de instalação pelo token (quem chama
  // ainda não tem token) e baixa o executável, na instalação e na atualização.
  "/api/produtividade/parear",
  "/agente/SomaAgente.exe",
];
// /api/cron/ e /api/rotina-fechamento/ não usam sessão de usuário — se
// autenticam sozinhas via CRON_SECRET (ver route.ts de cada uma, e
// lib/internal-auth.ts), porque quem chama pode ser o Vercel Cron ou uma
// chamada direta (curl/chat), não um navegador logado. Sem essa exceção,
// o middleware redireciona a chamada pro /login antes de a rota
// conseguir checar o token — as rotas de rotina-fechamento ainda aceitam
// staff logado normalmente (ver autorizarRotinaFechamento), essa
// exceção só evita o redirect pra quem não tem sessão nenhuma.
const PUBLIC_PREFIXES = ["/auth/", "/api/cron/", "/api/rotina-fechamento/"];

function isPublicRoute(pathname: string) {
  return (
    PUBLIC_ROUTES.includes(pathname) ||
    PUBLIC_PREFIXES.some((prefix) => pathname.startsWith(prefix))
  );
}

export async function updateSession(request: NextRequest) {
  let supabaseResponse = NextResponse.next({ request });

  const supabase = createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    {
      cookies: {
        getAll() {
          return request.cookies.getAll();
        },
        setAll(cookiesToSet) {
          cookiesToSet.forEach(({ name, value }) =>
            request.cookies.set(name, value),
          );
          supabaseResponse = NextResponse.next({ request });
          cookiesToSet.forEach(({ name, value, options }) =>
            supabaseResponse.cookies.set(name, value, options),
          );
        },
      },
    },
  );

  // getUser() valida o token com o Supabase Auth (não confia só no cookie).
  const {
    data: { user },
  } = await supabase.auth.getUser();

  const path = request.nextUrl.pathname;

  if (!user && !isPublicRoute(path)) {
    const url = request.nextUrl.clone();
    url.pathname = "/login";
    url.searchParams.set("next", path);
    return NextResponse.redirect(url);
  }

  if (user && (path === "/login" || path === "/esqueci-senha")) {
    const url = request.nextUrl.clone();
    url.pathname = "/";
    url.search = "";
    return NextResponse.redirect(url);
  }

  return supabaseResponse;
}
