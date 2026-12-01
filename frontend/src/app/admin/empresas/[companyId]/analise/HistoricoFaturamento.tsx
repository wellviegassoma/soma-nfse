"use client";

import { useState } from "react";
import Link from "next/link";
import { Card } from "@/components/ui/Card";
import { Button } from "@/components/ui/Button";
import { competenciasAteh, competenciasDoAno, somarPeriodo, trimestreDe, type MesAnalise } from "@/lib/analise-regime";
import { ReceitaManualInlineForm } from "../rbt12/ReceitaManualInlineForm";
import { brl, mesCurto } from "./formato";

const MESES_EXIBIDOS = 24;

export function HistoricoFaturamento({
  companyId,
  ultimo,
  meses,
}: {
  companyId: string;
  ultimo: string;
  meses: MesAnalise[];
}) {
  const [editando, setEditando] = useState(false);
  const exibidos = meses.slice(-MESES_EXIBIDOS);
  const ano = Number(ultimo.slice(0, 4));
  const doze = competenciasAteh(ultimo, 12);
  const comDado12 = meses.filter((m) => doze.includes(m.competencia) && m.origem !== "SEM_DADO").length;
  const total12 = somarPeriodo(meses, doze);
  const anoAtual = somarPeriodo(meses, competenciasDoAno(ano, ultimo));
  const anoAnterior = somarPeriodo(meses, competenciasDoAno(ano - 1));
  const mesesAnoAnterior = meses.filter((m) => m.competencia.startsWith(`${ano - 1}-`) && m.origem !== "SEM_DADO").length;

  // Trimestres dos meses exibidos (mais recente primeiro).
  const trimestres = new Map<string, { total: number; meses: number }>();
  for (const m of exibidos) {
    const t = trimestreDe(m.competencia);
    const atual = trimestres.get(t) ?? { total: 0, meses: 0 };
    atual.total += m.faturamento;
    if (m.origem !== "SEM_DADO") atual.meses += 1;
    trimestres.set(t, atual);
  }
  const listaTri = [...trimestres.entries()].reverse().filter(([, v]) => v.meses > 0);

  const maior = Math.max(1, ...exibidos.map((m) => m.faturamento));
  const temFolha = exibidos.some((m) => m.salarios != null || m.proLabore != null);
  const temRetido = exibidos.some((m) => m.issRetido > 0);
  const temHosp = exibidos.some((m) => m.hospitalar > 0);

  return (
    <div className="flex flex-col gap-4">
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Resumo
          titulo="Últimos 12 meses"
          valor={brl(total12)}
          nota={`${mesCurto(doze[0])} a ${mesCurto(doze[11])}${comDado12 < 12 ? ` · ${comDado12} de 12 meses com dado` : ""}`}
        />
        <Resumo titulo={`Ano ${ano}`} valor={brl(anoAtual)} nota={`jan a ${mesCurto(ultimo)}`} />
        <Resumo
          titulo={`Ano ${ano - 1}`}
          valor={brl(anoAnterior)}
          nota={mesesAnoAnterior < 12 ? `${mesesAnoAnterior} de 12 meses com dado` : "ano completo"}
        />
        <Resumo
          titulo="Média mensal (12 meses)"
          valor={brl(comDado12 ? total12 / comDado12 : 0)}
          nota={comDado12 ? `média dos ${comDado12} meses com dado` : "sem dado"}
        />
      </div>

      <Card className="p-5">
        <div className="mb-3 flex items-center justify-between">
          <h2 className="text-sm font-semibold text-foreground/70">Faturamento dos últimos {MESES_EXIBIDOS} meses</h2>
          <div className="flex items-center gap-3 text-xs text-foreground/50">
            <span className="flex items-center gap-1">
              <i className="inline-block h-2.5 w-2.5 rounded-sm bg-brand" /> nota
            </span>
            <span className="flex items-center gap-1">
              <i className="inline-block h-2.5 w-2.5 rounded-sm bg-warning" /> manual
            </span>
          </div>
        </div>
        <div className="flex h-44 items-end gap-1">
          {exibidos.map((m) => (
            <div key={m.competencia} className="group flex h-full flex-1 flex-col items-center justify-end gap-1">
              <div
                title={`${mesCurto(m.competencia)}: ${brl(m.faturamento)}`}
                className={`w-full rounded-t ${m.origem === "MANUAL" ? "bg-warning" : "bg-brand"} opacity-80 group-hover:opacity-100`}
                style={{ height: `${(m.faturamento / maior) * 100}%`, minHeight: m.faturamento > 0 ? 2 : 0 }}
              />
            </div>
          ))}
        </div>
        <div className="mt-1 flex gap-1">
          {exibidos.map((m, i) => (
            <div key={m.competencia} className="flex-1 text-center text-[10px] text-foreground/45">
              {i % 2 === exibidos.length % 2 ? mesCurto(m.competencia) : ""}
            </div>
          ))}
        </div>
      </Card>

      <div className="grid grid-cols-1 gap-4 xl:grid-cols-[1fr_280px]">
        <Card className="overflow-hidden">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border px-5 py-3">
            <h2 className="text-sm font-semibold text-foreground/70">Mês a mês</h2>
            <div className="flex items-center gap-2">
              <Link
                href={`/admin/empresas/${companyId}/fator-r`}
                className="text-xs text-foreground/55 underline hover:text-foreground"
              >
                Folha e pró-labore ficam na aba Fator R
              </Link>
              <Button type="button" variant="secondary" onClick={() => setEditando((v) => !v)}>
                {editando ? "Concluir" : "Preencher faturamento manual"}
              </Button>
            </div>
          </div>
          <div className="max-h-[560px] overflow-auto">
            <table className="w-full text-sm">
              <thead className="sticky top-0 bg-surface-muted text-xs text-foreground/50">
                <tr>
                  <th className="px-4 py-2.5 text-left font-medium">Competência</th>
                  <th className="px-4 py-2.5 text-left font-medium">Origem</th>
                  <th className="px-4 py-2.5 text-right font-medium">Notas</th>
                  <th className="px-4 py-2.5 text-right font-medium">Faturamento</th>
                  {temRetido && <th className="px-4 py-2.5 text-right font-medium">ISS retido</th>}
                  {temHosp && <th className="px-4 py-2.5 text-right font-medium">Equiparação</th>}
                  {temFolha && <th className="px-4 py-2.5 text-right font-medium">Salários</th>}
                  {temFolha && <th className="px-4 py-2.5 text-right font-medium">Pró-labore</th>}
                  {editando && <th className="px-4 py-2.5 text-left font-medium">Valor manual</th>}
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {[...exibidos].reverse().map((m) => (
                  <tr key={m.competencia} className={m.origem === "SEM_DADO" ? "text-foreground/40" : ""}>
                    <td className="px-4 py-2 font-medium">{mesCurto(m.competencia)}</td>
                    <td className="px-4 py-2 text-xs">
                      {m.origem === "NOTA" ? "Notas" : m.origem === "MANUAL" ? (m.notas ? "Manual (sobrepõe notas)" : "Manual") : "Sem dado"}
                    </td>
                    <td className="px-4 py-2 text-right tabular-nums">{m.notas || "—"}</td>
                    <td className="px-4 py-2 text-right font-medium tabular-nums">
                      {m.origem === "SEM_DADO" ? "—" : brl(m.faturamento)}
                    </td>
                    {temRetido && <td className="px-4 py-2 text-right tabular-nums">{m.issRetido ? brl(m.issRetido) : "—"}</td>}
                    {temHosp && <td className="px-4 py-2 text-right tabular-nums">{m.hospitalar ? brl(m.hospitalar) : "—"}</td>}
                    {temFolha && <td className="px-4 py-2 text-right tabular-nums">{m.salarios != null ? brl(m.salarios) : "—"}</td>}
                    {temFolha && <td className="px-4 py-2 text-right tabular-nums">{m.proLabore != null ? brl(m.proLabore) : "—"}</td>}
                    {editando && (
                      <td className="px-4 py-2">
                        <ReceitaManualInlineForm
                          companyId={companyId}
                          competencia={m.competencia}
                          valorAtual={m.origem === "MANUAL" ? m.faturamento : null}
                        />
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {editando && (
            <p className="border-t border-border px-5 py-2.5 text-xs text-foreground/55">
              O valor manual tem prioridade sobre as notas e também vale para o RBT12. Use para meses sem nota no
              sistema (antes de dez/2025, por exemplo).
            </p>
          )}
        </Card>

        <Card className="h-fit overflow-hidden">
          <div className="border-b border-border px-5 py-3 text-sm font-semibold text-foreground/70">Por trimestre</div>
          <table className="w-full text-sm">
            <tbody className="divide-y divide-border">
              {listaTri.map(([t, v]) => (
                <tr key={t}>
                  <td className="px-4 py-2 text-foreground/70">
                    {t}
                    {v.meses < 3 && <span className="ml-1 text-xs text-foreground/40">({v.meses} m)</span>}
                  </td>
                  <td className="px-4 py-2 text-right font-medium tabular-nums">{brl(v.total)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      </div>
    </div>
  );
}

function Resumo({ titulo, valor, nota }: { titulo: string; valor: string; nota: string }) {
  return (
    <Card className="p-4">
      <div className="text-xs text-foreground/50">{titulo}</div>
      <div className="mt-1 text-lg font-semibold tabular-nums text-foreground">{valor}</div>
      <div className="mt-0.5 text-xs text-foreground/45">{nota}</div>
    </Card>
  );
}
