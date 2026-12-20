"use client";

import { useEffect, useRef, useState, useTransition } from "react";
import { Loader2, Search } from "lucide-react";
import type { LucideIcon } from "lucide-react";
import { cn } from "@/lib/cn";
import { buscarEmpresasParaRelacionamento, type EmpresaBusca } from "@/lib/actions/relacionamento";

export function Secao({
  titulo,
  icone: Icone,
  acao,
  children,
  className,
}: {
  titulo: string;
  icone: LucideIcon;
  acao?: React.ReactNode;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <section className={cn("rounded-xl border border-border bg-surface p-5 shadow-sm", className)}>
      <div className="mb-4 flex items-center justify-between gap-2">
        <h2 className="flex items-center gap-2 text-sm font-semibold text-foreground/80">
          <Icone className="h-4 w-4 text-foreground/40" aria-hidden />
          {titulo}
        </h2>
        {acao}
      </div>
      {children}
    </section>
  );
}

export function BotaoTexto({
  children,
  className,
  ...props
}: React.ButtonHTMLAttributes<HTMLButtonElement>) {
  return (
    <button
      type="button"
      className={cn(
        "inline-flex cursor-pointer items-center gap-1 rounded-md px-1.5 py-1 text-xs font-medium text-brand hover:bg-brand-soft disabled:cursor-wait disabled:opacity-60",
        className,
      )}
      {...props}
    >
      {children}
    </button>
  );
}

export function campo(className?: string) {
  return cn(
    "h-9 w-full rounded-lg border border-border bg-surface px-3 text-sm text-foreground placeholder:text-foreground/40 outline-none focus:border-brand focus:ring-4 focus:ring-brand/15",
    className,
  );
}

export function Erro({ texto }: { texto?: string | null }) {
  if (!texto) return null;
  return <p className="mt-2 text-xs text-danger">{texto}</p>;
}

export function iniciais(nome: string): string {
  const partes = nome
    .replace(/\b(DA|DE|DO|DAS|DOS|E|LTDA|ME|EPP)\b/gi, " ")
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (partes.length === 0) return "?";
  if (partes.length === 1) return partes[0].slice(0, 2).toUpperCase();
  return (partes[0][0] + partes[partes.length - 1][0]).toUpperCase();
}

export function tituloNome(nome: string): string {
  if (nome !== nome.toUpperCase()) return nome;
  return nome
    .toLowerCase()
    .replace(/(^|\s)(\p{L})/gu, (_m, s: string, l: string) => s + l.toUpperCase())
    .replace(/\b(Da|De|Do|Das|Dos|E)\b/g, (m) => m.toLowerCase());
}

/** Campo de busca de empresa da carteira (nome, código ou CNPJ). */
export function BuscaEmpresa({
  onEscolher,
  placeholder = "Buscar empresa por nome, código ou CNPJ",
  autoFocus,
}: {
  onEscolher: (e: EmpresaBusca) => void;
  placeholder?: string;
  autoFocus?: boolean;
}) {
  const [termo, setTermo] = useState("");
  const [lista, setLista] = useState<EmpresaBusca[]>([]);
  const [pendente, startTransition] = useTransition();
  const ultimo = useRef("");

  useEffect(() => {
    const t = termo.trim();
    if (t.length < 2) return;
    const id = setTimeout(() => {
      ultimo.current = t;
      startTransition(async () => {
        const r = await buscarEmpresasParaRelacionamento(t);
        if (ultimo.current === t) setLista(r);
      });
    }, 250);
    return () => clearTimeout(id);
  }, [termo]);

  return (
    <div className="relative">
      <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-foreground/35" />
      <input
        className={campo("pl-9")}
        value={termo}
        autoFocus={autoFocus}
        onChange={(e) => {
          setTermo(e.target.value);
          if (e.target.value.trim().length < 2) setLista([]);
        }}
        placeholder={placeholder}
      />
      {pendente && <Loader2 className="absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 animate-spin text-foreground/35" />}
      {lista.length > 0 && (
        <ul className="absolute z-30 mt-1 max-h-72 w-full overflow-auto rounded-lg border border-border bg-surface py-1 shadow-lg">
          {lista.map((e) => (
            <li key={e.id}>
              <button
                type="button"
                onClick={() => {
                  onEscolher(e);
                  setTermo("");
                  setLista([]);
                }}
                className="flex w-full cursor-pointer items-center gap-2 px-3 py-2 text-left text-sm hover:bg-surface-muted"
              >
                {e.codigo && (
                  <span className="rounded bg-surface-muted px-1.5 py-0.5 font-mono text-[11px] text-foreground/60">#{e.codigo}</span>
                )}
                <span className="min-w-0 flex-1 truncate text-foreground">{e.nome}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
