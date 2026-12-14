// Comunicado ao cliente da análise da Reforma: a mesma fonte de números para
// a IMAGEM (rota .../imagem, next/og) e para o TEXTO que acompanha no
// WhatsApp. A conclusão vem SEMPRE da análise salva pelo contador (sem
// mudança / com mudança + destino), nunca só do cálculo automático.

import { NOME_REGIME, regimeAtualSimulado, simularTodos, type RegimeSimulado } from "@/lib/reforma-tributaria/motor";
import { analiseConcluida, entradaPessoaFisica } from "@/lib/reforma-tributaria/analise";
import { simularPessoaFisica } from "@/lib/reforma-tributaria/pessoa-fisica";
import type { BaseEmpresaReforma } from "@/lib/reforma-tributaria/dados";
import { ALIQUOTAS_REFERENCIA, type AnoSimulacao } from "@/lib/reforma-tributaria/parametros";

export const ANO_COMUNICADO: AnoSimulacao = 2027;

export type OpcaoComunicado = {
  id: "PF" | RegimeSimulado;
  nome: string;
  valor: number; // imposto/ano (PJ) ou quanto fica no bolso/ano (PF)
  atual: boolean;
  escolhida: boolean;
};

export type Comunicado = {
  nome: string;
  documento: string | null;
  pessoaFisica: boolean;
  regimeAtualNome: string; // "Simples Nacional", "Pessoa física (livro caixa)"…
  receita12m: number;
  receitaMensal: { competencia: string; valor: number }[];
  ano: AnoSimulacao;
  aliquotaEstimada: boolean;
  // "imposto" = menor é melhor (PJ); "bolso" = maior é melhor (PF).
  metrica: "imposto" | "bolso";
  opcoes: OpcaoComunicado[];
  decisao: "MANTER" | "MUDAR";
  destinoNome: string | null;
  // Ganho estimado da decisão por ano (imposto a menos ou dinheiro a mais no
  // bolso). Null quando não é positivo — aí o texto não promete economia.
  ganhoAno: number | null;
  impostoAtual: number | null; // PJ: imposto/ano no regime atual em 2027
};

const NOME_PF = "Continuar como pessoa física";

/** Null quando a análise ainda não foi salva (não há o que comunicar). */
export function montarComunicado(b: BaseEmpresaReforma): Comunicado | null {
  const a = b.analise;
  if (!a || !analiseConcluida(a.status)) return null;
  const ano = ANO_COMUNICADO;
  const base = {
    nome: b.nome,
    documento: b.documento,
    pessoaFisica: b.pessoaFisica,
    receitaMensal: b.receitaMensal,
    ano,
    aliquotaEstimada: !ALIQUOTAS_REFERENCIA[ano].oficial,
  };

  if (b.pessoaFisica) {
    const e = entradaPessoaFisica(b.entradaSistema, a);
    if (e.receitaAnual <= 0) return null;
    const ops = simularPessoaFisica(e, ano).filter((o) => o.elegivel);
    const destino = a.status === "COM_MUDANCA" ? a.mudancaPara : null;
    const pf = ops.find((o) => o.id === "PF")!;
    const dest = destino ? ops.find((o) => o.id === destino) : null;
    const ganho = dest ? dest.liquido - pf.liquido : null;
    return {
      ...base,
      regimeAtualNome: "Pessoa física (livro caixa)",
      receita12m: e.receitaAnual,
      metrica: "bolso",
      opcoes: ops.map((o) => ({
        id: o.id,
        nome: o.id === "PF" ? NOME_PF : `Abrir empresa — ${NOME_REGIME[o.id]}`,
        valor: o.liquido,
        atual: o.id === "PF",
        escolhida: destino ? o.id === destino : o.id === "PF",
      })),
      decisao: destino ? "MUDAR" : "MANTER",
      destinoNome: destino ? `abrir uma empresa no ${NOME_REGIME[destino]}` : null,
      ganhoAno: ganho != null && ganho > 0 ? ganho : null,
      impostoAtual: null,
    };
  }

  const regimeAtual = regimeAtualSimulado(b.taxRegime);
  const e = b.entrada;
  const receita = e.receitaAnual + (e.receitaLivroCaixaAnual ?? 0);
  if (!regimeAtual || receita <= 0) return null;
  const cen = simularTodos(e, ano).filter((c) => c.elegivel);
  const destino = a.status === "COM_MUDANCA" ? a.mudancaPara : null;
  const atual = cen.find((c) => c.regime === regimeAtual);
  const dest = destino ? cen.find((c) => c.regime === destino) : null;
  const ganho = atual && dest ? atual.cargaEfetiva - dest.cargaEfetiva : null;
  return {
    ...base,
    regimeAtualNome: NOME_REGIME[regimeAtual],
    receita12m: receita,
    metrica: "imposto",
    opcoes: cen.map((c) => ({
      id: c.regime,
      nome: NOME_REGIME[c.regime],
      valor: c.total,
      atual: c.regime === regimeAtual,
      escolhida: destino ? c.regime === destino : c.regime === regimeAtual,
    })),
    decisao: destino ? "MUDAR" : "MANTER",
    destinoNome: destino ? NOME_REGIME[destino] : null,
    ganhoAno: ganho != null && ganho > 0 ? ganho : null,
    impostoAtual: atual?.total ?? null,
  };
}

const brl = (v: number) => v.toLocaleString("pt-BR", { style: "currency", currency: "BRL", maximumFractionDigits: 0 });

/** Texto para mandar junto com a imagem no WhatsApp (o contador revisa antes). */
export function textoComunicado(c: Comunicado): string {
  const quem = c.pessoaFisica ? "o seu atendimento como pessoa física" : `a ${c.nome}`;
  const linhas = [
    "Olá! Tudo bem?",
    "",
    `Aqui é da SOMA Contabilidade. Fizemos a análise da Reforma Tributária para ${quem}, com base no faturamento dos últimos 12 meses (${brl(c.receita12m)}).`,
    "",
    "A partir de 2027 a CBS substitui o PIS e a COFINS e, até 2033, o IBS vai substituindo o ISS. Por isso simulamos quanto você pagaria na forma atual e nas outras opções possíveis.",
    "",
  ];

  if (c.decisao === "MANTER") {
    linhas.push(
      c.pessoaFisica
        ? "✅ Conclusão: para o seu caso, o melhor é continuar como pessoa física. Abrir uma empresa agora não traria vantagem."
        : `✅ Conclusão: o melhor para vocês é continuar no ${c.regimeAtualNome}. Comparando com as outras opções, ele segue sendo o mais vantajoso, então não é preciso mudar nada agora.`,
      "",
      "Os números da comparação estão na imagem. Seguimos acompanhando e avisamos se algo mudar. Qualquer dúvida, é só chamar!",
    );
  } else {
    const ganho = c.ganhoAno
      ? c.pessoaFisica
        ? ` deixaria cerca de ${brl(c.ganhoAno)} a mais por ano com você (estimativa para ${c.ano})`
        : ` pode reduzir os impostos em cerca de ${brl(c.ganhoAno)} por ano (estimativa para ${c.ano})`
      : " é o caminho mais indicado para o seu caso";
    linhas.push(
      `🔄 Conclusão: identificamos que ${c.pessoaFisica ? "" : "mudar para o "}${c.destinoNome}${ganho}.`,
      "",
      "Os números da comparação estão na imagem. Como essa mudança tem prazos e alguns cuidados, queremos conversar com você antes de qualquer decisão.",
      "",
      "Podemos marcar uma reunião rápida para explicar? Qual o melhor dia e horário para você?",
    );
  }
  return linhas.join("\n");
}
