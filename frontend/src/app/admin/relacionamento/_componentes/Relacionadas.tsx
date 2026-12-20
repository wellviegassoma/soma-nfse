"use client";

import { useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Building2, ChevronRight, Link2 } from "lucide-react";
import { ligarPessoaAEmpresa } from "@/lib/actions/relacionamento";
import type { EmpresaCompleta } from "@/lib/relacionamento";
import { BotaoTexto, Erro, Secao, tituloNome } from "./ui";

/** Outras empresas da carteira dos mesmos sócios/pessoas: uma reunião com eles vale para todas. */
export function Relacionadas({ empresa, modoReuniao }: { empresa: EmpresaCompleta; modoReuniao: boolean }) {
  const router = useRouter();
  const [erro, setErro] = useState<string | null>(null);
  const [pendente, startTransition] = useTransition();
  if (empresa.relacionadas.length === 0) return null;

  function ligar(via: string, companyId: string) {
    setErro(null);
    startTransition(async () => {
      const r = await ligarPessoaAEmpresa(tituloNome(via), companyId);
      if (r.error) return setErro(r.error);
      router.refresh();
    });
  }

  return (
    <Secao titulo="Outras empresas dos mesmos sócios" icone={Building2}>
      <ul className="flex flex-col divide-y divide-border">
        {empresa.relacionadas.map((e) => (
          <li key={e.id} className="flex items-center gap-2 py-2 first:pt-0 last:pb-0">
            <Link href={`/admin/relacionamento/${e.id}`} className="flex min-w-0 flex-1 items-center gap-2 hover:text-brand">
              {e.codigo && <span className="rounded bg-surface-muted px-1.5 py-0.5 font-mono text-[11px] text-foreground/60">#{e.codigo}</span>}
              <span className="min-w-0 flex-1">
                <span className="block truncate text-sm font-medium text-foreground">{e.nome}</span>
                <span className="block truncate text-[11px] text-foreground/45">{tituloNome(e.via)}</span>
              </span>
              <ChevronRight className="h-4 w-4 shrink-0 text-foreground/30" />
            </Link>
            {!e.ligada && empresa.podeEditar && !modoReuniao && (
              <BotaoTexto disabled={pendente} onClick={() => ligar(e.via, e.id)} title={`Cadastrar ${tituloNome(e.via)} também nas pessoas de ${e.nome}`}>
                <Link2 className="h-3 w-3" /> Ligar
              </BotaoTexto>
            )}
          </li>
        ))}
      </ul>
      <p className="mt-3 text-[11px] text-foreground/45">Uma reunião com o sócio fica registrada em todas as empresas dele.</p>
      <Erro texto={erro} />
    </Secao>
  );
}
