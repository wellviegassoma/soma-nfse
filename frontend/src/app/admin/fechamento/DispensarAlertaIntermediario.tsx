"use client";

import { useState, useTransition } from "react";
import { dispensarAlertaIntermediario } from "@/lib/actions/fechamento";

/** "Tirar alerta" de uma nota com o tomador no campo intermediário. */
export function DispensarAlertaIntermediario({ notaId }: { notaId: string }) {
  const [pendente, iniciar] = useTransition();
  const [erro, setErro] = useState<string | null>(null);
  return (
    <span className="inline-flex items-center gap-2">
      <button
        type="button"
        disabled={pendente}
        onClick={() => {
          if (!window.confirm("Tirar o alerta desta nota? Ela continua contando como nota tomada do cliente.")) return;
          setErro(null);
          iniciar(async () => {
            const r = await dispensarAlertaIntermediario(notaId);
            if ("error" in r) setErro(r.error);
          });
        }}
        className="text-xs text-foreground/60 underline hover:text-foreground disabled:opacity-50"
      >
        {pendente ? "Tirando…" : "Tirar alerta"}
      </button>
      {erro ? <span className="text-xs text-danger">{erro}</span> : null}
    </span>
  );
}
