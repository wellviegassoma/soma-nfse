import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import { requireRelacionamentoAccess, requireUser } from "@/lib/auth";
import { listarEquipeRelacionamento } from "@/lib/relacionamento";
import { listarCombinados } from "@/lib/relacionamento-combinados";
import { CentralCombinados } from "./CentralCombinados";

export const metadata = { title: "Combinados — Painel SOMA" };

// Central de combinados (docs/relacionamento.md, 21/12/2026): o que prometemos e o
// que os clientes ficaram de fazer, de toda a carteira, num lugar só.
export default async function CombinadosPage() {
  await requireRelacionamentoAccess();
  const user = await requireUser();
  const [combinados, equipe] = await Promise.all([listarCombinados(), listarEquipeRelacionamento()]);

  return (
    <div className="flex flex-col gap-5">
      <Link href="/admin/relacionamento" className="inline-flex w-fit items-center gap-1 text-sm text-foreground/55 hover:text-foreground">
        <ArrowLeft className="h-4 w-4" /> Relacionamento
      </Link>
      <div>
        <h1 className="text-xl font-semibold text-foreground">Combinados</h1>
        <p className="text-sm text-foreground/60">
          Tudo o que ficou acertado nas reuniões: o que nós prometemos e o que cada cliente ficou de fazer. Conclua, registre a cobrança ou
          mude o prazo direto na linha.
        </p>
      </div>
      <CentralCombinados combinados={combinados} equipe={equipe} userId={user.id} />
    </div>
  );
}
