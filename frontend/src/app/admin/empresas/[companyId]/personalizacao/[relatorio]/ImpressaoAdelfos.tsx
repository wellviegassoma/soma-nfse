import { arred, type DadosAdelfos, type Quadro } from "@/lib/personalizacao/adelfos";
import { formatarCompetencia } from "@/lib/personalizacao/registro";
import { fmt } from "./CampoValor";

// Versão impressa (Imprimir / salvar PDF). Fica escondida na tela; na
// impressão só ela aparece — o resto da página (menu, abas, formulários)
// some pelo CSS abaixo.
const CSS = `
@page { size: A4 landscape; margin: 12mm 12mm 12mm 12mm; }
@media print {
  html, body { background: #fff !important; }
  body * { visibility: hidden !important; }
  #impressao-personalizacao, #impressao-personalizacao * { visibility: visible !important; }
  #impressao-personalizacao { position: absolute; left: 0; top: 0; width: 100%; }
  #impressao-personalizacao * { -webkit-print-color-adjust: exact; print-color-adjust: exact; }
  #impressao-personalizacao tr, #impressao-personalizacao .evitar-quebra { break-inside: avoid; }
}
`;

const cel = "border border-slate-300 px-2 py-1 text-right tabular-nums";
const celTxt = "border border-slate-300 px-2 py-1 text-left";

function Linha({
  socios,
  rotulo,
  v,
  total,
  forte,
}: {
  socios: { id: string }[];
  rotulo: string;
  v: Record<string, number>;
  total?: number;
  forte?: boolean;
}) {
  return (
    <tr className={forte ? "bg-slate-100 font-semibold" : ""}>
      <td className={celTxt}>{rotulo}</td>
      {socios.map((s) => (
        <td key={s.id} className={cel}>
          {fmt(v[s.id] ?? 0)}
        </td>
      ))}
      <td className={cel}>{total === undefined ? "" : fmt(total)}</td>
    </tr>
  );
}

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
  const recebimentos = quadro.porFonte
    .filter((l) => !l.fonte.recebidoDireto)
    .map((l) => ({ l, r: dados.recebimentos[l.fonte.id] }))
    .filter(({ r }) => r && (r.valor !== null || r.data || r.obs));

  return (
    <div id="impressao-personalizacao" className="hidden text-[11px] text-slate-800 print:block">
      <style>{CSS}</style>

      <div className="mb-3 flex items-end justify-between border-b-2 pb-2" style={{ borderColor: "#C9A227" }}>
        <div>
          <div className="text-lg font-bold">{empresa}</div>
          <div className="text-sm text-slate-600">Separação por sócio · Referente {formatarCompetencia(competencia)}</div>
        </div>
        <div className="text-right text-xs font-semibold" style={{ color: "#C9A227" }}>
          SOMA Contabilidade Integrada
        </div>
      </div>

      <table className="w-full border-collapse">
        <thead>
          <tr className="bg-slate-800 text-white">
            <th className="border border-slate-800 px-2 py-1 text-left">Sócios</th>
            {socios.map((s) => (
              <th key={s.id} className="border border-slate-800 px-2 py-1 text-right">
                {s.nome}
              </th>
            ))}
            <th className="border border-slate-800 px-2 py-1 text-right">Total</th>
          </tr>
        </thead>
        <tbody>
          {quadro.porFonte.map((l) => (
            <Linha socios={socios} key={l.fonte.id} rotulo={l.fonte.nome} v={l.valores} total={l.total} />
          ))}
          <Linha socios={socios} rotulo="Faturamento" v={quadro.faturamento} total={quadro.totais.faturamento} forte />
          <Linha socios={socios} rotulo={`Impostos (${fmt(dados.aliquota * 100)}%)`} v={quadro.impostos} total={quadro.totais.impostos} />
          {quadro.despesas.map((d) => (
            <Linha socios={socios} key={d.linha.id} rotulo={d.linha.nome} v={d.linha.valores} total={d.total} />
          ))}
          <Linha socios={socios} rotulo="Total descontos" v={quadro.totalDescontos} total={quadro.totais.descontos} />
          <Linha socios={socios} rotulo="Líquido" v={quadro.liquido} total={quadro.totais.liquido} forte />
          <Linha socios={socios} rotulo="Valor já recebido" v={quadro.recebido} total={quadro.totais.recebido} />
          <Linha socios={socios} rotulo="Diferença a repassar" v={quadro.diferenca} total={quadro.totais.diferenca} forte />
        </tbody>
      </table>
      {quadro.notasPendentes > 0 && (
        <p className="mt-1 text-[10px] text-amber-700">
          Atenção: {quadro.notasPendentes} nota(s) ainda sem divisão entre os sócios (R$ {fmt(quadro.semDono)}).
        </p>
      )}

      {recebimentos.length > 0 && (
        <div className="evitar-quebra mt-4">
          <div className="mb-1 font-semibold">Pagamentos recebidos na conta da empresa</div>
          <table className="w-full border-collapse">
            <thead>
              <tr className="bg-slate-100">
                <th className={celTxt}>Fonte</th>
                <th className={cel}>Faturado</th>
                <th className={cel}>Recebido</th>
                <th className={celTxt}>Data</th>
                <th className={celTxt}>Obs.</th>
              </tr>
            </thead>
            <tbody>
              {recebimentos.map(({ l, r }) => (
                <tr key={l.fonte.id}>
                  <td className={celTxt}>{l.fonte.nome}</td>
                  <td className={cel}>{fmt(l.total)}</td>
                  <td className={cel}>{r!.valor === null ? "—" : fmt(r!.valor)}</td>
                  <td className={celTxt}>{r!.data ? r!.data.split("-").reverse().join("/") : ""}</td>
                  <td className={celTxt}>{r!.obs}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {dados.observacoes.trim() && (
        <div className="evitar-quebra mt-4">
          <div className="mb-1 font-semibold">Observações</div>
          <p className="whitespace-pre-wrap">{dados.observacoes}</p>
        </div>
      )}

      <div className="mt-5" style={{ breakBefore: "page" }}>
        <div className="mb-1 font-semibold">Notas do mês por sócio</div>
        {socios.map((s) => {
          const linhas = dados.notas
            .filter((n) => (Number(n.alocacao[s.id]) || 0) !== 0)
            .map((n) => ({ n, v: Number(n.alocacao[s.id]) }));
          if (linhas.length === 0) return null;
          const total = arred(linhas.reduce((a, x) => a + x.v, 0));
          return (
            <table key={s.id} className="evitar-quebra mb-3 w-full border-collapse">
              <thead>
                <tr className="bg-slate-100">
                  <th className={celTxt} colSpan={4}>
                    {s.nome}
                  </th>
                  <th className={cel}>{fmt(total)}</th>
                </tr>
              </thead>
              <tbody>
                {linhas.map(({ n, v }, i) => (
                  <tr key={i}>
                    <td className={celTxt} style={{ width: "8%" }}>
                      {n.numero || "—"}
                    </td>
                    <td className={celTxt} style={{ width: "10%" }}>
                      {n.data ? n.data.split("-").reverse().join("/") : ""}
                    </td>
                    <td className={celTxt}>{n.tomador}</td>
                    <td className={celTxt} style={{ width: "18%" }}>
                      {nomeFonte(n.fonte)}
                    </td>
                    <td className={cel} style={{ width: "12%" }}>
                      {fmt(v)}
                      {Math.abs(v - n.valor) > 0.009 ? ` de ${fmt(n.valor)}` : ""}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          );
        })}
      </div>
    </div>
  );
}
