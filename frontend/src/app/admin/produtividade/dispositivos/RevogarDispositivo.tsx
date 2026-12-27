"use client";

import { useState, useTransition } from "react";
import { revogarDispositivo } from "@/lib/actions/produtividade";

export function RevogarDispositivo({ id, apelido }: { id: string; apelido: string }) {
  const [erro, setErro] = useState<string | null>(null);
  const [pendente, iniciar] = useTransition();

  function revogar() {
    if (!window.confirm(`Revogar "${apelido}"? O agente dessa máquina para de enviar dados. O histórico continua.`)) return;
    setErro(null);
    iniciar(async () => {
      const r = await revogarDispositivo(id);
      if (r.error) setErro(r.error);
    });
  }

  return (
    <span className="inline-flex items-center gap-2">
      {erro && <span className="text-xs text-danger">{erro}</span>}
      <button
        type="button"
        onClick={revogar}
        disabled={pendente}
        className="cursor-pointer text-sm font-medium text-danger hover:underline disabled:opacity-50"
      >
        {pendente ? "Revogando…" : "Revogar"}
      </button>
    </span>
  );
}
