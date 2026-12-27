import { requirePermissao } from "@/lib/auth";
import { SubNav } from "./SubNav";

/** Produtividade (docs/produtividade.md): só sócios. Cada página repete a checagem. */
export default async function ProdutividadeLayout({ children }: LayoutProps<"/admin/produtividade">) {
  await requirePermissao("produtividade.ver");
  return (
    <div className="flex flex-col gap-6">
      <SubNav />
      {children}
    </div>
  );
}
