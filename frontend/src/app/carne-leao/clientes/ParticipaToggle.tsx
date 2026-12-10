"use client";

import { useTransition } from "react";
import { useRouter } from "next/navigation";
import { salvarClienteAction } from "@/lib/actions/carne-leao";

export function ParticipaToggle({
  companyId,
  participa,
  disabled,
  cliente,
}: {
  companyId: string;
  participa: boolean;
  disabled: boolean;
  cliente: { codigoOcupacao: string | null; responsavelId: string | null; observacoes: string | null };
}) {
  const router = useRouter();
  const [pendente, iniciar] = useTransition();
  return (
    <input
      type="checkbox"
      checked={participa}
      disabled={disabled || pendente}
      title={participa ? "Faz Carnê-Leão (desmarque para tirar do painel)" : "Não faz Carnê-Leão"}
      className="h-4 w-4"
      onChange={(e) =>
        iniciar(async () => {
          const r = await salvarClienteAction({
            companyId,
            participa: e.target.checked,
            codigoOcupacao: cliente.codigoOcupacao,
            responsavelId: cliente.responsavelId,
            observacoes: cliente.observacoes,
          });
          if ("error" in r) window.alert(r.error);
          router.refresh();
        })
      }
    />
  );
}
