import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { proximaCompetencia } from "@/lib/competencia";
import { documentoEmpresa } from "@/lib/formatters";
import { corrigirDirecaoRetida } from "@/lib/notas-distribuidas";
import { carregarTrava, fechadoAtePara, type TravaCompetencias } from "@/lib/competencias-fechadas";
import { competenciasTrimestre, receitaComManual, somarFaturamento } from "@/lib/faturamento";
import {
  COLUNAS_EMPRESA_SIMPLES,
  calcularSimplesEmpresa,
  carregarBrutosSimplesLote,
  montarDadosSimplesEmpresa,
  type BrutosSimplesEmpresa,
  type CalculoSimples,
  type DadosSimplesEmpresa,
  type EmpresaSimples,
} from "@/lib/simples-linha";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Supa = SupabaseClient<any, any, any>;

/**
 * Auditoria — notas de competência fechada retidas e o impacto de cada uma
 * nos meses já apurados (antes × depois). O "antes" é o que está no banco
 * hoje; o "depois" é o mesmo cálculo com a nota (ou o cancelamento)
 * aplicado — as mesmas funções de montagem e o calcularSimplesEmpresa da Central do Simples.
 */

export type StatusPendencia = "pendente" | "aprovada" | "recusada";

/**
 * Lado da nota do ponto de vista do cliente: emitidas (o cliente prestou o
 * serviço — mexe no faturamento), tomadas (o cliente contratou — não mexe) e
 * a conferir (o cliente não aparece como prestador nem tomador).
 */
export type LadoPendencia = "emitidas" | "tomadas" | "conferir";
export const LADOS: LadoPendencia[] = ["emitidas", "tomadas", "conferir"];

export function ladoDaDirecao(direcao: string | null): LadoPendencia {
  if (direcao === "saida") return "emitidas";
  if (direcao === "entrada") return "tomadas";
  return "conferir";
}

export type PendenciaAuditoria = {
  id: string;
  companyId: string;
  tipo: "nota" | "cancelamento";
  chaveAcesso: string;
  competencia: string;
  origem: string;
  direcao: string | null;
  numero: string | null;
  dataEmissao: string | null;
  valorServico: number | null;
  tomadorNome: string | null;
  prestadorNome: string | null;
  motivoCancelamento: string | null;
  status: StatusPendencia;
  detectadaEm: string;
  decididoEm: string | null;
  decididoPorNome: string | null;
  observacao: string | null;
  dados: Record<string, unknown>;
  /** A nota chegou (ou ficou) cancelada — impacto zero. */
  cancelada: boolean;
  /**
   * Já está no faturamento: nota cancelada (entra direto, só para registro)
   * ou competência reaberta depois de retida. Não dá mais para recusar;
   * a equipe só confirma a ciência.
   */
  jaNoSistema: boolean;
  /** Cliente no campo "intermediário", sem tomador (o XML não vai para a tela). */
  tomadorNoIntermediario: boolean;
};

export type EmpresaAuditoria = {
  id: string;
  nome: string;
  codigoCliente: string | null;
  regime: string | null;
  fechadoAte: string | null;
};

export type ImpactoMes = {
  competencia: string;
  /** Mês da própria nota (os outros só mudam pelo RBT12/Fator R). */
  mesDaNota: boolean;
  /** Mês com faturamento manual: o manual prevalece sobre as notas. */
  manual: boolean;
  faturamentoAntes: number;
  faturamentoDepois: number;
  // Só Simples Nacional:
  rbt12Antes?: number;
  rbt12Depois?: number;
  fatorRAntes?: number | null;
  fatorRDepois?: number | null;
  anexoAntes?: string;
  anexoDepois?: string;
  aliquotaAntes?: number;
  aliquotaDepois?: number;
  dasAntes?: number;
  dasDepois?: number;
  /** Último PGDAS-D transmitido pelo SOMA para a competência. */
  dasTransmitido?: number | null;
};

export type ImpactoPendencia = {
  /** Explica quando não há impacto calculado (ex.: nota de entrada). */
  aviso: string | null;
  meses: ImpactoMes[];
  /** Lucro Presumido/Real: faturamento do trimestre da nota. */
  trimestre: { rotulo: string; antes: number; depois: number } | null;
};

export type PainelAuditoria = {
  trava: { global: string | null; excecoes: { companyId: string; nome: string; fechadoAte: string }[] };
  pendencias: (PendenciaAuditoria & { empresa: EmpresaAuditoria; impacto: ImpactoPendencia | null })[];
  contagem: Record<StatusPendencia, number>;
  /** Aba de lado mostrada e quantas das carregadas caem em cada uma. */
  lado: LadoPendencia;
  contagemLado: Record<LadoPendencia, number>;
  /** Quantas pendências do status foram carregadas (há um limite). */
  carregadas: number;
};

const COLUNAS_PENDENCIA =
  "id, company_id, tipo, chave_acesso, competencia, origem, direcao, numero, data_emissao, valor_servico, tomador_nome, prestador_nome, motivo_cancelamento, status, detectada_em, decidido_em, decidido_por, observacao, dados";

type LinhaPendencia = {
  id: string;
  company_id: string;
  tipo: "nota" | "cancelamento";
  chave_acesso: string;
  competencia: string;
  origem: string;
  direcao: string | null;
  numero: string | null;
  data_emissao: string | null;
  valor_servico: number | string | null;
  tomador_nome: string | null;
  prestador_nome: string | null;
  motivo_cancelamento: string | null;
  status: StatusPendencia;
  detectada_em: string;
  decidido_em: string | null;
  decidido_por: string | null;
  observacao: string | null;
  dados: Record<string, unknown> | null;
};

/** Até onde o RBT12 de um mês fechado depende da competência da nota. */
function mesesAfetados(competencia: string, fechadoAte: string | null): string[] {
  const meses = [competencia];
  let m = competencia;
  for (let i = 0; i < 12; i++) {
    m = proximaCompetencia(m);
    if (!fechadoAte || m > fechadoAte) break;
    meses.push(m);
  }
  return meses;
}

/** As linhas de notas_distribuidas como ficariam com a pendência aprovada. */
function distribuidasDepois(
  distribuidas: BrutosSimplesEmpresa["distribuidas"],
  p: PendenciaAuditoria,
): BrutosSimplesEmpresa["distribuidas"] {
  if (p.tipo === "cancelamento") {
    return distribuidas.map((d) => (d.chave_acesso === p.chaveAcesso ? { ...d, cancelada: true } : d));
  }
  return [
    ...distribuidas,
    { ...p.dados, company_id: p.companyId, cancelada: p.cancelada } as BrutosSimplesEmpresa["distribuidas"][number],
  ];
}

async function calcularImpacto(
  supabase: Supa,
  p: PendenciaAuditoria,
  empresa: EmpresaAuditoria,
  empresaSimples: EmpresaSimples | undefined,
  brutos: BrutosSimplesEmpresa,
  dasTransmitido: Map<string, number | null>,
): Promise<ImpactoPendencia> {
  if (p.jaNoSistema) {
    return {
      aviso:
        p.tipo === "cancelamento"
          ? "O cancelamento já está aplicado no sistema (a competência foi reaberta depois). Confirme a ciência."
          : p.cancelada
            ? "Nota cancelada: já entrou no sistema como cancelada e não altera faturamento, RBT12, Fator R nem DAS. Confirme a ciência para escriturar."
            : "Esta nota já está no sistema (a competência foi reaberta depois) e o efeito já está nos números. Confirme a ciência.",
      meses: [],
      trimestre: null,
    };
  }
  if (p.tipo === "nota" && p.cancelada) {
    return {
      aviso: "Nota cancelada sem chave de acesso: não altera faturamento, RBT12, Fator R nem DAS.",
      meses: [],
      trimestre: null,
    };
  }
  if ((p.direcao ?? "saida") !== "saida") {
    return {
      aviso:
        p.direcao === "entrada"
          ? "Nota tomada (entrada): não altera o faturamento da empresa — confira retenções e Reinf do mês."
          : "Direção indefinida (o CNPJ da empresa não é o prestador nem o tomador): não entra no faturamento.",
      meses: [],
      trimestre: null,
    };
  }
  const antes: DadosSimplesEmpresa = montarDadosSimplesEmpresa(brutos);
  const depois: DadosSimplesEmpresa = montarDadosSimplesEmpresa({
    ...brutos,
    distribuidas: distribuidasDepois(brutos.distribuidas, p),
  });
  const receitaAntes = receitaComManual(antes.notasMensais, antes.receitaManualPorMes);
  const receitaDepois = receitaComManual(depois.notasMensais, depois.receitaManualPorMes);

  if (empresa.regime === "SIMPLES_NACIONAL" && empresaSimples) {
    const meses: ImpactoMes[] = [];
    for (const competencia of mesesAfetados(p.competencia, empresa.fechadoAte)) {
      const extras = { prefeitura: null, aprovacao: null };
      const [a, d]: CalculoSimples[] = await Promise.all([
        calcularSimplesEmpresa(supabase, empresaSimples, competencia, extras, antes),
        calcularSimplesEmpresa(supabase, empresaSimples, competencia, extras, depois),
      ]);
      const mesDaNota = competencia === p.competencia;
      const mudou =
        mesDaNota ||
        Math.abs(a.rbt12 - d.rbt12) > 0.004 ||
        Math.abs(a.dasLiquido - d.dasLiquido) > 0.004 ||
        a.anexo !== d.anexo;
      if (!mudou) continue;
      meses.push({
        competencia,
        mesDaNota,
        manual: antes.receitaManualPorMes.has(competencia),
        faturamentoAntes: receitaAntes.receitaPorMes(competencia),
        faturamentoDepois: receitaDepois.receitaPorMes(competencia),
        rbt12Antes: a.rbt12,
        rbt12Depois: d.rbt12,
        fatorRAntes: a.fatorR,
        fatorRDepois: d.fatorR,
        anexoAntes: a.anexo,
        anexoDepois: d.anexo,
        aliquotaAntes: a.aliquotaEfetiva,
        aliquotaDepois: d.aliquotaEfetiva,
        dasAntes: a.dasLiquido,
        dasDepois: d.dasLiquido,
        dasTransmitido: dasTransmitido.get(`${p.companyId}|${competencia}`) ?? null,
      });
    }
    return { aviso: null, meses, trimestre: null };
  }

  const competencia = p.competencia;
  const trimestre = competenciasTrimestre(competencia);
  const somaTrimestre = (r: typeof receitaAntes) => trimestre.reduce((t, m) => t + r.receitaPorMes(m), 0);
  const [ano, mes] = competencia.split("-").map(Number);
  return {
    aviso:
      empresa.regime === "SIMPLES_NACIONAL"
        ? null
        : "Lucro Presumido/Real: confira PIS/COFINS do mês e IRPJ/CSLL do trimestre já apurados.",
    meses: [
      {
        competencia,
        mesDaNota: true,
        manual: antes.receitaManualPorMes.has(competencia),
        faturamentoAntes: somarFaturamento(antes.notasMensais, [competencia]),
        faturamentoDepois: somarFaturamento(depois.notasMensais, [competencia]),
      },
    ],
    trimestre: {
      rotulo: `${Math.floor((mes - 1) / 3) + 1}º trimestre/${ano}`,
      antes: somaTrimestre(receitaAntes),
      depois: somaTrimestre(receitaDepois),
    },
  };
}

/**
 * Para cada (empresa, chave): undefined = não está em notas_distribuidas;
 * true/false = está, cancelada ou não.
 */
export async function situacaoNoSistema(
  supabase: Supa,
  itens: { companyId: string; chave: string }[],
): Promise<Map<string, boolean>> {
  const resultado = new Map<string, boolean>();
  const porEmpresa = new Map<string, string[]>();
  for (const i of itens) porEmpresa.set(i.companyId, [...(porEmpresa.get(i.companyId) ?? []), i.chave]);
  for (const [companyId, chaves] of porEmpresa) {
    for (let k = 0; k < chaves.length; k += 150) {
      const { data, error } = await supabase
        .from("notas_distribuidas")
        .select("chave_acesso, cancelada")
        .eq("company_id", companyId)
        .in("chave_acesso", chaves.slice(k, k + 150));
      if (error) throw new Error(`Falha ao conferir notas no sistema: ${error.message}`);
      for (const n of (data ?? []) as { chave_acesso: string; cancelada: boolean }[]) {
        resultado.set(`${companyId}|${n.chave_acesso}`, n.cancelada);
      }
    }
  }
  return resultado;
}

function paraPendencia(l: LinhaPendencia, nomes: Map<string, string>): PendenciaAuditoria {
  return {
    id: l.id,
    companyId: l.company_id,
    tipo: l.tipo,
    chaveAcesso: l.chave_acesso,
    competencia: l.competencia,
    origem: l.origem,
    direcao: l.direcao,
    numero: l.numero,
    dataEmissao: l.data_emissao,
    valorServico: l.valor_servico == null ? null : Number(l.valor_servico),
    tomadorNome: l.tomador_nome,
    prestadorNome: l.prestador_nome,
    motivoCancelamento: l.motivo_cancelamento,
    status: l.status,
    detectadaEm: l.detectada_em,
    decididoEm: l.decidido_em,
    decididoPorNome: l.decidido_por ? (nomes.get(l.decidido_por) ?? null) : null,
    observacao: l.observacao,
    dados: l.dados ?? {},
    cancelada: l.tipo === "nota" && l.dados?.cancelada === true,
    jaNoSistema: false,
    tomadorNoIntermediario: l.dados?.tomador_no_intermediario === true,
  };
}

export async function carregarPainelAuditoria(
  supabase: Supa,
  status: StatusPendencia,
  ladoPedido?: LadoPendencia,
): Promise<PainelAuditoria> {
  const [trava, { data: linhas, error }, contagens] = await Promise.all([
    carregarTrava(supabase),
    supabase
      .from("auditoria_notas_pendentes")
      .select(COLUNAS_PENDENCIA)
      .eq("status", status)
      .order(status === "pendente" ? "detectada_em" : "decidido_em", { ascending: false })
      .limit(status === "pendente" ? 300 : 100),
    Promise.all(
      (["pendente", "aprovada", "recusada"] as const).map(async (s) => {
        const { count } = await supabase
          .from("auditoria_notas_pendentes")
          .select("id", { count: "exact", head: true })
          .eq("status", s);
        return [s, count ?? 0] as const;
      }),
    ),
  ]);
  if (error) throw new Error(`Falha ao carregar a Auditoria: ${error.message}`);
  const pendLinhas = (linhas ?? []) as LinhaPendencia[];

  const idsEmpresa = [...new Set([...pendLinhas.map((l) => l.company_id), ...trava.porEmpresa.keys()])];
  const idsUsuarios = [...new Set(pendLinhas.map((l) => l.decidido_por).filter((x): x is string => !!x))];
  const [{ data: empresas }, { data: perfis }] = await Promise.all([
    idsEmpresa.length
      ? supabase
          .from("companies")
          .select(`${COLUNAS_EMPRESA_SIMPLES}, tax_regime, cpf`)
          .in("id", idsEmpresa)
      : Promise.resolve({ data: [] as unknown[] }),
    idsUsuarios.length
      ? supabase.from("profiles").select("id, full_name").in("id", idsUsuarios)
      : Promise.resolve({ data: [] as unknown[] }),
  ]);
  const nomes = new Map(
    ((perfis ?? []) as { id: string; full_name: string | null }[]).map((p) => [p.id, p.full_name ?? "—"]),
  );
  const empresaSimplesPorId = new Map(
    ((empresas ?? []) as (EmpresaSimples & { tax_regime: string | null; cpf: string | null })[]).map((e) => [e.id, e]),
  );
  const empresaPorId = (id: string): EmpresaAuditoria => {
    const e = empresaSimplesPorId.get(id);
    return {
      id,
      nome: e ? (e.trade_name || e.legal_name) : "Empresa removida",
      codigoCliente: e?.codigo_cliente ?? null,
      regime: e?.tax_regime ?? null,
      fechadoAte: fechadoAtePara(trava, id),
    };
  };

  // Nota retida antes da leitura do CPF (Livro Caixa/CEI) ficou "indefinida":
  // refaz a direção pelo XML — a aprovação faz o mesmo (actions/auditoria).
  for (const l of pendLinhas) {
    if (l.tipo !== "nota" || !l.dados) continue;
    const e = empresaSimplesPorId.get(l.company_id);
    const corrigidos = corrigirDirecaoRetida(l.dados, e ? documentoEmpresa(e) : null);
    if (corrigidos !== l.dados) {
      l.dados = corrigidos;
      l.direcao = corrigidos.direcao as string;
    }
  }
  const todas = pendLinhas.map((l) => paraPendencia(l, nomes));
  // Separa pelo lado depois de refazer a direção pelo XML (a coluna do banco
  // ainda pode dizer "indefinida"). Sem aba pedida, abre a primeira com nota.
  const contagemLado = Object.fromEntries(
    LADOS.map((lado) => [lado, todas.filter((p) => ladoDaDirecao(p.direcao) === lado).length]),
  ) as Record<LadoPendencia, number>;
  const lado = ladoPedido ?? LADOS.find((l) => contagemLado[l] > 0) ?? "emitidas";
  const pendencias = todas.filter((p) => ladoDaDirecao(p.direcao) === lado);

  // O que já está no faturamento (nota cancelada que entrou direto, ou mês
  // reaberto depois da retenção).
  if (status === "pendente" && pendencias.length > 0) {
    const noSistema = await situacaoNoSistema(
      supabase,
      pendencias.map((p) => ({ companyId: p.companyId, chave: p.chaveAcesso })),
    );
    for (const p of pendencias) {
      const cancelada = noSistema.get(`${p.companyId}|${p.chaveAcesso}`);
      p.jaNoSistema = p.tipo === "nota" ? cancelada !== undefined : cancelada === true;
    }
  }

  // Impacto só para as pendentes (as decididas já mudaram — ou não — o banco).
  const impactos = new Map<string, ImpactoPendencia>();
  if (status === "pendente" && pendencias.length > 0) {
    const ids = [...new Set(pendencias.map((p) => p.companyId))];
    const [brutos, { data: pgdas }] = await Promise.all([
      carregarBrutosSimplesLote(supabase, ids),
      supabase
        .from("integra_contador_pgdas_declaracoes")
        .select("company_id, competencia, valor_total, created_at")
        .in("company_id", ids)
        .order("created_at", { ascending: true }),
    ]);
    // Ordenado por created_at: a última transmissão de cada mês prevalece.
    const dasTransmitido = new Map<string, number | null>();
    for (const d of (pgdas ?? []) as { company_id: string; competencia: string; valor_total: unknown }[]) {
      dasTransmitido.set(`${d.company_id}|${d.competencia}`, d.valor_total == null ? null : Number(d.valor_total));
    }
    await Promise.all(
      pendencias.map(async (p) => {
        const b = brutos.get(p.companyId);
        if (!b) return;
        try {
          impactos.set(
            p.id,
            await calcularImpacto(
              supabase,
              p,
              empresaPorId(p.companyId),
              empresaSimplesPorId.get(p.companyId),
              b,
              dasTransmitido,
            ),
          );
        } catch (e) {
          impactos.set(p.id, {
            aviso: `Não foi possível calcular o impacto: ${e instanceof Error ? e.message : String(e)}`,
            meses: [],
            trimestre: null,
          });
        }
      }),
    );
  }

  return {
    trava: {
      global: trava.global,
      excecoes: [...trava.porEmpresa.entries()]
        .map(([companyId, fechadoAte]) => ({ companyId, nome: empresaPorId(companyId).nome, fechadoAte }))
        .sort((a, b) => a.nome.localeCompare(b.nome)),
    },
    pendencias: pendencias.map((p) => ({
      ...p,
      // O XML não vai para o navegador.
      dados: {},
      empresa: empresaPorId(p.companyId),
      impacto: impactos.get(p.id) ?? null,
    })),
    contagem: Object.fromEntries(contagens) as Record<StatusPendencia, number>,
    lado,
    contagemLado,
    carregadas: todas.length,
  };
}

export type { TravaCompetencias };
