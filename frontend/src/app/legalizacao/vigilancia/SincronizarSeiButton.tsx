"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { Button } from "@/components/ui/Button";
import { sincronizarSeiAction } from "@/lib/actions/vigilancia";
import type { TipoCiclo } from "@/lib/vigilancia-regras";

/** Puxa do SEI (Petrópolis) protocolo, exigência e licença emitida para as obrigações do ano. */
export function SincronizarSeiButton({ ano, tipo = "VIGILANCIA" }: { ano: number; tipo?: TipoCiclo }) {
  const router = useRouter();
  const [pendente, startTransition] = useTransition();
  const [msg, setMsg] = useState<string | null>(null);
  return (
    <span className="flex items-center gap-2">
      {msg && <span className="text-xs text-foreground/60">{msg}</span>}
      <Button
        variant="secondary"
        loading={pendente}
        onClick={() =>
          startTransition(async () => {
            const r = await sincronizarSeiAction(ano, tipo);
            setMsg(r.ok ? (r.mensagem ?? "Feito.") : r.erro);
            router.refresh();
          })
        }
      >
        Atualizar pelo SEI
      </Button>
    </span>
  );
}
