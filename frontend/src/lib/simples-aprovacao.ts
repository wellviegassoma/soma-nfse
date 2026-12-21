import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import {
  COLUNAS_EMPRESA_SIMPLES,
  buscarExtrasConferencia,
  calcularSimplesEmpresa,
  type EmpresaSimples,
} from "@/lib/simples-linha";

// Aprovação da conferência do Simples de UMA empresa (saiu de
// lib/actions/conferencia-simples.ts em 21/12/2026 para a tela e o Alfred
// usarem o mesmo código). Recalcula tudo e só grava se os números ainda forem
// os que quem aprovou viu (assinaturaVista).

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Supa = SupabaseClient<any, any, any>;

export type ResultadoAprovacaoUma = { ok: true } | { ok: false; erro: string };

export async function aprovarConferenciaUmaCore(
  supabase: Supa,
  userId: string,
  companyId: string,
  competencia: string,
  assinaturaVista: string,
  observacao: string,
): Promise<ResultadoAprovacaoUma> {
  const { data: company, error } = await supabase
    .from("companies")
    .select(COLUNAS_EMPRESA_SIMPLES)
    .eq("id", companyId)
    .eq("tax_regime", "SIMPLES_NACIONAL")
    .single<EmpresaSimples>();
  if (error || !company) return { ok: false, erro: "Empresa não encontrada no Simples Nacional." };

  const extras = await buscarExtrasConferencia(supabase, competencia, [companyId]);
  const calculo = await calcularSimplesEmpresa(supabase, company, competencia, {
    prefeitura: extras.prefeitura.get(companyId) ?? null,
    aprovacao: null,
  });

  if (calculo.conferencia.status === "BLOQUEADO") {
    return { ok: false, erro: "Bloqueada — corrija o problema antes; bloqueio não pode ser aprovado." };
  }
  if (calculo.conferencia.status === "OK") {
    return { ok: false, erro: "Não tem nada a revisar — já está liberada." };
  }
  if (calculo.assinatura !== assinaturaVista) {
    return { ok: false, erro: "Os números mudaram desde que a tela foi aberta. Atualize a página e confira de novo." };
  }

  const { error: erroGravar } = await supabase.from("simples_conferencia_aprovacoes").upsert(
    {
      company_id: companyId,
      competencia,
      assinatura: calculo.assinatura,
      motivos: calculo.conferencia.motivos,
      observacao: observacao.trim() || null,
      aprovado_em: new Date().toISOString(),
      aprovado_por: userId,
    },
    { onConflict: "company_id,competencia" },
  );
  if (erroGravar) return { ok: false, erro: `Não foi possível gravar a aprovação: ${erroGravar.message}` };
  return { ok: true };
}
