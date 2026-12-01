"use client";

import { useMemo, useState } from "react";
import { Card } from "@/components/ui/Card";
import { Switch } from "@/components/ui/Switch";
import { cn } from "@/lib/cn";
import {
  entradaPadrao,
  entradaParaQuery,
  opcoesPeriodo,
  simularEntrada,
  type EmpresaAnalise,
  type EntradaSimulador,
  type MesAnalise,
  type ResultadoCenario,
} from "@/lib/analise-regime";
import { brl, mesCurto, pct } from "./formato";

const ROTULO_REGIME: Record<string, string> = {
  SIMPLES_NACIONAL: "Simples Nacional",
  LUCRO_PRESUMIDO: "Lucro Presumido",
  LUCRO_REAL: "Lucro Real",
};

const IMPOSTOS: { chave: keyof ResultadoCenario["impostos"]; rotulo: string }[] = [
  { chave: "irpj", rotulo: "IRPJ" },
  { chave: "csll", rotulo: "CSLL" },
  { chave: "pis", rotulo: "PIS" },
  { chave: "cofins", rotulo: "COFINS" },
  { chave: "iss", rotulo: "ISS" },
  { chave: "inss", rotulo: "INSS patronal / CPP" },
];

const inputCls =
  "h-9 w-full rounded-md border border-border bg-surface px-2.5 text-sm text-foreground focus:border-brand focus:outline-none";

function numero(v: string): number | null {
  if (v.trim() === "") return null;
  const n = Number(v.includes(",") ? v.replace(/\./g, "").replace(",", ".") : v);
  return Number.isFinite(n) ? n : null;
}

export function SimuladorRegime({
  companyId,
  ultimo,
  meses,
  empresa,
}: {
  companyId: string;
  ultimo: string;
  meses: MesAnalise[];
  empresa: EmpresaAnalise;
}) {
  const padrao = useMemo(() => entradaPadrao(empresa), [empresa]);
  const [periodo, setPeriodo] = useState(padrao.periodo);
  const [cresc, setCresc] = useState("0");
  const [proLabore, setProLabore] = useState("");
  const [salarios, setSalarios] = useState("");
  const [encargos, setEncargos] = useState(String(padrao.encargosSalariosPct).replace(".", ","));
  const [fatorR, setFatorR] = useState(padrao.sujeitoFatorR);
  const [iss, setIss] = useState(padrao.issAliquotaPct != null ? String(padrao.issAliquotaPct).replace(".", ",") : "");
  const [equip, setEquip] = useState("100");
  const [verMeses, setVerMeses] = useState(false);

  const entrada: EntradaSimulador = {
    periodo,
    crescimentoPct: numero(cresc) ?? 0,
    proLaboreMensal: numero(proLabore),
    salariosMensal: numero(salarios),
    encargosSalariosPct: numero(encargos) ?? padrao.encargosSalariosPct,
    sujeitoFatorR: fatorR,
    issAliquotaPct: numero(iss),
    equiparacaoPct: Math.min(100, Math.max(0, numero(equip) ?? 100)),
  };
  const r = simularEntrada(meses, empresa, ultimo, entrada);
  const atual = r.cenarios.find((c) => c.chave === r.atual) ?? null;
  const melhor = r.cenarios.find((c) => c.chave === r.melhor) ?? null;
  const economia = atual && melhor && melhor.chave !== atual.chave ? atual.total - melhor.total : 0;
  const nMeses = r.cenarios[0].meses.length;
  // Anualiza pelos meses com faturamento (mês sem dado não puxa a média).
  const mesesComReceita = r.cenarios[0].meses.filter((m) => m.receita > 0).length;
  const query = entradaParaQuery(entrada);

  return (
    <Card className="flex flex-col gap-5 p-5 sm:p-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-base font-semibold text-foreground">Simulação de regime</h2>
          <p className="text-sm text-foreground/55">
            Regime atual: <b>{empresa.taxRegime ? ROTULO_REGIME[empresa.taxRegime] ?? empresa.taxRegime : "não definido"}</b>.
            Mesmo faturamento calculado no Simples Nacional e no Lucro Presumido (com e sem equiparação hospitalar).
          </p>
        </div>
        <div className="flex gap-2">
          <a
            href={`/admin/empresas/${companyId}/analise/exportar?${query}`}
            className="inline-flex h-9 items-center rounded-md border border-border bg-surface px-3 text-sm font-medium text-foreground hover:bg-surface-muted"
          >
            Baixar Excel
          </a>
        </div>
      </div>

      <div className="grid grid-cols-2 gap-3 md:grid-cols-4 xl:grid-cols-8">
        <Campo rotulo="Período" dica={`${nMeses} meses`}>
          <select className={inputCls} value={periodo} onChange={(e) => setPeriodo(e.target.value)}>
            {opcoesPeriodo(ultimo).map((o) => (
              <option key={o.valor} value={o.valor}>
                {o.rotulo}
              </option>
            ))}
          </select>
        </Campo>
        <Campo rotulo="Crescimento (%)" dica="sobre o faturamento">
          <input className={inputCls} inputMode="decimal" value={cresc} onChange={(e) => setCresc(e.target.value)} />
        </Campo>
        <Campo rotulo="Pró-labore mensal" dica="vazio = folha informada">
          <input className={inputCls} inputMode="decimal" placeholder="da folha" value={proLabore} onChange={(e) => setProLabore(e.target.value)} />
        </Campo>
        <Campo rotulo="Salários mensais" dica="vazio = folha informada">
          <input className={inputCls} inputMode="decimal" placeholder="da folha" value={salarios} onChange={(e) => setSalarios(e.target.value)} />
        </Campo>
        <Campo rotulo="Encargos s/ salários (%)" dica="Presumido: 20% + RAT + terceiros">
          <input className={inputCls} inputMode="decimal" value={encargos} onChange={(e) => setEncargos(e.target.value)} />
        </Campo>
        <Campo rotulo="ISS no Presumido (%)" dica={empresa.issTipo === "FIXO" ? "empresa com ISS fixo" : empresa.issAliquota == null ? "sem alíquota no cadastro: 2%" : "alíquota do cadastro"}>
          <input
            className={inputCls}
            inputMode="decimal"
            disabled={empresa.issTipo === "FIXO"}
            value={iss}
            onChange={(e) => setIss(e.target.value)}
          />
        </Campo>
        <Campo rotulo="Receita equiparável (%)" dica="cenário com equiparação">
          <input className={inputCls} inputMode="decimal" value={equip} onChange={(e) => setEquip(e.target.value)} />
        </Campo>
        <Campo rotulo="Sujeito ao Fator R" dica={fatorR ? "Anexo III ou V" : "Anexo III direto"}>
          <div className="flex h-9 items-center">
            <Switch checked={fatorR} onChange={() => setFatorR((v) => !v)} label="Sujeito ao Fator R" />
          </div>
        </Campo>
      </div>

      {r.avisos.length > 0 && (
        <div className="rounded-md bg-warning-soft px-4 py-2.5 text-sm text-foreground/80">
          {r.avisos.map((a) => (
            <p key={a}>{a}</p>
          ))}
        </div>
      )}

      {melhor && (
        <div className="rounded-lg border border-success/40 bg-success-soft px-4 py-3 text-sm text-foreground">
          <b>Regime mais barato no período: {melhor.titulo}</b> — {brl(melhor.total)} ({pct(melhor.aliquotaEfetiva)} do
          faturamento de {brl(r.receita)}).
          {economia > 0 && atual && (
            <>
              {" "}
              Economia de <b>{brl(economia)}</b> no período em relação ao regime atual
              {mesesComReceita > 0 && <> (≈ {brl((economia / mesesComReceita) * 12)} por ano)</>}.
            </>
          )}
          {atual && melhor.chave === atual.chave && " É o regime atual da empresa."}
        </div>
      )}

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
        {r.cenarios.map((c) => (
          <div
            key={c.chave}
            className={cn(
              "flex flex-col rounded-lg border p-4",
              c.chave === r.melhor ? "border-success/60 ring-1 ring-success/30" : "border-border",
            )}
          >
            <div className="flex flex-wrap items-center gap-1.5">
              <h3 className="text-sm font-semibold text-foreground">{c.titulo}</h3>
              {c.chave === r.atual && (
                <span className="rounded-full bg-brand-soft px-2 py-0.5 text-[11px] font-medium text-brand">atual</span>
              )}
              {c.chave === r.melhor && (
                <span className="rounded-full bg-success-soft px-2 py-0.5 text-[11px] font-medium text-success">mais barato</span>
              )}
            </div>
            <div className="mt-2 text-2xl font-semibold tabular-nums text-foreground">{brl(c.total)}</div>
            <div className="text-xs text-foreground/55">
              {pct(c.aliquotaEfetiva)} do faturamento · {brl(mesesComReceita ? c.total / mesesComReceita : 0)}/mês
            </div>
            <table className="mt-3 w-full text-sm">
              <tbody>
                {IMPOSTOS.map((i) => (
                  <tr key={i.chave} className="border-t border-border/60">
                    <td className="py-1.5 text-foreground/65">{i.rotulo}</td>
                    <td className="py-1.5 text-right tabular-nums">{brl(c.impostos[i.chave])}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <ul className="mt-3 flex list-disc flex-col gap-1 pl-4 text-xs text-foreground/55">
              {c.observacoes.map((o) => (
                <li key={o}>{o}</li>
              ))}
            </ul>
          </div>
        ))}
      </div>

      {fatorR && (
        <div className="rounded-md bg-surface-muted px-4 py-3 text-sm text-foreground/75">
          <b>Fator R</b>: {r.fatorRMedio != null ? `média de ${pct(r.fatorRMedio, 1)} no período` : "sem folha informada (fica no Anexo V)"}.
          {r.proLaboreParaFatorR != null && (
            <>
              {" "}
              Para chegar a 28% (Anexo III) no último mês, o pró-labore precisaria ser de cerca de{" "}
              <b>{brl(r.proLaboreParaFatorR)}/mês</b>, mantidos os salários — teste esse valor no campo acima.
            </>
          )}
        </div>
      )}

      <div>
        <button type="button" onClick={() => setVerMeses((v) => !v)} className="text-sm font-medium text-brand hover:underline">
          {verMeses ? "Esconder" : "Ver"} comparação mês a mês
        </button>
        {verMeses && (
          <div className="mt-3 overflow-x-auto rounded-lg border border-border">
            <table className="w-full text-sm">
              <thead className="bg-surface-muted text-xs text-foreground/50">
                <tr>
                  <th className="px-3 py-2 text-left font-medium">Mês</th>
                  <th className="px-3 py-2 text-right font-medium">Faturamento</th>
                  {r.cenarios.map((c) => (
                    <th key={c.chave} className="px-3 py-2 text-right font-medium">
                      {c.titulo}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {r.cenarios[0].meses.map((m, i) => (
                  <tr key={m.competencia}>
                    <td className="px-3 py-1.5 font-medium">{mesCurto(m.competencia)}</td>
                    <td className="px-3 py-1.5 text-right tabular-nums">{brl(m.receita)}</td>
                    {r.cenarios.map((c) => (
                      <td key={c.chave} className="px-3 py-1.5 text-right tabular-nums" title={c.meses[i].detalhe}>
                        {brl(c.meses[i].total)}
                        {c.chave === "SIMPLES" && c.meses[i].detalhe && (
                          <div className="text-[10px] text-foreground/45">{c.meses[i].detalhe}</div>
                        )}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <p className="text-xs text-foreground/45">
        Estimativa para comparação: usa as mesmas fórmulas do fechamento (Serena/Newton). Lucro Real não entra (depende da
        contabilidade). FGTS é igual nos dois regimes e só conta no Fator R. Não substitui o PGDAS-D nem a apuração oficial.
      </p>
    </Card>
  );
}

function Campo({ rotulo, dica, children }: { rotulo: string; dica?: string; children: React.ReactNode }) {
  return (
    <label className="flex flex-col gap-1">
      <span className="text-xs font-medium text-foreground/70">{rotulo}</span>
      {children}
      {dica && <span className="text-[11px] text-foreground/45">{dica}</span>}
    </label>
  );
}
