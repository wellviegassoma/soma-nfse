"use client";

import { Fragment, type ReactNode } from "react";
import { Card } from "@/components/ui/Card";
import { cn } from "@/lib/cn";
import { arred, type DadosAdelfos, type Quadro, type Socio } from "@/lib/personalizacao/adelfos";
import { CampoValor, fmt } from "./CampoValor";

// Quadro do mês na tela, em quatro blocos numerados — o mesmo roteiro do
// PDF: 1 faturamento, 2 descontos, 3 OPME (por recebimento), 4 resultado.

type Mudar = (fn: (d: DadosAdelfos) => void) => void;

export const celNum = "px-3 py-1.5 text-right tabular-nums";

export function QuadroAdelfos({ dados, quadro, mudar }: { dados: DadosAdelfos; quadro: Quadro; mudar: Mudar }) {
  const socios = dados.socios;
  const colunas = socios.length + 2;

  return (
    <Card className="overflow-x-auto p-0 print:hidden">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border px-5 py-3">
        <h3 className="text-sm font-semibold text-foreground">Quadro do mês</h3>
        <label className="flex items-center gap-1.5 text-xs text-foreground/60" title="Não aparece no PDF">
          Alíquota usada nos impostos
          <CampoValor
            valor={arred(dados.aliquota * 100)}
            onChange={(v) => mudar((d) => void (d.aliquota = (v ?? 0) / 100))}
            className="h-7 w-16 border-border bg-surface"
          />
          %
        </label>
      </div>

      <table className="w-full min-w-[820px] border-collapse text-sm">
        <thead>
          <tr className="bg-slate-800 text-white">
            <th className="sticky left-0 bg-slate-800 px-4 py-2.5 text-left text-xs font-semibold uppercase tracking-wide">
              Referência
            </th>
            {socios.map((s) => (
              <th key={s.id} className="px-3 py-2.5 text-right text-xs font-semibold uppercase tracking-wide">
                {s.nome}
              </th>
            ))}
            <th className="px-3 py-2.5 text-right text-xs font-semibold uppercase tracking-wide text-white/70">Total</th>
          </tr>
        </thead>

        <tbody>
          {/* 1 — Faturamento */}
          <Secao n={1} titulo="Faturamento do mês" detalhe="notas emitidas, por fonte" colunas={colunas} />
          {quadro.porFonte.map((l) => (
            <LinhaFixa
              key={l.fonte.id}
              rotulo={
                <>
                  {l.fonte.nome}
                  {l.fonte.recebidoDireto && <Etiqueta>recebe na PF</Etiqueta>}
                </>
              }
              valores={l.valores}
              total={l.total}
              socios={socios}
            />
          ))}
          <LinhaTotal rotulo="Total faturado" valores={quadro.faturamento} total={quadro.totais.faturamento} socios={socios} />

          {/* 2 — Descontos */}
          <Secao n={2} titulo="Descontos" detalhe="impostos e despesas de cada sócio" colunas={colunas} />
          <tr className="border-b border-border/60">
            <td className="sticky left-0 bg-surface px-4 py-1 text-foreground/80">Impostos</td>
            {socios.map((s) => {
              const manual = dados.impostosManual[s.id];
              const temManual = manual !== null && manual !== undefined;
              return (
                <td key={s.id} className="px-1 py-0.5">
                  <CampoValor
                    valor={quadro.impostos[s.id]}
                    destaque={temManual}
                    title={temManual ? `Digitado. Calculado: ${fmt(quadro.impostosCalculado[s.id])} — apague para voltar ao calculado` : undefined}
                    onChange={(v) => mudar((d) => void (d.impostosManual[s.id] = v))}
                  />
                </td>
              );
            })}
            <td className={celNum}>{fmt(quadro.totais.impostos)}</td>
          </tr>
          {dados.despesas.map((linha, i) => (
            <tr key={linha.id} className="group border-b border-border/60">
              <td className="sticky left-0 bg-surface px-3 py-0.5">
                <div className="flex items-center gap-1">
                  <input
                    value={linha.nome}
                    onChange={(e) => mudar((d) => void (d.despesas[i].nome = e.target.value))}
                    className="h-8 w-full rounded-md border border-transparent bg-transparent px-1 text-sm text-foreground/80 outline-none hover:border-border focus:border-brand"
                  />
                  <button
                    title="Remover linha"
                    className="invisible text-foreground/40 hover:text-danger group-hover:visible"
                    onClick={() => confirm(`Remover a linha “${linha.nome}”?`) && mudar((d) => void d.despesas.splice(i, 1))}
                  >
                    ✕
                  </button>
                </div>
              </td>
              {socios.map((s) => (
                <td key={s.id} className="px-1 py-0.5">
                  <CampoValor
                    valor={linha.valores[s.id] ?? 0}
                    onChange={(v) => mudar((d) => void (d.despesas[i].valores[s.id] = v ?? 0))}
                  />
                </td>
              ))}
              <td className={celNum}>{fmt(quadro.despesas[i]?.total ?? 0)}</td>
            </tr>
          ))}
          <tr className="border-b border-border/60">
            <td colSpan={colunas} className="px-4 py-1.5">
              <button
                className="text-xs font-medium text-brand hover:underline"
                onClick={() => mudar((d) => void d.despesas.push({ id: `linha-${Date.now()}`, nome: "Nova despesa", valores: {} }))}
              >
                + linha de despesa / ajuste
              </button>
              <span className="ml-2 text-xs text-foreground/45">valor negativo soma ao líquido</span>
            </td>
          </tr>
          <LinhaTotal rotulo="Total de descontos" valores={quadro.totalDescontos} total={quadro.totais.descontos} socios={socios} negativo />

          {/* 3 — Fontes por recebimento (OPME) */}
          {quadro.porRecebimento.map((b) => {
            const info = dados.recebidoPorFonte[b.fonte.id] ?? { valores: {}, referencia: "", data: null };
            const setInfo = (p: Partial<typeof info>) =>
              mudar((d) => void (d.recebidoPorFonte[b.fonte.id] = { ...info, ...p }));
            return (
              <Fragment key={b.fonte.id}>
                <Secao
                  n={3}
                  titulo={b.fonte.nome}
                  detalhe="paga por recebimento: a nota do mês só gera imposto; entra o que foi recebido no mês"
                  colunas={colunas}
                />
                <LinhaFixa rotulo={<span className="text-foreground/55">Nota emitida no mês (só gera imposto)</span>} valores={b.emitido} total={b.totais.emitido} socios={socios} apagado />
                <LinhaFixa rotulo="(−) Imposto sobre a nota emitida" valores={b.imposto} total={b.totais.imposto} socios={socios} />
                <tr className="border-b border-border/60">
                  <td className="sticky left-0 bg-surface px-4 py-1">
                    <div className="text-foreground/80">(+) Recebido da {b.fonte.nome} no mês</div>
                    <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-foreground/55">
                      referente a
                      <input
                        value={info.referencia}
                        placeholder="ex.: 06/2026"
                        onChange={(e) => setInfo({ referencia: e.target.value })}
                        className="h-7 w-24 rounded border border-border bg-surface px-1.5 text-xs"
                      />
                      em
                      <input
                        type="date"
                        value={info.data ?? ""}
                        onChange={(e) => setInfo({ data: e.target.value || null })}
                        className="h-7 rounded border border-border bg-surface px-1 text-xs"
                      />
                    </div>
                  </td>
                  {socios.map((s) => (
                    <td key={s.id} className="px-1 py-0.5 align-top">
                      <CampoValor
                        valor={info.valores[s.id] ?? 0}
                        onChange={(v) => setInfo({ valores: { ...info.valores, [s.id]: v ?? 0 } })}
                      />
                    </td>
                  ))}
                  <td className={cn(celNum, "align-top")}>{fmt(b.totais.recebido)}</td>
                </tr>
                <LinhaTotal rotulo={`Resultado ${b.fonte.nome}`} valores={b.resultado} total={b.totais.resultado} socios={socios} />
              </Fragment>
            );
          })}

          {/* 4 — Resultado */}
          <Secao n={quadro.porRecebimento.length ? 4 : 3} titulo="Resultado do sócio" colunas={colunas} />
          <LinhaTotal rotulo="Líquido do sócio" valores={quadro.liquido} total={quadro.totais.liquido} socios={socios} />
          <tr className="border-b border-border/60">
            <td className="sticky left-0 bg-surface px-4 py-1 text-foreground/80" title="Soma das fontes marcadas “recebe na PF”">
              (−) Já recebido direto na conta PF
            </td>
            {socios.map((s) => {
              const manual = dados.recebidoManual[s.id];
              const temManual = manual !== null && manual !== undefined;
              return (
                <td key={s.id} className="px-1 py-0.5">
                  <CampoValor
                    valor={quadro.recebido[s.id]}
                    destaque={temManual}
                    title={temManual ? `Digitado. Calculado: ${fmt(quadro.recebidoCalculado[s.id])} — apague para voltar ao calculado` : undefined}
                    onChange={(v) => mudar((d) => void (d.recebidoManual[s.id] = v))}
                  />
                </td>
              );
            })}
            <td className={celNum}>{fmt(quadro.totais.recebido)}</td>
          </tr>
          <tr className="bg-slate-800 font-semibold text-white">
            <td className="sticky left-0 bg-slate-800 px-4 py-3 text-[15px]">
              A repassar pela empresa
            </td>
            {socios.map((s) => (
              <td key={s.id} className={cn(celNum, "py-3 text-[15px]", quadro.diferenca[s.id] < 0 && "text-red-300")}>
                {fmt(quadro.diferenca[s.id])}
              </td>
            ))}
            <td className={cn(celNum, "py-3 text-[15px]")}>{fmt(quadro.totais.diferenca)}</td>
          </tr>
        </tbody>
      </table>
      <p className="border-t border-border px-5 py-2.5 text-xs text-foreground/45">
        Campos em amarelo foram digitados por cima do cálculo — apague o valor para voltar ao calculado. Os campos aceitam
        somas como na planilha (ex.: 8600+18378,95).
      </p>
    </Card>
  );
}

export function Secao({ n, titulo, detalhe, colunas }: { n: number; titulo: string; detalhe?: string; colunas: number }) {
  return (
    <tr>
      <td colSpan={colunas} className="border-y border-border bg-slate-50 px-4 pb-1.5 pt-4">
        <span className="mr-2 inline-flex h-5 w-5 items-center justify-center rounded-full bg-slate-800 text-[11px] font-bold text-white">
          {n}
        </span>
        <span className="text-xs font-bold uppercase tracking-wider text-slate-700">{titulo}</span>
        {detalhe && <span className="ml-2 text-xs text-foreground/45">{detalhe}</span>}
      </td>
    </tr>
  );
}

export function Etiqueta({ children }: { children: ReactNode }) {
  return (
    <span className="ml-2 rounded-full bg-sky-100 px-1.5 py-0.5 text-[10px] font-medium uppercase tracking-wide text-sky-800">
      {children}
    </span>
  );
}

export function LinhaFixa({
  rotulo,
  valores,
  total,
  socios,
  apagado,
}: {
  rotulo: ReactNode;
  valores: Record<string, number>;
  total: number;
  socios: Socio[];
  apagado?: boolean;
}) {
  return (
    <tr className={cn("border-b border-border/60", apagado && "text-foreground/50")}>
      <td className="sticky left-0 bg-surface px-4 py-1.5 text-foreground/80">{rotulo}</td>
      {socios.map((s) => (
        <td key={s.id} className={cn(celNum, !(valores[s.id] ?? 0) && "text-foreground/30")}>
          {fmt(valores[s.id] ?? 0)}
        </td>
      ))}
      <td className={cn(celNum, "text-foreground/70")}>{fmt(total)}</td>
    </tr>
  );
}

export function LinhaTotal({
  rotulo,
  valores,
  total,
  socios,
  negativo,
}: {
  rotulo: string;
  valores: Record<string, number>;
  total: number;
  socios: Socio[];
  negativo?: boolean;
}) {
  return (
    <tr className="border-b-2 border-slate-300 font-semibold">
      <td className="sticky left-0 bg-surface px-4 py-2">{rotulo}</td>
      {socios.map((s) => (
        <td key={s.id} className={cn(celNum, "py-2", (valores[s.id] ?? 0) < 0 && !negativo && "text-danger")}>
          {fmt(valores[s.id] ?? 0)}
        </td>
      ))}
      <td className={cn(celNum, "py-2")}>{fmt(total)}</td>
    </tr>
  );
}
