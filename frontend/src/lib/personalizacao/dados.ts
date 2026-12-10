import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { buscarTudoPaginado } from "@/lib/supabase/paginacao";
import { deslocarCompetencia } from "./registro";

export type RegistroMes = {
  id: string;
  competencia: string;
  dados: unknown;
  status: "RASCUNHO" | "PRONTO";
  atualizado_em: string;
  atualizado_por: string | null;
};

/** Todos os meses gravados de um relatório, mais recente primeiro. */
export async function buscarMeses(supabase: SupabaseClient, companyId: string, relatorio: string) {
  const { data, error } = await supabase
    .from("relatorios_personalizados")
    .select("id, competencia, status, atualizado_em, atualizado_por")
    .eq("company_id", companyId)
    .eq("relatorio", relatorio)
    .order("competencia", { ascending: false });
  if (error) throw new Error(error.message);
  return (data ?? []) as Omit<RegistroMes, "dados">[];
}

export async function buscarMes(
  supabase: SupabaseClient,
  companyId: string,
  relatorio: string,
  competencia: string,
): Promise<RegistroMes | null> {
  const { data, error } = await supabase
    .from("relatorios_personalizados")
    .select("id, competencia, dados, status, atualizado_em, atualizado_por")
    .eq("company_id", companyId)
    .eq("relatorio", relatorio)
    .eq("competencia", competencia)
    .maybeSingle();
  if (error) throw new Error(error.message);
  return data as RegistroMes | null;
}

/** Último mês gravado antes de `competencia` — base da configuração de um mês novo. */
export async function buscarMesAnterior(
  supabase: SupabaseClient,
  companyId: string,
  relatorio: string,
  competencia: string,
): Promise<RegistroMes | null> {
  const { data, error } = await supabase
    .from("relatorios_personalizados")
    .select("id, competencia, dados, status, atualizado_em, atualizado_por")
    .eq("company_id", companyId)
    .eq("relatorio", relatorio)
    .lt("competencia", competencia)
    .order("competencia", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (error) throw new Error(error.message);
  return data as RegistroMes | null;
}

/** Notas de saída não canceladas da empresa com competência no mês. */
export async function buscarNotasSaidaDoMes(supabase: SupabaseClient, companyId: string, competencia: string) {
  const inicio = `${competencia}-01`;
  const fim = `${deslocarCompetencia(competencia, 1)}-01`;
  return buscarTudoPaginado((from, to) =>
    supabase
      .from("notas_distribuidas")
      .select(
        "id, numero, data_emissao, competencia, tomador_cnpj, tomador_nome, valor_servico, descricao_servico, valor_issqn, tipo_retencao_issqn, valor_ret_csll, valor_ret_irrf",
      )
      .eq("company_id", companyId)
      .eq("direcao", "saida")
      .eq("cancelada", false)
      .gte("competencia", inicio)
      .lt("competencia", fim)
      .order("id")
      .range(from, to),
  );
}

export async function nomesDosPerfis(supabase: SupabaseClient, ids: (string | null)[]) {
  const unicos = [...new Set(ids.filter((x): x is string => !!x))];
  if (unicos.length === 0) return new Map<string, string>();
  const { data } = await supabase.from("profiles").select("id, full_name, email").in("id", unicos);
  return new Map((data ?? []).map((p) => [p.id as string, (p.full_name || p.email || "") as string]));
}
