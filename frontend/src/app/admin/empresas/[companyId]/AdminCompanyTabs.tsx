"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { cn } from "@/lib/cn";

const TABS = [
  { href: "dados-fiscais", label: "Dados fiscais" },
  { href: "tarefas", label: "Tarefas" },
  { href: "relacionamento", label: "Relacionamento" },
  { href: "certificado", label: "Certificado" },
  { href: "integra-contador", label: "Integra Contador" },
  { href: "servicos", label: "Serviços" },
  { href: "precificacao", label: "Precificação" },
  { href: "usuarios", label: "Usuários" },
  { href: "contatos", label: "Contatos" },
  { href: "cofre-senhas", label: "Cofre de senhas" },
  { href: "fechamento", label: "Fechamento" },
  { href: "impostos", label: "Impostos" },
  { href: "analise", label: "Análise" },
  { href: "fator-r", label: "Fator R" },
  { href: "rbt12", label: "RBT12" },
  { href: "personalizacao", label: "Personalização" },
];

export function AdminCompanyTabs({ companyId }: { companyId: string }) {
  const pathname = usePathname();
  const base = `/admin/empresas/${companyId}`;

  return (
    <nav className="flex gap-1 border-b border-border">
      {TABS.map((tab) => {
        const href = `${base}/${tab.href}`;
        const active = pathname === href || pathname.startsWith(`${href}/`);
        return (
          <Link
            key={tab.href}
            href={href}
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
