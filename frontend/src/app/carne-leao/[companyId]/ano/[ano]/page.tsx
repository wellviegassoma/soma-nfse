import { notFound } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { temPermissao } from "@/lib/auth";
import { carregarAno } from "@/lib/carne-leao/anual-dados";
import { AnoClienteView } from "./AnoClienteView";

export const metadata = { title: "Carnê-Leão — resumo do ano" };

export default async function AnoClientePage(props: PageProps<"/carne-leao/[companyId]/ano/[ano]">) {
  const { companyId, ano: anoTxt } = await props.params;
  const ano = Number(anoTxt);
  if (!/^[0-9a-f-]{36}$/.test(companyId) || !Number.isInteger(ano) || ano < 2020 || ano > 2100) notFound();
  const db = await createClient();
  const [dados, podeEditar] = await Promise.all([carregarAno(db, companyId, ano), temPermissao("carne_leao.editar")]);
  if (!dados) notFound();
  return <AnoClienteView dados={dados} podeEditar={podeEditar} />;
}
