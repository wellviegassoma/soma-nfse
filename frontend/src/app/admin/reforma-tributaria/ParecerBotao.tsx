"use client";

import { useEffect, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { cn } from "@/lib/cn";
import { salvarParecerReforma } from "@/lib/actions/reforma-tributaria";

// Botão "Parecer" na linha da carteira: abre uma barra lateral para escrever
// uma observação livre sobre o cliente (o que decidir, o que fazer, o que
// conversar). É o mesmo campo "Observações" da tela do simulador.
export function ParecerBotao({
  companyId,
  nome,
  observacao,
}: {
  companyId: string;
  nome: string;
  observacao: string | null;
}) {
  const router = useRouter();
  const [aberto, setAberto] = useState(false);
  const [texto, setTexto] = useState(observacao ?? "");
  const [erro, setErro] = useState<string | null>(null);
  const [pendente, iniciar] = useTransition();
  const tem = Boolean(observacao?.trim());
  const alterado = texto.trim() !== (observacao ?? "").trim();

  useEffect(() => {
    if (!aberto) return;
    const fechar = (ev: KeyboardEvent) => {
      if (ev.key === "Escape") tentarFechar();
    };
    window.addEventListener("keydown", fechar);
    return () => window.removeEventListener("keydown", fechar);
  });

  function tentarFechar() {
    if (alterado && !confirm("Fechar sem salvar o parecer?")) return;
    setAberto(false);
  }

  function salvar() {
    setErro(null);
    iniciar(async () => {
      const r = await salvarParecerReforma(companyId, texto);
      if (r?.error) setErro(r.error);
      else {
        setAberto(false);
        router.refresh();
      }
    });
  }

  return (
    <>
      <button
        type="button"
        onClick={() => {
          setTexto(observacao ?? "");
          setErro(null);
          setAberto(true);
        }}
        title={tem ? observacao! : "Escrever um parecer sobre este cliente"}
        className={cn(
          "inline-flex items-center gap-1 rounded-md border px-2 py-1 text-xs font-medium",
          tem
            ? "border-violet-300 bg-violet-50 text-violet-800 hover:bg-violet-100"
            : "border-border text-foreground/60 hover:bg-surface-muted hover:text-foreground",
        )}
      >
        {tem ? "📝 Parecer" : "+ Parecer"}
      </button>

      {aberto && (
        <div className="fixed inset-0 z-50 flex justify-end text-left" role="dialog" aria-modal="true" aria-label="Parecer">
          <div className="absolute inset-0 bg-black/30" onClick={tentarFechar} />
          <div className="relative flex h-full w-full max-w-md flex-col bg-surface shadow-2xl">
            <div className="flex items-start justify-between gap-3 border-b border-border px-5 py-4">
              <div>
                <div className="text-xs font-medium uppercase tracking-wide text-foreground/50">Parecer — Reforma Tributária</div>
                <div className="mt-0.5 text-sm font-semibold text-foreground">{nome}</div>
              </div>
              <button
                type="button"
                onClick={tentarFechar}
                aria-label="Fechar"
                className="rounded-md px-2 py-1 text-lg leading-none text-foreground/50 hover:bg-surface-muted hover:text-foreground"
              >
                ×
              </button>
            </div>
            <div className="flex flex-1 flex-col gap-2 overflow-auto px-5 py-4">
              <label htmlFor={`parecer-${companyId}`} className="text-sm text-foreground/70">
                O que foi decidido, o que falta fazer, o que conversar com o cliente…
              </label>
              <textarea
                id={`parecer-${companyId}`}
                autoFocus
                value={texto}
                maxLength={4000}
                onChange={(ev) => setTexto(ev.target.value)}
                className="min-h-[320px] flex-1 resize-none rounded-lg border border-border bg-surface px-3.5 py-2.5 text-[14px] leading-relaxed text-foreground outline-none focus:border-brand focus:ring-4 focus:ring-brand/15"
              />
              <div className="text-right text-xs text-foreground/45">{texto.length}/4000</div>
              {erro && <div className="text-sm text-danger">{erro}</div>}
            </div>
            <div className="flex items-center justify-end gap-2 border-t border-border px-5 py-3">
              <button
                type="button"
                onClick={tentarFechar}
                className="h-9 rounded-lg border border-border px-3 text-sm font-medium text-foreground hover:bg-surface-muted"
              >
                Cancelar
              </button>
              <button
                type="button"
                onClick={salvar}
                disabled={pendente || !alterado}
                className="h-9 rounded-lg bg-brand px-4 text-sm font-medium text-brand-foreground hover:bg-brand-hover disabled:opacity-50"
              >
                {pendente ? "Salvando…" : "Salvar parecer"}
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
