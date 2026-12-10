"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { cn } from "@/lib/cn";

const TABS = [
  { href: "/carne-leao", label: "Painel do mês", exact: true },
  { href: "/carne-leao/clientes", label: "Clientes" },
  { href: "/carne-leao/plano", label: "Plano de contas" },
  { href: "/carne-leao/regras", label: "Regras" },
  { href: "/carne-leao/historico", label: "Histórico" },
];

export function CarneLeaoNav() {
  const pathname = usePathname();
  // A tela do mês do cliente (/carne-leao/<id>/<mês>) fica sob o Painel.
  const noMes = /^\/carne-leao\/[0-9a-f-]{36}\/\d{4}-\d{2}/.test(pathname);
  return (
    <nav className="flex flex-wrap gap-x-1 border-b border-border">
      {TABS.map((t) => {
        const ativo = t.exact ? pathname === t.href || noMes : pathname.startsWith(t.href);
        return (
          <Link
            key={t.href}
            href={t.href}
            className={cn(
              "border-b-2 px-3 py-2.5 text-sm font-medium transition-colors",
              ativo ? "border-brand text-brand" : "border-transparent text-foreground/55 hover:text-foreground",
            )}
          >
            {t.label}
          </Link>
        );
      })}
    </nav>
  );
}
