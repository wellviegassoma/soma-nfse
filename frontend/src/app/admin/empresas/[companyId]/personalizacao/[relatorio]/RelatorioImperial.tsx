"use client";

import { arred } from "@/lib/personalizacao/separacao";
import { calcularQuadro, sincronizarNotas, type DadosImperial } from "@/lib/personalizacao/imperial";
import { ImpressaoImperial } from "./ImpressaoImperial";
import { PainelSeparacao, type PropsPainel } from "./PainelSeparacao";
import { QuadroImperial } from "./QuadroImperial";

/** 414 Imperial Radiologia — separação por sócio com retenção (ver lib/personalizacao/imperial.ts). */
export function RelatorioImperial(props: PropsPainel<DadosImperial> & { empresa: string }) {
  const { empresa, ...painel } = props;
  return (
    <PainelSeparacao
      {...painel}
      sincronizar={sincronizarNotas}
      quadro={(dados, mudar) => <QuadroImperial dados={dados} quadro={calcularQuadro(dados)} mudar={mudar} />}
      impressao={(dados) => (
        <ImpressaoImperial empresa={empresa} competencia={painel.competencia} dados={dados} quadro={calcularQuadro(dados)} />
      )}
      recebimentos={(dados) => {
        const q = calcularQuadro(dados);
        return q.porFonte.map((l) => ({ fonte: l.fonte, esperado: arred(l.total - (q.retidoPorFonte[l.fonte.id] ?? 0)) }));
      }}
      rotuloEsperado="Esperado (líquido de retenção)"
      notaRecebimentos="Esperado = valor das notas menos o que o tomador reteve. Uma nota pode ser paga em outro mês — use a observação."
      opcoesFonte={{ socioPadrao: true }}
    />
  );
}
