// Leitura do texto do relatório de Situação Fiscal (SITFIS) — sem servidor,
// testável com os PDFs reais. Regras do formato documentadas na skill
// `situacao-fiscal` (testada em 221 relatórios, 02/09/2026):
// - cabeçalho/rodapé se repetem em cada página e precisam sair antes;
// - seções são linhas com 5+ "_" (o título é a linha sem os "_");
// - "Pendência - …" e "Omissão de …" = cobrável; "… com Exigibilidade
//   Suspensa" = parcelamento/débito suspenso (fica guardado, não alarma).

export type SecaoSitfis = {
  orgao: "RFB" | "PGFN" | "?";
  categoria: string;
  cobravel: boolean;
  itens: string[];
};

export type LeituraSitfis = { certidao: string | null; pendencias: SecaoSitfis[]; semPendencia: boolean };

const RUIDO = [
  /^MINIST[ÉE]RIO DA ECONOMIA/i,
  /^SECRETARIA ESPECIAL DA RECEITA FEDERAL/i,
  /^PROCURADORIA-GERAL DA FAZENDA NACIONAL\s+\d{2}\/\d{2}\/\d{4}/i,
  /^INFORMA[ÇC][ÕO]ES DE APOIO PARA EMISS[ÃA]O DE CERTID[ÃA]O/i,
  /^P[áa]gina:\s*\d+\s*\/\s*\d+/i,
  /^--\s*\d+\s+of\s+\d+\s*--$/i,
  /^(CNPJ|CPF):\s*[\d./-]+\s+-\s+[A-ZÀ-Ú]/,
  /^Final do Relat[óo]rio/i,
  /^Por meio do Integra Contador/i,
];

/** Começo de um item dentro de uma seção (o resto da linha e as seguintes são continuação). */
const INICIO_ITEM = [
  /^\d{2}\.\d\.\d{2}\.\d{6}-\d{2}\b/, // inscrição em dívida ativa (SIDA)
  /^Inscri[çc][ãa]o:\s*\S+/i,
  /^Parcelamento:\s*\S+/i,
  /^\d{6,}\s+\S/, // conta SISPAR
  /^\d{5}\.\d{3}\.\d{3}\/\d{4}-\d{2}/, // processo
  /^\d{4}-\d{2}\s/, // receita de débito SIEF (código-variação)
  /^\((Per[ií]odo|Ano)/i, // omissão de declaração
];

export function lerTextoSitfis(texto: string): LeituraSitfis {
  const linhas = texto
    .split(/\r?\n/)
    .map((l) => l.replace(/\s+/g, " ").trim())
    .filter((l) => l && !RUIDO.some((r) => r.test(l)));

  const certidaoLinha = linhas.find((l) => /^Certid[ãa]o (Negativa|Positiva)/i.test(l));
  const certidao = certidaoLinha ? certidaoLinha.replace(/:.*$/, "").trim() : null;

  type Bruta = { titulo: string; corpo: string[] };
  const secoes: Bruta[] = [];
  let atual: Bruta | null = null;
  for (const l of linhas) {
    if (/_{5,}/.test(l)) {
      atual = { titulo: l.replace(/_+/g, " ").replace(/\s+/g, " ").trim(), corpo: [] };
      secoes.push(atual);
    } else if (atual) atual.corpo.push(l);
  }

  let orgao: SecaoSitfis["orgao"] = "?";
  let semPendencia = false;
  const pendencias: SecaoSitfis[] = [];
  for (const s of secoes) {
    const t = s.titulo;
    if (/^Diagn[óo]stico Fiscal na Receita Federal e Procuradoria/i.test(t)) {
      semPendencia = true;
      continue;
    }
    if (/^Diagn[óo]stico Fiscal na Receita Federal/i.test(t)) {
      orgao = "RFB";
      continue;
    }
    if (/^Diagn[óo]stico Fiscal na Procuradoria/i.test(t)) {
      orgao = "PGFN";
      continue;
    }
    if (!t || orgao === "?") continue; // cadastro, sócios, certidão
    const cobravel = /^(Pend[êe]ncia|Omiss[ãa]o)/i.test(t);
    const suspensa = /Exigibilidade Suspensa/i.test(t);
    if (!cobravel && !suspensa) continue;

    const corpo = s.corpo.filter((l) => !/^(CNPJ|CPF|CEI):/i.test(l) && !/^(Inscri[çc][ãa]o Receita|Receita PA|Conta$|Processo Situa)/i.test(l));
    const itens: string[] = [];
    for (const l of corpo) {
      if (!itens.length || INICIO_ITEM.some((r) => r.test(l))) itens.push(l);
      else itens[itens.length - 1] += ` ${l}`;
    }
    // "BASE INDISPONÍVEL" = sistema da Receita fora do ar na hora do relatório, não é pendência.
    const reais = itens.filter((i) => !/^BASE INDISPON[ÍI]VEL$/i.test(i.trim()));
    if (itens.length && !reais.length) continue;
    if (!reais.length) reais.push("(seção sem detalhe)");
    pendencias.push({ orgao, categoria: t, cobravel, itens: reais.map((i) => i.slice(0, 300)) });
  }
  return { certidao, pendencias, semPendencia: semPendencia && !pendencias.length };
}

/** Identidade de um item para comparar um mês com o outro (sem valores, que mudam com juros). */
export function chaveItem(item: string): string {
  const id =
    item.match(/\d{2}\.\d\.\d{2}\.\d{6}-\d{2}/)?.[0] ??
    item.match(/Inscri[çc][ãa]o:\s*(\S+)/i)?.[1] ??
    item.match(/Parcelamento:\s*(\S+)/i)?.[1] ??
    item.match(/\d{5}\.\d{3}\.\d{3}\/\d{4}-\d{2}/)?.[0] ??
    item.match(/^\d{6,}/)?.[0];
  if (id) return id;
  // Débito SIEF / omissão: receita + período, sem números de valor.
  const receita = item.match(/^\d{4}-\d{2}/)?.[0] ?? "";
  const periodo =
    item.match(/\b\d{2}\/\d{4}\b/)?.[0] ?? item.match(/\d\s*º?\s*TRIM\/\d{4}/i)?.[0] ?? item.match(/\b(19|20)\d{2}\b/)?.[0] ?? "";
  return `${receita}|${periodo}|${item.replace(/[\d.,]+/g, "#").slice(0, 60)}`;
}
