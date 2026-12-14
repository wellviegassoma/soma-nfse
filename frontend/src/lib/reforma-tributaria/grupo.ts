// Grupo de decisão da Reforma: resumo de cada membro (PJ ou CPF) no mesmo
// ano e o total do grupo — para decidir clínica + sócios em conjunto.
// Valores = tributos pagos no ano (PJ: total do cenário; CPF: IRPF + INSS +
// CBS/IBS etc. da opção), para dar para somar PJ e pessoa física.

import type { BaseEmpresaReforma } from "@/lib/reforma-tributaria/dados";
import {
  LIMITE_SIMPLES_GRUPO,
  NOME_REGIME,
  melhorCenario,
  regimeAtualSimulado,
  simularTodos,
} from "@/lib/reforma-tributaria/motor";
import { NOME_OPCAO, melhorOpcaoPF, simularPessoaFisica } from "@/lib/reforma-tributaria/pessoa-fisica";
import { entradaPessoaFisica, ROTULO_STATUS, type StatusAnalise } from "@/lib/reforma-tributaria/analise";
import type { AnoSimulacao } from "@/lib/reforma-tributaria/parametros";
import { TAX_REGIME_LABELS } from "@/lib/types";

export type MembroGrupo = {
  id: string;
  nome: string;
  codigo: string | null;
  pessoaFisica: boolean;
  regime: string; // rótulo do regime atual
  receita: number;
  hoje: number | null; // 2026, regime atual
  noAno: number | null; // ano simulado, regime atual
  melhor: { rotulo: string; valor: number } | null;
  decidido: { rotulo: string; valor: number } | null; // mudança marcada na análise
  status: string; // rótulo do status da análise
  noSimples: boolean; // está ou vai para o Simples (para o limite somado)
};

export function resumoMembro(b: BaseEmpresaReforma, ano: AnoSimulacao): MembroGrupo {
  const status: StatusAnalise = b.analise?.status ?? "PENDENTE";
  const mudanca = status === "COM_MUDANCA" ? (b.analise?.mudancaPara ?? null) : null;
  const base = { id: b.id, nome: b.nome, codigo: b.codigoCliente, status: ROTULO_STATUS[status] };

  if (b.pessoaFisica) {
    const e = entradaPessoaFisica(b.entradaSistema, b.analise);
    if (e.receitaAnual <= 0) {
      return { ...base, pessoaFisica: true, regime: "Pessoa física", receita: 0, hoje: null, noAno: null, melhor: null, decidido: null, noSimples: false };
    }
    const hoje = simularPessoaFisica(e, 2026)[0];
    const opcoes = simularPessoaFisica(e, ano);
    const melhor = melhorOpcaoPF(opcoes);
    const dec = mudanca ? opcoes.find((o) => o.id === mudanca && o.elegivel) : null;
    return {
      ...base,
      pessoaFisica: true,
      regime: "Pessoa física",
      receita: e.receitaAnual,
      hoje: hoje.tributos,
      noAno: opcoes[0].tributos,
      melhor: melhor ? { rotulo: NOME_OPCAO[melhor.id], valor: melhor.tributos } : null,
      decidido: dec ? { rotulo: NOME_OPCAO[dec.id], valor: dec.tributos } : null,
      noSimples: mudanca === "SIMPLES" || mudanca === "SIMPLES_HIBRIDO",
    };
  }

  const e = b.entrada;
  const receita = e.receitaAnual + (e.receitaLivroCaixaAnual ?? 0);
  const atual = regimeAtualSimulado(b.taxRegime);
  const regime = b.taxRegime ? TAX_REGIME_LABELS[b.taxRegime] : "Regime não informado";
  if (receita <= 0) {
    return { ...base, pessoaFisica: false, regime, receita: 0, hoje: null, noAno: null, melhor: null, decidido: null, noSimples: atual === "SIMPLES" };
  }
  const hoje = simularTodos(e, 2026);
  const noAno = simularTodos(e, ano);
  const melhor = melhorCenario(noAno);
  const dec = mudanca ? noAno.find((c) => c.regime === mudanca && c.elegivel) : null;
  const vaiSimples = (mudanca ?? atual) === "SIMPLES" || (mudanca ?? atual) === "SIMPLES_HIBRIDO";
  return {
    ...base,
    pessoaFisica: false,
    regime,
    receita,
    hoje: atual ? (hoje.find((c) => c.regime === atual)?.total ?? null) : null,
    noAno: atual ? (noAno.find((c) => c.regime === atual)?.total ?? null) : null,
    melhor: melhor ? { rotulo: NOME_REGIME[melhor.regime], valor: melhor.total } : null,
    decidido: dec ? { rotulo: NOME_REGIME[dec.regime], valor: dec.total } : null,
    noSimples: vaiSimples,
  };
}

export type TotalGrupo = {
  hoje: number;
  noAno: number;
  melhor: number;
  comDecisoes: number; // decidido quando houver; senão o regime atual no ano
  receitaPj: number;
  alertaLimite: string | null;
};

export function totalGrupo(membros: MembroGrupo[]): TotalGrupo {
  const soma = (f: (m: MembroGrupo) => number | null | undefined) => membros.reduce((a, m) => a + (f(m) ?? 0), 0);
  const receitaPj = soma((m) => (m.pessoaFisica ? 0 : m.receita));
  const algumSimples = membros.some((m) => m.noSimples);
  return {
    hoje: soma((m) => m.hoje),
    noAno: soma((m) => m.noAno),
    melhor: soma((m) => m.melhor?.valor ?? m.noAno),
    comDecisoes: soma((m) => m.decidido?.valor ?? m.noAno),
    receitaPj,
    alertaLimite:
      algumSimples && receitaPj > LIMITE_SIMPLES_GRUPO
        ? "A receita somada das empresas do grupo passa de R$ 4,8 milhões. Se os sócios têm mais de 10% em mais de uma delas, as receitas somam para o limite do Simples (LC 123, art. 3º, §4º, IV e V) — confira antes de manter ou levar alguém para o Simples."
        : null,
  };
}
