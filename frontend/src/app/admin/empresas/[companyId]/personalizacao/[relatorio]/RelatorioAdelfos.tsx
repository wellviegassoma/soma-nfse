"use client";

import { calcularQuadro, sincronizarNotas, type DadosAdelfos } from "@/lib/personalizacao/adelfos";
import { ImpressaoAdelfos } from "./ImpressaoAdelfos";
import { PainelSeparacao, type PropsPainel } from "./PainelSeparacao";
import { QuadroAdelfos } from "./QuadroAdelfos";

/** 088 Adelfos — separação por sócio (ver lib/personalizacao/adelfos.ts). */
export function RelatorioAdelfos(props: PropsPainel<DadosAdelfos> & { empresa: string }) {
  const { empresa, ...painel } = props;
  return (
    <PainelSeparacao
      {...painel}
      sincronizar={sincronizarNotas}
      quadro={(dados, mudar) => <QuadroAdelfos dados={dados} quadro={calcularQuadro(dados)} mudar={mudar} />}
      impressao={(dados) => (
        <ImpressaoAdelfos empresa={empresa} competencia={painel.competencia} dados={dados} quadro={calcularQuadro(dados)} />
      )}
      recebimentos={(dados) =>
        calcularQuadro(dados)
          .porFonte.filter((l) => !l.fonte.recebidoDireto)
          .map((l) => ({ fonte: l.fonte, esperado: l.total }))
      }
      notaRecebimentos="Fontes que o médico recebe na PF e fontes por recebimento (OPME) não aparecem aqui. Uma nota pode ser recebida em outro mês — use a observação."
      opcoesFonte={{ recebidoDireto: true, porRecebimento: true }}
    />
  );
}
