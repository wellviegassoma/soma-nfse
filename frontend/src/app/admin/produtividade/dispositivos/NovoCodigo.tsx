"use client";

import { useState, useTransition } from "react";
import { gerarCodigoInstalacao } from "@/lib/actions/produtividade";
import { CodigoInstalacao } from "./CodigoInstalacao";

/** Gera um código novo para uma máquina que já existe (reinstalar, trocar o Windows). */
export function NovoCodigo({ id, apelido }: { id: string; apelido: string }) {
  const [erro, setErro] = useState<string | null>(null);
  const [codigo, setCodigo] = useState<string | null>(null);
  const [pendente, iniciar] = useTransition();

  function gerar() {
    setErro(null);
    iniciar(async () => {
      const r = await gerarCodigoInstalacao(id);
      if (r.error || !r.codigo) setErro(r.error ?? "Não consegui gerar o código.");
      else setCodigo(r.codigo);
    });
  }

  return (
    <>
      <span className="inline-flex items-center gap-2">
        {erro && <span className="text-xs text-danger">{erro}</span>}
        <button
          type="button"
          onClick={gerar}
          disabled={pendente}
          className="cursor-pointer text-sm font-medium text-primary hover:underline disabled:opacity-50"
        >
          {pendente ? "Gerando…" : "Código de instalação"}
        </button>
      </span>
      {codigo && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4" onClick={() => setCodigo(null)}>
          <div
            className="flex w-full max-w-xl flex-col gap-4 rounded-xl border border-border bg-surface p-5 text-left shadow-xl"
            onClick={(e) => e.stopPropagation()}
          >
            <CodigoInstalacao codigo={codigo} apelido={apelido} />
            <div className="text-right">
              <button type="button" onClick={() => setCodigo(null)} className="cursor-pointer text-sm font-medium text-foreground/70 hover:underline">
                Fechar
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
