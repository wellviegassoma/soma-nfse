"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { cn } from "@/lib/cn";

const ABAS = [
  { href: "/admin/produtividade/gestao", label: "Gestão" },
  { href: "/admin/produtividade/automacao", label: "Automação" },
  { href: "/admin/produtividade/drucker", label: "Drucker" },
  { href: "/admin/produtividade", label: "Equipe", exata: true },
  { href: "/admin/produtividade/jornada", label: "Jornada" },
  { href: "/admin/produtividade/prints", label: "Prints" },
  { href: "/admin/produtividade/categorias", label: "Categorias" },
  { href: "/admin/produtividade/maquinas", label: "Máquinas" },
  { href: "/admin/produtividade/dispositivos", label: "Dispositivos" },
  { href: "/admin/produtividade/configuracoes", label: "Configurações" },
];

const FIXAS = ABAS.filter((a) => !a.exata).map((a) => a.href);

export function SubNav() {
  const pathname = usePathname();
  // A página de uma pessoa (/admin/produtividade/<id>) pertence à aba Equipe.
  const emEquipe = !FIXAS.some((h) => pathname.startsWith(h));
  return (
    <nav className="flex flex-wrap gap-1 border-b border-border">
      {ABAS.map((a) => {
        const ativa = a.exata ? emEquipe : pathname.startsWith(a.href);
        return (
          <Link
            key={a.href}
            href={a.href}
            className={cn(
              "border-b-2 px-3 py-2 text-sm font-medium transition-colors",
              ativa ? "border-brand text-brand" : "border-transparent text-foreground/55 hover:text-foreground",
            )}
          >
            {a.label}
          </Link>
        );
      })}
    </nav>
  );
}
