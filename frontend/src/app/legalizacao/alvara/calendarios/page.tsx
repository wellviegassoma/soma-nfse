import { PaginaCalendarios } from "../../vigilancia/calendarios/PaginaCalendarios";

export const metadata = { title: "Calendários — Alvará de Funcionamento" };

export default async function CalendariosAlvaraPage() {
  return <PaginaCalendarios tipo="ALVARA" />;
}
