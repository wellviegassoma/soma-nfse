import { PaginaMunicipal } from "../vigilancia/PaginaMunicipal";

export const metadata = { title: "CNES — Legalização" };
// "Consultar todas agora" roda a carteira inteira no DataSUS.
export const maxDuration = 300;

// CNES no formato das outras abas (docs/cnes-v2.md): uma obrigação por
// cliente no ano que gira com a consulta diária ao DataSUS.
export default async function CnesPage(props: PageProps<"/legalizacao/cnes">) {
  return <PaginaMunicipal tipo="CNES" searchParams={await props.searchParams} />;
}
