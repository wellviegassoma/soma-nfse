"use client";

import { useState, useTransition } from "react";
import { cn } from "@/lib/cn";
import { salvarParecerProcesso } from "@/lib/actions/legalizacao-processos";

// Parecer atual do processo: aparece no card do quadro (compacto) e no
// topo da tela do processo. Editar substitui; o anterior fica na Atividade.
export function ParecerBox({
  processoId,
  parecer,
  parecerEm,
  autorNome,
  desatualizado,
  podeEditar,
  compacto = false,
}: {
  processoId: string;
  parecer: string | null;
  parecerEm: string | null;
  autorNome: string | null;
  desatualizado: boolean;
  podeEditar: boolean;
  compacto?: boolean;
}) {
  const [editando, setEditando] = useState(false);
  const [texto, setTexto] = useState(parecer ?? "");
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);

  function salvar() {
    setError(null);
    startTransition(async () => {
      try {
        await salvarParecerProcesso(processoId, texto);
        setEditando(false);
      } catch (err) {
        setError(err instanceof Error ? err.message : "Não foi possível salvar.");
      }
    });
  }

  if (editando) {
    return (
      <div className="flex flex-col gap-2">
        <textarea
          autoFocus
          value={texto}
          maxLength={1000}
          rows={compacto ? 3 : 4}
          disabled={pending}
          onChange={(e) => setTexto(e.target.value)}
          placeholder="Por que está assim? O que falta, com quem está, quando foi cobrado…"
          className="w-full rounded-lg border border-border bg-surface px-3 py-2 text-sm text-foreground focus:border-brand focus:outline-none"
        />
        <div className="flex gap-2">
          <button
            type="button"
            disabled={pending}
            onClick={salvar}
            className="h-8 rounded-lg bg-brand px-3 text-xs font-medium text-brand-foreground hover:bg-brand-hover disabled:opacity-50"
          >
            Salvar parecer
          </button>
          <button
            type="button"
            disabled={pending}
            onClick={() => {
              setTexto(parecer ?? "");
              setEditando(false);
            }}
            className="h-8 rounded-lg border border-border px-3 text-xs font-medium text-foreground/70 hover:bg-surface-muted disabled:opacity-50"
          >
            Cancelar
          </button>
        </div>
        {error && <p className="text-xs text-danger">{error}</p>}
      </div>
    );
  }

  if (!parecer) {
    return podeEditar ? (
      <button
        type="button"
        onClick={() => setEditando(true)}
        className="self-start text-xs font-medium text-brand hover:underline"
      >
        + Parecer
      </button>
    ) : null;
  }

  const meta = [
    autorNome,
    parecerEm && new Date(parecerEm).toLocaleDateString("pt-BR", { timeZone: "America/Sao_Paulo" }),
  ]
    .filter(Boolean)
    .join(" · ");

  return (
    <div
      className={cn(
        "rounded-lg border-l-4 px-3 py-2",
        desatualizado ? "border-border bg-surface-muted/60 text-foreground/50" : "border-brand bg-brand/5 text-foreground/80",
      )}
    >
      <p
        className={cn("whitespace-pre-line text-sm", compacto && "line-clamp-3 text-xs")}
        title={compacto ? parecer : undefined}
      >
        {parecer}
      </p>
      <div className="mt-1 flex flex-wrap items-center gap-x-2 text-[11px] text-foreground/45">
        <span>Parecer{meta ? ` — ${meta}` : ""}</span>
        {desatualizado && <span title="O processo andou depois desse parecer">· pode estar desatualizado</span>}
        {podeEditar && (
          <button type="button" onClick={() => setEditando(true)} className="font-medium text-brand hover:underline">
            Editar
          </button>
        )}
      </div>
    </div>
  );
}
