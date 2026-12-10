import { notFound } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { temPermissao } from "@/lib/auth";
import { validaCompetencia } from "@/lib/carne-leao/comum";
import { carregarMesCliente } from "@/lib/carne-leao/painel";
import { MesClienteView } from "./MesClienteView";

export const metadata = { title: "Carnê-Leão — mês do cliente" };

export default async function MesClientePage(props: PageProps<"/carne-leao/[companyId]/[competencia]">) {
  const { companyId, competencia } = await props.params;
  if (!validaCompetencia(competencia) || !/^[0-9a-f-]{36}$/.test(companyId)) notFound();
  const db = await createClient();
  const [mes, podeEditar] = await Promise.all([carregarMesCliente(db, companyId, competencia), temPermissao("carne_leao.editar")]);
  if (!mes) notFound();
  return <MesClienteView mes={mes} podeEditar={podeEditar} />;
}
