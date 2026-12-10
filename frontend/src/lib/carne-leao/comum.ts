// Módulo Carnê-Leão (docs/carne-leao.md) — tipos, regras e CSV do eCAC.
// Sem "server-only": usado nas telas e no servidor.

export const NOME_ANALISTA = "Aslan";

/** Suspeita de despesa pessoal acima disto vai para a equipe (decisão de 10/12/2026). */
export const LIMITE_PESSOAL = 100;

export type Lista = "P10" | "P11" | "FORA";

export type Conta = {
  id: string;
  chave: string;
  descricao: string;
  lista: Lista;
  codigo_ecac: string | null;
  oficial: boolean;
  ordem: number;
  dica: string | null;
  ativa: boolean;
};

export type Situacao = "PENDENTE" | "CONFIRMADO_REGRA" | "CONFIRMADO_IA" | "CONFIRMADO_EQUIPE" | "DESCARTADO" | "HISTORICO";

export const SITUACAO_ROTULO: Record<Situacao, string> = {
  PENDENTE: "Precisa de você",
  CONFIRMADO_REGRA: "Regra",
  CONFIRMADO_IA: NOME_ANALISTA,
  CONFIRMADO_EQUIPE: "Equipe",
  DESCARTADO: "Descartado",
  HISTORICO: "Histórico",
};

export const CONFIRMADAS: Situacao[] = ["CONFIRMADO_REGRA", "CONFIRMADO_IA", "CONFIRMADO_EQUIPE", "HISTORICO"];

export type Alerta = { codigo: string; mensagem: string };

/** Alertas que impedem a confirmação automática. */
export const ALERTAS_BLOQUEANTES = new Set([
  "DUPLICIDADE",
  "PESSOAL_ACIMA_LIMITE",
  "CONTA_DUVIDA",
  "DATA_FORA_COMPETENCIA",
  "SEM_DATA",
  "ILEGIVEL",
  "ASLAN",
]);

export const LISTA_ROTULO: Record<Lista, string> = { P10: "Dedutível", P11: "Não dedutível", FORA: "Fora do livro" };

export const LISTA_CLASSE: Record<Lista, string> = {
  P10: "bg-teal-50 text-teal-700 dark:bg-teal-950 dark:text-teal-300",
  P11: "bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300",
  FORA: "bg-orange-50 text-orange-700 dark:bg-orange-950 dark:text-orange-300",
};

export const TIPOS_DOCUMENTO = [
  "BOLETO",
  "RECIBO",
  "NFSE",
  "NFE",
  "CUPOM",
  "PIX",
  "TED",
  "FATURA",
  "DARF",
  "GUIA",
  "CONTRACHEQUE",
  "CONTRATO",
  "OUTRO",
] as const;
export type TipoDocumento = (typeof TIPOS_DOCUMENTO)[number];

export const OCUPACOES: { codigo: string; rotulo: string }[] = [
  { codigo: "225", rotulo: "Médico" },
  { codigo: "226", rotulo: "Odontólogo" },
  { codigo: "228", rotulo: "Enfermeiro" },
  { codigo: "229", rotulo: "Nutricionista" },
  { codigo: "230", rotulo: "Fonoaudiólogo" },
  { codigo: "231", rotulo: "Fisioterapeuta" },
  { codigo: "232", rotulo: "Terapeuta ocupacional" },
  { codigo: "255", rotulo: "Psicólogo" },
];

// ----------------------------------------------------------------- datas

const MESES = ["jan", "fev", "mar", "abr", "mai", "jun", "jul", "ago", "set", "out", "nov", "dez"];
const MESES_LONGOS = ["janeiro", "fevereiro", "março", "abril", "maio", "junho", "julho", "agosto", "setembro", "outubro", "novembro", "dezembro"];

export function rotuloMes(competencia: string, longo = false): string {
  const [a, m] = competencia.split("-").map(Number);
  return `${(longo ? MESES_LONGOS : MESES)[m - 1]}/${a}`;
}
export function mesCurto(m: number): string {
  return MESES[m - 1];
}

export function competenciaDaData(iso: string): string {
  return iso.slice(0, 7);
}

export function validaCompetencia(c: string | null | undefined): c is string {
  return !!c && /^\d{4}-(0[1-9]|1[0-2])$/.test(c);
}

export function dataBr(iso: string): string {
  return `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}`;
}

/** "DD/MM/AAAA" → "AAAA-MM-DD" (null se inválida). */
export function dataIso(br: string): string | null {
  const m = br.trim().match(/^(\d{2})\/(\d{2})\/(\d{4})$/);
  if (!m) return null;
  const iso = `${m[3]}-${m[2]}-${m[1]}`;
  const d = new Date(`${iso}T12:00:00Z`);
  return Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== iso ? null : iso;
}

export function diasEntre(a: string, b: string): number {
  return Math.abs(Date.parse(`${a}T12:00:00Z`) - Date.parse(`${b}T12:00:00Z`)) / 86_400_000;
}

export const r2 = (n: number) => Math.round(n * 100) / 100;

export function brl(v: number): string {
  return v.toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
}

// ------------------------------------------------------------- texto/nomes

/** Minúsculas, sem acento e só letras/dígitos/espaço — para comparar nomes. */
export function chaveNome(s: string | null | undefined): string {
  return (s ?? "")
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/\b(ltda|me|epp|eireli|s\/?a|sa)\b/g, " ")
    .replace(/[^a-z0-9 ]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function soDigitos(s: string | null | undefined): string | null {
  const d = (s ?? "").replace(/\D/g, "");
  return d.length === 11 || d.length === 14 ? d : null;
}

// ------------------------------------------------------------- regras

export type Regra = {
  id: string;
  company_id: string | null;
  contraparte_documento: string | null;
  nome_contem: string | null;
  valor: number | null;
  conta_id: string;
};

/** Regra do próprio cliente vence a global; documento vence nome. */
export function acharRegra(
  regras: Regra[],
  companyId: string,
  l: { contraparte_documento: string | null; contraparte_nome: string | null; descricao: string; valor: number },
): Regra | null {
  const doc = soDigitos(l.contraparte_documento);
  const nome = chaveNome(`${l.contraparte_nome ?? ""} ${l.descricao}`);
  const candidatas = regras.filter((r) => {
    if (r.company_id && r.company_id !== companyId) return false;
    if (r.valor != null && Math.abs(Number(r.valor) - l.valor) > 0.005) return false;
    if (r.contraparte_documento) return !!doc && r.contraparte_documento === doc;
    return !!r.nome_contem && nome.includes(chaveNome(r.nome_contem));
  });
  const peso = (r: Regra) => (r.company_id ? 4 : 0) + (r.contraparte_documento ? 2 : 0) + (r.valor != null ? 1 : 0);
  return candidatas.sort((a, b) => peso(b) - peso(a))[0] ?? null;
}

// ------------------------------------------------------------- decisão

export type Confianca = "ALTA" | "MEDIA" | "BAIXA";

/** Situação inicial de um lançamento lido: confirma sozinho quando dá. */
export function decidirSituacao(p: { regra: boolean; confianca: Confianca | null; alertas: Alerta[] }): Situacao {
  const bloqueia = p.alertas.some((a) => ALERTAS_BLOQUEANTES.has(a.codigo));
  if (p.regra && !p.alertas.some((a) => a.codigo === "DUPLICIDADE")) return "CONFIRMADO_REGRA";
  if (!bloqueia && p.confianca === "ALTA") return "CONFIRMADO_IA";
  return "PENDENTE";
}

type ParaDuplicidade = { id: string; data: string; valor: number; contraparte_documento: string | null; contraparte_nome: string | null; situacao: string };

/** O mesmo pagamento já lançado (boleto + Pix, nota + recibo)? */
export function acharDuplicado<T extends ParaDuplicidade>(novo: Omit<ParaDuplicidade, "id" | "situacao">, existentes: T[]): T | null {
  const doc = soDigitos(novo.contraparte_documento);
  const nome = chaveNome(novo.contraparte_nome);
  for (const e of existentes) {
    if (e.situacao === "DESCARTADO") continue;
    if (Math.abs(Number(e.valor) - novo.valor) > 0.005) continue;
    if (diasEntre(e.data, novo.data) > 5) continue;
    const eDoc = soDigitos(e.contraparte_documento);
    const eNome = chaveNome(e.contraparte_nome);
    const mesmo =
      (doc && eDoc && doc === eDoc) ||
      (nome && eNome && (nome.includes(eNome) || eNome.includes(nome))) ||
      (!doc && !eDoc && (!nome || !eNome));
    if (mesmo) return e;
  }
  return null;
}

// ------------------------------------------------------------- CSV eCAC

/** Texto livre do Histórico: sem acento, sem ; nem aspas (pedido do Wellington). */
export function normalizarTexto(s: string): string {
  return s
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[;"'`]/g, " ")
    .replace(/[^A-Za-z0-9 .,/()\-]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 255);
}

export function valorCsv(n: number): string {
  return n.toFixed(2).replace(".", ",");
}

export type LinhaPagamento = {
  data: string; // ISO
  codigo: string; // P10.01.00002
  valor: number;
  historico: string;
  multa: number | null;
  juros: number | null;
};

/**
 * Bloco Pagamentos (7 campos, sem cabeçalho): data;código;valor;histórico;
 * multa;juros;competência. Competência SEMPRE vazia — o eCAC recusou 100% das
 * linhas com o campo preenchido (teste real de 20/08/2026). UTF-8, CRLF.
 */
export function montarCsvPagamentos(linhas: LinhaPagamento[]): string {
  for (const l of linhas) {
    if (!/^P1[01]\.\d{2}\.\d{5}$/.test(l.codigo)) throw new Error(`Código inválido no CSV: ${l.codigo}`);
  }
  return linhas
    .slice()
    .sort((a, b) => a.data.localeCompare(b.data))
    .map((l) =>
      [
        dataBr(l.data),
        l.codigo,
        valorCsv(l.valor),
        normalizarTexto(l.historico),
        l.multa ? valorCsv(l.multa) : "",
        l.juros ? valorCsv(l.juros) : "",
        "",
      ].join(";"),
    )
    .join("\r\n")
    .concat(linhas.length ? "\r\n" : "");
}

/** Lê um CSV de Pagamentos do eCAC (o nosso ou outro no mesmo layout). */
export function lerCsvPagamentos(texto: string): { linhas: LinhaPagamento[]; ignoradas: number } {
  const linhas: LinhaPagamento[] = [];
  let ignoradas = 0;
  for (const bruta of texto.replace(/^﻿/, "").split(/\r?\n/)) {
    if (!bruta.trim()) continue;
    const c = bruta.split(";");
    const data = dataIso(c[0] ?? "");
    const codigo = (c[1] ?? "").trim().toUpperCase();
    const valor = Number((c[2] ?? "").trim().replace(/\./g, "").replace(",", "."));
    if (!data || !/^P1[01]\.\d{2}\.\d{5}$/.test(codigo) || !(valor > 0)) {
      ignoradas++;
      continue;
    }
    const num = (s: string | undefined) => {
      const n = Number((s ?? "").trim().replace(/\./g, "").replace(",", "."));
      return n > 0 ? n : null;
    };
    linhas.push({ data, codigo, valor: r2(valor), historico: (c[3] ?? "").trim(), multa: num(c[4]), juros: num(c[5]) });
  }
  return { linhas, ignoradas };
}

/** Código completo do eCAC de uma conta para um cliente (de-para ou padrão). */
export function codigoPagamento(conta: Pick<Conta, "lista" | "codigo_ecac">, depara?: string | null): string | null {
  if (conta.lista === "FORA") return null;
  const codigo = depara ?? conta.codigo_ecac;
  return codigo ? `${conta.lista}.${codigo}` : null;
}

// ------------------------------------------------------------- esteira

export type EstadoEtapa = "ok" | "pendente" | "problema" | "ia" | "na";
export type Etapa = { chave: string; nome: string; estado: EstadoEtapa; titulo: string; detalhe?: string };
