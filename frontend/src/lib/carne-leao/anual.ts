// Resumo anual do Carnê-Leão (docs/carne-leao.md, seções 10 e 11): apuração
// do IRPF mês a mês e da CBS/IBS do profissional PF. Função pura (sem banco),
// usada na tela e testável. Os números OFICIAIS vêm do demonstrativo do eCAC
// (carne_leao_apuracoes); aqui está o cálculo da SOMA para conferir.

import { DEDUCAO_DEPENDENTE_MENSAL, DESCONTO_SIMPLIFICADO_MENSAL, LIMITE_NANOEMPREENDEDOR, irpfMensal } from "@/lib/reforma-tributaria/pessoa-fisica";
import { ALIQUOTAS_REFERENCIA, cbsIbsCobradoNoAno, type AnoSimulacao } from "@/lib/reforma-tributaria/parametros";
import { r2 } from "@/lib/carne-leao/comum";

export { DEDUCAO_DEPENDENTE_MENSAL };

export type ApuracaoEcac = {
  mes: number;
  rendimento: number | null;
  dependentes: number | null;
  livro_caixa: number | null;
  deducao_considerada: number | null;
  base_calculo: number | null;
  imposto_devido: number | null;
  imposto_pago: number | null;
  saldo: number | null;
};

export type EntradaMes = {
  mes: number; // 1..12
  notasQtd: number;
  notasValor: number; // NFS-e emitidas (rendimento visto pelas notas)
  livroSistema: number; // P10 confirmados (inclui histórico)
  livroNaoDedutivel: number; // P11 confirmados
  fora: number;
  pendentes: number; // lançamentos esperando a equipe
  temMovimento: boolean; // há competência/lançamento/nota no mês
  lancado: boolean;
  cbsCredito: number; // créditos de despesas da atividade (P10/P11 confirmados)
  ibsCredito: number;
  ecac: ApuracaoEcac | null;
};

export type ConfigAno = {
  ano: number;
  dependentes: number;
  cbsSituacao: "AUTO" | "CONTRIBUINTE" | "NANOEMPREENDEDOR";
  cbsReducao: number; // 0 | 0.3 | 0.6
};

export type MesApurado = EntradaMes & {
  vazio: boolean;
  rendimento: number; // eCAC (Receita Saúde) ou, sem ele, notas
  rendimentoFonte: "ECAC" | "NOTAS" | "NADA";
  dependentesValor: number;
  excedenteAnterior: number; // livro-caixa que sobrou de meses anteriores
  livroUsado: number;
  excedenteSeguinte: number;
  deducao: number; // dedução considerada (ou desconto simplificado, se maior)
  simplificado: boolean;
  base: number;
  impostoSoma: number;
  impostoOficial: number | null; // eCAC
  pago: number | null;
  saldo: number | null; // a pagar (>0) / compensar (<0); null = sem dado de pagamento
  difLivro: number | null; // sistema − eCAC
  difRendimento: number | null; // notas − eCAC
  difImposto: number | null; // SOMA − eCAC
  cbs: { debito: number; credito: number; ibsDebito: number; ibsCredito: number; saldo: number; credorSeguinte: number } | null;
};

export type Alerta = { tom: "erro" | "aviso" | "info" | "ok"; titulo: string; texto: string; meses: number[] };

export type ResumoAno = {
  ano: number;
  meses: MesApurado[];
  totais: {
    rendimento: number;
    notas: number;
    livro: number;
    dependentes: number;
    imposto: number; // oficial quando houver, senão SOMA
    pago: number;
    emAberto: number;
    aCompensar: number;
    cbsDebito: number;
    cbsCredito: number;
    cbsSaldo: number;
  };
  temEcac: boolean;
  cbs: { contribuinte: boolean; motivo: string; cobrado: boolean; aliquotaCbs: number | null; aliquotaIbs: number | null; reducao: number; estimativa: boolean };
  alertas: Alerta[];
};

const MESES = ["jan", "fev", "mar", "abr", "mai", "jun", "jul", "ago", "set", "out", "nov", "dez"];
const lista = (ms: number[]) => ms.map((m) => MESES[m - 1]).join(", ");
const brl = (v: number) => v.toLocaleString("pt-BR", { style: "currency", currency: "BRL" });

export function apurarAno(entradas: EntradaMes[], cfg: ConfigAno): ResumoAno {
  const anoSim = cfg.ano as AnoSimulacao;
  const aliq = ALIQUOTAS_REFERENCIA[anoSim] ?? null;
  const receitaAno = entradas.reduce((s, m) => s + (m.ecac?.rendimento ?? m.notasValor), 0);
  const contribuinte =
    cfg.cbsSituacao === "CONTRIBUINTE" ? true : cfg.cbsSituacao === "NANOEMPREENDEDOR" ? false : receitaAno >= LIMITE_NANOEMPREENDEDOR;
  const motivo =
    cfg.cbsSituacao === "AUTO"
      ? contribuinte
        ? `receita do ano ${brl(receitaAno)} ≥ ${brl(LIMITE_NANOEMPREENDEDOR)}`
        : `receita do ano abaixo de ${brl(LIMITE_NANOEMPREENDEDOR)} (nanoempreendedor)`
      : cfg.cbsSituacao === "CONTRIBUINTE"
        ? "marcado como contribuinte"
        : "marcado como nanoempreendedor";

  let excedente = 0;
  let credorCbs = 0;
  const meses: MesApurado[] = entradas
    .slice()
    .sort((a, b) => a.mes - b.mes)
    .map((e) => {
      const vazio = !e.temMovimento && !e.ecac && !e.notasQtd;
      const rendimento = e.ecac?.rendimento ?? e.notasValor;
      const fonte: MesApurado["rendimentoFonte"] = e.ecac?.rendimento != null ? "ECAC" : e.notasQtd ? "NOTAS" : "NADA";
      const dep = r2(cfg.dependentes * DEDUCAO_DEPENDENTE_MENSAL);
      // Excedente de livro-caixa passa para os meses seguintes do mesmo ano.
      const disponivel = r2(e.livroSistema + excedente);
      const espaco = Math.max(0, rendimento - dep);
      const livroUsado = r2(Math.min(disponivel, espaco));
      const excedenteAnterior = excedente;
      excedente = r2(disponivel - livroUsado);
      const deducaoLegal = r2(Math.min(rendimento, dep + livroUsado));
      const simplificado = rendimento > 0 && DESCONTO_SIMPLIFICADO_MENSAL > deducaoLegal;
      const deducao = simplificado ? Math.min(rendimento, DESCONTO_SIMPLIFICADO_MENSAL) : deducaoLegal;
      const base = r2(Math.max(0, rendimento - deducao));
      const impostoSoma = rendimento > 0 ? r2(irpfMensal(rendimento, deducaoLegal)) : 0;
      const impostoOficial = e.ecac?.imposto_devido ?? null;
      const pago = e.ecac ? (e.ecac.imposto_pago ?? 0) : null;
      const devido = impostoOficial ?? impostoSoma;
      const saldo = e.ecac ? r2(e.ecac.saldo ?? devido - (pago ?? 0)) : null;

      let cbs: MesApurado["cbs"] = null;
      if (aliq && contribuinte && !vazio) {
        const fator = 1 - cfg.cbsReducao;
        const debito = r2(e.notasValor * aliq.cbs * fator);
        const ibsDebito = r2(e.notasValor * (aliq.ibsUf + aliq.ibsMun) * fator);
        const devidoMes = debito + ibsDebito - e.cbsCredito - e.ibsCredito - credorCbs;
        const saldoCbs = r2(Math.max(0, devidoMes));
        credorCbs = r2(Math.max(0, -devidoMes));
        cbs = { debito, credito: e.cbsCredito, ibsDebito, ibsCredito: e.ibsCredito, saldo: saldoCbs, credorSeguinte: credorCbs };
      }
      const dif = (a: number | null | undefined, b: number | null | undefined) => (a == null || b == null ? null : Math.abs(a - b) > 0.01 ? r2(a - b) : 0);
      return {
        ...e,
        vazio,
        rendimento: r2(rendimento),
        rendimentoFonte: fonte,
        dependentesValor: dep,
        excedenteAnterior,
        livroUsado,
        excedenteSeguinte: excedente,
        deducao: r2(deducao),
        simplificado,
        base,
        impostoSoma,
        impostoOficial,
        pago,
        saldo,
        difLivro: dif(e.livroSistema, e.ecac?.livro_caixa),
        difRendimento: e.notasQtd ? dif(e.notasValor, e.ecac?.rendimento) : null,
        difImposto: dif(impostoSoma, impostoOficial),
        cbs,
      };
    });

  const cheios = meses.filter((m) => !m.vazio);
  const soma = (f: (m: MesApurado) => number) => r2(cheios.reduce((s, m) => s + f(m), 0));
  const totais = {
    rendimento: soma((m) => m.rendimento),
    notas: soma((m) => m.notasValor),
    livro: soma((m) => m.livroSistema),
    dependentes: soma((m) => m.dependentesValor),
    imposto: soma((m) => m.impostoOficial ?? m.impostoSoma),
    pago: soma((m) => m.pago ?? 0),
    emAberto: soma((m) => (m.saldo != null && m.saldo > 0.009 ? m.saldo : 0)),
    aCompensar: soma((m) => (m.saldo != null && m.saldo < -0.009 ? -m.saldo : 0)),
    cbsDebito: soma((m) => (m.cbs ? m.cbs.debito + m.cbs.ibsDebito : 0)),
    cbsCredito: soma((m) => (m.cbs ? m.cbs.credito + m.cbs.ibsCredito : 0)),
    cbsSaldo: soma((m) => m.cbs?.saldo ?? 0),
  };

  // ------------------------------------------------------------ alertas
  const alertas: Alerta[] = [];
  const difLivro = cheios.filter((m) => m.difLivro);
  if (difLivro.length)
    alertas.push({
      tom: "erro",
      titulo: `Livro-caixa diferente do eCAC em ${lista(difLivro.map((m) => m.mes))}`,
      texto: difLivro.map((m) => `${MESES[m.mes - 1]}: sistema ${brl(m.livroSistema)} × eCAC ${brl(m.ecac!.livro_caixa!)}`).join(" · "),
      meses: difLivro.map((m) => m.mes),
    });
  const aberto = cheios.filter((m) => m.saldo != null && m.saldo > 0.009);
  if (aberto.length)
    alertas.push({
      tom: "aviso",
      titulo: `Imposto em aberto: ${lista(aberto.map((m) => m.mes))}`,
      texto: `${brl(totais.emAberto)} sem DARF 0190 (ou pago a menor). ${aberto.map((m) => `${MESES[m.mes - 1]} ${brl(m.saldo!)}`).join(" · ")}`,
      meses: aberto.map((m) => m.mes),
    });
  const compensar = cheios.filter((m) => m.saldo != null && m.saldo < -0.009);
  if (compensar.length)
    alertas.push({
      tom: "info",
      titulo: `Pago a maior: ${lista(compensar.map((m) => m.mes))}`,
      texto: `${brl(totais.aCompensar)} a compensar nos próximos DARFs.`,
      meses: compensar.map((m) => m.mes),
    });
  const notasMaior = cheios.filter((m) => m.difRendimento != null && m.difRendimento > 0.01);
  if (notasMaior.length)
    alertas.push({
      tom: "info",
      titulo: `Notas emitidas acima do Receita Saúde em ${lista(notasMaior.map((m) => m.mes))}`,
      texto: `${notasMaior.map((m) => `${MESES[m.mes - 1]} +${brl(m.difRendimento!)}`).join(" · ")}. Algum paciente ficou sem recibo no Receita Saúde, ou a nota é de pessoa jurídica (não entra no Receita Saúde)?`,
      meses: notasMaior.map((m) => m.mes),
    });
  const pend = cheios.filter((m) => m.pendentes > 0);
  if (pend.length)
    alertas.push({
      tom: "aviso",
      titulo: `Pendências da equipe em ${lista(pend.map((m) => m.mes))}`,
      texto: `${pend.reduce((s, m) => s + m.pendentes, 0)} lançamento(s) esperando decisão: o livro-caixa desses meses ainda pode mudar.`,
      meses: pend.map((m) => m.mes),
    });
  const exced = meses.filter((m) => m.excedenteSeguinte > 0.009);
  if (exced.length) {
    const ult = exced[exced.length - 1];
    alertas.push({
      tom: "info",
      titulo: "Livro-caixa maior que o rendimento",
      texto: `O excedente passa para os meses seguintes do ano${ult.mes === 12 ? `; ${brl(ult.excedenteSeguinte)} sobram em dezembro e se perdem` : ""}.`,
      meses: exced.map((m) => m.mes),
    });
  }
  if (!alertas.some((a) => a.tom === "erro" || a.tom === "aviso") && cheios.length)
    alertas.push({ tom: "ok", titulo: "Nada pendente no ano", texto: "Sem diferenças com o eCAC, sem imposto em aberto e sem pendências.", meses: [] });

  return {
    ano: cfg.ano,
    meses,
    totais,
    temEcac: meses.some((m) => m.ecac),
    cbs: {
      contribuinte,
      motivo,
      cobrado: aliq ? cbsIbsCobradoNoAno(anoSim) : false,
      aliquotaCbs: aliq?.cbs ?? null,
      aliquotaIbs: aliq ? aliq.ibsUf + aliq.ibsMun : null,
      reducao: cfg.cbsReducao,
      estimativa: !aliq?.oficial,
    },
    alertas,
  };
}
