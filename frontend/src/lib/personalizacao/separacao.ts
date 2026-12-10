// Base comum dos relatórios "separação por sócio" da Personalização
// (Adelfos 088, Imperial 414…): as notas emitidas no mês são separadas por
// fonte (pelo tomador) e por sócio (pelo nome do médico na descrição), e a
// equipe ajusta o que a classificação automática não resolveu.
//
// Cada cliente tem seu arquivo (adelfos.ts, imperial.ts) com as regras de
// fonte, o padrão de sócios e o cálculo do quadro. Lógica pura (sem servidor).

export type Socio = {
  id: string;
  nome: string;
  /** Nome procurado na descrição da nota (padrão: `nome`). Ex.: "Maria Gabriela". */
  busca?: string;
};

export type Fonte = {
  id: string;
  nome: string;
  /** O médico recebe direto na conta PF (entra em "já recebido"). */
  recebidoDireto: boolean;
  /**
   * Fonte paga "por recebimento" (Gestão OPME da Adelfos): a nota emitida no
   * mês só gera o imposto; o que entra para o sócio é o que a fonte pagou no
   * mês. Fica fora do faturamento do quadro.
   */
  porRecebimento?: boolean;
  /** Sócio que fica com a nota quando a descrição não diz o médico (ex.: Guenka → Leonardo). */
  socioPadrao?: string;
};

/** Retenções na fonte de uma nota (R$). */
export type Retencoes = { iss: number; pis: number; cofins: number; csll: number; irrf: number };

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
  /** Retido pelo tomador, como veio na nota (só relatórios que usam retenção). */
  retido?: Retencoes;
};

export type LinhaDespesa = { id: string; nome: string; valores: Record<string, number> };

export type Recebimento = { valor: number | null; data: string | null; obs: string };

/** Campos que todo relatório de separação tem. */
export type DadosBase = {
  socios: Socio[];
  fontes: Fonte[];
  notas: NotaRelatorio[];
  despesas: LinhaDespesa[];
  /** Pagamento recebido na conta da empresa, por fonte. */
  recebimentos: Record<string, Recebimento>;
  observacoes: string;
};

/** Linha de notas_distribuidas que os relatórios usam. */
export type NotaSistema = {
  id: string;
  numero: string | null;
  data_emissao: string | null;
  competencia: string | null;
  tomador_cnpj: string | null;
  tomador_nome: string | null;
  valor_servico: number | null;
  descricao_servico: string | null;
  valor_issqn?: number | null;
  tipo_retencao_issqn?: number | null;
  valor_ret_csll?: number | null;
  valor_ret_irrf?: number | null;
};

/** Tomador → fonte. Ordem importa (a primeira que casar vence). */
export type RegraFonte = { fonte: string; padrao: RegExp };

export function normalizar(texto: string): string {
  return texto
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toUpperCase();
}

export function arred(v: number): number {
  return Math.round((v + Number.EPSILON) * 100) / 100;
}

export const somaValores = (r: Record<string, number>) => arred(Object.values(r).reduce((a, b) => a + b, 0));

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
export function classificarFonte(
  nota: Pick<NotaSistema, "tomador_cnpj" | "tomador_nome">,
  fontes: Fonte[],
  regras: RegraFonte[],
): { fonte: string; nova?: Fonte } {
  const nome = normalizar(nota.tomador_nome ?? "");
  for (const r of regras) {
    if (r.padrao.test(nome) && fontes.some((f) => f.id === r.fonte)) return { fonte: r.fonte };
  }
  // Fonte criada antes (tomador PJ sem regra) — casa pelo nome.
  const existente = fontes.find((f) => f.id === slugFonte(nota.tomador_nome ?? ""));
  if (existente) return { fonte: existente.id };

  const doc = (nota.tomador_cnpj ?? "").replace(/\D/g, "");
  if (doc.length !== 14) {
    const pf = fontes.find((f) => f.id === "paciente-pf");
    if (pf) return { fonte: pf.id };
    return { fonte: "paciente-pf", nova: { id: "paciente-pf", nome: "Paciente PF", recebidoDireto: false } };
  }

  const nova: Fonte = { id: slugFonte(nota.tomador_nome ?? doc), nome: nota.tomador_nome ?? doc, recebidoDireto: false };
  return { fonte: nova.id, nova };
}

function parseValorBR(s: string): number | null {
  const n = Number(s.replace(/\./g, "").replace(",", "."));
  return Number.isFinite(n) ? n : null;
}

/**
 * Sócio(s) da nota pela descrição. Procura "DR/DRA <nome>" (se não achar,
 * o nome solto). Um sócio só → nota inteira dele. Mais de um → tenta ler
 * "R$ x" depois de cada nome; só aceita se a soma bater com o valor da
 * nota. Sem certeza → alocação vazia (a equipe divide na tela).
 */
export function alocarPorDescricao(descricao: string, valor: number, socios: Socio[]): Record<string, number> {
  const texto = normalizar(descricao);
  const achar = (comTitulo: boolean) => {
    const achados: { socio: string; pos: number; fim: number }[] = [];
    for (const s of socios) {
      const nome = normalizar(s.busca ?? s.nome)
        .replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
        .replace(/\s+/g, "\\s+");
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

  const alocacao: Record<string, number> = {};
  for (let i = 0; i < achados.length; i++) {
    const trecho = texto.slice(achados[i].fim, achados[i + 1]?.pos ?? texto.length);
    const m = trecho.match(/R\$\s*([\d.]+,\d{2})/);
    if (!m) return {};
    const v = parseValorBR(m[1]);
    if (v === null) return {};
    alocacao[achados[i].socio] = arred((alocacao[achados[i].socio] ?? 0) + v);
  }
  const total = Object.values(alocacao).reduce((a, b) => a + b, 0);
  return Math.abs(total - valor) <= 0.05 ? alocacao : {};
}

/**
 * Retenções da nota. `valor_ret_csll` soma PIS + COFINS + CSLL retidos (NT
 * 007 da NFS-e Nacional); é repartido nas alíquotas de retenção 0,65% / 3%
 * / 1%. ISS só conta como retido quando a nota diz que o tomador reteve.
 */
export function retencoesDaNota(n: NotaSistema): Retencoes {
  const csrf = Number(n.valor_ret_csll ?? 0);
  const issRetido = n.tipo_retencao_issqn === 2 || n.tipo_retencao_issqn === 3;
  return {
    iss: issRetido ? arred(Number(n.valor_issqn ?? 0)) : 0,
    pis: arred((csrf * 0.65) / 4.65),
    cofins: arred((csrf * 3) / 4.65),
    csll: arred(csrf - arred((csrf * 0.65) / 4.65) - arred((csrf * 3) / 4.65)),
    irrf: arred(Number(n.valor_ret_irrf ?? 0)),
  };
}

export function notaDoSistema(
  n: NotaSistema,
  dados: Pick<DadosBase, "fontes" | "socios">,
  regras: RegraFonte[],
): { nota: NotaRelatorio; novaFonte?: Fonte } {
  const valor = arred(Number(n.valor_servico ?? 0));
  const { fonte, nova } = classificarFonte(n, dados.fontes, regras);
  let alocacao = alocarPorDescricao(n.descricao_servico ?? "", valor, dados.socios);
  const padrao = (nova ?? dados.fontes.find((f) => f.id === fonte))?.socioPadrao;
  if (Object.keys(alocacao).length === 0 && padrao && dados.socios.some((s) => s.id === padrao)) {
    alocacao = { [padrao]: valor };
  }
  return {
    nota: {
      notaId: n.id,
      numero: n.numero ?? "",
      data: (n.data_emissao ?? n.competencia ?? "").slice(0, 10) || null,
      tomador: n.tomador_nome ?? "",
      descricao: n.descricao_servico ?? "",
      valor,
      fonte,
      alocacao,
      retido: retencoesDaNota(n),
    },
    novaFonte: nova,
  };
}

function ordenarNotas(notas: NotaRelatorio[]): NotaRelatorio[] {
  return [...notas].sort((a, b) => {
    if (!a.notaId !== !b.notaId) return a.notaId ? -1 : 1; // manuais no fim
    const na = Number(a.numero),
      nb = Number(b.numero);
    if (Number.isFinite(na) && Number.isFinite(nb) && na !== nb) return na - nb;
    return a.numero.localeCompare(b.numero);
  });
}

export type Sincronizacao<D extends DadosBase> = {
  dados: D;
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
export function sincronizarNotas<D extends DadosBase>(
  dados: D,
  notasSistema: NotaSistema[],
  regras: RegraFonte[],
): Sincronizacao<D> {
  const fontes = [...dados.fontes];
  const porId = new Map(dados.notas.filter((n) => n.notaId).map((n) => [n.notaId!, n]));
  const notas: NotaRelatorio[] = [];
  let novas = 0;
  let alteradas = 0;

  for (const ns of notasSistema) {
    const existente = porId.get(ns.id);
    const valor = arred(Number(ns.valor_servico ?? 0));
    if (existente && Math.abs(existente.valor - valor) < 0.005) {
      notas.push(existente.retido ? existente : { ...existente, retido: retencoesDaNota(ns) });
      porId.delete(ns.id);
      continue;
    }
    const { nota, novaFonte } = notaDoSistema(ns, { fontes, socios: dados.socios }, regras);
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
  const total = Object.values(n.alocacao).reduce((a, b) => a + (Number(b) || 0), 0);
  return Math.abs(total - n.valor) <= 0.009;
}

/** Notas sem divisão completa e o valor que ficou fora do quadro. */
export function pendencias(notas: NotaRelatorio[]): { notasPendentes: number; semDono: number } {
  let notasPendentes = 0;
  let semDono = 0;
  for (const n of notas) {
    if (notaFechada(n)) continue;
    notasPendentes++;
    semDono += n.valor - Object.values(n.alocacao).reduce((a, b) => a + (Number(b) || 0), 0);
  }
  return { notasPendentes, semDono: arred(semDono) };
}

/** Soma por fonte (fonteId → socioId → R$) e as fontes na ordem configurada. */
export function somarPorFonte(d: DadosBase): { fonte: Fonte; valores: Record<string, number>; total: number }[] {
  const ids = d.socios.map((s) => s.id);
  const mapa = new Map<string, Record<string, number>>();
  for (const n of d.notas) {
    const linha = mapa.get(n.fonte) ?? Object.fromEntries(ids.map((i) => [i, 0]));
    for (const id of ids) linha[id] += Number(n.alocacao[id]) || 0;
    mapa.set(n.fonte, linha);
  }
  const fontes: Fonte[] = [
    ...d.fontes,
    // Fonte usada numa nota mas apagada da configuração — não some do quadro.
    ...[...mapa.keys()].filter((id) => !d.fontes.some((f) => f.id === id)).map((id) => ({ id, nome: id, recebidoDireto: false })),
  ];
  return fontes
    .filter((f) => mapa.has(f.id))
    .map((f) => {
      const valores = Object.fromEntries(Object.entries(mapa.get(f.id)!).map(([k, v]) => [k, arred(v)]));
      return { fonte: f, valores, total: somaValores(valores) };
    });
}

/** Parte de cada sócio nas retenções das notas (proporcional à divisão da nota). */
export function retidoPorSocio(d: DadosBase): Record<string, Retencoes> {
  const out: Record<string, Retencoes> = {};
  for (const s of d.socios) out[s.id] = { iss: 0, pis: 0, cofins: 0, csll: 0, irrf: 0 };
  for (const n of d.notas) {
    if (!n.retido || n.valor <= 0) continue;
    for (const s of d.socios) {
      const parte = (Number(n.alocacao[s.id]) || 0) / n.valor;
      if (!parte) continue;
      for (const k of Object.keys(out[s.id]) as (keyof Retencoes)[]) out[s.id][k] += n.retido[k] * parte;
    }
  }
  for (const s of d.socios) for (const k of Object.keys(out[s.id]) as (keyof Retencoes)[]) out[s.id][k] = arred(out[s.id][k]);
  return out;
}
