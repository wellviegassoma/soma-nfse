"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { cn } from "@/lib/cn";
import { marcarReuniaoReforma, marcarStatusReforma } from "@/lib/actions/reforma-tributaria";
import { NOME_REGIME, type RegimeSimulado } from "@/lib/reforma-tributaria/motor";
import {
  ROTULO_REUNIAO,
  ROTULO_STATUS,
  opcoesMudanca,
  opcoesReuniao,
  temReuniao,
  type StatusAnalise,
  type StatusReuniao,
} from "@/lib/reforma-tributaria/analise";

// As opções da lista herdam a cor do texto do seletor: com o seletor laranja
// (texto branco), a lista aberta ficava branco no branco. Cor própria nelas.
const OPCAO = "bg-surface font-normal text-foreground";

// Tudo antes de "Resolvido" depende de ação do escritório: laranja.
export const COR_REUNIAO: Record<StatusReuniao, string> = {
  A_MARCAR: "border-orange-600 bg-orange-600 text-white focus:ring-orange-400/40",
  AGENDADA: "border-orange-600 bg-orange-50 text-orange-800 focus:ring-orange-400/40",
  INFORMADO: "border-orange-600 bg-orange-600 text-white focus:ring-orange-400/40",
  RESOLVIDO: "border-success/50 bg-surface text-success focus:ring-success/20",
};

// Reunião para DECIDIR se muda: roxo (grupo do topo da carteira).
export const COR_REUNIAO_DECIDIR: Record<"A_MARCAR" | "AGENDADA", string> = {
  A_MARCAR: "border-violet-700 bg-violet-700 text-white focus:ring-violet-400/40",
  AGENDADA: "border-violet-700 bg-violet-50 text-violet-900 focus:ring-violet-400/40",
};

// Seletores da coluna "Análise" da carteira: status, para qual regime e — com
// mudança — em que pé está a conversa com o cliente. Salva na hora e recarrega
// a lista (a linha muda de cor e vai para o fim da fila).
export function StatusAnaliseSelect({
  companyId,
  status,
  mudancaPara,
  regimeAtual,
  sugestao,
  reuniao,
}: {
  companyId: string;
  status: StatusAnalise;
  mudancaPara: RegimeSimulado | null;
  reuniao: StatusReuniao | null;
  regimeAtual: RegimeSimulado | null;
  // Melhor opção da simulação, se diferente do regime atual — pré-seleciona a mudança.
  sugestao: RegimeSimulado | null;
}) {
  const router = useRouter();
  const [valor, setValor] = useState(status);
  const [mudanca, setMudanca] = useState<RegimeSimulado | null>(mudancaPara);
  const [reuniaoAtual, setReuniaoAtual] = useState<StatusReuniao | null>(reuniao);
  const [pendente, iniciar] = useTransition();
  const [erro, setErro] = useState<string | null>(null);

  function gravarReuniao(nova: StatusReuniao) {
    const anterior = reuniaoAtual;
    setReuniaoAtual(nova);
    setErro(null);
    iniciar(async () => {
      const r = await marcarReuniaoReforma(companyId, nova, null);
      if (r?.error) {
        setReuniaoAtual(anterior);
        setErro(r.error);
      } else router.refresh();
    });
  }

  function gravar(novoStatus: StatusAnalise, novaMudanca: RegimeSimulado | null | undefined) {
    const anterior = { valor, mudanca };
    setErro(null);
    iniciar(async () => {
      const r = await marcarStatusReforma(companyId, novoStatus, novaMudanca);
      if (r?.error) {
        setValor(anterior.valor);
        setMudanca(anterior.mudanca);
        setErro(r.error);
      } else router.refresh();
    });
  }

  return (
    <div className="flex min-w-[210px] flex-col gap-1.5">
      <select
        aria-label="Status da análise"
        value={valor}
        disabled={pendente}
        onChange={(ev) => {
          const novo = ev.target.value as StatusAnalise;
          setValor(novo);
          // Ao marcar "com mudança" sem mudança escolhida, já sugere a da simulação.
          const novaMudanca = novo === "COM_MUDANCA" ? (mudanca ?? sugestao) : null;
          setMudanca(novaMudanca);
          gravar(novo, novaMudanca);
        }}
        className={cn(
          "h-9 w-full rounded-lg border bg-surface px-2 text-xs font-medium outline-none focus:ring-2 focus:ring-brand/20",
          valor === "SEM_MUDANCA" && "border-success/50 text-success",
          valor === "COM_MUDANCA" && "border-yellow-500 text-yellow-800",
          valor === "DECIDIR_REUNIAO" && "border-violet-600 font-semibold text-violet-800",
          valor === "PENDENTE" && "border-border text-foreground/70",
        )}
      >
        {(Object.keys(ROTULO_STATUS) as StatusAnalise[]).map((s) => (
          <option className={OPCAO} key={s} value={s}>
            {ROTULO_STATUS[s]}
          </option>
        ))}
      </select>
      {valor === "COM_MUDANCA" && (
        <select
          aria-label="Mudar para"
          value={mudanca ?? ""}
          disabled={pendente}
          onChange={(ev) => {
            const nova = (ev.target.value || null) as RegimeSimulado | null;
            setMudanca(nova);
            gravar("COM_MUDANCA", nova);
          }}
          className="h-9 w-full rounded-lg border border-yellow-500 bg-surface px-2 text-xs font-semibold text-yellow-900 outline-none focus:ring-2 focus:ring-yellow-400/40"
        >
          <option className={OPCAO} value="">Mudar para: a definir</option>
          {opcoesMudanca(regimeAtual).map((r) => (
            <option className={OPCAO} key={r} value={r}>
              Mudar para: {NOME_REGIME[r]}
            </option>
          ))}
        </select>
      )}
      {temReuniao(valor) && (
        <>
          <select
            aria-label="Reunião com o cliente"
            value={reuniaoAtual ?? "A_MARCAR"}
            disabled={pendente}
            onChange={(ev) => gravarReuniao(ev.target.value as StatusReuniao)}
            className={cn(
              // Sem bg-surface aqui: ele ganhava do laranja e o texto branco sumia.
              "h-9 w-full rounded-lg border px-2 text-xs font-semibold outline-none focus:ring-2",
              valor === "DECIDIR_REUNIAO"
                ? COR_REUNIAO_DECIDIR[reuniaoAtual === "AGENDADA" ? "AGENDADA" : "A_MARCAR"]
                : COR_REUNIAO[reuniaoAtual ?? "A_MARCAR"],
            )}
          >
            {opcoesReuniao(valor).map((r) => (
              <option className={OPCAO} key={r} value={r}>
                {ROTULO_REUNIAO[r]}
              </option>
            ))}
          </select>
        </>
      )}
      {erro && <div className="max-w-[220px] text-xs text-danger">{erro}</div>}
    </div>
  );
}
