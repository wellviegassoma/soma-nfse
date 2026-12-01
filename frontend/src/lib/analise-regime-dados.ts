import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { buscarFaturamentoMensal, buscarReceitaManual } from "@/lib/faturamento";
import { buscarFolhaMensal } from "@/lib/folha";
import { mesAnteriorBrasilia } from "@/lib/competencia";
import { competenciasAteh, type EmpresaAnalise, type MesAnalise } from "@/lib/analise-regime";
import type { IssTipo } from "@/lib/types";

// Meses carregados: os 36 até o mês anterior — 24 exibidos no histórico
// e mais 12 para o RBT12/Fator R do primeiro mês simulado.
export const MESES_CARREGADOS = 36;

export type DadosAnalise = {
  empresa: EmpresaAnalise & { nome: string; codigo: string | null; equiparacaoHospitalar: boolean };
  ultimo: string; // último mês fechado ("YYYY-MM")
  meses: MesAnalise[]; // MESES_CARREGADOS meses, do mais antigo ao mais recente
};

export async function carregarDadosAnalise(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  supabase: SupabaseClient<any, any, any>,
  companyId: string,
): Promise<DadosAnalise | null> {
  const { data: c } = await supabase
    .from("companies")
    .select(
      "id, legal_name, trade_name, codigo_cliente, tax_regime, sujeito_fator_r, equiparacao_hospitalar, iss_tipo, iss_aliquota_padrao, iss_valor_fixo_profissional, iss_quantidade_profissionais",
    )
    .eq("id", companyId)
    .single();
  if (!c) return null;

  const [notas, manual, folha] = await Promise.all([
    buscarFaturamentoMensal(supabase, companyId),
    buscarReceitaManual(supabase, companyId),
    buscarFolhaMensal(supabase, companyId),
  ]);

  const ultimo = mesAnteriorBrasilia();
  const folhaPorMes = new Map(folha.map((f) => [f.competencia, f]));
  const meses: MesAnalise[] = competenciasAteh(ultimo, MESES_CARREGADOS).map((comp) => {
    const doMes = notas.filter((n) => !n.cancelada && n.competencia === comp);
    const faturamentoNotas = doMes.reduce((t, n) => t + n.valor, 0);
    const valorManual = manual.get(comp);
    const f = folhaPorMes.get(comp);
    const origem = valorManual != null ? "MANUAL" : doMes.length ? "NOTA" : "SEM_DADO";
    return {
      competencia: comp,
      origem,
      notas: doMes.length,
      faturamento: valorManual ?? faturamentoNotas,
      faturamentoNotas,
      issRetido: origem === "NOTA" ? doMes.filter((n) => n.issRetido).reduce((t, n) => t + n.valor, 0) : 0,
      hospitalar: origem === "NOTA" ? doMes.filter((n) => n.equiparacaoHospitalar).reduce((t, n) => t + n.valor, 0) : 0,
      salarios: f ? f.valor : null,
      proLabore: f ? f.proLabore : null,
      fgts: f ? f.fgts : null,
    };
  });

  const aliquota = c.iss_aliquota_padrao != null ? Number(c.iss_aliquota_padrao) : null;
  return {
    empresa: {
      nome: (c.trade_name || c.legal_name) as string,
      codigo: (c.codigo_cliente as string | null) ?? null,
      taxRegime: (c.tax_regime as string | null) ?? null,
      sujeitoFatorR: Boolean(c.sujeito_fator_r),
      equiparacaoHospitalar: Boolean(c.equiparacao_hospitalar),
      issTipo: ((c.iss_tipo as IssTipo | null) ?? "PERCENTUAL") as IssTipo,
      // iss_aliquota_padrao pode estar em % (2) ou fração (0,02).
      issAliquota: aliquota == null ? null : aliquota > 1 ? aliquota / 100 : aliquota,
      issValorFixoProfissional: c.iss_valor_fixo_profissional != null ? Number(c.iss_valor_fixo_profissional) : null,
      issQuantidadeProfissionais: c.iss_quantidade_profissionais != null ? Number(c.iss_quantidade_profissionais) : null,
    },
    ultimo,
    meses,
  };
}
