import type { ParametrosVig } from "@/lib/vigilancia";

/** URL da aba mantendo os filtros. `item: null` fecha o painel. */
export function urlVig(p: ParametrosVig, mudar: Partial<ParametrosVig> = {}, anoPadrao?: number): string {
  const f = { ...p, ...mudar };
  const qs = new URLSearchParams();
  if (anoPadrao == null || f.ano !== anoPadrao) qs.set("ano", String(f.ano));
  if (f.p !== "ANALISE") qs.set("p", f.p.toLowerCase());
  if (f.m) qs.set("m", f.m);
  if (f.q) qs.set("q", f.q);
  if (f.item) qs.set("item", f.item);
  const s = qs.toString();
  return s ? `/legalizacao/vigilancia?${s}` : "/legalizacao/vigilancia";
}
