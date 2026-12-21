import "server-only";

// Modelos de mensagem da Meta: o único jeito de o Alfred escrever primeiro
// quando a pessoa não falou com ele nas últimas 24 h. São curtos de propósito
// (variável de modelo não aceita quebra de linha): o texto completo vai quando
// a pessoa toca no botão, o que reabre a janela.

export const MODELO_RESUMO = "alfred_resumo_diario";
export const MODELO_ALERTA = "alfred_alerta_urgente";

const WABA_PADRAO = "3558478504541929"; // docs/assistente-whatsapp.md

const DEFINICOES = [
  {
    name: MODELO_RESUMO,
    corpo: "Bom dia, {{1}}. O resumo de hoje do SOMA Gestão está pronto: {{2}}. Toque no botão abaixo para ler.",
    exemplo: ["Wellington", "4 achado(s) novo(s) dos agentes e 3 para decidir"],
    botao: "Ver resumo",
  },
  {
    name: MODELO_ALERTA,
    corpo: "Alerta do SOMA Gestão: {{1}}. Toque no botão abaixo para ver os detalhes.",
    exemplo: ["2 alertas novos"],
    botao: "Ver alerta",
  },
];

export type SituacaoModelo = { nome: string; situacao: string; motivo: string | null; categoria: string | null };

function api() {
  const token = process.env.WHATSAPP_ASSISTENTE_TOKEN;
  if (!token) throw new Error("WHATSAPP_ASSISTENTE_TOKEN não configurado.");
  const versao = process.env.WHATSAPP_GRAPH_VERSION || "v23.0";
  const waba = process.env.WHATSAPP_ASSISTENTE_WABA_ID || WABA_PADRAO;
  return { url: `https://graph.facebook.com/${versao}/${waba}/message_templates`, headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" } };
}

async function lerErro(r: Response): Promise<string> {
  const j = (await r.json().catch(() => null)) as { error?: { message?: string; error_user_msg?: string } } | null;
  return `Meta respondeu ${r.status}: ${j?.error?.error_user_msg ?? j?.error?.message ?? "sem detalhe"}`.slice(0, 400);
}

export async function situacaoModelos(): Promise<SituacaoModelo[]> {
  const { url, headers } = api();
  const r = await fetch(`${url}?fields=name,status,category,rejected_reason&limit=100`, { headers, cache: "no-store", signal: AbortSignal.timeout(8000) });
  if (!r.ok) throw new Error(await lerErro(r));
  const { data } = (await r.json()) as { data?: { name: string; status: string; category?: string; rejected_reason?: string }[] };
  return DEFINICOES.map((d) => {
    const m = (data ?? []).find((x) => x.name === d.name);
    const motivo = m?.rejected_reason && m.rejected_reason !== "NONE" ? m.rejected_reason : null;
    return { nome: d.name, situacao: m?.status ?? "NAO_ENVIADO", motivo, categoria: m?.category ?? null };
  });
}

/** Envia para aprovação os que ainda não existem na conta. */
export async function enviarModelosParaAprovacao(): Promise<{ enviados: string[]; erros: string[] }> {
  const { url, headers } = api();
  const faltam = new Set((await situacaoModelos()).filter((m) => m.situacao === "NAO_ENVIADO").map((m) => m.nome));
  const enviados: string[] = [];
  const erros: string[] = [];
  for (const d of DEFINICOES.filter((x) => faltam.has(x.name))) {
    const r = await fetch(url, {
      method: "POST",
      headers,
      signal: AbortSignal.timeout(20_000),
      body: JSON.stringify({
        name: d.name,
        language: "pt_BR",
        category: "UTILITY",
        components: [
          { type: "BODY", text: d.corpo, example: { body_text: [d.exemplo] } },
          { type: "BUTTONS", buttons: [{ type: "QUICK_REPLY", text: d.botao }] },
        ],
      }),
    });
    if (r.ok) enviados.push(d.name);
    else erros.push(`${d.name}: ${await lerErro(r)}`);
  }
  return { enviados, erros };
}
