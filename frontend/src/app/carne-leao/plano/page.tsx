import { createClient } from "@/lib/supabase/server";
import { temPermissao } from "@/lib/auth";
import { carregarContas } from "@/lib/carne-leao/processar";
import { PlanoContas } from "./PlanoContas";

export const metadata = { title: "Carnê-Leão — Plano de contas" };

export default async function PlanoPage() {
  const db = await createClient();
  const [contas, podeEditar, { data: usos }] = await Promise.all([
    carregarContas(db),
    temPermissao("carne_leao.editar"),
    db.from("carne_leao_lancamentos").select("conta_id").neq("situacao", "DESCARTADO").limit(20000),
  ]);
  const contagem: Record<string, number> = {};
  for (const u of usos ?? []) if (u.conta_id) contagem[u.conta_id as string] = (contagem[u.conta_id as string] ?? 0) + 1;
  return <PlanoContas contas={contas} usos={contagem} podeEditar={podeEditar} />;
}
