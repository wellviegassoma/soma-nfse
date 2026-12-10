import Link from "next/link";
import { notFound } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { Alert } from "@/components/ui/Alert";
import { competenciaPadrao, competenciaValida, relatorioDaEmpresa } from "@/lib/personalizacao/registro";
import { buscarMes, buscarMesAnterior, buscarNotasSaidaDoMes, nomesDosPerfis } from "@/lib/personalizacao/dados";
import { lerDados, montarMes } from "@/lib/personalizacao/adelfos";
import * as imperial from "@/lib/personalizacao/imperial";
import type { NotaSistema } from "@/lib/personalizacao/separacao";
import { RelatorioAdelfos } from "./RelatorioAdelfos";
import { RelatorioImperial } from "./RelatorioImperial";

export const metadata = { title: "Personalização — Painel SOMA" };

export default async function RelatorioPersonalizadoPage(
  props: PageProps<"/admin/empresas/[companyId]/personalizacao/[relatorio]">,
) {
  const { companyId, relatorio: slug } = await props.params;
  const searchParams = await props.searchParams;
  const relatorio = relatorioDaEmpresa(companyId, slug);
  if (!relatorio) notFound();

  const pedida = typeof searchParams.competencia === "string" ? searchParams.competencia : null;
  const competencia = competenciaValida(pedida) ? pedida : competenciaPadrao();

  const supabase = await createClient();
  const { data: company } = await supabase
    .from("companies")
    .select("legal_name, trade_name, cnpj")
    .eq("id", companyId)
    .single();
  if (!company) notFound();

  const voltar = (
    <Link href={`/admin/empresas/${companyId}/personalizacao`} className="text-xs text-foreground/50 hover:text-foreground print:hidden">
      ← Personalização
    </Link>
  );

  let gravado, anterior, notas;
  try {
    [gravado, anterior, notas] = await Promise.all([
      buscarMes(supabase, companyId, slug, competencia),
      buscarMesAnterior(supabase, companyId, slug, competencia),
      buscarNotasSaidaDoMes(supabase, companyId, competencia),
    ]);
  } catch (e) {
    return (
      <div className="flex flex-col gap-3">
        {voltar}
        <Alert tone="danger">Não foi possível carregar o relatório: {(e as Error).message}</Alert>
      </div>
    );
  }

  const nomes = await nomesDosPerfis(supabase, [gravado?.atualizado_por ?? null]);
  const gravadoInfo = gravado
    ? {
        status: gravado.status,
        atualizadoEm: gravado.atualizado_em,
        atualizadoPor: gravado.atualizado_por ? nomes.get(gravado.atualizado_por) ?? null : null,
      }
    : null;

  switch (slug) {
    case "adelfos-separacao-socios": {
      const salvo = gravado ? lerDados(gravado.dados) : null;
      const inicial = salvo ?? montarMes(notas as NotaSistema[], anterior ? lerDados(anterior.dados) : null);
      return (
        <div className="flex flex-col gap-3">
          {voltar}
          <RelatorioAdelfos
            key={competencia}
            companyId={companyId}
            slug={slug}
            empresa={company.legal_name}
            competencia={competencia}
            inicial={inicial}
            gravado={gravadoInfo}
            baseAnterior={gravado ? null : anterior?.competencia ?? null}
            notasSistema={notas as NotaSistema[]}
          />
        </div>
      );
    }
    case "imperial-separacao-socios": {
      const salvo = gravado ? imperial.lerDados(gravado.dados) : null;
      const inicial = salvo ?? imperial.montarMes(notas as NotaSistema[], anterior ? imperial.lerDados(anterior.dados) : null);
      return (
        <div className="flex flex-col gap-3">
          {voltar}
          <RelatorioImperial
            key={competencia}
            companyId={companyId}
            slug={slug}
            empresa={company.legal_name}
            competencia={competencia}
            inicial={inicial}
            gravado={gravadoInfo}
            baseAnterior={gravado ? null : anterior?.competencia ?? null}
            notasSistema={notas as NotaSistema[]}
          />
        </div>
      );
    }
    default:
      notFound();
  }
}
