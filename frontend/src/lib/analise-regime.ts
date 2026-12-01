// Aba "Análise" da empresa: histórico de faturamento mês a mês e
// simulação Simples Nacional × Lucro Presumido sobre o mesmo período.
// Puro (sem server-only): roda no servidor (exportação) e no navegador
// (simulador recalcula a cada parâmetro alterado). Não grava nada.
import {
  calcularLucroPresumido,
  calcularSimplesNacional,
  resolverIssMensal,
} from "@/lib/calculo-impostos";
import type { IssTipo } from "@/lib/types";

export type OrigemMes = "NOTA" | "MANUAL" | "SEM_DADO";

export type MesAnalise = {
  competencia: string; // "YYYY-MM"
  origem: OrigemMes;
  notas: number;
  faturamento: number;
  // Valor das notas (sem o manual), quando o mês tem manual sobrepondo.
  faturamentoNotas: number;
  issRetido: number;
  hospitalar: number;
  salarios: number | null; // folha_mensal.valor
  proLabore: number | null;
  fgts: number | null;
};

export type EmpresaAnalise = {
  taxRegime: string | null;
  sujeitoFatorR: boolean;
  issTipo: IssTipo;
  issAliquota: number | null; // fração (0,02 = 2%)
  issValorFixoProfissional: number | null;
  issQuantidadeProfissionais: number | null;
};

// ---------- Histórico ----------

export function somarPeriodo(meses: MesAnalise[], competencias: string[]): number {
  const alvo = new Set(competencias);
  return meses.filter((m) => alvo.has(m.competencia)).reduce((t, m) => t + m.faturamento, 0);
}

export function competenciasAteh(fim: string, quantidade: number): string[] {
  const [ano, mes] = fim.split("-").map(Number);
  const out: string[] = [];
  for (let i = quantidade - 1; i >= 0; i--) {
    const d = new Date(Date.UTC(ano, mes - 1 - i, 1));
    out.push(`${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`);
  }
  return out;
}

export function competenciasDoAno(ano: number, ateh?: string): string[] {
  const out: string[] = [];
  for (let m = 1; m <= 12; m++) {
    const c = `${ano}-${String(m).padStart(2, "0")}`;
    if (ateh && c > ateh) break;
    out.push(c);
  }
  return out;
}

export function trimestreDe(competencia: string): string {
  const [ano, mes] = competencia.split("-").map(Number);
  return `${Math.floor((mes - 1) / 3) + 1}º tri/${ano}`;
}

// ---------- Simulação ----------

export type ParametrosSimulacao = {
  competencias: string[]; // período simulado, em ordem
  crescimentoPct: number; // aplicado a todo faturamento (ex.: 10 = +10%)
  // null = usa a folha informada mês a mês; número = valor mensal fixo.
  proLaboreMensal: number | null;
  salariosMensal: number | null;
  encargosSalariosPct: number; // INSS patronal + RAT + terceiros no Presumido
  sujeitoFatorR: boolean;
  issAliquotaPct: number | null; // Presumido, ISS percentual
  equiparacaoPct: number; // % da receita que entra com 8%/12% no cenário com equiparação
};

export type ImpostosCenario = {
  irpj: number;
  csll: number;
  pis: number;
  cofins: number;
  iss: number;
  inss: number; // CPP do DAS no Simples; INSS patronal no Presumido
};

export type MesCenario = { competencia: string; receita: number; total: number; detalhe?: string };

export type ResultadoCenario = {
  chave: "SIMPLES" | "PRESUMIDO" | "PRESUMIDO_EQUIPARACAO";
  titulo: string;
  receita: number;
  impostos: ImpostosCenario;
  total: number;
  aliquotaEfetiva: number;
  meses: MesCenario[];
  observacoes: string[];
};

export type ResultadoSimulacao = {
  receita: number;
  folhaPeriodo: number; // salários + pró-labore + FGTS do período
  fatorRMedio: number | null;
  // Pró-labore mensal que levaria o Fator R a 28% no último mês (Anexo III).
  proLaboreParaFatorR: number | null;
  cenarios: ResultadoCenario[];
  atual: ResultadoCenario["chave"] | null;
  melhor: ResultadoCenario["chave"] | null;
  avisos: string[];
};

const PRO_LABORE_INSS = 0.2;
const FATOR_R_MINIMO = 0.28;

function zero(): ImpostosCenario {
  return { irpj: 0, csll: 0, pis: 0, cofins: 0, iss: 0, inss: 0 };
}
function somaImpostos(i: ImpostosCenario): number {
  return i.irpj + i.csll + i.pis + i.cofins + i.iss + i.inss;
}

export function simularRegimes(
  todos: MesAnalise[],
  empresa: EmpresaAnalise,
  p: ParametrosSimulacao,
): ResultadoSimulacao {
  const fator = 1 + p.crescimentoPct / 100;
  const porMes = new Map(todos.map((m) => [m.competencia, m]));
  const receita = (c: string) => (porMes.get(c)?.faturamento ?? 0) * fator;
  const temReceita = (c: string) => (porMes.get(c)?.origem ?? "SEM_DADO") !== "SEM_DADO";
  const salarios = (c: string) => p.salariosMensal ?? porMes.get(c)?.salarios ?? 0;
  const proLabore = (c: string) => p.proLaboreMensal ?? porMes.get(c)?.proLabore ?? 0;
  // FGTS só conta no Fator R; com salário simulado, estima 8% dele.
  const fgts = (c: string) => (p.salariosMensal != null ? p.salariosMensal * 0.08 : porMes.get(c)?.fgts ?? 0);
  const temFolha = (c: string) =>
    p.salariosMensal != null || p.proLaboreMensal != null || porMes.get(c)?.salarios != null || porMes.get(c)?.proLabore != null;

  const avisos: string[] = [];
  // Mês sem faturamento no sistema fica fora da simulação (senão o
  // encargo da folha/pró-labore pesaria só de um lado da comparação).
  const periodo = p.competencias.filter(temReceita);
  const semDado = p.competencias.filter((c) => !temReceita(c));
  if (semDado.length)
    avisos.push(
      `${semDado.length} mês(es) do período sem faturamento no sistema ficaram fora da conta — preencha o valor manual no histórico para incluir.`,
    );
  if (!periodo.length) periodo.push(...p.competencias);
  const receitaTotal = periodo.reduce((t, c) => t + receita(c), 0);

  // ---- Simples Nacional ----
  const simples = zero();
  const mesesSimples: MesCenario[] = [];
  const fatores: number[] = [];
  let rbt12Ultimo = 0;
  let fp12UltimoSemProLabore = 0;
  let mesesRbtIncompletos = false;
  let mesesFolhaFaltando = false;
  for (const c of periodo) {
    const anteriores = competenciasAteh(c, 13).slice(0, 12);
    const comDado = anteriores.filter(temReceita);
    const bruto = anteriores.reduce((t, m) => t + receita(m), 0);
    const rbt12 = comDado.length > 0 && comDado.length < 12 ? (bruto / comDado.length) * 12 : bruto;
    if (comDado.length < 12) mesesRbtIncompletos = true;
    const comFolha = anteriores.filter(temFolha);
    if (comFolha.length < 12) mesesFolhaFaltando = true;
    const fp12Bruto = anteriores.reduce((t, m) => t + salarios(m) + proLabore(m) + fgts(m), 0);
    const fp12 = comFolha.length > 0 && comFolha.length < 12 ? (fp12Bruto / comFolha.length) * 12 : fp12Bruto;
    const fatorR = rbt12 > 0 && comFolha.length > 0 ? fp12 / rbt12 : null;
    if (fatorR != null) fatores.push(fatorR);
    const r = calcularSimplesNacional({
      receitaMes: receita(c),
      rbt12,
      rbt12Estimado: comDado.length < 12,
      sujeitoFatorR: p.sujeitoFatorR,
      // Sem folha nenhuma, Fator R é 0 (Anexo V) — a tela avisa.
      fatorRPercentual: fatorR ?? 0,
    });
    simples.irpj += r.partilha.irpj;
    simples.csll += r.partilha.csll;
    simples.pis += r.partilha.pis;
    simples.cofins += r.partilha.cofins;
    simples.iss += r.partilha.iss;
    simples.inss += r.partilha.cpp;
    mesesSimples.push({
      competencia: c,
      receita: receita(c),
      total: r.dasTotal,
      detalhe: `Anexo ${r.anexo} · ${(r.aliquotaEfetiva * 100).toFixed(2)}%${fatorR != null && p.sujeitoFatorR ? ` · Fator R ${(fatorR * 100).toFixed(1)}%` : ""}`,
    });
    rbt12Ultimo = rbt12;
    fp12UltimoSemProLabore = anteriores.reduce((t, m) => t + salarios(m) + fgts(m), 0);
  }
  const obsSimples: string[] = ["CPP (INSS patronal) já está dentro do DAS nos Anexos III e V."];
  if (mesesRbtIncompletos) obsSimples.push("RBT12 projetado pela média onde faltam meses de faturamento.");
  if (p.sujeitoFatorR) {
    if (mesesFolhaFaltando && fatores.length) obsSimples.push("Folha incompleta em algum mês: Fator R projetado pela média dos meses informados.");
    const anexoFinal = mesesSimples.at(-1)?.detalhe?.split(" · ")[0];
    if (anexoFinal) obsSimples.push(`Atividade sujeita ao Fator R — último mês no ${anexoFinal}.`);
  } else {
    obsSimples.push("Atividade não sujeita ao Fator R: Anexo III direto.");
  }

  const proLaboreParaFatorR =
    p.sujeitoFatorR && rbt12Ultimo > 0
      ? Math.max(0, (FATOR_R_MINIMO * rbt12Ultimo - fp12UltimoSemProLabore) / 12)
      : null;

  // ---- Lucro Presumido (com e sem equiparação) ----
  const inssPresumido = periodo.reduce(
    (t, c) => t + salarios(c) * (p.encargosSalariosPct / 100) + proLabore(c) * PRO_LABORE_INSS,
    0,
  );
  const presumido = (fracaoHospitalar: (c: string) => number) => {
    const imp = zero();
    const meses: MesCenario[] = [];
    const noPeriodo = new Set(periodo);
    for (const c of periodo) {
      const [ano, mes] = c.split("-").map(Number);
      const inicioTri = Math.floor((mes - 1) / 3) * 3 + 1;
      const doTri = [0, 1, 2]
        .map((i) => `${ano}-${String(inicioTri + i).padStart(2, "0")}`)
        .filter((m) => m <= c && noPeriodo.has(m));
      const fechaTri = mes % 3 === 0 || c === periodo.at(-1);
      const recMes = receita(c);
      const hospMes = recMes * fracaoHospitalar(c);
      const recTri = doTri.reduce((t, m) => t + receita(m), 0);
      const hospTri = doTri.reduce((t, m) => t + receita(m) * fracaoHospitalar(m), 0);
      const iss = resolverIssMensal({
        issTipo: empresa.issTipo,
        aliquotaIss: p.issAliquotaPct != null ? p.issAliquotaPct / 100 : empresa.issAliquota,
        valorFixoProfissional: empresa.issValorFixoProfissional,
        quantidadeProfissionais: empresa.issQuantidadeProfissionais,
        // ISS retido pelo tomador também é custo da empresa: entra inteiro,
        // igual ao Simples (lá o DAS desconta, mas o tomador retém).
        receitaMes: recMes,
      });
      const r = calcularLucroPresumido({
        receitaMesGeral: recMes - hospMes,
        receitaMesHospitalar: hospMes,
        receitaTrimestreGeral: recTri - hospTri,
        receitaTrimestreHospitalar: hospTri,
        ehUltimoMesDoTrimestre: fechaTri,
        apuracaoMensal: false,
        issMensal: iss,
      });
      const inssMes = salarios(c) * (p.encargosSalariosPct / 100) + proLabore(c) * PRO_LABORE_INSS;
      imp.irpj += r.irpj;
      imp.csll += r.csll;
      imp.pis += r.pis;
      imp.cofins += r.cofins;
      imp.iss += r.iss ?? 0;
      imp.inss += inssMes;
      meses.push({
        competencia: c,
        receita: recMes,
        total: r.total + inssMes,
        detalhe: r.irpjAdicional > 0 ? `inclui adicional IRPJ ${r.irpjAdicional.toFixed(2)}` : undefined,
      });
    }
    return { imp, meses };
  };

  const fracaoReal = (c: string) => {
    const m = porMes.get(c);
    return m && m.faturamento > 0 && m.origem === "NOTA" ? m.hospitalar / m.faturamento : 0;
  };
  const semEq = presumido(fracaoReal);
  const comEq = presumido(() => p.equiparacaoPct / 100);

  const obsPresumido = [
    `INSS patronal fora do DAS: ${p.encargosSalariosPct.toLocaleString("pt-BR")}% sobre salários e 20% sobre pró-labore.`,
    "IRPJ/CSLL por trimestre, com adicional de 10% acima de R$ 60 mil de base no trimestre.",
  ];
  if (periodo.some((c) => (porMes.get(c)?.issRetido ?? 0) > 0))
    obsPresumido.push("ISS inclui a parte retida pelo tomador (custo da empresa do mesmo jeito).");
  if (empresa.issTipo === "FIXO") obsPresumido.push("ISS fixo por profissional (sociedade uniprofissional).");
  if (inssPresumido === 0) obsPresumido.push("Sem folha nem pró-labore informados: INSS patronal ficou zerado.");

  const cenario = (
    chave: ResultadoCenario["chave"],
    titulo: string,
    impostos: ImpostosCenario,
    meses: MesCenario[],
    observacoes: string[],
  ): ResultadoCenario => {
    const total = somaImpostos(impostos);
    return { chave, titulo, receita: receitaTotal, impostos, total, aliquotaEfetiva: receitaTotal > 0 ? total / receitaTotal : 0, meses, observacoes };
  };

  const temHospReal = periodo.some((c) => fracaoReal(c) > 0);
  const cenarios: ResultadoCenario[] = [
    cenario("SIMPLES", "Simples Nacional", simples, mesesSimples, obsSimples),
    cenario(
      "PRESUMIDO",
      temHospReal ? "Lucro Presumido (equiparação atual)" : "Lucro Presumido",
      semEq.imp,
      semEq.meses,
      [
        temHospReal
          ? "Presunção de 8%/12% só nas notas já marcadas com equiparação; o resto em 32%."
          : "Presunção de 32% para IRPJ e CSLL.",
        ...obsPresumido,
      ],
    ),
    cenario(
      "PRESUMIDO_EQUIPARACAO",
      `Lucro Presumido com equiparação (${p.equiparacaoPct.toLocaleString("pt-BR")}%)`,
      comEq.imp,
      comEq.meses,
      [
        `${p.equiparacaoPct.toLocaleString("pt-BR")}% da receita com presunção 8% (IRPJ) / 12% (CSLL).`,
        "Exige sociedade empresária, normas da Anvisa e serviço hospitalar/diagnóstico (Lei 9.249/95, IN RFB 1.700/2017).",
        ...obsPresumido,
      ],
    ),
  ];

  const atual =
    empresa.taxRegime === "SIMPLES_NACIONAL" ? "SIMPLES" : empresa.taxRegime === "LUCRO_PRESUMIDO" ? "PRESUMIDO" : null;
  const melhor = receitaTotal > 0 ? [...cenarios].sort((a, b) => a.total - b.total)[0].chave : null;

  const folhaPeriodo = periodo.reduce((t, c) => t + salarios(c) + proLabore(c) + fgts(c), 0);
  if (!periodo.some(temFolha)) avisos.push("Nenhuma folha ou pró-labore no período: informe nos campos do simulador para a comparação ficar justa.");
  if (empresa.taxRegime === "LUCRO_REAL") avisos.push("Empresa no Lucro Real: o simulador não calcula o Real (depende da contabilidade).");

  return {
    receita: receitaTotal,
    folhaPeriodo,
    fatorRMedio: fatores.length ? fatores.reduce((a, b) => a + b, 0) / fatores.length : null,
    proLaboreParaFatorR,
    cenarios,
    atual,
    melhor,
    avisos,
  };
}

// ---------- Período e parâmetros (tela e exportação) ----------

export type PeriodoSimulacao = string; // "12m" | "24m" | "ano:2026"

export function opcoesPeriodo(ultimo: string): { valor: PeriodoSimulacao; rotulo: string }[] {
  const ano = Number(ultimo.slice(0, 4));
  const ultimoMes = ultimo.slice(5, 7);
  return [
    { valor: "12m", rotulo: "Últimos 12 meses" },
    { valor: `ano:${ano}`, rotulo: ultimoMes === "12" ? `Ano ${ano}` : `Ano ${ano} (jan a ${ultimoMes}/${ano})` },
    { valor: `ano:${ano - 1}`, rotulo: `Ano ${ano - 1}` },
  ];
}

export function competenciasDoPeriodo(periodo: PeriodoSimulacao, ultimo: string): string[] {
  const m = /^ano:(\d{4})$/.exec(periodo);
  if (m) return competenciasDoAno(Number(m[1]), ultimo);
  return competenciasAteh(ultimo, 12);
}

export type EntradaSimulador = {
  periodo: PeriodoSimulacao;
  crescimentoPct: number;
  proLaboreMensal: number | null;
  salariosMensal: number | null;
  encargosSalariosPct: number;
  sujeitoFatorR: boolean;
  issAliquotaPct: number | null;
  equiparacaoPct: number;
};

export const ENCARGOS_SALARIOS_PADRAO = 27.8; // 20% + RAT 2% + terceiros 5,8%

export function entradaPadrao(empresa: EmpresaAnalise): EntradaSimulador {
  return {
    periodo: "12m",
    crescimentoPct: 0,
    proLaboreMensal: null,
    salariosMensal: null,
    encargosSalariosPct: ENCARGOS_SALARIOS_PADRAO,
    // Fora do Simples o cadastro não marca Fator R; serviços de saúde são sujeitos.
    sujeitoFatorR: empresa.taxRegime === "SIMPLES_NACIONAL" ? empresa.sujeitoFatorR : true,
    // Sem alíquota no cadastro (comum no Simples), parte do mínimo legal de 2%.
    issAliquotaPct: empresa.issAliquota != null ? Math.round(empresa.issAliquota * 10000) / 100 : 2,
    equiparacaoPct: 100,
  };
}

export function entradaParaQuery(e: EntradaSimulador): string {
  const q = new URLSearchParams({
    periodo: e.periodo,
    cresc: String(e.crescimentoPct),
    enc: String(e.encargosSalariosPct),
    fr: e.sujeitoFatorR ? "1" : "0",
    eq: String(e.equiparacaoPct),
  });
  if (e.proLaboreMensal != null) q.set("pl", String(e.proLaboreMensal));
  if (e.salariosMensal != null) q.set("sal", String(e.salariosMensal));
  if (e.issAliquotaPct != null) q.set("iss", String(e.issAliquotaPct));
  return q.toString();
}

export function entradaDaQuery(q: URLSearchParams, padrao: EntradaSimulador): EntradaSimulador {
  const num = (k: string) => {
    const v = q.get(k);
    if (v == null || v === "") return null;
    const n = Number(v);
    return Number.isFinite(n) ? n : null;
  };
  const periodo = q.get("periodo");
  return {
    periodo: periodo && /^(12m|ano:\d{4})$/.test(periodo) ? periodo : padrao.periodo,
    crescimentoPct: num("cresc") ?? padrao.crescimentoPct,
    proLaboreMensal: num("pl"),
    salariosMensal: num("sal"),
    encargosSalariosPct: num("enc") ?? padrao.encargosSalariosPct,
    sujeitoFatorR: q.has("fr") ? q.get("fr") === "1" : padrao.sujeitoFatorR,
    issAliquotaPct: q.has("iss") ? num("iss") : padrao.issAliquotaPct,
    equiparacaoPct: num("eq") ?? padrao.equiparacaoPct,
  };
}

export function simularEntrada(meses: MesAnalise[], empresa: EmpresaAnalise, ultimo: string, e: EntradaSimulador) {
  return simularRegimes(meses, empresa, { ...e, competencias: competenciasDoPeriodo(e.periodo, ultimo) });
}
