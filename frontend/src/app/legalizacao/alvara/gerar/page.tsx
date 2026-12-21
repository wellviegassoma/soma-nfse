import { PaginaGerar } from "../../vigilancia/gerar/PaginaGerar";

export const metadata = { title: "Gerar obrigações — Alvará de Funcionamento" };
export const maxDuration = 120;

export default async function GerarAlvaraPage(props: PageProps<"/legalizacao/alvara/gerar">) {
  return <PaginaGerar tipo="ALVARA" searchParams={await props.searchParams} />;
}
