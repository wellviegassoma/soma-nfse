"use client";

import { useState } from "react";
import { cn } from "@/lib/cn";

export function fmt(v: number): string {
  return v.toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

/**
 * Aceita "1.234,56", "1234.56" e somas como na planilha: "8600+18378,95"
 * ou "=1500+1500-200". Vazio → null.
 */
export function lerValor(texto: string): number | null | undefined {
  const t = texto.replace(/\s|R\$/g, "").replace(/^=/, "");
  if (t === "") return null;
  const partes = t.match(/[+-]?[^+-]+/g);
  if (!partes) return undefined;
  let total = 0;
  for (const p of partes) {
    const sinal = p.startsWith("-") ? -1 : 1;
    let n = p.replace(/^[+-]/, "");
    n = n.includes(",") ? n.replace(/\./g, "").replace(",", ".") : n;
    const v = Number(n);
    if (!Number.isFinite(v)) return undefined;
    total += sinal * v;
  }
  return Math.round(total * 100) / 100;
}

/** Campo de valor em R$ editável no lugar (formata ao sair do campo). */
export function CampoValor({
  valor,
  onChange,
  placeholder,
  className,
  destaque,
  title,
}: {
  valor: number | null | undefined;
  onChange: (v: number | null) => void;
  placeholder?: string;
  className?: string;
  /** Valor digitado à mão por cima do calculado. */
  destaque?: boolean;
  title?: string;
}) {
  const [editando, setEditando] = useState<string | null>(null);
  const [invalido, setInvalido] = useState(false);
  const exibido = editando ?? (valor === null || valor === undefined ? "" : fmt(valor));

  return (
    <input
      inputMode="decimal"
      title={title}
      value={exibido}
      placeholder={placeholder}
      onFocus={(e) => {
        setEditando(valor === null || valor === undefined || valor === 0 ? "" : fmt(valor));
        requestAnimationFrame(() => e.target.select());
      }}
      onChange={(e) => {
        setEditando(e.target.value);
        setInvalido(false);
      }}
      onBlur={() => {
        if (editando === null) return;
        const v = lerValor(editando);
        if (v === undefined) {
          setInvalido(true);
          return;
        }
        setEditando(null);
        onChange(v);
      }}
      onKeyDown={(e) => {
        if (e.key === "Enter") (e.target as HTMLInputElement).blur();
        if (e.key === "Escape") {
          setEditando(null);
          setInvalido(false);
        }
      }}
      className={cn(
        "h-8 w-full min-w-[84px] rounded-md border border-transparent bg-transparent px-1.5 text-right text-sm tabular-nums outline-none hover:border-border focus:border-brand focus:bg-surface",
        destaque && "bg-amber-50 text-amber-900",
        invalido && "border-danger bg-danger/5",
        className,
      )}
    />
  );
}
