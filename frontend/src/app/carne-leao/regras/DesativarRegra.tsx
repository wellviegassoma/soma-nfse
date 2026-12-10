"use client";

import { useTransition } from "react";
import { useRouter } from "next/navigation";
import { excluirRegraAction } from "@/lib/actions/carne-leao";

export function DesativarRegra({ id }: { id: string }) {
  const router = useRouter();
  const [pendente, iniciar] = useTransition();
  return (
    <button
      type="button"
      disabled={pendente}
      className="text-xs text-danger hover:underline disabled:opacity-40"
      onClick={() => {
        if (!window.confirm("Desativar esta regra? Os lançamentos já feitos continuam como estão.")) return;
        iniciar(async () => {
          const r = await excluirRegraAction(id);
          if ("error" in r) window.alert(r.error);
          router.refresh();
        });
      }}
    >
      desativar
    </button>
  );
}
