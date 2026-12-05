import { NextResponse } from "next/server";
import { verifyTokenValido } from "@/lib/whatsapp-assistente/meta";

// Inscreve o app do Assistente na conta do WhatsApp (WABA) para a Meta
// passar a entregar as mensagens no webhook: POST /{waba}/subscribed_apps.
// Sem isso o painel da Meta mostra as mensagens, mas nada chega aqui.
// Usado uma vez por conta (de novo ao trocar o número de teste pelo
// definitivo, se a conta mudar). Protegido pelo WHATSAPP_ASSISTENTE_VERIFY_TOKEN
// no cabeçalho x-verify-token; o token da Meta nunca sai do servidor.
// Ver docs/assistente-whatsapp.md.

export async function POST(request: Request) {
  if (!verifyTokenValido(request.headers.get("x-verify-token"))) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }
  const waba = new URL(request.url).searchParams.get("waba") ?? "";
  if (!/^\d{5,25}$/.test(waba)) return NextResponse.json({ error: "waba inválida" }, { status: 400 });

  const token = process.env.WHATSAPP_ASSISTENTE_TOKEN;
  if (!token) return NextResponse.json({ error: "WHATSAPP_ASSISTENTE_TOKEN não configurado" }, { status: 500 });
  const versao = process.env.WHATSAPP_GRAPH_VERSION || "v23.0";
  const url = `https://graph.facebook.com/${versao}/${waba}/subscribed_apps`;
  const cab = { Authorization: `Bearer ${token}` };

  const inscrever = await fetch(url, { method: "POST", headers: cab });
  const resultado = await inscrever.json().catch(() => null);
  const lista = await fetch(url, { headers: cab }).then((r) => r.json()).catch(() => null);

  return NextResponse.json({ inscricao: { status: inscrever.status, resposta: resultado }, appsInscritos: lista });
}
