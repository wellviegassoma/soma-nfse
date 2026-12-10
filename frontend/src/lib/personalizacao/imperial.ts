// Relatório sob medida — 414 IMPERIAL RADIOLOGIA LTDA: separação por sócio
// com retenção.
//
// Substitui a planilha "Separação por nota.xlsx". Dois sócios (Dr Leonardo
// Habib e Dra Maria Gabriela); fontes Guenka HST (sempre do Leonardo — a
// nota não diz o médico), Fundação Octacílio (FASE) e Unimed. Imposto por
// tributo sobre o faturamento de cada sócio — ISS 2%, PIS 0,65%, COFINS 3%,
// CSLL 2,88%, IRPJ 4,8% (13,33%, sem margem) — dividido em "retido na fonte"
// (o que o tomador já descontou, lido da nota) e "a pagar em guia". Contador
// e INSS são preenchidos à mão todo mês.
//
// Tudo é editável. Lógica pura (sem servidor) — usada pela tela e pelo PDF.

import {
  arred,
  pendencias,
  retidoPorSocio,
  somaValores,
  somarPorFonte,
  sincronizarNotas as sincronizarBase,
  type DadosBase,
  type Fonte,
  type LinhaDespesa,
  type NotaSistema,
  type RegraFonte,
  type Retencoes,
  type Sincronizacao,
  type Socio,
} from "./separacao";

export type Tributo = "iss" | "pis" | "cofins" | "csll" | "irpj";

export const TRIBUTOS: { id: Tributo; nome: string; retencao: keyof Retencoes; nomeRetencao: string }[] = [
  { id: "iss", nome: "ISS", retencao: "iss", nomeRetencao: "ISS retido" },
  { id: "pis", nome: "PIS", retencao: "pis", nomeRetencao: "PIS retido" },
  { id: "cofins", nome: "COFINS", retencao: "cofins", nomeRetencao: "COFINS retida" },
  { id: "csll", nome: "CSLL", retencao: "csll", nomeRetencao: "CSLL retida" },
  // O IRRF retido na nota abate o IRPJ.
  { id: "irpj", nome: "IRPJ", retencao: "irrf", nomeRetencao: "IRRF retido" },
];

export type DadosImperial = DadosBase & {
  versao: 1;
  /** Frações por tributo (0.02 = 2%). */
  aliquotas: Record<Tributo, number>;
  /** Retido digitado à mão por tributo e sócio (ausente/null = o que veio das notas). */
  retidoManual: Partial<Record<Tributo, Record<string, number | null>>>;
};

export const SOCIOS_PADRAO: Socio[] = [
  { id: "leonardo", nome: "Dr. Leonardo Habib", busca: "Leonardo" },
  { id: "maria-gabriela", nome: "Dra. Maria Gabriela", busca: "Maria Gabriela" },
];

export const FONTES_PADRAO: Fonte[] = [
  { id: "guenka", nome: "Guenka HST", recebidoDireto: false, socioPadrao: "leonardo" },
  { id: "fundacao-octacilio", nome: "Fund. Octacílio FASE", recebidoDireto: false },
  { id: "unimed", nome: "Unimed", recebidoDireto: false },
];

const REGRAS_FONTE: RegraFonte[] = [
  { fonte: "guenka", padrao: /GUENKA/ },
  { fonte: "fundacao-octacilio", padrao: /OCTACILIO|\bFASE\b/ },
  { fonte: "unimed", padrao: /UNIMED/ },
];

export const ALIQUOTAS_PADRAO: Record<Tributo, number> = {
  iss: 0.02,
  pis: 0.0065,
  cofins: 0.03,
  csll: 0.0288,
  irpj: 0.048,
};

export function despesasPadrao(): LinhaDespesa[] {
  return [
    { id: "contador", nome: "Contador", valores: {} },
    { id: "inss", nome: "INSS", valores: {} },
  ];
}

export function sincronizarNotas(dados: DadosImperial, notasSistema: NotaSistema[]): Sincronizacao<DadosImperial> {
  return sincronizarBase(dados, notasSistema, REGRAS_FONTE);
}

/** Mês novo: herda sócios, fontes, alíquotas e despesas (contador/INSS) do último mês salvo. */
export function montarMes(notasSistema: NotaSistema[], anterior: DadosImperial | null): DadosImperial {
  const base: DadosImperial = {
    versao: 1,
    socios: anterior?.socios ?? SOCIOS_PADRAO,
    fontes: anterior?.fontes ?? FONTES_PADRAO,
    aliquotas: anterior?.aliquotas ?? ALIQUOTAS_PADRAO,
    notas: [],
    despesas: anterior?.despesas ?? despesasPadrao(),
    retidoManual: {},
    recebimentos: {},
    observacoes: "",
  };
  return sincronizarNotas(base, notasSistema).dados;
}

export type LinhaTributo = {
  tributo: (typeof TRIBUTOS)[number];
  devido: Record<string, number>;
  retido: Record<string, number>;
  retidoCalculado: Record<string, number>;
  aPagar: Record<string, number>;
  totais: { devido: number; retido: number; aPagar: number };
};

export type QuadroImperial = {
  porFonte: ReturnType<typeof somarPorFonte>;
  faturamento: Record<string, number>;
  tributos: LinhaTributo[];
  impostos: Record<string, number>;
  retido: Record<string, number>;
  aPagar: Record<string, number>;
  despesas: { linha: LinhaDespesa; total: number }[];
  totalDespesas: Record<string, number>;
  /** Faturamento − retido: o que os tomadores depositam. */
  esperadoNaConta: Record<string, number>;
  liquido: Record<string, number>;
  /** Retido por fonte (todas as notas), para conferir o que caiu na conta. */
  retidoPorFonte: Record<string, number>;
  totais: {
    faturamento: number;
    impostos: number;
    retido: number;
    aPagar: number;
    despesas: number;
    esperadoNaConta: number;
    liquido: number;
  };
  semDono: number;
  notasPendentes: number;
};

export function calcularQuadro(d: DadosImperial): QuadroImperial {
  const ids = d.socios.map((s) => s.id);
  const zero = () => Object.fromEntries(ids.map((i) => [i, 0])) as Record<string, number>;
  const porFonte = somarPorFonte(d);
  const faturamento = zero();
  for (const l of porFonte) for (const id of ids) faturamento[id] = arred(faturamento[id] + l.valores[id]);

  const retNotas = retidoPorSocio(d);
  const tributos: LinhaTributo[] = TRIBUTOS.map((t) => {
    const devido = zero(),
      retido = zero(),
      retidoCalculado = zero(),
      aPagar = zero();
    for (const id of ids) {
      devido[id] = arred(faturamento[id] * (d.aliquotas[t.id] ?? 0));
      retidoCalculado[id] = retNotas[id]?.[t.retencao] ?? 0;
      const manual = d.retidoManual[t.id]?.[id];
      retido[id] = manual === null || manual === undefined ? retidoCalculado[id] : arred(manual);
      aPagar[id] = arred(devido[id] - retido[id]);
    }
    return {
      tributo: t,
      devido,
      retido,
      retidoCalculado,
      aPagar,
      totais: { devido: somaValores(devido), retido: somaValores(retido), aPagar: somaValores(aPagar) },
    };
  });

  const impostos = zero(),
    retido = zero(),
    aPagar = zero(),
    totalDespesas = zero(),
    esperadoNaConta = zero(),
    liquido = zero();
  for (const id of ids) {
    for (const t of tributos) {
      impostos[id] += t.devido[id];
      retido[id] += t.retido[id];
      aPagar[id] += t.aPagar[id];
    }
    impostos[id] = arred(impostos[id]);
    retido[id] = arred(retido[id]);
    aPagar[id] = arred(aPagar[id]);
    totalDespesas[id] = arred(d.despesas.reduce((a, l) => a + (Number(l.valores[id]) || 0), 0));
    esperadoNaConta[id] = arred(faturamento[id] - retido[id]);
    liquido[id] = arred(faturamento[id] - impostos[id] - totalDespesas[id]);
  }

  const retidoPorFonte: Record<string, number> = {};
  for (const n of d.notas) {
    if (!n.retido) continue;
    const r = n.retido;
    retidoPorFonte[n.fonte] = arred((retidoPorFonte[n.fonte] ?? 0) + r.iss + r.pis + r.cofins + r.csll + r.irrf);
  }

  const { notasPendentes, semDono } = pendencias(d.notas);
  return {
    porFonte,
    faturamento,
    tributos,
    impostos,
    retido,
    aPagar,
    despesas: d.despesas.map((linha) => ({
      linha,
      total: arred(ids.reduce((a, id) => a + (Number(linha.valores[id]) || 0), 0)),
    })),
    totalDespesas,
    esperadoNaConta,
    liquido,
    retidoPorFonte,
    totais: {
      faturamento: somaValores(faturamento),
      impostos: somaValores(impostos),
      retido: somaValores(retido),
      aPagar: somaValores(aPagar),
      despesas: somaValores(totalDespesas),
      esperadoNaConta: somaValores(esperadoNaConta),
      liquido: somaValores(liquido),
    },
    semDono,
    notasPendentes,
  };
}

/** Lê o jsonb gravado (tolerante a campo faltando). */
export function lerDados(raw: unknown): DadosImperial | null {
  if (!raw || typeof raw !== "object" || (raw as { versao?: unknown }).versao !== 1) return null;
  const r = raw as Partial<DadosImperial>;
  return {
    versao: 1,
    socios: r.socios?.length ? r.socios : SOCIOS_PADRAO,
    fontes: r.fontes?.length ? r.fontes : FONTES_PADRAO,
    aliquotas: { ...ALIQUOTAS_PADRAO, ...(r.aliquotas ?? {}) },
    notas: r.notas ?? [],
    despesas: r.despesas ?? despesasPadrao(),
    retidoManual: r.retidoManual ?? {},
    recebimentos: r.recebimentos ?? {},
    observacoes: r.observacoes ?? "",
  };
}
