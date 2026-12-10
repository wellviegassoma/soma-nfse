import Link from "next/link";
import { requireCarneLeaoAccess, getCurrentProfileName, isSomaStaff } from "@/lib/auth";
import { Logo } from "@/components/Logo";
import { LogoutButton } from "@/components/LogoutButton";
import { CarneLeaoNav } from "./CarneLeaoNav";

// Módulo Carnê-Leão (docs/carne-leao.md): livro-caixa mensal dos clientes PF,
// com o Aslan (IA) lendo, classificando e conferindo. Permissão própria.
export default async function CarneLeaoLayout({ children }: LayoutProps<"/carne-leao">) {
  await requireCarneLeaoAccess();
  const [userName, staff] = await Promise.all([getCurrentProfileName(), isSomaStaff()]);
  return (
    <div className="min-h-dvh bg-background print:bg-white">
      <header className="sticky top-0 z-10 border-b border-border bg-surface/90 backdrop-blur print:hidden">
        <div className="mx-auto flex h-16 max-w-7xl items-center justify-between gap-4 px-4">
          <div className="flex items-center gap-4">
            <Logo />
            <div className="hidden h-8 w-px bg-border sm:block" />
            <span className="hidden text-sm font-semibold text-foreground/70 sm:inline">Carnê-Leão</span>
          </div>
          <div className="flex items-center gap-2">
            {staff && (
              <Link href="/admin" className="hidden rounded-lg px-3 py-2 text-sm font-medium text-foreground/70 hover:bg-surface-muted sm:inline-block">
                Painel
              </Link>
            )}
            <Link href="/" className="hidden rounded-lg px-3 py-2 text-sm font-medium text-foreground/70 hover:bg-surface-muted sm:inline-block">
              Sair do módulo
            </Link>
            {userName && <span className="hidden text-sm text-foreground/60 md:inline">{userName}</span>}
            <LogoutButton />
          </div>
        </div>
      </header>
      <div className="mx-auto max-w-7xl px-4 py-6">
        <div className="print:hidden">
          <CarneLeaoNav />
        </div>
        <div className="pt-6 print:pt-0">{children}</div>
      </div>
    </div>
  );
}
