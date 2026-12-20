import { notFound } from "next/navigation";
import { requireRelacionamentoAccess } from "@/lib/auth";
import { carregarEmpresa, listarEquipeRelacionamento } from "@/lib/relacionamento";
import { reunioesDaEmpresa } from "@/lib/relacionamento-reunioes";
import { RelacionamentoEmpresa } from "../../../relacionamento/_componentes/RelacionamentoEmpresa";

export const metadata = { title: "Relacionamento da empresa — Painel SOMA" };

// Aba Relacionamento da empresa: a mesma página de /admin/relacionamento/[companyId].
export default async function AbaRelacionamentoPage(props: PageProps<"/admin/empresas/[companyId]/relacionamento">) {
  await requireRelacionamentoAccess();
  const { companyId } = await props.params;
  const [empresa, equipe, { reunioes, sinaisAbertos }] = await Promise.all([
    carregarEmpresa(companyId),
    listarEquipeRelacionamento(),
    reunioesDaEmpresa(companyId),
  ]);
  if (!empresa) notFound();
  return (
    <RelacionamentoEmpresa empresa={empresa} equipe={equipe} reunioes={reunioes} sinaisAbertos={sinaisAbertos} mostrarLinkEmpresa={false} />
  );
}
