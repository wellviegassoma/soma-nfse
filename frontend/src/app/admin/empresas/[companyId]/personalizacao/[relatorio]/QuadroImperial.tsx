"use client";

import { Card } from "@/components/ui/Card";
import { cn } from "@/lib/cn";
import { arred } from "@/lib/personalizacao/separacao";
import type { DadosImperial, QuadroImperial as Quadro } from "@/lib/personalizacao/imperial";
import { CampoValor, fmt } from "./CampoValor";
import type { Mudar } from "./PainelSeparacao";
import { LinhaFixa, LinhaTotal, Secao, celNum } from "./QuadroAdelfos";

// Quadro do mês da Imperial: 1 faturamento, 2 impostos devidos (por
// tributo), 3 retenção na fonte (o que os tomadores já descontaram) e o que
// sobra para pagar em guia, 4 despesas, 5 resultado.

export function QuadroImperial({ dados, quadro, mudar }: { dados: DadosImperial; quadro: Quadro; mudar: Mudar<DadosImperial> }) {
  const socios = dados.socios;
  const colunas = socios.length + 2;

  return (
    <Card className="overflow-x-auto p-0 print:hidden">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border px-5 py-3">
        <h3 className="text-sm font-semibold text-foreground">Quadro do mês</h3>
        <span className="text-xs text-foreground/50">As alíquotas ficam ao lado de cada tributo (só na tela, não saem no PDF).</span>
      </div>

      <table className="w-full min-w-[760px] border-collapse text-sm">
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
          <Secao n={1} titulo="Faturamento do mês" detalhe="notas emitidas, por fonte" colunas={colunas} />
          {quadro.porFonte.map((l) => (
            <LinhaFixa key={l.fonte.id} rotulo={l.fonte.nome} valores={l.valores} total={l.total} socios={socios} />
          ))}
          <LinhaTotal rotulo="Total faturado" valores={quadro.faturamento} total={quadro.totais.faturamento} socios={socios} />

          <Secao n={2} titulo="Impostos devidos" detalhe="sobre o faturamento de cada sócio" colunas={colunas} />
          {quadro.tributos.map((t) => (
            <tr key={t.tributo.id} className="border-b border-border/60">
              <td className="sticky left-0 bg-surface px-4 py-1">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-foreground/80">{t.tributo.nome}</span>
                  <span className="flex items-center gap-0.5 text-xs text-foreground/45" title="Alíquota (não sai no PDF)">
                    <CampoValor
                      valor={arred((dados.aliquotas[t.tributo.id] ?? 0) * 10000) / 100}
                      onChange={(v) => mudar((d) => void (d.aliquotas[t.tributo.id] = (v ?? 0) / 100))}
                      className="h-6 w-14 min-w-0 border-border bg-surface text-xs"
                    />
                    %
                  </span>
                </div>
              </td>
              {socios.map((s) => (
                <td key={s.id} className={cn(celNum, !t.devido[s.id] && "text-foreground/30")}>
                  {fmt(t.devido[s.id])}
                </td>
              ))}
              <td className={cn(celNum, "text-foreground/70")}>{fmt(t.totais.devido)}</td>
            </tr>
          ))}
          <LinhaTotal rotulo="Total de impostos" valores={quadro.impostos} total={quadro.totais.impostos} socios={socios} negativo />

          <Secao n={3} titulo="Retenção na fonte" detalhe="já descontado pelos tomadores nas notas; o restante vai para guia" colunas={colunas} />
          {quadro.tributos.map((t) => (
            <tr key={t.tributo.id} className="border-b border-border/60">
              <td className="sticky left-0 bg-surface px-4 py-1 text-foreground/80">{t.tributo.nomeRetencao}</td>
              {socios.map((s) => {
                const manual = dados.retidoManual[t.tributo.id]?.[s.id];
                const temManual = manual !== null && manual !== undefined;
                return (
                  <td key={s.id} className="px-1 py-0.5">
                    <CampoValor
                      valor={t.retido[s.id]}
                      destaque={temManual}
                      title={temManual ? `Digitado. Nas notas: ${fmt(t.retidoCalculado[s.id])} — apague para voltar ao das notas` : undefined}
                      onChange={(v) =>
                        mudar((d) => {
                          d.retidoManual[t.tributo.id] = { ...(d.retidoManual[t.tributo.id] ?? {}), [s.id]: v };
                        })
                      }
                    />
                  </td>
                );
              })}
              <td className={celNum}>{fmt(t.totais.retido)}</td>
            </tr>
          ))}
          <LinhaTotal rotulo="Total retido na fonte" valores={quadro.retido} total={quadro.totais.retido} socios={socios} negativo />
          <tr className="border-b-2 border-slate-300 bg-amber-50/70 font-semibold">
            <td className="sticky left-0 bg-amber-50 px-4 py-2" title="Impostos devidos − retido na fonte">
              Impostos a pagar em guia
              <div className="text-[11px] font-normal text-foreground/50">
                {quadro.tributos
                  .filter((t) => Math.abs(t.totais.aPagar) > 0.004)
                  .map((t) => `${t.tributo.nome} ${fmt(t.totais.aPagar)}`)
                  .join(" · ") || "nada a pagar"}
              </div>
            </td>
            {socios.map((s) => (
              <td key={s.id} className={cn(celNum, "py-2")}>
                {fmt(quadro.aPagar[s.id])}
              </td>
            ))}
            <td className={cn(celNum, "py-2")}>{fmt(quadro.totais.aPagar)}</td>
          </tr>

          <Secao n={4} titulo="Despesas" detalhe="preencher todo mês" colunas={colunas} />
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
          <LinhaTotal rotulo="Total de despesas" valores={quadro.totalDespesas} total={quadro.totais.despesas} socios={socios} negativo />

          <Secao n={5} titulo="Resultado do sócio" colunas={colunas} />
          <LinhaFixa
            rotulo={<span title="Faturamento − retido na fonte">Deve cair na conta da empresa</span>}
            valores={quadro.esperadoNaConta}
            total={quadro.totais.esperadoNaConta}
            socios={socios}
          />
          <tr className="bg-slate-800 font-semibold text-white">
            <td className="sticky left-0 bg-slate-800 px-4 py-3 text-[15px]">Líquido a receber</td>
            {socios.map((s) => (
              <td key={s.id} className={cn(celNum, "py-3 text-[15px]", quadro.liquido[s.id] < 0 && "text-red-300")}>
                {fmt(quadro.liquido[s.id])}
              </td>
            ))}
            <td className={cn(celNum, "py-3 text-[15px]")}>{fmt(quadro.totais.liquido)}</td>
          </tr>
        </tbody>
      </table>
      <p className="border-t border-border px-5 py-2.5 text-xs text-foreground/45">
        Retenções vêm das notas (PIS/COFINS/CSLL pela retenção de 4,65%, IRRF 1,5% e ISS quando o tomador reteve). Campos em
        amarelo foram digitados — apague para voltar ao das notas. Aceita somas como na planilha (ex.: 8600+18378,95).
      </p>
    </Card>
  );
}
