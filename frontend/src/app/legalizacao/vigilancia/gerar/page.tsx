import { PaginaGerar } from "./PaginaGerar";

export const metadata = { title: "Gerar obrigações — Vigilância Sanitária" };
export const maxDuration = 120;

export default async function GerarVigPage(props: PageProps<"/legalizacao/vigilancia/gerar">) {
  return <PaginaGerar tipo="VIGILANCIA" searchParams={await props.searchParams} />;
}
