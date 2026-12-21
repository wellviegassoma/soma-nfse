import { notFound } from "next/navigation";
import { requireRelacionamentoAccess } from "@/lib/auth";
import { carregarEmpresa, listarEquipeRelacionamento } from "@/lib/relacionamento";
import { reunioesDaEmpresa } from "@/lib/relacionamento-reunioes";
import { combinadosDaEmpresa, decisoesDaEmpresa } from "@/lib/relacionamento-combinados";
import { RelacionamentoEmpresa } from "../_componentes/RelacionamentoEmpresa";

export const metadata = { title: "Relacionamento — Painel SOMA" };

// Página de relacionamento da empresa (o cliente é a empresa cadastrada) — docs/relacionamento.md.
export default async function RelacionamentoEmpresaPage(props: PageProps<"/admin/relacionamento/[companyId]">) {
  await requireRelacionamentoAccess();
  const { companyId } = await props.params;
  if (!/^[0-9a-f-]{36}$/i.test(companyId)) notFound();
  const [empresa, equipe, { reunioes, sinaisAbertos }, combinados, decisoes] = await Promise.all([
    carregarEmpresa(companyId),
    listarEquipeRelacionamento(),
    reunioesDaEmpresa(companyId),
    combinadosDaEmpresa(companyId),
    decisoesDaEmpresa(companyId),
  ]);
  if (!empresa) notFound();
  return <RelacionamentoEmpresa empresa={empresa} equipe={equipe} reunioes={reunioes} sinaisAbertos={sinaisAbertos} combinados={combinados} decisoes={decisoes} />;
}
