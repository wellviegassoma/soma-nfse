"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Check, Frown, Lock, Meh, NotebookPen, Smile, TriangleAlert } from "lucide-react";
import type { LucideIcon } from "lucide-react";
import { cn } from "@/lib/cn";
import { salvarParecerReuniao } from "@/lib/actions/relacionamento-reunioes";
import type { ParecerReuniao, Termometro } from "@/lib/relacionamento-reunioes";
import { campo, Erro, Secao } from "./ui";

export const TERMOMETRO: Record<Termometro, { rotulo: string; icone: LucideIcon; cor: string; ativo: string }> = {
  SATISFEITO: { rotulo: "Satisfeito", icone: Smile, cor: "text-success", ativo: "border-success bg-success-soft text-success" },
  NEUTRO: { rotulo: "Neutro", icone: Meh, cor: "text-foreground/60", ativo: "border-foreground/30 bg-surface-muted text-foreground/80" },
  ATENCAO: { rotulo: "Atenção", icone: TriangleAlert, cor: "text-warning", ativo: "border-warning bg-warning-soft text-warning" },
  RISCO: { rotulo: "Em risco", icone: Frown, cor: "text-danger", ativo: "border-danger bg-danger-soft text-danger" },
};

export function SeloTermometro({ valor, className }: { valor: Termometro; className?: string }) {
  const t = TERMOMETRO[valor];
  const Icone = t.icone;
  return (
    <span className={cn("inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-xs font-medium", t.ativo, className)}>
      <Icone className="h-3.5 w-3.5" aria-hidden /> {t.rotulo}
    </span>
  );
}

function dataBr(iso: string) {
  const [a, m, d] = iso.slice(0, 10).split("-");
  return `${d}/${m}/${a}`;
}

/** "Meu parecer" na revisão da reunião: termômetro, leitura do sócio e a próxima conversa. */
export function BlocoParecer({ reuniaoId, inicial }: { reuniaoId: string; inicial: ParecerReuniao | null }) {
  const router = useRouter();
  const [termometro, setTermometro] = useState<Termometro | null>(inicial?.termometro ?? null);
  const [parecer, setParecer] = useState(inicial?.parecer ?? "");
  const [proximaEm, setProximaEm] = useState(inicial?.proximaEm ?? "");
  const [pauta, setPauta] = useState(inicial?.proximaPauta ?? "");
  const [erro, setErro] = useState<string | null>(null);
  const [salvo, setSalvo] = useState(false);
  const [pendente, startTransition] = useTransition();

  const mudou =
    termometro !== (inicial?.termometro ?? null) ||
    parecer !== (inicial?.parecer ?? "") ||
    proximaEm !== (inicial?.proximaEm ?? "") ||
    pauta !== (inicial?.proximaPauta ?? "");

  function salvar() {
    setErro(null);
    startTransition(async () => {
      const r = await salvarParecerReuniao({
        reuniaoId,
        termometro,
        parecer: parecer.trim() || null,
        proximaEm: proximaEm || null,
        proximaPauta: pauta.trim() || null,
      });
      if (r.error) return setErro(r.error);
      setSalvo(true);
      router.refresh();
    });
  }

  return (
    <Secao
      titulo="Meu parecer"
      icone={NotebookPen}
      acao={
        <span className="inline-flex items-center gap-1 text-[11px] text-foreground/45" title="Só sócios e o responsável do cliente veem">
          <Lock className="h-3 w-3" /> só sócios e responsável
        </span>
      }
    >
      <div className="flex flex-col gap-4">
        <div>
          <p className="mb-1.5 text-xs font-medium text-foreground/60">Como o cliente saiu da reunião?</p>
          <div className="flex flex-wrap gap-2">
            {(Object.keys(TERMOMETRO) as Termometro[]).map((k) => {
              const t = TERMOMETRO[k];
              const Icone = t.icone;
              const ativo = termometro === k;
              return (
                <button
                  key={k}
                  type="button"
                  onClick={() => {
                    setSalvo(false);
                    setTermometro(ativo ? null : k);
                  }}
                  className={cn(
                    "inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-lg border px-3 text-sm font-medium transition-colors",
                    ativo ? t.ativo : "border-border text-foreground/55 hover:bg-surface-muted",
                  )}
                >
                  <Icone className={cn("h-4 w-4", !ativo && t.cor)} /> {t.rotulo}
                </button>
              );
            })}
          </div>
        </div>

        <label className="flex flex-col gap-1 text-xs font-medium text-foreground/60">
          Minha leitura da conversa
          <textarea
            value={parecer}
            onChange={(e) => {
              setSalvo(false);
              setParecer(e.target.value);
            }}
            placeholder="O que não está na ata: como o cliente estava, o que preocupa, o que você percebeu, o que fazer diferente."
            className={campo("min-h-28 resize-y py-2 leading-relaxed")}
          />
        </label>

        <div className="grid gap-3 sm:grid-cols-[180px_minmax(0,1fr)]">
          <label className="flex flex-col gap-1 text-xs font-medium text-foreground/60">
            Próxima conversa
            <input
              type="date"
              value={proximaEm}
              onChange={(e) => {
                setSalvo(false);
                setProximaEm(e.target.value);
              }}
              className={campo()}
            />
          </label>
          <label className="flex flex-col gap-1 text-xs font-medium text-foreground/60">
            O que abordar
            <textarea
              value={pauta}
              onChange={(e) => {
                setSalvo(false);
                setPauta(e.target.value);
              }}
              placeholder="Aparece em “Para a próxima reunião” na página do cliente."
              className={campo("h-9 min-h-9 resize-y py-2 field-sizing-content")}
            />
          </label>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <button
            type="button"
            disabled={pendente || !mudou}
            onClick={salvar}
            className="inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-lg bg-brand px-4 text-sm font-medium text-brand-foreground hover:bg-brand-hover disabled:cursor-not-allowed disabled:opacity-50"
          >
            {pendente ? "Salvando…" : "Salvar parecer"}
          </button>
          {salvo && !mudou && (
            <span className="inline-flex items-center gap-1 text-xs font-medium text-success">
              <Check className="h-3.5 w-3.5" /> Salvo
            </span>
          )}
          {inicial && !salvo && (
            <span className="text-[11px] text-foreground/45">
              {inicial.autor ? `${inicial.autor.split(" ")[0]} · ` : ""}atualizado em {dataBr(inicial.atualizadoEm)}
            </span>
          )}
        </div>
        <Erro texto={erro} />
      </div>
    </Secao>
  );
}
