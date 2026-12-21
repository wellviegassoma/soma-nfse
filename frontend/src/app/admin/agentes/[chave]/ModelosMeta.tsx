"use client";

import { useState, useTransition } from "react";
import { Button } from "@/components/ui/Button";
import { enviarModelosMeta } from "@/lib/actions/alfred-modelos";
import type { SituacaoModelo } from "@/lib/whatsapp-assistente/modelos";
import { cn } from "@/lib/cn";

const SITUACAO: Record<string, { texto: string; classe: string }> = {
  NAO_ENVIADO: { texto: "Ainda não enviado", classe: "text-foreground/60" },
  PENDING: { texto: "Em análise na Meta", classe: "text-warning" },
  APPROVED: { texto: "Aprovado", classe: "text-success" },
  REJECTED: { texto: "Recusado", classe: "text-danger" },
  PAUSED: { texto: "Pausado pela Meta", classe: "text-danger" },
  DISABLED: { texto: "Desativado pela Meta", classe: "text-danger" },
};
const NOME: Record<string, string> = { alfred_resumo_diario: "Resumo das 8h", alfred_alerta_urgente: "Alerta urgente" };

export function ModelosMeta({ modelos, erro }: { modelos: SituacaoModelo[]; erro: string | null }) {
  const [pendente, iniciar] = useTransition();
  const [msg, setMsg] = useState<{ ok?: string; error?: string } | null>(null);
  const falta = modelos.some((m) => m.situacao === "NAO_ENVIADO");
  return (
    <div className="flex flex-col gap-3 p-4 text-sm">
      <p className="text-foreground/60">
        Com os modelos aprovados, o Alfred consegue escrever primeiro mesmo quando ninguém falou com ele nas últimas 24 horas.
      </p>
      {erro && <p className="text-danger">{erro}</p>}
      {modelos.map((m) => {
        const s = SITUACAO[m.situacao] ?? { texto: m.situacao, classe: "text-foreground/60" };
        return (
          <div key={m.nome} className="flex flex-wrap gap-x-3">
            <span className="font-medium text-foreground">{NOME[m.nome] ?? m.nome}</span>
            <span className={cn("font-medium", s.classe)}>
              {s.texto}
              {m.motivo ? `: ${m.motivo}` : ""}
            </span>
          </div>
        );
      })}
      {falta && (
        <div>
          <Button variant="secondary" loading={pendente} onClick={() => iniciar(async () => setMsg(await enviarModelosMeta()))}>
            Enviar para aprovação da Meta
          </Button>
        </div>
      )}
      {msg?.ok && <p className="text-success">{msg.ok}</p>}
      {msg?.error && <p className="text-danger">{msg.error}</p>}
    </div>
  );
}
