import { PaginaCalendarios } from "./PaginaCalendarios";

export const metadata = { title: "Calendários — Vigilância Sanitária" };

export default async function CalendariosVigPage() {
  return <PaginaCalendarios tipo="VIGILANCIA" />;
}
