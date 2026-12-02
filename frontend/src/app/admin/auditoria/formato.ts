export function rotuloCompetencia(c: string | null): string {
  if (!c) return "—";
  const [ano, mes] = c.split("-");
  return `${mes}/${ano}`;
}
