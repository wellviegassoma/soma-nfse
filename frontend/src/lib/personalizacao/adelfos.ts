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

export type Socio = { id: string; nome: string };
export type Fonte = {
  id: string;
  nome: string;
  recebidoDireto: boolean;
  /**
   * Fonte paga "por recebimento" (Gestão OPME): a nota emitida no mês só gera
   * o imposto; o que entra para o sócio é o que a fonte pagou no mês, em
   * geral referente a outro mês. Fica fora do faturamento do quadro.
   */
  porRecebimento?: boolean;
};

export type RecebidoFonte = { valores: Record<string, number>; referencia: string; data: string | null };

export type NotaRelatorio = {
  /** notas_distribuidas.id; null = lançamento manual (sem nota). */
  notaId: string | null;
  numero: string;
  data: string | null;
  tomador: string;
  descricao: string;
  valor: number;
  fonte: string;
  /** Valor de cada sócio nesta nota (socioId → R$). */
  alocacao: Record<string, number>;
};

export type LinhaDespesa = { id: string; nome: string; valores: Record<string, number> };

export type Recebimento = { valor: number | null; data: string | null; obs: string };

export type DadosAdelfos = {
  versao: 1;
  socios: Socio[];
  fontes: Fonte[];
  /** Fração (0.1533 = 15,33%). */
  aliquota: number;
  notas: NotaRelatorio[];
  despesas: LinhaDespesa[];
  /** Imposto digitado à mão por sócio (null/ausente = faturamento × alíquota). */
  impostosManual: Record<string, number | null>;
  /** "Valor já recebido" digitado à mão por sócio (null/ausente = soma das fontes recebidas direto). */
  recebidoManual: Record<string, number | null>;
  /** Pagamento recebido na conta da empresa, por fonte. */
  recebimentos: Record<string, Recebimento>;
  /** Fontes por recebimento (OPME): quanto cada sócio recebeu no mês, referente a qual mês. */
  recebidoPorFonte: Record<string, RecebidoFonte>;
  observacoes: string;
};

/** Linha de notas_distribuidas que o relatório usa. */
export type NotaSistema = {
  id: string;
  numero: string | null;
  data_emissao: string | null;
  competencia: string | null;
  tomador_cnpj: string | null;
  tomador_nome: string | null;
  valor_servico: number | null;
  descricao_servico: string | null;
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
const REGRAS_FONTE: { fonte: string; padrao: RegExp }[] = [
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

export function normalizar(texto: string): string {
  return texto
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toUpperCase();
}

export function arred(v: number): number {
  return Math.round((v + Number.EPSILON) * 100) / 100;
}

function slugFonte(nome: string): string {
  return (
    "t-" +
    normalizar(nome)
      .replace(/[^A-Z0-9]+/g, "-")
      .replace(/^-|-$/g, "")
      .toLowerCase()
      .slice(0, 40)
  );
}

/** Fonte da nota pelo tomador. Tomador CPF (ou sem documento) = Paciente PF. */
export function classificarFonte(nota: Pick<NotaSistema, "tomador_cnpj" | "tomador_nome">, fontes: Fonte[]): {
  fonte: string;
  nova?: Fonte;
} {
  const nome = normalizar(nota.tomador_nome ?? "");
  for (const r of REGRAS_FONTE) {
    if (r.padrao.test(nome) && fontes.some((f) => f.id === r.fonte)) return { fonte: r.fonte };
  }
  // Fonte criada antes (tomador PJ sem regra) — casa pelo nome.
  const existente = fontes.find((f) => f.id === slugFonte(nota.tomador_nome ?? ""));
  if (existente) return { fonte: existente.id };

  const doc = (nota.tomador_cnpj ?? "").replace(/\D/g, "");
  if (doc.length !== 14) return { fonte: "paciente-pf" };

  const nova: Fonte = { id: slugFonte(nota.tomador_nome ?? doc), nome: nota.tomador_nome ?? doc, recebidoDireto: false };
  return { fonte: nova.id, nova };
}

function parseValorBR(s: string): number | null {
  const limpo = s.replace(/\./g, "").replace(",", ".");
  const n = Number(limpo);
  return Number.isFinite(n) ? n : null;
}

/**
 * Sócio(s) da nota pela descrição. Procura "DR/DRA <nome>" (se não achar,
 * o primeiro nome solto). Um sócio só → nota inteira dele. Mais de um →
 * tenta ler "R$ x" depois de cada nome; só aceita se a soma bater com o
 * valor da nota. Sem certeza → alocação vazia (a equipe divide na tela).
 */
export function alocarPorDescricao(descricao: string, valor: number, socios: Socio[]): Record<string, number> {
  const texto = normalizar(descricao);
  const achar = (comTitulo: boolean) => {
    const achados: { socio: string; pos: number; fim: number }[] = [];
    for (const s of socios) {
      const nome = normalizar(s.nome).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      const re = new RegExp(comTitulo ? `\\bDR[A]?\\.?\\s+${nome}\\b` : `\\b${nome}\\b`, "g");
      let m: RegExpExecArray | null;
      while ((m = re.exec(texto))) achados.push({ socio: s.id, pos: m.index, fim: m.index + m[0].length });
    }
    return achados.sort((a, b) => a.pos - b.pos);
  };
  let achados = achar(true);
  if (achados.length === 0) achados = achar(false);

  const distintos = [...new Set(achados.map((a) => a.socio))];
  if (distintos.length === 0) return {};
  if (distintos.length === 1) return { [distintos[0]]: arred(valor) };

  // Vários sócios: valor depois de cada menção (até a próxima menção).
  const alocacao: Record<string, number> = {};
  for (let i = 0; i < achados.length; i++) {
    const trecho = texto.slice(achados[i].fim, achados[i + 1]?.pos ?? texto.length);
    const m = trecho.match(/R\$\s*([\d.]+,\d{2})/);
    if (!m) return {};
    const v = parseValorBR(m[1]);
    if (v === null) return {};
    alocacao[achados[i].socio] = arred((alocacao[achados[i].socio] ?? 0) + v);
  }
  const soma = Object.values(alocacao).reduce((a, b) => a + b, 0);
  return Math.abs(soma - valor) <= 0.05 ? alocacao : {};
}

export function notaDoSistema(n: NotaSistema, dados: Pick<DadosAdelfos, "fontes" | "socios">): {
  nota: NotaRelatorio;
  novaFonte?: Fonte;
} {
  const valor = arred(Number(n.valor_servico ?? 0));
  const { fonte, nova } = classificarFonte(n, dados.fontes);
  return {
    nota: {
      notaId: n.id,
      numero: n.numero ?? "",
      data: (n.data_emissao ?? n.competencia ?? "").slice(0, 10) || null,
      tomador: n.tomador_nome ?? "",
      descricao: n.descricao_servico ?? "",
      valor,
      fonte,
      alocacao: alocarPorDescricao(n.descricao_servico ?? "", valor, dados.socios),
    },
    novaFonte: nova,
  };
}

function ordenarNotas(notas: NotaRelatorio[]): NotaRelatorio[] {
  return [...notas].sort((a, b) => {
    if (!a.notaId !== !b.notaId) return a.notaId ? -1 : 1; // manuais no fim
    const na = Number(a.numero), nb = Number(b.numero);
    if (Number.isFinite(na) && Number.isFinite(nb) && na !== nb) return na - nb;
    return a.numero.localeCompare(b.numero);
  });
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

export type Sincronizacao = {
  dados: DadosAdelfos;
  novas: number;
  alteradas: number;
  /** Notas do relatório que não estão mais no sistema (canceladas ou de outra competência). */
  sumiram: NotaRelatorio[];
};

/**
 * Traz as notas atuais do sistema para o relatório sem perder o que a
 * equipe já ajustou: nota já presente mantém fonte e divisão (se o valor
 * mudou, reclassifica e conta como alterada); nota nova entra classificada;
 * nota que sumiu do sistema sai do relatório e é devolvida em `sumiram`.
 */
export function sincronizarNotas(dados: DadosAdelfos, notasSistema: NotaSistema[]): Sincronizacao {
  const fontes = [...dados.fontes];
  const porId = new Map(dados.notas.filter((n) => n.notaId).map((n) => [n.notaId!, n]));
  const notas: NotaRelatorio[] = [];
  let novas = 0;
  let alteradas = 0;

  for (const ns of notasSistema) {
    const existente = porId.get(ns.id);
    const valor = arred(Number(ns.valor_servico ?? 0));
    if (existente && Math.abs(existente.valor - valor) < 0.005) {
      notas.push(existente);
      porId.delete(ns.id);
      continue;
    }
    const { nota, novaFonte } = notaDoSistema(ns, { fontes, socios: dados.socios });
    if (novaFonte && !fontes.some((f) => f.id === novaFonte.id)) fontes.push(novaFonte);
    if (existente) {
      alteradas++;
      porId.delete(ns.id);
    } else {
      novas++;
    }
    notas.push(nota);
  }

  const manuais = dados.notas.filter((n) => !n.notaId);
  return {
    dados: { ...dados, fontes, notas: ordenarNotas([...notas, ...manuais]) },
    novas,
    alteradas,
    sumiram: [...porId.values()],
  };
}

/** A nota foi dividida inteira entre os sócios? */
export function notaFechada(n: NotaRelatorio): boolean {
  const soma = Object.values(n.alocacao).reduce((a, b) => a + (Number(b) || 0), 0);
  return Math.abs(soma - n.valor) <= 0.009;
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
