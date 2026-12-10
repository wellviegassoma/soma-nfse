import { notFound } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { temPermissao } from "@/lib/auth";
import { listarEquipe } from "@/lib/tarefas";
import { carregarContas } from "@/lib/carne-leao/processar";
import { clientesPf } from "@/lib/carne-leao/painel";
import { ConfigCliente } from "./ConfigCliente";

export const metadata = { title: "Carnê-Leão — cliente" };

export default async function ClienteCarneLeaoPage(props: PageProps<"/carne-leao/clientes/[companyId]">) {
  const { companyId } = await props.params;
  const db = await createClient();
  const [clientes, contas, podeEditar, { data: depara }, equipe] = await Promise.all([
    clientesPf(db),
    carregarContas(db),
    temPermissao("carne_leao.editar"),
    db.from("carne_leao_depara").select("conta_id, codigo_ecac, origem").eq("company_id", companyId),
    listarEquipe(),
  ]);
  const cliente = clientes.find((c) => c.id === companyId);
  if (!cliente) notFound();
  return (
    <ConfigCliente
      cliente={cliente}
      contas={contas}
      depara={(depara ?? []).map((d) => ({ contaId: d.conta_id as string, codigo: d.codigo_ecac as string | null, origem: d.origem as string }))}
      equipe={equipe}
      podeEditar={podeEditar}
    />
  );
}
