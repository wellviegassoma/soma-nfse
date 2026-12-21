import { PaginaGerar } from "../../vigilancia/gerar/PaginaGerar";

export const metadata = { title: "Gerar obrigações — CNES" };
export const maxDuration = 120;

export default async function GerarCnesPage(props: PageProps<"/legalizacao/cnes/gerar">) {
  return <PaginaGerar tipo="CNES" searchParams={await props.searchParams} />;
}
