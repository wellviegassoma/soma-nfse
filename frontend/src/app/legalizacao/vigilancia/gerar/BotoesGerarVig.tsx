"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { Button } from "@/components/ui/Button";
import { gerarVigilanciaAction } from "@/lib/actions/vigilancia";

export function BotoesGerarVig({ ano, total }: { ano: number; total: number }) {
  const router = useRouter();
  const [pendente, startTransition] = useTransition();
  const [erro, setErro] = useState<string | null>(null);
  return (
    <div className="flex flex-wrap items-center gap-3">
      <Button
        loading={pendente}
        onClick={() => {
          if (!confirm(`Criar ${total} obrigação(ões) de Vigilância de ${ano}?`)) return;
          startTransition(async () => {
            setErro(null);
            const r = await gerarVigilanciaAction(ano);
            if (r.ok) router.push(`/legalizacao/vigilancia?ano=${ano}`);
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
