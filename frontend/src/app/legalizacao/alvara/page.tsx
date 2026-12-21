import { PaginaMunicipal } from "../vigilancia/PaginaMunicipal";

export const metadata = { title: "Alvará de Funcionamento — Legalização" };

export default async function AlvaraPage(props: PageProps<"/legalizacao/alvara">) {
  return <PaginaMunicipal tipo="ALVARA" searchParams={await props.searchParams} />;
}
