import Link from "next/link";
import { Card } from "@/components/ui/Card";
import { brl, mesCurto } from "@/app/admin/empresas/[companyId]/analise/formato";

// Faturamento mês a mês dos 12 meses que a simulação usa (notas + receita
// manual) — para ver a distribuição por trás da "Receita anual".
export function FaturamentoMensal({
  companyId,
  meses,
  receitaSimulada,
  estimada,
}: {
  companyId: string;
  meses: { competencia: string; valor: number; manual: boolean }[];
  receitaSimulada: number;
  estimada: boolean;
}) {
  const comDado = meses.filter((m) => m.valor > 0);
  const total = meses.reduce((t, m) => t + m.valor, 0);
  const maior = Math.max(1, ...meses.map((m) => m.valor));
  const media = comDado.length ? total / comDado.length : 0;
  const temManual = meses.some((m) => m.manual);
  const pico = comDado.length ? comDado.reduce((a, b) => (b.valor > a.valor ? b : a)) : null;
  const vale = comDado.length ? comDado.reduce((a, b) => (b.valor < a.valor ? b : a)) : null;

  return (
    <Card className="p-5">
      <div className="mb-4 flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="text-sm font-semibold text-foreground">
          Faturamento mensal — {meses.length ? `${mesCurto(meses[0].competencia)} a ${mesCurto(meses[meses.length - 1].competencia)}` : "sem meses"}
        </h2>
        <Link href={`/admin/empresas/${companyId}/analise`} className="text-xs font-medium text-brand hover:underline">
          Análise completa / preencher meses →
        </Link>
      </div>

      {comDado.length === 0 ? (
        <p className="text-sm text-foreground/55">Sem faturamento no sistema nesses 12 meses.</p>
      ) : (
        <>
          <div className="mb-4 grid grid-cols-2 gap-3 sm:grid-cols-4">
            <Resumo titulo="Total 12 meses" valor={brl(total)} nota={`${comDado.length} de 12 meses com faturamento`} />
            <Resumo titulo="Média mensal" valor={brl(media)} nota="dos meses com faturamento" />
            <Resumo titulo="Maior mês" valor={pico ? brl(pico.valor) : "—"} nota={pico ? mesCurto(pico.competencia) : ""} />
            <Resumo titulo="Menor mês" valor={vale ? brl(vale.valor) : "—"} nota={vale ? mesCurto(vale.competencia) : ""} />
          </div>

          <div className="flex h-40 items-end gap-1.5">
            {meses.map((m) => (
              <div key={m.competencia} className="group flex h-full flex-1 flex-col items-center justify-end gap-1">
                <span className="hidden text-[10px] tabular-nums text-foreground/60 group-hover:block">
                  {m.valor > 0 ? brl(m.valor).replace(/,\d{2}$/, "") : ""}
                </span>
                <div
                  title={`${mesCurto(m.competencia)}: ${brl(m.valor)}${m.manual ? " (manual)" : ""}`}
                  className={`w-full rounded-t ${m.manual ? "bg-warning" : "bg-brand"} opacity-80 group-hover:opacity-100`}
                  style={{ height: `${(m.valor / maior) * 100}%`, minHeight: m.valor > 0 ? 2 : 0 }}
                />
              </div>
            ))}
          </div>
          <div className="mt-1 flex gap-1.5">
            {meses.map((m) => (
              <div key={m.competencia} className="flex-1 text-center text-[10px] text-foreground/50">
                {mesCurto(m.competencia)}
              </div>
            ))}
          </div>

          <div className="mt-4 grid grid-cols-2 gap-x-6 gap-y-1 text-sm sm:grid-cols-3 lg:grid-cols-4">
            {meses.map((m) => (
              <div key={m.competencia} className="flex justify-between border-b border-border/60 py-1">
                <span className="text-foreground/60">
                  {mesCurto(m.competencia)}
                  {m.manual && <span className="ml-1 text-[10px] font-semibold text-warning">manual</span>}
                </span>
                <span className={`tabular-nums ${m.valor > 0 ? "font-medium" : "text-foreground/35"}`}>
                  {m.valor > 0 ? brl(m.valor) : "—"}
                </span>
              </div>
            ))}
          </div>
        </>
      )}

      <p className="mt-3 text-xs text-foreground/50">
        {temManual && "Laranja = receita lançada à mão (sobrepõe as notas). "}
        {estimada
          ? `Menos de 12 meses com faturamento: a simulação projeta a receita anual em ${brl(receitaSimulada)}.`
          : Math.abs(receitaSimulada - total) > 1
            ? `A simulação usa receita anual de ${brl(receitaSimulada)} (editada na análise ou com livro caixa).`
            : "É esta soma que a simulação usa como receita anual."}
      </p>
    </Card>
  );
}

function Resumo({ titulo, valor, nota }: { titulo: string; valor: string; nota: string }) {
  return (
    <div className="rounded-lg border border-border bg-surface-muted/50 px-3 py-2">
      <div className="text-xs text-foreground/50">{titulo}</div>
      <div className="mt-0.5 font-semibold tabular-nums text-foreground">{valor}</div>
      <div className="text-[11px] text-foreground/45">{nota}</div>
    </div>
  );
}
