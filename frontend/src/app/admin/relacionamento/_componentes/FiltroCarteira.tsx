"use client";

import { useEffect, useState } from "react";
import { usePathname, useRouter } from "next/navigation";
import { ArrowDown, ArrowUp, Search } from "lucide-react";
import { cn } from "@/lib/cn";
import { campo } from "./ui";

const ORDENS: { id: string; rotulo: string; descPadrao: boolean }[] = [
  { id: "codigo", rotulo: "Código", descPadrao: false },
  { id: "nome", rotulo: "Nome", descPadrao: false },
  { id: "reuniao", rotulo: "Última reunião", descPadrao: true },
  { id: "combinados", rotulo: "Combinados (atrasados primeiro)", descPadrao: true },
  { id: "classe", rotulo: "Classe", descPadrao: false },
];

export function FiltroCarteira({ busca, meus, ordem, desc }: { busca: string; meus: boolean; ordem: string; desc: boolean }) {
  const router = useRouter();
  const pathname = usePathname();
  const [q, setQ] = useState(busca);

  function ir(opcoes: { q?: string; meus?: boolean; ordem?: string; desc?: boolean }) {
    const o = { q, meus, ordem, desc, ...opcoes };
    const padrao = ORDENS.find((x) => x.id === o.ordem)?.descPadrao ?? false;
    const p = new URLSearchParams();
    if (o.q?.trim()) p.set("q", o.q.trim());
    if (o.meus) p.set("meus", "1");
    if (o.ordem && o.ordem !== "codigo") p.set("ordem", o.ordem);
    if (o.desc !== padrao) p.set("dir", o.desc ? "desc" : "asc");
    router.replace(`${pathname}${p.size ? `?${p}` : ""}`, { scroll: false });
  }

  useEffect(() => {
    if (q === busca) return;
    const id = setTimeout(() => ir({ q }), 300);
    return () => clearTimeout(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [q, busca]);

  return (
    <div className="flex flex-wrap items-center gap-2">
      <div className="relative w-full max-w-sm">
        <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-foreground/35" />
        <input className={campo("pl-9")} value={q} onChange={(e) => setQ(e.target.value)} placeholder="Buscar empresa por nome, código ou CNPJ" />
      </div>
      <button
        type="button"
        onClick={() => ir({ meus: !meus })}
        className={cn(
          "h-9 cursor-pointer rounded-lg border px-3 text-sm font-medium",
          meus ? "border-brand bg-brand-soft text-brand" : "border-border bg-surface text-foreground/70 hover:bg-surface-muted",
        )}
      >
        Só os meus
      </button>
      <div className="ml-auto flex items-center gap-1.5">
        <span className="text-xs font-medium text-foreground/50">Ordenar por</span>
        <select
          value={ordem}
          onChange={(e) => ir({ ordem: e.target.value, desc: ORDENS.find((x) => x.id === e.target.value)?.descPadrao ?? false })}
          className={campo("w-auto cursor-pointer")}
        >
          {ORDENS.map((o) => (
            <option key={o.id} value={o.id}>
              {o.rotulo}
            </option>
          ))}
        </select>
        <button
          type="button"
          onClick={() => ir({ desc: !desc })}
          className="flex h-9 w-9 cursor-pointer items-center justify-center rounded-lg border border-border bg-surface text-foreground/60 hover:bg-surface-muted"
          title={desc ? "Decrescente — clique para crescente" : "Crescente — clique para decrescente"}
          aria-label="Inverter a ordem"
        >
          {desc ? <ArrowDown className="h-4 w-4" /> : <ArrowUp className="h-4 w-4" />}
        </button>
      </div>
    </div>
  );
}
