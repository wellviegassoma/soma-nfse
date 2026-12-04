"use client";

import { useCallback, useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { useRouter } from "next/navigation";
import { carregarTomadorAction } from "@/lib/actions/tomadores";
import { TomadorForm } from "@/app/empresas/[companyId]/tomadores/TomadorForm";
import { Alert } from "@/components/ui/Alert";
import type { Customer } from "@/lib/types";

// Abre o cadastro do tomador numa janela por cima da tela atual — quem está
// emitindo nota (ou aprovando pedido, conferindo lote, consultando nota)
// corrige CEP/endereço sem perder o que já preencheu.
export function EditarTomadorButton({
  companyId,
  customerId,
  children = "Editar tomador",
  className = "text-xs font-medium text-brand hover:underline",
}: {
  companyId: string;
  customerId: string;
  children?: React.ReactNode;
  className?: string;
}) {
  const router = useRouter();
  const [aberto, setAberto] = useState(false);
  const [customer, setCustomer] = useState<Customer | null>(null);
  const [erro, setErro] = useState<string | null>(null);

  async function abrir() {
    setCustomer(null);
    setErro(null);
    setAberto(true);
    const r = await carregarTomadorAction(companyId, customerId);
    if ("error" in r) setErro(r.error);
    else setCustomer(r.data);
  }

  useEffect(() => {
    if (!aberto) return;
    const esc = (e: KeyboardEvent) => e.key === "Escape" && setAberto(false);
    window.addEventListener("keydown", esc);
    return () => window.removeEventListener("keydown", esc);
  }, [aberto]);

  const fechar = useCallback(() => setAberto(false), []);
  const salvou = useCallback(() => {
    setAberto(false);
    router.refresh();
  }, [router]);

  return (
    <>
      <button type="button" onClick={abrir} className={className}>
        {children}
      </button>
      {aberto &&
        createPortal(
        <div
          className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-black/40 p-4 sm:p-8"
          onMouseDown={(e) => e.target === e.currentTarget && fechar()}
          // A janela costuma abrir de dentro do form da nota/pedido: no DOM
          // ela vai pro <body> (sem form dentro de form), e aqui o submit
          // não sobe pela árvore do React até o form de fora.
          onSubmit={(e) => e.stopPropagation()}
        >
          <div role="dialog" aria-modal="true" aria-label="Editar tomador" className="w-full max-w-2xl rounded-xl bg-surface p-6 shadow-xl">
            <div className="mb-4 flex items-center justify-between gap-3">
              <h2 className="text-base font-semibold text-foreground">Editar cadastro do tomador</h2>
              <button type="button" onClick={fechar} aria-label="Fechar" className="text-xl leading-none text-foreground/50 hover:text-foreground">
                ×
              </button>
            </div>
            {erro ? (
              <Alert tone="danger">{erro}</Alert>
            ) : customer ? (
              <TomadorForm companyId={companyId} customer={customer} onSaved={salvou} onCancel={fechar} />
            ) : (
              <p className="text-sm text-foreground/60">Carregando…</p>
            )}
          </div>
        </div>,
          document.body,
        )}
    </>
  );
}
