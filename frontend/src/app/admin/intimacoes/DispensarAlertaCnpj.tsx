"use client";

import { useActionState, useState } from "react";
import { dispensarAlertaCnpj, type DispensaState } from "@/lib/actions/situacao-cnpj";

// "Regularizado, tirar alerta" na faixa vermelha de Intimações. Exige dizer o
// que foi feito; fica no histórico. Vale só para a situação atual — se a
// BrasilAPI mostrar outra, o alerta volta.
export function DispensarAlertaCnpj({ companyId }: { companyId: string }) {
  const [aberto, setAberto] = useState(false);
  const [estado, acao, pendente] = useActionState<DispensaState, FormData>(dispensarAlertaCnpj, undefined);

  if (!aberto) {
    return (
      <button
        type="button"
        onClick={() => setAberto(true)}
        className="rounded border border-white/70 px-2 py-0.5 text-xs font-semibold hover:bg-white/15"
      >
        Regularizado, tirar alerta…
      </button>
    );
  }
  return (
    <form action={acao} className="mt-1 flex w-full flex-col gap-1.5 rounded-lg bg-white/10 p-2">
      <input type="hidden" name="companyId" value={companyId} />
      <textarea
        name="observacao"
        rows={2}
        required
        minLength={5}
        maxLength={2000}
        placeholder="O que foi feito? Ex.: inconsistência corrigida no CNPJ, situação ATIVA no comprovante da Receita em 30/11"
        className="w-full rounded border border-white/40 bg-white px-2 py-1 text-xs text-foreground"
      />
      <div className="flex items-center gap-2">
        <button
          type="submit"
          disabled={pendente}
          className="rounded bg-white px-2.5 py-1 text-xs font-bold text-danger disabled:opacity-60"
        >
          {pendente ? "Salvando…" : "Confirmar regularização"}
        </button>
        <button type="button" onClick={() => setAberto(false)} className="text-xs underline">
          Cancelar
        </button>
        {estado?.error && <span className="text-xs font-semibold">{estado.error}</span>}
      </div>
    </form>
  );
}
