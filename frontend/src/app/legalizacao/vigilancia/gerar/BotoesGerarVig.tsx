"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { Button } from "@/components/ui/Button";
import { gerarVigilanciaAction } from "@/lib/actions/vigilancia";
import { CFG, type TipoCiclo } from "@/lib/vigilancia-regras";

export function BotoesGerarVig({ ano, total, tipo = "VIGILANCIA" }: { ano: number; total: number; tipo?: TipoCiclo }) {
  const router = useRouter();
  const [pendente, startTransition] = useTransition();
  const [erro, setErro] = useState<string | null>(null);
  return (
    <div className="flex flex-wrap items-center gap-3">
      <Button
        loading={pendente}
        onClick={() => {
          if (!confirm(`Criar ${total} obrigação(ões) de ${CFG[tipo].nome} de ${ano}?`)) return;
          startTransition(async () => {
            setErro(null);
            const r = await gerarVigilanciaAction(ano, tipo);
            if (r.ok) router.push(`${CFG[tipo].rota}?ano=${ano}`);
            else setErro(r.erro);
          });
        }}
      >
        {pendente ? "Gerando…" : `Gerar ${total} obrigação(ões) de ${ano}`}
      </Button>
      {erro && <span className="text-xs text-danger">{erro}</span>}
    </div>
  );
}
