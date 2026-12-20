"use client";

import { useState, useTransition } from "react";
import { Button } from "@/components/ui/Button";
import { rodarAgenteAgora } from "@/lib/actions/agentes";

export function RodarAgora({ chave }: { chave: string }) {
  const [pendente, iniciar] = useTransition();
  const [msg, setMsg] = useState<{ ok?: string; error?: string } | null>(null);
  return (
    <div className="flex flex-col items-end gap-1">
      <Button
        variant="secondary"
        loading={pendente}
        onClick={() => {
          setMsg(null);
          iniciar(async () => setMsg(await rodarAgenteAgora(chave)));
        }}
      >
        Rodar agora
      </Button>
      {msg?.ok && <span className="text-xs text-success">{msg.ok}</span>}
      {msg?.error && <span className="text-xs text-danger">{msg.error}</span>}
    </div>
  );
}
