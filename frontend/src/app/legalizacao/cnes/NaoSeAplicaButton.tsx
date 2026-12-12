"use client";

import { useTransition } from "react";
import { alternarTipoAplicavel } from "@/lib/actions/legalizacao";

/** Tira a empresa do controle de CNES (mesmo "não se aplica" do Gerenciar documentos). */
export function NaoSeAplicaButton({ companyId, tipoId }: { companyId: string; tipoId: string }) {
  const [pendente, startTransition] = useTransition();
  return (
    <button
      type="button"
      disabled={pendente}
      className="text-xs text-foreground/50 hover:text-foreground hover:underline disabled:opacity-50"
      onClick={() => {
        if (!confirm("Tirar esta empresa do controle de CNES? Dá para voltar em Gerenciar documentos.")) return;
        startTransition(() => alternarTipoAplicavel(companyId, tipoId, false));
      }}
    >
      {pendente ? "…" : "Não se aplica"}
    </button>
  );
}
