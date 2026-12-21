import { PaginaMunicipal } from "./PaginaMunicipal";

export const metadata = { title: "Vigilância Sanitária — Legalização" };

export default async function VigilanciaPage(props: PageProps<"/legalizacao/vigilancia">) {
  return <PaginaMunicipal tipo="VIGILANCIA" searchParams={await props.searchParams} />;
}
