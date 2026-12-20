"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { Button } from "@/components/ui/Button";
import { atualizarReceitaAction, gerarCampanhaAction } from "@/lib/actions/conselho-classe";

export function BotoesGerar({ ano, total, so }: { ano: number; total: number; so: "receita" | "gerar" }) {
  const router = useRouter();
  const [pendente, startTransition] = useTransition();
  const [msg, setMsg] = useState<{ ok: boolean; texto: string } | null>(null);

  return (
    <div className="flex flex-wrap items-center gap-3">
      {so === "receita" ? (
        <Button
          variant="secondary"
          loading={pendente}
          onClick={() =>
            startTransition(async () => {
              setMsg(null);
              const r = await atualizarReceitaAction();
              setMsg(r.ok ? { ok: true, texto: r.mensagem ?? "Atualizado." } : { ok: false, texto: r.erro });
              router.refresh();
            })
          }
        >
          {pendente ? "Lendo na Receita… (até 4 min)" : "Atualizar dados da Receita"}
        </Button>
      ) : (
        <Button
          loading={pendente}
          onClick={() => {
            if (!confirm(`Criar ${total} obrigação(ões) de ${ano}?`)) return;
            startTransition(async () => {
              setMsg(null);
              const r = await gerarCampanhaAction(ano);
              if (r.ok) router.push(`/legalizacao/conselho?ano=${ano}`);
              else setMsg({ ok: false, texto: r.erro });
            });
          }}
        >
          {pendente ? "Gerando…" : `Gerar ${total} obrigação(ões) de ${ano}`}
        </Button>
      )}
      {msg && <span className={msg.ok ? "text-xs text-success" : "text-xs text-danger"}>{msg.texto}</span>}
    </div>
  );
}
