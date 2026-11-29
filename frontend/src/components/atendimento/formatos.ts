// Formatos de data/hora do inbox, no mesmo padrão do Digisac:
// hoje → "14:05"; ontem → "Ontem"; últimos 6 dias → "quinta-feira";
// antes disso → "19/11/2026".

const FUSO = "America/Sao_Paulo";

function chaveDia(data: Date) {
  return data.toLocaleDateString("pt-BR", { timeZone: FUSO });
}

export function formatarDataLista(iso: string | null | undefined) {
  if (!iso) return "";
  const data = new Date(iso);
  const agora = new Date();
  if (chaveDia(data) === chaveDia(agora)) return formatarHora(iso);
  const ontem = new Date(agora.getTime() - 86_400_000);
  if (chaveDia(data) === chaveDia(ontem)) return "Ontem";
  if (agora.getTime() - data.getTime() < 6 * 86_400_000) {
    return data.toLocaleDateString("pt-BR", { weekday: "long", timeZone: FUSO });
  }
  return data.toLocaleDateString("pt-BR", { day: "2-digit", month: "2-digit", year: "numeric", timeZone: FUSO });
}

export function formatarHora(iso: string, comSegundos = false) {
  return new Date(iso).toLocaleTimeString("pt-BR", {
    hour: "2-digit",
    minute: "2-digit",
    ...(comSegundos ? { second: "2-digit" } : {}),
    timeZone: FUSO,
  });
}

// Rótulo do chip de data entre as mensagens ("27/11/2026").
export function formatarDiaChip(iso: string) {
  return new Date(iso).toLocaleDateString("pt-BR", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    timeZone: FUSO,
  });
}

export function mesmoDia(a: string, b: string) {
  return chaveDia(new Date(a)) === chaveDia(new Date(b));
}

export function iniciais(nome: string) {
  const partes = nome.trim().split(/\s+/).filter((p) => /\p{L}/u.test(p));
  if (partes.length === 0) return "?";
  const primeira = partes[0].charAt(0);
  const ultima = partes.length > 1 ? partes[partes.length - 1].charAt(0) : "";
  return (primeira + ultima).toUpperCase();
}

// Quebra o texto em pedaços de texto puro e links, pra exibir URL clicável
// sem usar dangerouslySetInnerHTML.
export function separarLinks(texto: string): { tipo: "texto" | "link"; valor: string }[] {
  const partes: { tipo: "texto" | "link"; valor: string }[] = [];
  const regex = /https?:\/\/[^\s<>"]+/g;
  let ultimo = 0;
  for (const achado of texto.matchAll(regex)) {
    const inicio = achado.index ?? 0;
    if (inicio > ultimo) partes.push({ tipo: "texto", valor: texto.slice(ultimo, inicio) });
    partes.push({ tipo: "link", valor: achado[0] });
    ultimo = inicio + achado[0].length;
  }
  if (ultimo < texto.length) partes.push({ tipo: "texto", valor: texto.slice(ultimo) });
  return partes;
}
