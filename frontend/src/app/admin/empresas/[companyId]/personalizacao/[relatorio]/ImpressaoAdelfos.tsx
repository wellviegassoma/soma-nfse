import { Fragment, type ReactNode } from "react";
import Image from "next/image";
import { arred, type DadosAdelfos, type Quadro, type Socio } from "@/lib/personalizacao/adelfos";
import { fmt } from "./CampoValor";

// Versão impressa (Imprimir / salvar PDF) — é o que vai para os sócios da
// Adelfos. Escondida na tela; na impressão só ela aparece. Não mostra a
// alíquota (a margem é interna). Página 1: resumo; depois, um extrato por
// sócio com as notas dele.

const AZUL = "#1E3A5F";
const DOURADO = "#C9A227";

const CSS = `
@page { size: A4; margin: 13mm 12mm 14mm 12mm;
  @bottom-left { content: "SOMA Contabilidade Integrada"; font: 7.5pt sans-serif; color: #94a3b8; }
  @bottom-right { content: counter(page) " / " counter(pages); font: 7.5pt sans-serif; color: #94a3b8; } }
@media print {
  html, body { background: #fff !important; }
  body * { visibility: hidden !important; }
  #impressao-personalizacao, #impressao-personalizacao * { visibility: visible !important; }
  #impressao-personalizacao { position: absolute; left: 0; top: 0; width: 100%; }
  #impressao-personalizacao * { -webkit-print-color-adjust: exact; print-color-adjust: exact; }
  #impressao-personalizacao tr, #impressao-personalizacao .evitar-quebra { break-inside: avoid; }
  #impressao-personalizacao .nova-folha { break-before: page; }
}
`;

const MESES = ["janeiro", "fevereiro", "março", "abril", "maio", "junho", "julho", "agosto", "setembro", "outubro", "novembro", "dezembro"];

function mesPorExtenso(c: string) {
  const [ano, mes] = c.split("-").map(Number);
  return `${MESES[mes - 1]} de ${ano}`;
}

const brl = (v: number) => `R$ ${fmt(v)}`;
const dataBr = (d: string | null) => (d ? d.slice(0, 10).split("-").reverse().join("/") : "");
const temValor = (r: Record<string, number>) => Object.values(r).some((v) => Math.abs(v) > 0.004);

export function ImpressaoAdelfos({
  empresa,
  competencia,
  dados,
  quadro,
}: {
  empresa: string;
  competencia: string;
  dados: DadosAdelfos;
  quadro: Quadro;
}) {
  const socios = dados.socios;
  const nomeFonte = (id: string) => dados.fontes.find((f) => f.id === id)?.nome ?? id;
  const despesas = quadro.despesas.filter((d) => temValor(d.linha.valores));
  const blocos = quadro.porRecebimento.filter((b) => temValor(b.emitido) || temValor(b.recebido));
  const recebimentos = quadro.porFonte
    .filter((l) => !l.fonte.recebidoDireto)
    .map((l) => ({ l, r: dados.recebimentos[l.fonte.id] }))
    .filter(({ r }) => r && (r.valor !== null || r.data || r.obs));
  const emitidoEm = new Date().toLocaleDateString("pt-BR", { timeZone: "America/Sao_Paulo" });
  const totalDespesas = arred(quadro.totais.descontos - quadro.totais.impostos);
  const impostosOpme = arred(blocos.reduce((a, b) => a + b.totais.imposto, 0));

  let secao = 0;
  const proxima = () => ++secao;

  return (
    <div id="impressao-personalizacao" className="hidden bg-white font-sans text-[10.5px] leading-snug text-slate-800 print:block">
      <style>{CSS}</style>

      {/* ---------------------------------------------------------------- capa */}
      <div className="mb-5 rounded-xl px-7 py-6 text-white" style={{ background: `linear-gradient(135deg, ${AZUL} 0%, #2A4F7C 100%)` }}>
        <div className="flex items-start justify-between gap-6">
          <div>
            <div className="text-[9.5px] font-semibold uppercase tracking-[0.22em]" style={{ color: DOURADO }}>
              Relatório mensal de repasse aos sócios
            </div>
            <div className="mt-2 text-[22px] font-bold leading-tight">{empresa}</div>
            <div className="mt-1 text-[12.5px] text-white/85">Competência: {mesPorExtenso(competencia)}</div>
            <div className="mt-3 text-[9.5px] text-white/60">Emitido em {emitidoEm} · SOMA Contabilidade Integrada</div>
          </div>
          <div className="rounded-lg bg-white p-1.5">
            <Image src="/soma-logo.png" alt="SOMA Contabilidade Integrada" width={96} height={96} className="h-16 w-16 object-contain" priority unoptimized />
          </div>
        </div>
      </div>

      {/* ---------------------------------------------------------------- números do mês */}
      <div className="evitar-quebra mb-5 grid grid-cols-4 gap-2.5">
        <Kpi rotulo="Faturamento do mês" valor={quadro.totais.faturamento} nota="notas emitidas pela empresa" />
        <Kpi rotulo="Impostos e despesas" valor={arred(quadro.totais.descontos + impostosOpme)} nota={`impostos ${brl(arred(quadro.totais.impostos + impostosOpme))} · despesas ${brl(totalDespesas)}`} />
        <Kpi rotulo="Líquido dos sócios" valor={quadro.totais.liquido} nota={`${brl(quadro.totais.recebido)} já recebidos na PF`} />
        <Kpi rotulo="A repassar pela empresa" valor={quadro.totais.diferenca} nota="soma dos quatro sócios" destaque />
      </div>

      {/* ---------------------------------------------------------------- quadro por sócio */}
      <Titulo>Resumo por sócio</Titulo>
      <table className="w-full border-collapse">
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
        <tbody>
          <Secao n={proxima()} titulo="Faturamento do mês" colunas={socios.length + 2} />
          {quadro.porFonte.map((l) => (
            <Linha key={l.fonte.id} rotulo={l.fonte.nome} v={l.valores} total={l.total} socios={socios} />
          ))}
          <Linha rotulo="Total faturado" v={quadro.faturamento} total={quadro.totais.faturamento} socios={socios} tipo="subtotal" />

          <Secao n={proxima()} titulo="Descontos" colunas={socios.length + 2} />
          <Linha rotulo="Impostos" v={quadro.impostos} total={quadro.totais.impostos} socios={socios} />
          {despesas.map((d) => (
            <Linha key={d.linha.id} rotulo={d.linha.nome} v={d.linha.valores} total={d.total} socios={socios} />
          ))}
          <Linha rotulo="Total de descontos" v={quadro.totalDescontos} total={quadro.totais.descontos} socios={socios} tipo="subtotal" />

          {blocos.map((b) => (
            <Fragment key={b.fonte.id}>
              <Secao n={proxima()} titulo={b.fonte.nome} colunas={socios.length + 2} />
              {temValor(b.emitido) && (
                <>
                  <Linha rotulo="Nota emitida no mês" v={b.emitido} total={b.totais.emitido} socios={socios} tipo="info" />
                  <Linha rotulo="(−) Imposto sobre a nota emitida" v={b.imposto} total={b.totais.imposto} socios={socios} />
                </>
              )}
              <Linha
                rotulo={`(+) Recebido no mês${b.referencia ? ` · ref. ${b.referencia}` : ""}`}
                v={b.recebido}
                total={b.totais.recebido}
                socios={socios}
              />
              <Linha rotulo={`Resultado ${b.fonte.nome}`} v={b.resultado} total={b.totais.resultado} socios={socios} tipo="subtotal" />
            </Fragment>
          ))}

          <Secao n={proxima()} titulo="Resultado" colunas={socios.length + 2} />
          <Linha rotulo="Líquido do sócio" v={quadro.liquido} total={quadro.totais.liquido} socios={socios} tipo="subtotal" />
          <Linha rotulo="(−) Já recebido direto na conta PF" v={quadro.recebido} total={quadro.totais.recebido} socios={socios} />
          <Linha rotulo="A repassar pela empresa" v={quadro.diferenca} total={quadro.totais.diferenca} socios={socios} tipo="final" />
        </tbody>
      </table>
      {quadro.notasPendentes > 0 && (
        <p className="mt-1.5 text-[9.5px] text-amber-700">
          Atenção: {quadro.notasPendentes} nota(s) ainda sem divisão entre os sócios ({brl(quadro.semDono)}).
        </p>
      )}

      <div className="evitar-quebra mt-4 rounded-lg border border-slate-200 bg-slate-50 px-4 py-3 text-[9.5px] text-slate-600">
        <div className="mb-1 font-semibold text-slate-700">Como ler este relatório</div>
        <ul className="list-disc space-y-0.5 pl-4">
          <li>
            <b>Faturamento</b> são as notas fiscais emitidas pela empresa no mês, separadas pelo médico que prestou o
            serviço.
          </li>
          <li>
            <b>Descontos</b> são os impostos da empresa sobre o faturamento de cada sócio e as despesas divididas entre
            vocês (contador, INSS do pró-labore e outras).
          </li>
          {blocos.length > 0 && (
            <li>
              <b>{blocos.map((b) => b.fonte.nome).join(", ")}</b> paga em outro mês: a nota emitida agora só gera o
              imposto; o que entra para o sócio é o valor efetivamente recebido no mês.
            </li>
          )}
          <li>
            <b>Já recebido na conta PF</b> é o que o médico recebeu direto do paciente ou da fonte; por isso sai do valor
            a repassar.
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
                <th className="px-2.5 py-1.5 text-right font-semibold">Faturado</th>
                <th className="px-2.5 py-1.5 text-right font-semibold">Recebido</th>
                <th className="px-2.5 py-1.5 text-left font-semibold">Data</th>
                <th className="px-2.5 py-1.5 text-left font-semibold">Observação</th>
              </tr>
            </thead>
            <tbody>
              {recebimentos.map(({ l, r }) => (
                <tr key={l.fonte.id} className="border-b border-slate-200">
                  <td className="px-2.5 py-1.5">{l.fonte.nome}</td>
                  <td className="px-2.5 py-1.5 text-right tabular-nums">{fmt(l.total)}</td>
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

      {/* ---------------------------------------------------------------- extrato por sócio */}
      <div className="nova-folha" />
      <Titulo>Extrato por sócio</Titulo>
      <div className="flex flex-col gap-4">
        {socios.map((s) => (
          <ExtratoSocio key={s.id} socio={s} dados={dados} quadro={quadro} nomeFonte={nomeFonte} despesas={despesas} blocos={blocos} />
        ))}
      </div>
    </div>
  );
}

function ExtratoSocio({
  socio,
  dados,
  quadro,
  nomeFonte,
  despesas,
  blocos,
}: {
  socio: Socio;
  dados: DadosAdelfos;
  quadro: Quadro;
  nomeFonte: (id: string) => string;
  despesas: Quadro["despesas"];
  blocos: Quadro["porRecebimento"];
}) {
  const id = socio.id;
  const notas = dados.notas
    .filter((n) => Math.abs(Number(n.alocacao[id]) || 0) > 0.004)
    .map((n) => ({ n, v: Number(n.alocacao[id]) }));
  const fontes = quadro.porFonte.filter((l) => Math.abs(l.valores[id] ?? 0) > 0.004);
  const meusBlocos = blocos.filter((b) => Math.abs(b.emitido[id]) > 0.004 || Math.abs(b.recebido[id]) > 0.004);

  return (
    <div className="evitar-quebra overflow-hidden rounded-lg border border-slate-200">
      <div className="flex items-center justify-between px-4 py-2 text-white" style={{ background: AZUL }}>
        <div className="text-[12.5px] font-bold">{socio.nome}</div>
        <div className="text-right">
          <div className="text-[8.5px] uppercase tracking-wider text-white/70">A repassar pela empresa</div>
          <div className="text-[14px] font-bold" style={{ color: DOURADO }}>
            {brl(quadro.diferenca[id])}
          </div>
        </div>
      </div>

      <div className="grid grid-cols-[1fr_1.35fr] gap-0">
        {/* conta corrente do sócio */}
        <div className="border-r border-slate-200 px-4 py-3">
          <Conta rotulo="Faturamento" />
          {fontes.map((l) => (
            <Conta key={l.fonte.id} rotulo={l.fonte.nome} valor={l.valores[id]} recuo />
          ))}
          <Conta rotulo="Total faturado" valor={quadro.faturamento[id]} forte />
          <Conta rotulo="(−) Impostos" valor={-quadro.impostos[id]} />
          {despesas
            .filter((d) => Math.abs(Number(d.linha.valores[id]) || 0) > 0.004)
            .map((d) => (
              <Conta key={d.linha.id} rotulo={`(−) ${d.linha.nome}`} valor={-(Number(d.linha.valores[id]) || 0)} />
            ))}
          {meusBlocos.map((b) => (
            <Fragment key={b.fonte.id}>
              {Math.abs(b.imposto[id]) > 0.004 && (
                <Conta rotulo={`(−) Imposto ${b.fonte.nome} (nota de ${brl(b.emitido[id])})`} valor={-b.imposto[id]} />
              )}
              {Math.abs(b.recebido[id]) > 0.004 && (
                <Conta
                  rotulo={`(+) Recebido ${b.fonte.nome}${b.referencia ? ` · ref. ${b.referencia}` : ""}`}
                  valor={b.recebido[id]}
                />
              )}
            </Fragment>
          ))}
          <Conta rotulo="Líquido" valor={quadro.liquido[id]} forte />
          <Conta rotulo="(−) Já recebido na conta PF" valor={-quadro.recebido[id]} />
          <Conta rotulo="A repassar pela empresa" valor={quadro.diferenca[id]} final />
        </div>

        {/* notas do sócio */}
        <div className="px-3 py-3">
          <div className="mb-1 text-[9px] font-semibold uppercase tracking-wider text-slate-500">
            Notas do mês ({notas.length})
          </div>
          {notas.length === 0 ? (
            <p className="text-slate-400">Nenhuma nota no mês.</p>
          ) : (
            <table className="w-full border-collapse text-[9.5px]">
              <tbody>
                {notas.map(({ n, v }, i) => (
                  <tr key={i} className="border-b border-slate-100">
                    <td className="py-1 pr-2 tabular-nums text-slate-500">{n.numero || "—"}</td>
                    <td className="py-1 pr-2 tabular-nums text-slate-500">{dataBr(n.data)}</td>
                    <td className="py-1 pr-2">
                      <div className="max-w-[210px] truncate">{n.tomador}</div>
                      <div className="text-[8.5px] text-slate-400">{nomeFonte(n.fonte)}</div>
                    </td>
                    <td className="py-1 text-right tabular-nums">
                      {fmt(v)}
                      {Math.abs(v - n.valor) > 0.009 && <div className="text-[8.5px] text-slate-400">de {fmt(n.valor)}</div>}
                    </td>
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

function Titulo({ children }: { children: ReactNode }) {
  return (
    <div className="mb-2 flex items-center gap-2">
      <span className="h-3.5 w-1 rounded-sm" style={{ background: DOURADO }} />
      <h2 className="text-[12px] font-bold uppercase tracking-wider" style={{ color: AZUL }}>
        {children}
      </h2>
    </div>
  );
}

function Kpi({ rotulo, valor, nota, destaque }: { rotulo: string; valor: number; nota: string; destaque?: boolean }) {
  return (
    <div
      className="rounded-lg border px-3 py-2.5"
      style={destaque ? { borderColor: DOURADO, background: "#FBF6E6" } : { borderColor: "#e2e8f0" }}
    >
      <div className="text-[8.5px] font-semibold uppercase tracking-wider text-slate-500">{rotulo}</div>
      <div className="mt-0.5 text-[14.5px] font-bold" style={{ color: AZUL }}>
        {brl(valor)}
      </div>
      <div className="mt-0.5 text-[8.5px] text-slate-500">{nota}</div>
    </div>
  );
}

function Secao({ n, titulo, colunas }: { n: number; titulo: string; colunas: number }) {
  return (
    <tr>
      <td colSpan={colunas} className="px-2.5 pb-1 pt-3">
        <span
          className="mr-1.5 inline-flex h-4 w-4 items-center justify-center rounded-full text-[8.5px] font-bold text-white"
          style={{ background: AZUL }}
        >
          {n}
        </span>
        <span className="text-[9.5px] font-bold uppercase tracking-wider" style={{ color: AZUL }}>
          {titulo}
        </span>
      </td>
    </tr>
  );
}

function Linha({
  rotulo,
  v,
  total,
  socios,
  tipo,
}: {
  rotulo: string;
  v: Record<string, number>;
  total: number;
  socios: Socio[];
  tipo?: "subtotal" | "final" | "info";
}) {
  const estilo =
    tipo === "final"
      ? { background: AZUL, color: "#fff" }
      : tipo === "subtotal"
        ? { background: "#F1F5F9" }
        : undefined;
  return (
    <tr
      style={estilo}
      className={
        tipo === "final"
          ? "text-[11.5px] font-bold"
          : tipo === "subtotal"
            ? "border-y border-slate-300 font-semibold"
            : tipo === "info"
              ? "border-b border-slate-100 italic text-slate-400"
              : "border-b border-slate-100"
      }
    >
      <td className={tipo === "final" || tipo === "subtotal" ? "px-2.5 py-1.5" : "py-1 pl-6 pr-2.5"}>{rotulo}</td>
      {socios.map((s) => (
        <td key={s.id} className="px-2.5 py-1 text-right tabular-nums">
          {Math.abs(v[s.id] ?? 0) > 0.004 ? fmt(v[s.id]) : <span className={tipo === "final" ? "" : "text-slate-300"}>–</span>}
        </td>
      ))}
      <td
        className="px-2.5 py-1 text-right font-semibold tabular-nums"
        style={tipo === "final" ? { color: DOURADO } : undefined}
      >
        {fmt(total)}
      </td>
    </tr>
  );
}

function Conta({
  rotulo,
  valor,
  forte,
  final,
  recuo,
}: {
  rotulo: string;
  valor?: number;
  forte?: boolean;
  final?: boolean;
  recuo?: boolean;
}) {
  if (valor === undefined)
    return <div className="mt-0.5 text-[9px] font-semibold uppercase tracking-wider text-slate-500">{rotulo}</div>;
  return (
    <div
      className={
        final
          ? "mt-1.5 flex justify-between rounded px-2 py-1.5 text-[11px] font-bold text-white"
          : forte
            ? "mt-0.5 flex justify-between border-t border-slate-300 py-1 font-semibold"
            : "flex justify-between py-[3px]"
      }
      style={final ? { background: AZUL } : undefined}
    >
      <span className={recuo ? "pl-3 text-slate-600" : ""}>{rotulo}</span>
      <span className="tabular-nums" style={final ? { color: DOURADO } : undefined}>
        {fmt(valor)}
      </span>
    </div>
  );
}
