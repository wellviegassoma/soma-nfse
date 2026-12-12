"use client";

import { useActionState } from "react";
import { consultarCnesAgora, consultarTodosCnes, type ConsultarCnesState } from "@/lib/actions/cnes";
import { Button } from "@/components/ui/Button";

/** Consulta uma empresa no DataSUS (linha da tabela). */
export function ConsultarCnesButton({ companyId }: { companyId: string }) {
  const [estado, acao, pendente] = useActionState<ConsultarCnesState, FormData>(consultarCnesAgora, undefined);
  return (
    <form action={acao} className="inline-flex flex-col items-end">
      <input type="hidden" name="companyId" value={companyId} />
      <button type="submit" disabled={pendente} className="text-xs font-medium text-brand hover:underline disabled:opacity-50">
        {pendente ? "Consultando…" : "Consultar"}
      </button>
      {estado?.error && <span className="mt-1 max-w-40 text-right text-[11px] text-danger">{estado.error}</span>}
      {estado?.ok && <span className="mt-1 max-w-40 text-right text-[11px] text-foreground/50">{estado.ok}</span>}
    </form>
  );
}

/** Consulta a carteira inteira no DataSUS. */
export function ConsultarTodosCnesButton() {
  const [estado, acao, pendente] = useActionState<ConsultarCnesState>(consultarTodosCnes, undefined);
  return (
    <form action={acao} className="flex flex-col items-end gap-1">
      <Button type="submit" variant="secondary" disabled={pendente}>
        {pendente ? "Consultando o DataSUS…" : "↻ Consultar todas agora"}
      </Button>
      {estado?.error && <span className="text-xs text-danger">{estado.error}</span>}
      {estado?.ok && <span className="text-xs text-foreground/60">{estado.ok}</span>}
    </form>
  );
}
