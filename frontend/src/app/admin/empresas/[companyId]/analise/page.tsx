import { notFound } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { carregarDadosAnalise } from "@/lib/analise-regime-dados";
import { HistoricoFaturamento } from "./HistoricoFaturamento";
import { SimuladorRegime } from "./SimuladorRegime";

export const metadata = { title: "Análise — Painel SOMA" };

export default async function AnalisePage(props: PageProps<"/admin/empresas/[companyId]/analise">) {
  const { companyId } = await props.params;
  const supabase = await createClient();
  const dados = await carregarDadosAnalise(supabase, companyId);
  if (!dados) notFound();

  return (
    <div className="flex flex-col gap-6">
      <p className="text-sm text-foreground/55">
        Faturamento mês a mês (notas emitidas, ou valor manual quando informado) e simulação de regime sobre o
        mesmo período. A simulação não grava nada.
      </p>
      <HistoricoFaturamento companyId={companyId} ultimo={dados.ultimo} meses={dados.meses} />
      <SimuladorRegime companyId={companyId} ultimo={dados.ultimo} meses={dados.meses} empresa={dados.empresa} />
    </div>
  );
}
