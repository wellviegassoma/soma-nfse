"use client";

import { useState, useTransition } from "react";
import { definirResponsavelAgente } from "@/lib/actions/agentes-responsavel";

export function ResponsavelAgente({ chave, atual, equipe }: { chave: string; atual: string | null; equipe: { id: string; nome: string }[] }) {
  const [pendente, iniciar] = useTransition();
  const [valor, setValor] = useState(atual ?? "");
  const [msg, setMsg] = useState<{ ok?: string; error?: string } | null>(null);
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
      <label className="flex items-center gap-2 text-foreground/70">
        Achado novo vira tarefa de
        <select
          value={valor}
          disabled={pendente}
          onChange={(e) => {
            const novo = e.target.value;
            const antes = valor;
            setValor(novo);
            setMsg(null);
            iniciar(async () => {
              const r = await definirResponsavelAgente(chave, novo);
              if (r.error) setValor(antes);
              setMsg(r);
            });
          }}
          className="h-9 rounded-lg border border-border bg-surface px-2 text-sm text-foreground disabled:opacity-50"
        >
          <option value="">Ninguém (só painel)</option>
          {equipe.map((p) => (
            <option key={p.id} value={p.id}>
              {p.nome}
            </option>
          ))}
        </select>
      </label>
      {msg?.ok && <span className="text-xs text-success">{msg.ok}</span>}
      {msg?.error && <span className="text-xs text-danger">{msg.error}</span>}
    </div>
  );
}
