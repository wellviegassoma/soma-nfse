// Quadro societário (QSA) público da Receita, pelas mesmas fontes gratuitas
// de lib/cnpj-lookup.ts (BrasilAPI e, de reserva, Minha Receita — mesmo
// formato). Guardado em public.receita_qsa por empresa (docs/relacionamento.md).
import "server-only";
import { createAdminClient } from "@/lib/supabase/admin";

export type SocioReceita = { nome: string; qualificacao: string | null; dataEntrada: string | null };

type QsaJson = {
  qsa?: { nome_socio?: string; qualificacao_socio?: string; data_entrada_sociedade?: string | null }[];
};

export async function buscarQsaReceita(cnpj: string): Promise<SocioReceita[] | null> {
  const digits = cnpj.replace(/\D/g, "");
  if (!/^\d{14}$/.test(digits)) return null;
  for (const url of [`https://brasilapi.com.br/api/cnpj/v1/${digits}`, `https://minhareceita.org/${digits}`]) {
    try {
      const resp = await fetch(url, {
        headers: { "User-Agent": "soma-nfse/1.0" },
        signal: AbortSignal.timeout(10_000),
        cache: "no-store",
      });
      if (resp.status === 404) return [];
      if (!resp.ok) continue;
      const json = (await resp.json()) as QsaJson;
      return (json.qsa ?? [])
        .filter((s) => s.nome_socio)
        .map((s) => ({
          nome: s.nome_socio!.trim(),
          qualificacao: s.qualificacao_socio?.trim() || null,
          dataEntrada: s.data_entrada_sociedade || null,
        }));
    } catch {
      continue;
    }
  }
  return null;
}

/** Consulta a Receita e troca o QSA guardado da empresa. Devolve false se a consulta falhou. */
export async function atualizarQsaEmpresa(companyId: string, cnpj: string | null): Promise<boolean> {
  if (!cnpj) return false;
  const socios = await buscarQsaReceita(cnpj);
  if (socios === null) return false;
  const admin = createAdminClient();
  await admin.from("receita_qsa").delete().eq("company_id", companyId);
  if (socios.length > 0) {
    await admin.from("receita_qsa").insert(
      socios.map((s) => ({
        company_id: companyId,
        nome: s.nome,
        qualificacao: s.qualificacao,
        data_entrada: s.dataEntrada,
      })),
    );
  }
  return true;
}
