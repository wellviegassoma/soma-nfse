import { buscarAtividade, type TratamentoAtividade } from "@/lib/simples-nacional-atividades";
import { competenciasRbt12, type NotaPorAtividade } from "@/lib/faturamento";

// Id numérico de atividade do PGDAS-D (TRANSDECLARACAO11) — domínio
// definido pela PRÓPRIA Serpro, não pela lei (diferente de
// simples-nacional-atividades.ts, que cita a LC 123). Fonte: página
// "Dados de domínio" da documentação oficial, seção "Prestação de
// serviços, exceto para o exterior" (conferida em 27/08/2026):
// https://apicenter.estaleiro.serpro.gov.br/documentacao/api-integra-contador/pt/solucoes/integra-sn/pgdasd/dados_de_dominio/
//
// Cobre só o caso de 100% dos clientes atuais (clínicas — serviço
// prestado no mercado interno, no próprio município do estabelecimento).
// Exportação de serviço (nota com tribISSQN 3) vai como "Prestação de
// serviços para o exterior" (ids 29/30/31) e receita no mercado externo —
// incluído em 17/11/2026 (MC GLOBAL, KWC SPORTS).
// NÃO cobre: ISS devido a outro município, construção
// civil (subitens 7.02/7.05), transporte/comunicação — se um cliente
// futuro cair nesses casos, esse mapeamento precisa crescer antes de
// declarar pra ele.
const ID_ATIVIDADE_POR_TRATAMENTO_E_RETENCAO: Record<TratamentoAtividade, { semRetencao: number; comRetencao: number; exterior: number }> = {
  FATOR_R: { semRetencao: 11, comRetencao: 12, exterior: 29 },
  ANEXO_III_FIXO: { semRetencao: 14, comRetencao: 15, exterior: 30 },
  ANEXO_IV_FIXO: { semRetencao: 17, comRetencao: 18, exterior: 31 },
};

function resolverIdAtividade(tratamento: TratamentoAtividade, tipoRetencaoIssqn: number, exportacao = false): number {
  const par = ID_ATIVIDADE_POR_TRATAMENTO_E_RETENCAO[tratamento];
  if (exportacao) return par.exterior;
  const retido = tipoRetencaoIssqn !== 1;
  return retido ? par.comRetencao : par.semRetencao;
}

// PA (AAAAMM) em que a folha dos 12 meses (FS12) vai para todas as empresas,
// com ou sem Fator R — Manual PGDAS-D 13/11/2026, itens 8.2 e 8.2.2.
export const PAS_FOLHA_OBRIGATORIA_TODOS = new Set([202611, 202612]);

export function folhaObrigatoriaParaTodos(competencia: string): boolean {
  return PAS_FOLHA_OBRIGATORIA_TODOS.has(Number(competencia.replace("-", "")));
}

// Tudo que vai pra Serpro sai em centavos: somar notas em ponto flutuante
// deixa resíduo (8570.210000000001) e a soma das atividades deixa de bater
// com a receita do PA — MSG_ISN_021, IMA Radiologia 092, 11/2026.
const centavos = (v: number) => Math.round(v * 100) / 100;

type ReceitaAnterior = { pa: number; valorInterno: number; valorExterno: number };
type FolhaSalario = { pa: number; valor: number };

// A Serpro recusa (MSG_ISN_047/048) mês de receita/folha que "não é necessário"
// pra aquele PA — a regra depende da data de abertura da empresa (ex.: aberta
// em 24/02 recusou fevereiro; aberta em 01/04 aceitou abril). Em vez de chutar a
// regra, quem chama reenvia SEM o mês que a Serpro apontou — mas só quando o
// valor desse mês é zero: nunca descarta receita ou folha de verdade. Devolve
// os dados corrigidos, ou null se a mensagem não for desse tipo / o mês tem valor.
export function removerPeriodoDesnecessario(
  dados: Record<string, unknown>,
  mensagemSerpro: string,
): Record<string, unknown> | null {
  const m = mensagemSerpro.match(/(receita bruta|folha)[^:]{0,40}per[ií]odo desnecess[aá]rio:\s*(\d{2})\/(\d{4})/i);
  if (!m) return null;
  const pa = Number(m[3]) * 100 + Number(m[2]);
  const copia = structuredClone(dados) as { declaracao?: { receitasBrutasAnteriores?: ReceitaAnterior[]; folhasSalario?: FolhaSalario[] } };
  const decl = copia.declaracao;
  if (!decl) return null;

  if (m[1].toLowerCase().startsWith("receita")) {
    const lista = decl.receitasBrutasAnteriores ?? [];
    const alvo = lista.find((r) => r.pa === pa);
    if (!alvo || alvo.valorInterno + alvo.valorExterno !== 0) return null;
    decl.receitasBrutasAnteriores = lista.filter((r) => r.pa !== pa);
  } else {
    const lista = decl.folhasSalario ?? [];
    const alvo = lista.find((f) => f.pa === pa);
    if (!alvo || alvo.valor !== 0) return null;
    decl.folhasSalario = lista.filter((f) => f.pa !== pa);
    if (decl.folhasSalario.length === 0) delete decl.folhasSalario;
  }
  return copia as Record<string, unknown>;
}

// A Serpro pede folha de mês que o sistema não mandou (MSG_ISN_029 "Existe
// atividade com folha de salário obrigatória. Informar o(s) período(s):
// 11/2026"). Nos PA 11 e 12/2026 ela passou a exigir a folha do PRÓPRIO mês
// de apuração, que até 10/2026 recusava como "período desnecessário" (IMA
// Radiologia 092, 11/12/2026). Em vez de fixar a janela, reenvia com os meses
// pedidos — só com folha cadastrada (zero vale; ausente nunca vira zero).
export function incluirFolhaPedida(
  dados: Record<string, unknown>,
  mensagemSerpro: string,
  folhaPorMes: (mes: string) => number | undefined,
): Record<string, unknown> | null {
  if (!/MSG_ISN_029|folha de sal[aá]rio obrigat[oó]ria/i.test(mensagemSerpro)) return null;
  const trecho = mensagemSerpro.split(/per[ií]odo\(?s?\)?:/i)[1] ?? "";
  const pedidos = Array.from(trecho.matchAll(/(\d{2})\/(\d{4})/g)).map((m) => ({
    mes: `${m[2]}-${m[1]}`,
    pa: Number(m[2]) * 100 + Number(m[1]),
  }));
  if (pedidos.length === 0) return null;
  const copia = structuredClone(dados) as { declaracao?: { folhasSalario?: FolhaSalario[] } };
  const decl = copia.declaracao;
  if (!decl) return null;
  const lista = [...(decl.folhasSalario ?? [])];
  for (const { mes, pa } of pedidos) {
    if (lista.some((f) => f.pa === pa)) return null; // já foi e mesmo assim recusou
    const valor = folhaPorMes(mes);
    if (valor === undefined) return null; // falta a folha: o erro da Serpro aparece pro usuário
    lista.push({ pa, valor: centavos(valor) });
  }
  decl.folhasSalario = lista.sort((x, y) => y.pa - x.pa);
  return copia as Record<string, unknown>;
}

// Empresa optante pelo regime de CAIXA no Simples: a Serpro exige
// receitaPaCaixaInterno/Externo mesmo que zero (MSG_ISN_037, JH MED, 11/2026).
// O sistema não sabe de antemão o regime (é opção feita no PGDAS-D) nem tem o
// recebido no mês — usa a mesma receita das notas, que é o que o fechamento
// já calcula. Devolve os dados corrigidos, ou null se a mensagem não é essa.
export function incluirReceitaCaixa(
  dados: Record<string, unknown>,
  mensagemSerpro: string,
): Record<string, unknown> | null {
  if (!/MSG_ISN_037|regime de Caixa deve possuir/i.test(mensagemSerpro)) return null;
  const copia = structuredClone(dados) as {
    declaracao?: {
      receitaPaCompetenciaInterno?: number;
      receitaPaCompetenciaExterno?: number;
      receitaPaCaixaInterno?: number;
      receitaPaCaixaExterno?: number;
    };
  };
  const decl = copia.declaracao;
  if (!decl || decl.receitaPaCaixaInterno !== undefined) return null;
  decl.receitaPaCaixaInterno = decl.receitaPaCompetenciaInterno ?? 0;
  decl.receitaPaCaixaExterno = decl.receitaPaCompetenciaExterno ?? 0;
  return copia as Record<string, unknown>;
}

// A Serpro exige TODOS os estabelecimentos ativos do CNPJ-base, mesmo sem
// receita (MSG_ISN_018 "Um ou mais nis existentes no Cadastro CNPJ não foram
// enviados no campo Estabelecimento: 52638883000244", FVS 185, 12/2026). As
// filiais cadastradas aqui já vão na montagem; esta é a rede para filial que
// não está no sistema: reenvia com os CNPJs apontados, sem atividade (receita
// zero). Só aceita CNPJ da mesma raiz e que ainda não foi.
export function incluirEstabelecimentosPedidos(
  dados: Record<string, unknown>,
  mensagemSerpro: string,
): Record<string, unknown> | null {
  if (!/MSG_ISN_018|n[aã]o foram enviados no campo Estabelecimento/i.test(mensagemSerpro)) return null;
  const trecho = mensagemSerpro.split(/campo Estabelecimento:?/i)[1] ?? "";
  const pedidos = Array.from(new Set(Array.from(trecho.matchAll(/\d{14}/g)).map((m) => m[0])));
  if (pedidos.length === 0) return null;
  const copia = structuredClone(dados) as { cnpjCompleto?: string; declaracao?: { estabelecimentos?: { cnpjCompleto: string }[] } };
  const decl = copia.declaracao;
  const raiz = String(copia.cnpjCompleto ?? "").slice(0, 8);
  if (!decl || !raiz) return null;
  const lista = [...(decl.estabelecimentos ?? [])];
  for (const cnpj of pedidos) {
    if (cnpj.slice(0, 8) !== raiz) return null;
    if (lista.some((e) => e.cnpjCompleto === cnpj)) return null; // já foi e mesmo assim recusou
    lista.push({ cnpjCompleto: cnpj });
  }
  decl.estabelecimentos = lista;
  return copia as Record<string, unknown>;
}

export type DeclaracaoPgdasResultado =
  | { dados: null; bloqueios: string[] }
  | { dados: Record<string, unknown>; bloqueios: [] };

// Monta o corpo do campo `dados` de PGDASD.TRANSDECLARACAO11 (ver
// apicenter.estaleiro.serpro.gov.br/.../pgdasd/servicos/entregar_declaracao_mensal_entrada/).
// Função pura — quem chama já buscou tudo no Supabase antes (ver
// declarar/route.ts). Bloqueia (não monta nada) se sobrar nota sem
// atividade resolvida na competência: declarar com receita faltando
// seria uma declaração errada de verdade, não uma aproximação aceitável.
//
// Retificadora (tipoDeclaracao:2) sempre usa os MESMOS dados atuais do
// sistema (mesma função, mesmo cálculo) — nunca tenta reconstruir ou
// diferenciar contra a declaração anterior. É uma decisão explícita do
// contador (checkbox na UI), nunca automática a partir de um erro da
// Serpro.
export function montarDeclaracaoPgdasD(params: {
  cnpj: string;
  competencia: string; // "YYYY-MM"
  indicadorTransmissao: boolean;
  // 1 = original, 2 = retificadora — a Serpro rejeita 1 se já existir
  // declaração transmitida pro período (regra oficial: qualquer reenvio
  // tem que ser retificadora). Decisão de marcar como retificadora é do
  // contador (checkbox na UI), nunca automática.
  tipoDeclaracao: 1 | 2;
  notas: NotaPorAtividade[];
  receitaPorMes: (mes: string) => number;
  folhaPorMes: (mes: string) => number | undefined;
  // "YYYY-MM-DD" — empresa aberta há menos de 12 meses só informa os meses
  // desde a abertura (a Serpro recusa "receita bruta de um período
  // desnecessário" pra mês anterior à abertura).
  dataAbertura?: string | null;
  // Filiais (mesma raiz de CNPJ, cadastradas como empresas à parte). O
  // PGDAS-D é um só por raiz e lista TODOS os estabelecimentos — filial sem
  // nota no mês vai sem atividades (MSG_ISN_018). `notas` são só as da
  // matriz; `receitaPorMes` e `folhaPorMes` já devem vir somados da empresa
  // toda (somarDadosFiliais).
  filiais?: { cnpj: string; notas: NotaPorAtividade[] }[];
}): DeclaracaoPgdasResultado {
  const { cnpj, competencia, indicadorTransmissao, tipoDeclaracao, receitaPorMes, folhaPorMes } = params;
  const inicioAtividade = params.dataAbertura ? params.dataAbertura.slice(0, 7) : null;
  const cnpjLimpo = cnpj.replace(/\D/g, "");
  const [ano, mes] = competencia.split("-").map(Number);
  const pa = ano * 100 + mes;

  const estabelecimentosEntrada = [
    { cnpj: cnpjLimpo, notas: params.notas },
    ...(params.filiais ?? [])
      .map((f) => ({ cnpj: f.cnpj.replace(/\D/g, ""), notas: f.notas }))
      .filter((f) => f.cnpj.length === 14 && f.cnpj !== cnpjLimpo),
  ];
  const notas = estabelecimentosEntrada.flatMap((e) => e.notas);
  const notasDoMes = notas.filter((n) => !n.cancelada && n.competencia === competencia);

  const naoClassificadas = notasDoMes.filter((n) => !n.atividadeId);
  if (naoClassificadas.length > 0) {
    const descricoes = Array.from(new Set(naoClassificadas.map((n) => n.descricao)));
    return {
      dados: null,
      bloqueios: descricoes.map(
        (d) => `"${d}" ainda não tem atividade do Simples Nacional classificada — resolva antes de declarar.`,
      ),
    };
  }

  // Agrupa, em cada estabelecimento, por idAtividade final (tratamento ×
  // retenção de ISS) — cada combinação vira uma entrada em `atividades[]`;
  // sem segregação por município (ver limitação no topo do arquivo).
  let temAtividadeFatorR = false;
  const valoresPorEstabelecimento = estabelecimentosEntrada.map((est) => {
    const valorPorIdAtividade = new Map<number, number>();
    for (const nota of est.notas) {
      if (nota.cancelada || nota.competencia !== competencia) continue;
      const atividade = buscarAtividade(nota.atividadeId!);
      if (!atividade) continue; // já filtrado acima, guarda de tipo
      if (atividade.tratamento === "FATOR_R" && nota.valor > 0) temAtividadeFatorR = true;
      const idAtividade = resolverIdAtividade(atividade.tratamento, nota.tipoRetencaoIssqn, nota.exportacao);
      valorPorIdAtividade.set(idAtividade, (valorPorIdAtividade.get(idAtividade) ?? 0) + nota.valor);
    }
    for (const [id, valor] of valorPorIdAtividade) valorPorIdAtividade.set(id, centavos(valor));
    return { cnpj: est.cnpj, valorPorIdAtividade };
  });

  // Receita do PA = soma das atividades já arredondadas (de todos os
  // estabelecimentos), pra bater centavo a centavo com `atividades[]`
  // (MSG_ISN_021).
  const receitaTotal = centavos(
    valoresPorEstabelecimento.reduce(
      (acc, e) => acc + Array.from(e.valorPorIdAtividade.values()).reduce((a, v) => a + v, 0),
      0,
    ),
  );
  // Mercado externo = notas de exportação de serviço (tribISSQN 3).
  const receitaExterna = (m: string) =>
    centavos(notas.filter((n) => !n.cancelada && n.exportacao && n.competencia === m).reduce((acc, n) => acc + n.valor, 0));
  const receitaExternaMes = receitaExterna(competencia);

  // mais recente primeiro, sem incluir o mês atual; só meses desde a abertura
  // da empresa (quando ela tem menos de 12 meses).
  const meses12 = competenciasRbt12(competencia).filter((m) => !inicioAtividade || m >= inicioAtividade);
  const receitasBrutasAnteriores = meses12.map((m) => {
    const [a, mm] = m.split("-").map(Number);
    const total = centavos(receitaPorMes(m));
    const externo = Math.min(receitaExterna(m), total);
    return { pa: a * 100 + mm, valorInterno: centavos(total - externo), valorExterno: externo };
  });

  // Folha só vai quando o mês tem receita de atividade sujeita ao Fator R.
  // O que vale é a atividade das notas do mês, não o "sujeito ao Fator R" do
  // cadastro: empresa com serviços dos dois tipos que só faturou o Anexo III
  // fixo é recusada se a folha for junto (MSG_ISN_045, AURUM e BMS, 10/2026).
  //
  // Só os 12 meses ANTERIORES ao PA (mesma janela do RBT12/Fator R) — a Serpro
  // recusa com "Foi enviada folha de um período desnecessário" se a folha do
  // próprio mês de apuração for junto (visto em produção, HERA, 09/2026).
  //
  // Exceção: nos PA 11/2026 e 12/2026 a FS12 é obrigatória para TODAS as
  // atividades do Simples (Manual PGDAS-D de 13/11/2026, item 8.2.2 —
  // Res. CGSN 190/2026, adequação à Reforma Tributária).
  const folhaObrigatoria = temAtividadeFatorR || PAS_FOLHA_OBRIGATORIA_TODOS.has(pa);
  const folhasSalario = folhaObrigatoria
    ? meses12
        .map((m) => {
          const [a, mm] = m.split("-").map(Number);
          const valor = folhaPorMes(m);
          return valor === undefined ? null : { pa: a * 100 + mm, valor: centavos(valor) };
        })
        .filter((f): f is { pa: number; valor: number } => f !== null)
    : [];

  // Com atividade de Fator R a folha passa a ser obrigatória desde o primeiro
  // mês com receita na janela (MSG_ISN_029, LOUSADA, 10/2026: pediu 07 e 08,
  // receita começou em 07). Barra antes de ir à Serpro, sem inventar zero.
  if (folhaObrigatoria) {
    const cronologico = [...meses12].sort();
    const primeiroComReceita = cronologico.find((m) => receitaPorMes(m) > 0);
    const faltando = primeiroComReceita
      ? cronologico.filter((m) => m >= primeiroComReceita && folhaPorMes(m) === undefined)
      : [];
    if (faltando.length > 0) {
      const meses = faltando.map((m) => `${m.slice(5, 7)}/${m.slice(0, 4)}`);
      const lista = meses.length > 1 ? `${meses.slice(0, -1).join(", ")} e ${meses.at(-1)}` : meses[0];
      return {
        dados: null,
        bloqueios: [
          temAtividadeFatorR
            ? `Tem nota de atividade sujeita ao Fator R e falta a folha de ${lista}. Informe na aba Fator R (coloque 0 se não houve folha nesses meses).`
            : `Em ${String(pa).slice(4)}/${String(pa).slice(0, 4)} o PGDAS-D exige a folha de todas as empresas do Simples e falta a de ${lista}. Informe na aba Folha/Fator R (coloque 0 se não houve folha nesses meses).`,
        ],
      };
    }
  }

  // Sem receita no mês (sem movimento): a lista de atividades não vai — a
  // Serpro recusa atividade com valor zero (MSG_ISN_023, SOMA CAPITAL, 10/2026).
  // Filial sem nota vai só com o CNPJ (MSG_ISN_018 exige todos).
  const estabelecimentos = valoresPorEstabelecimento.map(({ cnpj: cnpjEst, valorPorIdAtividade }) => {
    const atividades = Array.from(valorPorIdAtividade.entries())
      .filter(([, valor]) => valor > 0)
      .map(([idAtividade, valor]) => ({
        idAtividade,
        valorAtividade: valor,
        receitasAtividade: [{ valor }],
      }));
    return { cnpjCompleto: cnpjEst, ...(atividades.length > 0 ? { atividades } : {}) };
  });

  return {
    dados: {
      cnpjCompleto: cnpjLimpo,
      pa,
      indicadorTransmissao,
      indicadorComparacao: false,
      declaracao: {
        tipoDeclaracao,
        receitaPaCompetenciaInterno: centavos(receitaTotal - receitaExternaMes),
        receitaPaCompetenciaExterno: receitaExternaMes,
        receitasBrutasAnteriores,
        ...(folhasSalario.length > 0 ? { folhasSalario } : {}),
        estabelecimentos,
      },
    },
    bloqueios: [],
  };
}
