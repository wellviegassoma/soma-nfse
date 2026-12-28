"use client";

import { useState, useTransition } from "react";
import { Button } from "@/components/ui/Button";
import { pedirAnaliseDrucker, tratarAchadoDrucker } from "@/lib/actions/produtividade";

export function PedirAnalise() {
  const [msg, setMsg] = useState<{ erro?: string; ok?: string }>({});
  const [pendente, iniciar] = useTransition();
  return (
    <div className="flex flex-col items-end gap-1">
      <Button
        type="button"
        loading={pendente}
        onClick={() => {
          setMsg({});
          iniciar(async () => {
            const r = await pedirAnaliseDrucker();
            setMsg({ erro: r.error, ok: r.ok });
          });
        }}
      >
        {pendente ? "O Drucker está analisando…" : "Pedir análise agora"}
      </Button>
      {pendente && <span className="text-xs text-foreground/55">Leva cerca de um minuto.</span>}
      {msg.erro && <span className="max-w-sm text-right text-xs text-danger">{msg.erro}</span>}
      {msg.ok && <span className="text-xs text-success">{msg.ok}</span>}
    </div>
  );
}

export function TratarAchado({ id }: { id: string }) {
  const [erro, setErro] = useState<string | null>(null);
  const [pendente, iniciar] = useTransition();
  const tratar = (decisao: "TRATADO" | "NAO_PROCEDE") => {
    if (decisao === "NAO_PROCEDE" && !window.confirm("Não procede: o Drucker deixa de apontar isso para essa pessoa ou máquina. Confirma?")) return;
    setErro(null);
    iniciar(async () => {
      const r = await tratarAchadoDrucker({ id, decisao });
      if (r.error) setErro(r.error);
    });
  };
  return (
    <span className="flex shrink-0 items-center gap-3 text-sm">
      {erro && <span className="text-xs text-danger">{erro}</span>}
      <button type="button" disabled={pendente} onClick={() => tratar("TRATADO")} className="cursor-pointer font-medium text-brand hover:underline disabled:opacity-50">
        Tratado
      </button>
      <button type="button" disabled={pendente} onClick={() => tratar("NAO_PROCEDE")} className="cursor-pointer text-foreground/55 hover:underline disabled:opacity-50">
        Não procede
      </button>
    </span>
  );
}
