import type { ParametrosConselho } from "@/lib/conselho-classe";

/** Monta a URL da aba mantendo os filtros. `item: null` fecha o painel. */
export function urlConselho(p: ParametrosConselho, mudar: Partial<ParametrosConselho> = {}, anoPadrao?: number): string {
  const f = { ...p, ...mudar };
  const qs = new URLSearchParams();
  if (anoPadrao == null || f.ano !== anoPadrao) qs.set("ano", String(f.ano));
  if (f.p !== "ANALISE") qs.set("p", f.p.toLowerCase());
  if (f.c) qs.set("c", f.c);
  if (f.q) qs.set("q", f.q);
  if (f.item) qs.set("item", f.item);
  const s = qs.toString();
  return s ? `/legalizacao/conselho?${s}` : "/legalizacao/conselho";
}
