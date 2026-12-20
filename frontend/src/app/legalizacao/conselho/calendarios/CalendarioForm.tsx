"use client";

import { useActionState, useTransition } from "react";
import { Button } from "@/components/ui/Button";
import { apagarCalendario, salvarCalendario } from "@/lib/actions/conselho-classe";
import { NOME_SIGLA, SIGLAS_CONSELHO } from "@/lib/conselho-classe-regras";
import type { Calendario } from "@/lib/conselho-classe";

const cls = "h-9 rounded-md border border-border bg-surface px-2 text-sm";

export function CalendarioForm({ anoPadrao, atual }: { anoPadrao: number; atual?: Calendario }) {
  const [estado, acao, salvando] = useActionState(salvarCalendario, undefined);
  const [apagando, startTransition] = useTransition();

  return (
    <form action={acao} className="grid grid-cols-2 gap-3 text-xs sm:grid-cols-4">
      {atual && <input type="hidden" name="id" value={atual.id} />}
      <label className="flex flex-col gap-1">
        Conselho
        <select name="sigla" defaultValue={atual?.sigla ?? "CRM"} className={cls}>
          {SIGLAS_CONSELHO.filter((s) => s !== "OUTRO").map((s) => (
            <option key={s} value={s}>
              {NOME_SIGLA[s]}
            </option>
          ))}
        </select>
      </label>
      <label className="flex flex-col gap-1">
        UF
        <input name="uf" maxLength={2} defaultValue={atual?.uf ?? "RJ"} className={cls} />
      </label>
      <label className="flex flex-col gap-1">
        Ano da anuidade
        <input name="ano" type="number" defaultValue={atual?.ano ?? anoPadrao} className={cls} />
      </label>
      <label className="flex flex-col gap-1">
        Nome (ex.: CREMERJ)
        <input name="nome" defaultValue={atual?.nome ?? ""} className={cls} />
      </label>
      <label className="flex flex-col gap-1">
        Vencimento da anuidade
        <input name="vencimento" type="date" required defaultValue={atual?.vencimento ?? ""} className={cls} />
      </label>
      <label className="flex flex-col gap-1">
        Redução: início
        <input name="reducaoInicio" type="date" defaultValue={atual?.reducao_inicio ?? ""} className={cls} />
      </label>
      <label className="flex flex-col gap-1">
        Redução: fim
        <input name="reducaoFim" type="date" defaultValue={atual?.reducao_fim ?? ""} className={cls} />
      </label>
      <label className="flex flex-col gap-1">
        Link do portal
        <input name="linkPortal" type="url" defaultValue={atual?.link_portal ?? ""} placeholder="https://" className={cls} />
      </label>
      <label className="col-span-2 flex flex-col gap-1 sm:col-span-4">
        Observação
        <input name="observacao" defaultValue={atual?.observacao ?? ""} className={cls} />
      </label>
      <div className="col-span-2 flex items-center gap-3 sm:col-span-4">
        <Button type="submit" loading={salvando} className="h-9">
          Salvar
        </Button>
        {atual && (
          <button
            type="button"
            disabled={apagando}
            className="text-xs text-danger hover:underline"
            onClick={() => {
              if (confirm("Apagar este calendário?")) startTransition(async () => void (await apagarCalendario(atual.id)));
            }}
          >
            Apagar
          </button>
        )}
        {estado && (
          <span className={estado.ok ? "text-success" : "text-danger"}>{estado.ok ? estado.mensagem : estado.erro}</span>
        )}
      </div>
    </form>
  );
}
