"use client";

import { useState, useTransition } from "react";
import { Button } from "@/components/ui/Button";
import { buscarComprasAgoraAction } from "@/lib/actions/nfe-compras";

const hora = (iso?: string) =>
  iso ? new Date(iso).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit", timeZone: "America/Sao_Paulo" }) : "";

export function BuscarComprasButton({
  companyId,
  compacto = false,
}: {
  companyId: string;
  compacto?: boolean;
}) {
  const [pendente, iniciar] = useTransition();
  const [msg, setMsg] = useState<{ texto: string; tom: "ok" | "aviso" | "erro" } | null>(null);

  const buscar = () =>
    iniciar(async () => {
      setMsg(null);
      const r = await buscarComprasAgoraAction(companyId);
      if ("erro" in r) return setMsg({ texto: r.erro, tom: "erro" });
      if (r.status === "AGUARDANDO")
        return setMsg({ texto: `SEFAZ libera nova consulta às ${hora(r.proximaConsultaEm)}.`, tom: "aviso" });
      if (r.status === "EM_EXECUCAO") return setMsg({ texto: r.mensagem, tom: "aviso" });
      if (r.status === "OK")
        return setMsg({
          texto: `${r.notasNovas ?? 0} nota(s) nova(s), ${r.completasNovas ?? 0} completa(s), ${r.ciencias ?? 0} ciência(s).`,
          tom: "ok",
        });
      setMsg({ texto: r.mensagem, tom: r.status === "BLOQUEIO_SEFAZ" ? "aviso" : "erro" });
    });

  return (
    <div className={compacto ? "flex items-center gap-2" : "flex flex-col items-end gap-1"}>
      <Button
        type="button"
        variant="secondary"
        onClick={buscar}
        loading={pendente}
        className={compacto ? "h-8 px-3 text-xs" : undefined}
      >
        {pendente ? "Buscando…" : compacto ? "Buscar" : "Buscar compras agora"}
      </Button>
      {msg && (
        <span
          className={
            msg.tom === "ok" ? "text-xs text-emerald-600" : msg.tom === "aviso" ? "text-xs text-amber-600" : "text-xs text-danger"
          }
        >
          {msg.texto}
        </span>
      )}
    </div>
  );
}
