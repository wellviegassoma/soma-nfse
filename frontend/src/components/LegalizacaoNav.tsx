"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { cn } from "@/lib/cn";

const TABS = [
  { href: "/legalizacao", label: "Visão geral", exact: true },
  { href: "/legalizacao/licencas", label: "Alvarás e licenças" },
  { href: "/legalizacao/cnes", label: "CNES" },
  { href: "/legalizacao/conselho", label: "Conselho de Classe" },
  { href: "/legalizacao/vigilancia", label: "Vigilância Sanitária" },
  { href: "/legalizacao/alvara", label: "Alvará de Funcionamento" },
  { href: "/legalizacao/renovacoes", label: "Renovações" },
  { href: "/legalizacao/processos", label: "Processos" },
  { href: "/legalizacao/sei", label: "SEI" },
  { href: "/legalizacao/fluxos", label: "Fluxos", editarOnly: true },
  { href: "/legalizacao/tipos", label: "Tipos de documento" },
  { href: "/legalizacao/regras", label: "Regras de vencimento", editarOnly: true },
];

export function LegalizacaoNav({ podeEditar }: { podeEditar: boolean }) {
  const pathname = usePathname();

  return (
    <nav className="flex gap-1 border-b border-border">
      {TABS.filter((tab) => !tab.editarOnly || podeEditar).map((tab) => {
        const active = tab.exact ? pathname === tab.href : pathname.startsWith(tab.href);
        return (
          <Link
            key={tab.href}
            href={tab.href}
            className={cn(
              "border-b-2 px-3 py-2.5 text-sm font-medium transition-colors",
              active
                ? "border-brand text-brand"
                : "border-transparent text-foreground/55 hover:text-foreground",
            )}
          >
            {tab.label}
          </Link>
        );
      })}
    </nav>
  );
}
