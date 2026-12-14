"use client";

import { useTransition } from "react";
import { cn } from "@/lib/cn";
import { alternarRotinaNFeAction } from "@/lib/actions/nfe-compras";

export function InterruptorRotina({ ativa, podeEditar }: { ativa: boolean; podeEditar: boolean }) {
  const [pendente, iniciar] = useTransition();
  return (
    <div
      className={cn(
        "flex flex-wrap items-center justify-between gap-3 rounded-xl border px-5 py-3",
        ativa
          ? "border-emerald-300 bg-emerald-50 dark:border-emerald-400/40 dark:bg-emerald-500/10"
          : "border-amber-300 bg-amber-50 dark:border-amber-400/40 dark:bg-amber-500/10",
      )}
    >
      <div className="text-sm">
        <strong>Rotina automática {ativa ? "ligada" : "desligada"}.</strong>{" "}
        <span className="text-foreground/70">
          {ativa
            ? "A cada 5 minutos consulta as empresas da vez e dá ciência nas notas novas."
            : "Nada é consultado sozinho; só o botão Buscar de cada empresa funciona."}
        </span>
      </div>
      {podeEditar && (
        <button
          type="button"
          disabled={pendente}
          onClick={() =>
            iniciar(async () => {
              if (!ativa && !confirm("Ligar a rotina? Ela vai consultar a SEFAZ e dar ciência nas notas de todas as empresas com certificado.")) return;
              await alternarRotinaNFeAction(!ativa);
            })
          }
          className={cn(
            "rounded-lg px-4 py-1.5 text-sm font-medium",
            ativa ? "border border-border bg-surface hover:bg-surface-muted" : "bg-emerald-600 text-white hover:bg-emerald-700",
          )}
        >
          {pendente ? "…" : ativa ? "Desligar" : "Ligar rotina"}
        </button>
      )}
    </div>
  );
}
