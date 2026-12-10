// Relatório sob medida — 088 ADELFOS MEDICAL LTDA: separação por sócio.
//
// Substitui a planilha "Separação por nota oficial.xlsx" (uma aba por mês):
// as notas emitidas no mês são separadas por médico (Leonardo, Lucas,
// Ariel, Vitor) e por fonte (Unimed, Santa Teresa, Check-up/RAC, Paciente
// PF…). De cada sócio saem impostos (15,33% do faturamento, editável — a
// margem fica para o financeiro deles), contador, INSS e despesas. O que o
// médico já recebeu direto na conta PF (pacientes PF, ProAdiv etc.) abate do
// líquido; a diferença é o que a empresa repassa.
//
// Tudo é editável: a classificação automática só dá o ponto de partida.
// Lógica pura (sem servidor) — usada pela tela e pelo PDF.

import {
  arred,
  notaFechada,
  sincronizarNotas as sincronizarBase,
  type DadosBase,
  type Fonte,
  type LinhaDespesa,
  type NotaSistema,
  type RegraFonte,
  type Sincronizacao,
  type Socio,
} from "./separacao";

export {
  arred,
  normalizar,
  notaFechada,
  alocarPorDescricao,
  type Fonte,
  type LinhaDespesa,
  type NotaRelatorio,
  type NotaSistema,
  type Recebimento,
  type Socio,
} from "./separacao";

export type RecebidoFonte = { valores: Record<string, number>; referencia: string; data: string | null };

export type DadosAdelfos = DadosBase & {
  versao: 1;
  /** Fração (0.1533 = 15,33%). */
  aliquota: number;
  /** Imposto digitado à mão por sócio (null/ausente = faturamento × alíquota). */
  impostosManual: Record<string, number | null>;
  /** "Valor já recebido" digitado à mão por sócio (null/ausente = soma das fontes recebidas direto). */
  recebidoManual: Record<string, number | null>;
  /** Fontes por recebimento (OPME): quanto cada sócio recebeu no mês, referente a qual mês. */
  recebidoPorFonte: Record<string, RecebidoFonte>;
};

export const SOCIOS_PADRAO: Socio[] = [
  { id: "leonardo", nome: "Leonardo" },
  { id: "lucas", nome: "Lucas" },
  { id: "ariel", nome: "Ariel" },
  { id: "vitor", nome: "Vitor" },
];

export const FONTES_PADRAO: Fonte[] = [
  { id: "unimed", nome: "Unimed", recebidoDireto: false },
  { id: "santa-teresa", nome: "Santa Teresa", recebidoDireto: false },
  { id: "check-up", nome: "Check-up", recebidoDireto: false },
  { id: "gestao-opme", nome: "Gestão OPME", recebidoDireto: false, porRecebimento: true },
  { id: "smh", nome: "SMH", recebidoDireto: true },
  { id: "proadiv", nome: "ProAdiv", recebidoDireto: true },
  { id: "adventista", nome: "Asso. Adv. Sétimo Dia", recebidoDireto: true },
  { id: "madre-regina", nome: "Província Madre Regina", recebidoDireto: true },
  { id: "paciente-pf", nome: "Paciente PF", recebidoDireto: true },
];

// Tomador → fonte. Ordem importa (a primeira que casar vence).
const REGRAS_FONTE: RegraFonte[] = [
  { fonte: "unimed", padrao: /UNIMED/ },
  { fonte: "santa-teresa", padrao: /SANTA CATARINA|SANTA TERESA/ },
  { fonte: "check-up", padrao: /\bRAC SERVICOS|CHECK.?UP/ },
  { fonte: "gestao-opme", padrao: /OPME/ },
  { fonte: "smh", padrao: /\bSMH\b/ },
  { fonte: "proadiv", padrao: /PRO.?ADIV/ },
  { fonte: "adventista", padrao: /ADVENTISTA|SETIMO DIA/ },
  { fonte: "madre-regina", padrao: /MADRE REGINA/ },
];

// Valores de 2026 da planilha: contador por sócio e INSS do pró-labore
// (salário mínimo R$ 1.621 × 31% ÷ 4 sócios).
const INSS_SOCIO_2026 = Math.round(((1621 * 0.31) / 4) * 100) / 100;

export function despesasPadrao(): LinhaDespesa[] {
  return [
    { id: "contador", nome: "Contador", valores: { leonardo: 150, lucas: 150, ariel: 440, vitor: 150 } },
    {
      id: "inss",
      nome: "INSS",
      valores: { leonardo: INSS_SOCIO_2026, lucas: INSS_SOCIO_2026, ariel: INSS_SOCIO_2026, vitor: INSS_SOCIO_2026 },
    },
    { id: "despesas-adm-santa", nome: "Despesas Adm Santa", valores: {} },
    { id: "certificado", nome: "Certificado Digital PJ", valores: {} },
  ];
}

/**
 * Mês novo: parte da configuração do último mês salvo (sócios, fontes,
 * alíquota, despesas fixas) — ou do padrão — e classifica as notas.
 */
export function montarMes(notasSistema: NotaSistema[], anterior: DadosAdelfos | null): DadosAdelfos {
  const base: DadosAdelfos = {
    versao: 1,
    socios: anterior?.socios ?? SOCIOS_PADRAO,
    fontes: anterior?.fontes ?? FONTES_PADRAO,
    aliquota: anterior?.aliquota ?? 0.1533,
    notas: [],
    // Despesa variável (Adm Santa) não repete; o resto (contador, INSS…) sim.
    despesas: anterior
      ? anterior.despesas.map((d) => (d.id === "despesas-adm-santa" ? { ...d, valores: {} } : d))
      : despesasPadrao(),
    impostosManual: {},
    recebidoManual: {},
    recebimentos: {},
    recebidoPorFonte: {},
    observacoes: "",
  };
  return sincronizarNotas(base, notasSistema).dados;
}

/** Notas atuais do sistema no relatório, mantendo o que a equipe já dividiu. */
export function sincronizarNotas(dados: DadosAdelfos, notasSistema: NotaSistema[]): Sincronizacao<DadosAdelfos> {
  return sincronizarBase(dados, notasSistema, REGRAS_FONTE);
}

export type BlocoRecebimento = {
  fonte: Fonte;
  /** Notas emitidas no mês para esta fonte (só geram imposto). */
  emitido: Record<string, number>;
  imposto: Record<string, number>;
  /** Recebido da fonte no mês (de notas de outros meses). */
  recebido: Record<string, number>;
  /** recebido − imposto: entra no líquido do sócio. */
  resultado: Record<string, number>;
  referencia: string;
  data: string | null;
  totais: { emitido: number; imposto: number; recebido: number; resultado: number };
};

export type Quadro = {
  /** Fontes normais com algum valor no mês (na ordem configurada). */
  porFonte: { fonte: Fonte; valores: Record<string, number>; total: number }[];
  /** Fontes por recebimento (OPME) — bloco à parte. */
  porRecebimento: BlocoRecebimento[];
  faturamento: Record<string, number>;
  impostos: Record<string, number>;
  impostosCalculado: Record<string, number>;
  despesas: { linha: LinhaDespesa; total: number }[];
  totalDescontos: Record<string, number>;
  /** Soma dos blocos por recebimento (recebido − imposto). */
  resultadoRecebimento: Record<string, number>;
  liquido: Record<string, number>;
  recebido: Record<string, number>;
  recebidoCalculado: Record<string, number>;
  diferenca: Record<string, number>;
  totais: {
    faturamento: number;
    impostos: number;
    descontos: number;
    resultadoRecebimento: number;
    liquido: number;
    recebido: number;
    diferenca: number;
  };
  /** Valor das notas ainda não divididas entre os sócios. */
  semDono: number;
  notasPendentes: number;
};

const soma = (r: Record<string, number>) => arred(Object.values(r).reduce((a, b) => a + b, 0));

export function calcularQuadro(d: DadosAdelfos): Quadro {
  const ids = d.socios.map((s) => s.id);
  const zero = () => Object.fromEntries(ids.map((i) => [i, 0])) as Record<string, number>;
  const arredR = (r: Record<string, number>) => Object.fromEntries(Object.entries(r).map(([k, v]) => [k, arred(v)]));

  const porFonteMap = new Map<string, Record<string, number>>();
  let semDono = 0;
  let notasPendentes = 0;
  for (const n of d.notas) {
    const linha = porFonteMap.get(n.fonte) ?? zero();
    let alocado = 0;
    for (const id of ids) {
      const v = Number(n.alocacao[id]) || 0;
      linha[id] += v;
      alocado += v;
    }
    porFonteMap.set(n.fonte, linha);
    if (!notaFechada(n)) {
      notasPendentes++;
      semDono += n.valor - alocado;
    }
  }

  const fontesOrdenadas: Fonte[] = [
    ...d.fontes,
    // Fonte usada numa nota mas apagada da configuração — não some do quadro.
    ...[...porFonteMap.keys()]
      .filter((id) => !d.fontes.some((f) => f.id === id))
      .map((id) => ({ id, nome: id, recebidoDireto: false })),
  ];

  const porFonte = fontesOrdenadas
    .filter((f) => !f.porRecebimento && porFonteMap.has(f.id))
    .map((f) => {
      const valores = arredR(porFonteMap.get(f.id)!);
      return { fonte: f, valores, total: soma(valores) };
    });

  const porRecebimento: BlocoRecebimento[] = fontesOrdenadas
    .filter((f) => f.porRecebimento)
    .map((f) => {
      const emitido = arredR(porFonteMap.get(f.id) ?? zero());
      const info = d.recebidoPorFonte[f.id];
      const recebido = Object.fromEntries(ids.map((id) => [id, arred(Number(info?.valores[id]) || 0)]));
      const imposto = Object.fromEntries(ids.map((id) => [id, arred(emitido[id] * d.aliquota)]));
      const resultado = Object.fromEntries(ids.map((id) => [id, arred(recebido[id] - imposto[id])]));
      return {
        fonte: f,
        emitido,
        imposto,
        recebido,
        resultado,
        referencia: info?.referencia ?? "",
        data: info?.data ?? null,
        totais: { emitido: soma(emitido), imposto: soma(imposto), recebido: soma(recebido), resultado: soma(resultado) },
      };
    });

  const faturamento = zero();
  const recebidoCalculado = zero();
  const resultadoRecebimento = zero();
  for (const linha of porFonte) {
    for (const id of ids) {
      faturamento[id] += linha.valores[id];
      if (linha.fonte.recebidoDireto) recebidoCalculado[id] += linha.valores[id];
    }
  }
  for (const b of porRecebimento) for (const id of ids) resultadoRecebimento[id] += b.resultado[id];

  const impostosCalculado = zero();
  const impostos = zero();
  const totalDescontos = zero();
  const liquido = zero();
  const recebido = zero();
  const diferenca = zero();
  for (const id of ids) {
    faturamento[id] = arred(faturamento[id]);
    recebidoCalculado[id] = arred(recebidoCalculado[id]);
    resultadoRecebimento[id] = arred(resultadoRecebimento[id]);
    impostosCalculado[id] = arred(faturamento[id] * d.aliquota);
    const manual = d.impostosManual[id];
    impostos[id] = manual === null || manual === undefined ? impostosCalculado[id] : arred(manual);
    const desp = d.despesas.reduce((a, l) => a + (Number(l.valores[id]) || 0), 0);
    totalDescontos[id] = arred(impostos[id] + desp);
    liquido[id] = arred(faturamento[id] - totalDescontos[id] + resultadoRecebimento[id]);
    const rManual = d.recebidoManual[id];
    recebido[id] = rManual === null || rManual === undefined ? recebidoCalculado[id] : arred(rManual);
    diferenca[id] = arred(liquido[id] - recebido[id]);
  }

  return {
    porFonte,
    porRecebimento,
    faturamento,
    impostos,
    impostosCalculado,
    despesas: d.despesas.map((linha) => ({
      linha,
      total: arred(ids.reduce((a, id) => a + (Number(linha.valores[id]) || 0), 0)),
    })),
    totalDescontos,
    resultadoRecebimento,
    liquido,
    recebido,
    recebidoCalculado,
    diferenca,
    totais: {
      faturamento: soma(faturamento),
      impostos: soma(impostos),
      descontos: soma(totalDescontos),
      resultadoRecebimento: soma(resultadoRecebimento),
      liquido: soma(liquido),
      recebido: soma(recebido),
      diferenca: soma(diferenca),
    },
    semDono: arred(semDono),
    notasPendentes,
  };
}

/** Lê o jsonb gravado (tolerante a campo faltando). */
export function lerDados(raw: unknown): DadosAdelfos | null {
  if (!raw || typeof raw !== "object" || (raw as { versao?: unknown }).versao !== 1) return null;
  const r = raw as Partial<DadosAdelfos>;
  return {
    versao: 1,
    socios: r.socios?.length ? r.socios : SOCIOS_PADRAO,
    // Meses salvos antes da regra da OPME (10/12/2026): OPME passa a ser por recebimento.
    fontes: (r.fontes?.length ? r.fontes : FONTES_PADRAO).map((f) =>
      f.id === "gestao-opme" && f.porRecebimento === undefined ? { ...f, porRecebimento: true } : f,
    ),
    aliquota: typeof r.aliquota === "number" ? r.aliquota : 0.1533,
    notas: r.notas ?? [],
    despesas: r.despesas ?? despesasPadrao(),
    impostosManual: r.impostosManual ?? {},
    recebidoManual: r.recebidoManual ?? {},
    recebimentos: r.recebimentos ?? {},
    recebidoPorFonte: r.recebidoPorFonte ?? {},
    observacoes: r.observacoes ?? "",
  };
}
