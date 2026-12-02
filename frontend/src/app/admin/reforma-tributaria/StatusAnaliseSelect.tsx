"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { cn } from "@/lib/cn";
import { marcarReuniaoReforma, marcarStatusReforma } from "@/lib/actions/reforma-tributaria";
import { NOME_REGIME, type RegimeSimulado } from "@/lib/reforma-tributaria/motor";
import {
  ROTULO_REUNIAO,
  ROTULO_STATUS,
  STATUS_REUNIAO,
  opcoesMudanca,
  type StatusAnalise,
  type StatusReuniao,
} from "@/lib/reforma-tributaria/analise";

export const COR_REUNIAO: Record<StatusReuniao, string> = {
  A_MARCAR: "border-danger/50 text-danger focus:ring-danger/20",
  AGENDADA: "border-brand/50 text-brand focus:ring-brand/20",
  INFORMADO: "border-yellow-500 text-yellow-800 focus:ring-yellow-400/40",
  RESOLVIDO: "border-success/50 text-success focus:ring-success/20",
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
  reuniaoData,
}: {
  companyId: string;
  status: StatusAnalise;
  mudancaPara: RegimeSimulado | null;
  reuniao: StatusReuniao | null;
  reuniaoData: string | null;
  regimeAtual: RegimeSimulado | null;
  // Melhor opção da simulação, se diferente do regime atual — pré-seleciona a mudança.
  sugestao: RegimeSimulado | null;
}) {
  const router = useRouter();
  const [valor, setValor] = useState(status);
  const [mudanca, setMudanca] = useState<RegimeSimulado | null>(mudancaPara);
  const [reuniaoAtual, setReuniaoAtual] = useState<StatusReuniao | null>(reuniao);
  const [dataReuniao, setDataReuniao] = useState<string | null>(reuniaoData);
  const [pendente, iniciar] = useTransition();
  const [erro, setErro] = useState<string | null>(null);

  function gravarReuniao(nova: StatusReuniao, data: string | null) {
    const anterior = { reuniaoAtual, dataReuniao };
    setReuniaoAtual(nova);
    setDataReuniao(data);
    setErro(null);
    iniciar(async () => {
      const r = await marcarReuniaoReforma(companyId, nova, data);
      if (r?.error) {
        setReuniaoAtual(anterior.reuniaoAtual);
        setDataReuniao(anterior.dataReuniao);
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
          valor === "PENDENTE" && "border-border text-foreground/70",
        )}
      >
        {(Object.keys(ROTULO_STATUS) as StatusAnalise[]).map((s) => (
          <option key={s} value={s}>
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
          <option value="">Mudar para: a definir</option>
          {opcoesMudanca(regimeAtual).map((r) => (
            <option key={r} value={r}>
              Mudar para: {NOME_REGIME[r]}
            </option>
          ))}
        </select>
      )}
      {valor === "COM_MUDANCA" && (
        <>
          <select
            aria-label="Reunião com o cliente"
            value={reuniaoAtual ?? "A_MARCAR"}
            disabled={pendente}
            onChange={(ev) => {
              const nova = ev.target.value as StatusReuniao;
              // "Agendada" sem data ainda: grava o status e espera a data no campo abaixo.
              gravarReuniao(nova, nova === "A_MARCAR" ? null : dataReuniao);
            }}
            className={cn(
              "h-9 w-full rounded-lg border bg-surface px-2 text-xs font-semibold outline-none focus:ring-2",
              COR_REUNIAO[reuniaoAtual ?? "A_MARCAR"],
            )}
          >
            {STATUS_REUNIAO.map((r) => (
              <option key={r} value={r}>
                {ROTULO_REUNIAO[r]}
              </option>
            ))}
          </select>
          {(reuniaoAtual === "AGENDADA" || reuniaoAtual === "INFORMADO") && (
            <input
              type="date"
              aria-label="Data da reunião"
              value={dataReuniao ?? ""}
              disabled={pendente}
              onChange={(ev) => gravarReuniao(reuniaoAtual, ev.target.value || null)}
              className="h-9 w-full rounded-lg border border-border bg-surface px-2 text-xs text-foreground outline-none focus:ring-2 focus:ring-brand/20"
            />
          )}
        </>
      )}
      {erro && <div className="max-w-[220px] text-xs text-danger">{erro}</div>}
    </div>
  );
}
