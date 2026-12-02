"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { cn } from "@/lib/cn";
import { marcarComunicadoEnviado } from "@/lib/actions/reforma-tributaria";

function dataCurta(iso: string) {
  return new Date(iso).toLocaleDateString("pt-BR", { timeZone: "America/Sao_Paulo", day: "2-digit", month: "2-digit" });
}

// "Já enviei a análise ao cliente" — carteira e tela do cliente. Enviado
// aparece em verde com a data; clicar de novo desfaz (pede confirmação).
export function EnviadoClienteBotao({
  companyId,
  enviadoEm,
  grande = false,
}: {
  companyId: string;
  enviadoEm: string | null;
  grande?: boolean;
}) {
  const router = useRouter();
  const [pendente, iniciar] = useTransition();
  const [erro, setErro] = useState<string | null>(null);
  const enviado = Boolean(enviadoEm);

  return (
    <div className="flex flex-col gap-1">
      <button
        type="button"
        disabled={pendente}
        onClick={() => {
          if (enviado && !confirm("Desmarcar o envio? O cliente volta para 'falta enviar'.")) return;
          setErro(null);
          iniciar(async () => {
            const r = await marcarComunicadoEnviado(companyId, !enviado);
            if (r?.error) setErro(r.error);
            else router.refresh();
          });
        }}
        title={enviado ? "Clique para desmarcar" : "Marque depois de mandar a imagem e o texto no WhatsApp"}
        className={cn(
          "inline-flex items-center justify-center rounded-lg border font-semibold disabled:opacity-50",
          grande ? "h-10 px-4 text-sm" : "h-8 w-full px-2 text-xs",
          enviado
            ? "border-success/50 bg-success-soft text-success hover:bg-success/15"
            : "border-sky-600 bg-sky-600 text-white hover:bg-sky-700",
        )}
      >
        {pendente ? "Salvando…" : enviado ? `✓ Enviado ao cliente ${dataCurta(enviadoEm!)}` : "Marcar como enviado ao cliente"}
      </button>
      {erro && <div className="max-w-[240px] text-xs text-danger">{erro}</div>}
    </div>
  );
}
