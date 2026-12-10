import type { DadosImperial, QuadroImperial } from "@/lib/personalizacao/imperial";
import type { Socio } from "@/lib/personalizacao/separacao";
import { fmt } from "./CampoValor";
import { AZUL, Capa, Conta, CSS_IMPRESSAO, DOURADO, Kpi, Linha, Secao, Titulo, brl, dataBr, temValor } from "./PdfComum";

// PDF da Imperial (414) para os sócios: números do mês, resumo por sócio,
// quadro da retenção (devido × retido na fonte × a pagar em guia) e
// extrato por sócio com as notas e o que cada tomador reteve. Sem alíquotas.

export function ImpressaoImperial({
  empresa,
  competencia,
  dados,
  quadro,
}: {
  empresa: string;
  competencia: string;
  dados: DadosImperial;
  quadro: QuadroImperial;
}) {
  const socios = dados.socios;
  const despesas = quadro.despesas.filter((d) => temValor(d.linha.valores));
  const nomeFonte = (id: string) => dados.fontes.find((f) => f.id === id)?.nome ?? id;
  const recebimentos = quadro.porFonte
    .map((l) => ({ l, r: dados.recebimentos[l.fonte.id] }))
    .filter(({ r }) => r && (r.valor !== null || r.data || r.obs));
  const colunas = socios.length + 2;

  return (
    <div id="impressao-personalizacao" className="hidden bg-white font-sans text-[10.5px] leading-snug text-slate-800 print:block">
      <style>{CSS_IMPRESSAO}</style>
      <Capa titulo="Relatório mensal por sócio" empresa={empresa} competencia={competencia} />

      <div className="evitar-quebra mb-5 grid grid-cols-4 gap-2.5">
        <Kpi rotulo="Faturamento do mês" valor={quadro.totais.faturamento} nota="notas emitidas pela empresa" />
        <Kpi
          rotulo="Impostos"
          valor={quadro.totais.impostos}
          nota={`${brl(quadro.totais.retido)} retidos na fonte · ${brl(quadro.totais.aPagar)} em guia`}
        />
        <Kpi rotulo="Despesas" valor={quadro.totais.despesas} nota={despesas.map((d) => d.linha.nome).join(", ") || "—"} />
        <Kpi rotulo="Líquido a receber" valor={quadro.totais.liquido} nota="soma dos sócios" destaque />
      </div>

      <Titulo>Resumo por sócio</Titulo>
      <table className="w-full border-collapse">
        <Cabecalho socios={socios} />
        <tbody>
          <Secao n={1} titulo="Faturamento do mês" colunas={colunas} />
          {quadro.porFonte.map((l) => (
            <Linha key={l.fonte.id} rotulo={l.fonte.nome} v={l.valores} total={l.total} socios={socios} />
          ))}
          <Linha rotulo="Total faturado" v={quadro.faturamento} total={quadro.totais.faturamento} socios={socios} tipo="subtotal" />

          <Secao n={2} titulo="Impostos" colunas={colunas} />
          {quadro.tributos.map((t) => (
            <Linha key={t.tributo.id} rotulo={t.tributo.nome} v={t.devido} total={t.totais.devido} socios={socios} />
          ))}
          <Linha rotulo="Total de impostos" v={quadro.impostos} total={quadro.totais.impostos} socios={socios} tipo="subtotal" />
          <Linha rotulo="já retido na fonte pelos tomadores" v={quadro.retido} total={quadro.totais.retido} socios={socios} tipo="info" />
          <Linha rotulo="a pagar em guia" v={quadro.aPagar} total={quadro.totais.aPagar} socios={socios} tipo="info" />

          {despesas.length > 0 && (
            <>
              <Secao n={3} titulo="Despesas" colunas={colunas} />
              {despesas.map((d) => (
                <Linha key={d.linha.id} rotulo={d.linha.nome} v={d.linha.valores} total={d.total} socios={socios} />
              ))}
              <Linha rotulo="Total de despesas" v={quadro.totalDespesas} total={quadro.totais.despesas} socios={socios} tipo="subtotal" />
            </>
          )}

          <Secao n={despesas.length > 0 ? 4 : 3} titulo="Resultado" colunas={colunas} />
          <Linha rotulo="Líquido a receber" v={quadro.liquido} total={quadro.totais.liquido} socios={socios} tipo="final" />
        </tbody>
      </table>

      {/* retenção */}
      <div className="evitar-quebra mt-5">
        <Titulo>Retenção na fonte</Titulo>
        <p className="mb-2 text-[9.5px] text-slate-600">
          Parte dos impostos já foi descontada pelos tomadores ao pagar as notas (retenção na fonte). O restante a empresa paga
          em guia.
        </p>
        <table className="w-full border-collapse">
          <thead>
            <tr style={{ background: AZUL }} className="text-white">
              <th className="px-2.5 py-2 text-left text-[9.5px] font-semibold uppercase tracking-wide">Tributo</th>
              <th className="px-2.5 py-2 text-right text-[9.5px] font-semibold uppercase tracking-wide">Devido</th>
              <th className="px-2.5 py-2 text-right text-[9.5px] font-semibold uppercase tracking-wide">Retido na fonte</th>
              <th className="px-2.5 py-2 text-right text-[9.5px] font-semibold uppercase tracking-wide" style={{ color: DOURADO }}>
                A pagar em guia
              </th>
            </tr>
          </thead>
          <tbody>
            {quadro.tributos.map((t) => (
              <tr key={t.tributo.id} className="border-b border-slate-100">
                <td className="py-1 pl-6 pr-2.5">
                  {t.tributo.nome}
                  {t.tributo.id === "irpj" && <span className="text-slate-400"> (retido como IRRF)</span>}
                </td>
                <td className="px-2.5 py-1 text-right tabular-nums">{fmt(t.totais.devido)}</td>
                <td className="px-2.5 py-1 text-right tabular-nums">{fmt(t.totais.retido)}</td>
                <td className="px-2.5 py-1 text-right font-semibold tabular-nums">{fmt(t.totais.aPagar)}</td>
              </tr>
            ))}
            <tr className="border-y border-slate-300 font-semibold" style={{ background: "#F1F5F9" }}>
              <td className="px-2.5 py-1.5">Total</td>
              <td className="px-2.5 py-1.5 text-right tabular-nums">{fmt(quadro.totais.impostos)}</td>
              <td className="px-2.5 py-1.5 text-right tabular-nums">{fmt(quadro.totais.retido)}</td>
              <td className="px-2.5 py-1.5 text-right tabular-nums">{fmt(quadro.totais.aPagar)}</td>
            </tr>
          </tbody>
        </table>
      </div>

      <div className="evitar-quebra mt-4 rounded-lg border border-slate-200 bg-slate-50 px-4 py-3 text-[9.5px] text-slate-600">
        <div className="mb-1 font-semibold text-slate-700">Como ler este relatório</div>
        <ul className="list-disc space-y-0.5 pl-4">
          <li>
            <b>Faturamento</b> são as notas fiscais emitidas pela empresa no mês, separadas pelo médico que prestou o serviço.
          </li>
          <li>
            <b>Impostos</b> são calculados sobre o faturamento de cada sócio. Uma parte já vem descontada pelo tomador no
            pagamento da nota (<b>retenção na fonte</b>); o restante é pago em guia pela empresa.
          </li>
          <li>
            Por isso o valor que cai na conta da empresa é o faturamento menos as retenções — e não o valor cheio da nota.
          </li>
          <li>
            <b>Líquido a receber</b> = faturamento − impostos − despesas.
          </li>
        </ul>
      </div>

      {recebimentos.length > 0 && (
        <div className="evitar-quebra mt-5">
          <Titulo>Pagamentos recebidos na conta da empresa</Titulo>
          <table className="w-full border-collapse">
            <thead>
              <tr className="border-b-2 border-slate-300 text-[9.5px] uppercase tracking-wide text-slate-500">
                <th className="px-2.5 py-1.5 text-left font-semibold">Fonte</th>
                <th className="px-2.5 py-1.5 text-right font-semibold">Esperado (líquido de retenção)</th>
                <th className="px-2.5 py-1.5 text-right font-semibold">Recebido</th>
                <th className="px-2.5 py-1.5 text-left font-semibold">Data</th>
                <th className="px-2.5 py-1.5 text-left font-semibold">Observação</th>
              </tr>
            </thead>
            <tbody>
              {recebimentos.map(({ l, r }) => (
                <tr key={l.fonte.id} className="border-b border-slate-200">
                  <td className="px-2.5 py-1.5">{l.fonte.nome}</td>
                  <td className="px-2.5 py-1.5 text-right tabular-nums">{fmt(l.total - (quadro.retidoPorFonte[l.fonte.id] ?? 0))}</td>
                  <td className="px-2.5 py-1.5 text-right tabular-nums">{r!.valor === null ? "—" : fmt(r!.valor)}</td>
                  <td className="px-2.5 py-1.5">{dataBr(r!.data)}</td>
                  <td className="px-2.5 py-1.5">{r!.obs}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {dados.observacoes.trim() && (
        <div className="evitar-quebra mt-5">
          <Titulo>Observações</Titulo>
          <p className="whitespace-pre-wrap text-[10.5px]">{dados.observacoes}</p>
        </div>
      )}

      <div className="nova-folha" />
      <Titulo>Extrato por sócio</Titulo>
      <div className="flex flex-col gap-4">
        {socios.map((s) => (
          <Extrato key={s.id} socio={s} dados={dados} quadro={quadro} despesas={despesas} nomeFonte={nomeFonte} />
        ))}
      </div>
    </div>
  );
}

function Cabecalho({ socios }: { socios: Socio[] }) {
  return (
    <thead>
      <tr style={{ background: AZUL }} className="text-white">
        <th className="px-2.5 py-2 text-left text-[9.5px] font-semibold uppercase tracking-wide"> </th>
        {socios.map((s) => (
          <th key={s.id} className="px-2.5 py-2 text-right text-[9.5px] font-semibold uppercase tracking-wide">
            {s.nome}
          </th>
        ))}
        <th className="px-2.5 py-2 text-right text-[9.5px] font-semibold uppercase tracking-wide" style={{ color: DOURADO }}>
          Total
        </th>
      </tr>
    </thead>
  );
}

function Extrato({
  socio,
  dados,
  quadro,
  despesas,
  nomeFonte,
}: {
  socio: Socio;
  dados: DadosImperial;
  quadro: QuadroImperial;
  despesas: QuadroImperial["despesas"];
  nomeFonte: (id: string) => string;
}) {
  const id = socio.id;
  const notas = dados.notas
    .filter((n) => Math.abs(Number(n.alocacao[id]) || 0) > 0.004)
    .map((n) => {
      const v = Number(n.alocacao[id]);
      const parte = n.valor ? v / n.valor : 0;
      const r = n.retido;
      const retido = r ? (r.iss + r.pis + r.cofins + r.csll + r.irrf) * parte : 0;
      return { n, v, retido };
    });

  return (
    <div className="evitar-quebra overflow-hidden rounded-lg border border-slate-200">
      <div className="flex items-center justify-between px-4 py-2 text-white" style={{ background: AZUL }}>
        <div className="text-[12.5px] font-bold">{socio.nome}</div>
        <div className="text-right">
          <div className="text-[8.5px] uppercase tracking-wider text-white/70">Líquido a receber</div>
          <div className="text-[14px] font-bold" style={{ color: DOURADO }}>
            {brl(quadro.liquido[id])}
          </div>
        </div>
      </div>

      <div className="grid grid-cols-[1fr_1.35fr]">
        <div className="border-r border-slate-200 px-4 py-3">
          <Conta rotulo="Faturamento" />
          {quadro.porFonte
            .filter((l) => Math.abs(l.valores[id] ?? 0) > 0.004)
            .map((l) => (
              <Conta key={l.fonte.id} rotulo={l.fonte.nome} valor={l.valores[id]} recuo />
            ))}
          <Conta rotulo="Total faturado" valor={quadro.faturamento[id]} forte />
          <Conta rotulo="(−) Impostos retidos na fonte" valor={-quadro.retido[id]} />
          <Conta rotulo="(−) Impostos a pagar em guia" valor={-quadro.aPagar[id]} />
          {despesas
            .filter((d) => Math.abs(Number(d.linha.valores[id]) || 0) > 0.004)
            .map((d) => (
              <Conta key={d.linha.id} rotulo={`(−) ${d.linha.nome}`} valor={-(Number(d.linha.valores[id]) || 0)} />
            ))}
          <Conta rotulo="Líquido a receber" valor={quadro.liquido[id]} final />
        </div>

        <div className="px-3 py-3">
          <div className="mb-1 text-[9px] font-semibold uppercase tracking-wider text-slate-500">Notas do mês ({notas.length})</div>
          {notas.length === 0 ? (
            <p className="text-slate-400">Nenhuma nota no mês.</p>
          ) : (
            <table className="w-full border-collapse text-[9.5px]">
              <thead>
                <tr className="text-[8.5px] uppercase tracking-wide text-slate-400">
                  <th className="pb-1 text-left font-medium">Nº</th>
                  <th className="pb-1 text-left font-medium">Tomador</th>
                  <th className="pb-1 text-right font-medium">Valor</th>
                  <th className="pb-1 text-right font-medium">Retido</th>
                </tr>
              </thead>
              <tbody>
                {notas.map(({ n, v, retido }, i) => (
                  <tr key={i} className="border-t border-slate-100">
                    <td className="py-1 pr-2 tabular-nums text-slate-500">
                      {n.numero || "—"}
                      <div className="text-[8.5px]">{dataBr(n.data)}</div>
                    </td>
                    <td className="py-1 pr-2">
                      <div className="max-w-[190px] truncate">{n.tomador}</div>
                      <div className="text-[8.5px] text-slate-400">{nomeFonte(n.fonte)}</div>
                    </td>
                    <td className="py-1 text-right tabular-nums">{fmt(v)}</td>
                    <td className="py-1 pl-2 text-right tabular-nums text-slate-500">{fmt(retido)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      </div>
    </div>
  );
}
