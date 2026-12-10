import "server-only";
/* eslint-disable jsx-a11y/alt-text -- <Image> do react-pdf não tem alt (não é <img>) */

// PDF da aba Análise da empresa — ÚLTIMOS 12 MESES (decidido com o
// Wellington em 10/12/2026: nada de 36 meses). Faturamento e folha mês a mês
// e o comparativo de regimes do simulador (lib/analise-regime.ts), com os
// mesmos parâmetros da tela. Usado pelo Assistente no WhatsApp; a tela tem o
// Excel (analise-regime-export.ts).
import { Document, Font, Image, Page, StyleSheet, Text, View, renderToBuffer } from "@react-pdf/renderer";
import { SOMA_LOGO_PNG_BASE64, SOMA_LOGO_PROPORCAO } from "@/lib/soma-logo-base64";
import { COR } from "@/lib/analista-export";
import { competenciasAteh, simularEntrada, type EntradaSimulador, type MesAnalise, type ResultadoSimulacao } from "@/lib/analise-regime";
import type { DadosAnalise } from "@/lib/analise-regime-dados";
import { TAX_REGIME_LABELS, type TaxRegime } from "@/lib/types";

Font.registerHyphenationCallback((palavra) => [palavra]);

const MESES_PDF = 12;

const brl = (v: number) => v.toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
const pct = (v: number) => `${(v * 100).toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}%`;
const mesAno = (c: string) => `${c.slice(5, 7)}/${c.slice(0, 4)}`;
const ORIGEM: Record<MesAnalise["origem"], string> = { NOTA: "Notas", MANUAL: "Manual", SEM_DADO: "Sem dado" };

function folhaDoMes(m: MesAnalise): number | null {
  if (m.salarios == null && m.proLabore == null && m.fgts == null) return null;
  return (m.salarios ?? 0) + (m.proLabore ?? 0) + (m.fgts ?? 0);
}

const st = StyleSheet.create({
  pagina: { paddingTop: 28, paddingBottom: 36, paddingHorizontal: 30, fontFamily: "Helvetica", fontSize: 8.5, color: COR.texto },
  topo: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingBottom: 10, borderBottomWidth: 2, borderBottomColor: COR.dourado },
  titulo: { fontFamily: "Helvetica-Bold", fontSize: 15, color: COR.marinho },
  sub: { fontSize: 10, color: COR.dourado, fontFamily: "Helvetica-Bold", marginTop: 2 },
  meta: { fontSize: 7.5, color: COR.suave, marginTop: 2 },
  cartoes: { flexDirection: "row", gap: 8, marginTop: 12 },
  cartao: { flex: 1, borderWidth: 1, borderColor: COR.linha, borderRadius: 6, padding: 8, backgroundColor: COR.fundo },
  cartaoTit: { fontSize: 6.5, color: COR.suave, textTransform: "uppercase", letterSpacing: 0.4 },
  cartaoVal: { fontFamily: "Helvetica-Bold", fontSize: 12, color: COR.marinho, marginTop: 3 },
  cartaoDet: { fontSize: 6.5, color: COR.suave, marginTop: 2 },
  secao: { fontFamily: "Helvetica-Bold", fontSize: 10.5, color: COR.marinho, marginTop: 16, marginBottom: 6 },
  cab: { flexDirection: "row", backgroundColor: COR.marinho, color: "#FFFFFF", fontFamily: "Helvetica-Bold", fontSize: 7.5 },
  linha: { flexDirection: "row", borderBottomWidth: 0.5, borderBottomColor: COR.linha },
  linhaTotal: { flexDirection: "row", backgroundColor: COR.fundo, fontFamily: "Helvetica-Bold" },
  cel: { paddingVertical: 4, paddingHorizontal: 4 },
  dir: { textAlign: "right" },
  selo: { fontSize: 6.5, fontFamily: "Helvetica-Bold", borderRadius: 6, paddingVertical: 1.5, paddingHorizontal: 5, marginLeft: 4 },
  destaque: { marginTop: 8, padding: 8, borderRadius: 6, backgroundColor: COR.okFundo, color: COR.ok, fontFamily: "Helvetica-Bold", fontSize: 9 },
  nota: { fontSize: 7.5, color: COR.suave, marginTop: 2 },
  rodape: { position: "absolute", bottom: 14, left: 30, right: 30, flexDirection: "row", justifyContent: "space-between", fontSize: 6.5, color: COR.suave, borderTopWidth: 0.5, borderTopColor: COR.linha, paddingTop: 4 },
});

const COLS_MES = [
  { t: "Competência", w: 70, dir: false },
  { t: "Faturamento", w: 95, dir: true },
  { t: "Origem", w: 60, dir: false },
  { t: "Notas", w: 45, dir: true },
  { t: "ISS retido", w: 90, dir: true },
  { t: "Folha (sal. + pró-lab. + FGTS)", w: 175, dir: true },
];

// 535 pt úteis no A4 em pé; valores de até R$ 999.999,99 cabem em 7,5 pt.
const COLS_REGIME = [
  { t: "Regime", w: 93, dir: false },
  { t: "IRPJ", w: 56, dir: true },
  { t: "CSLL", w: 56, dir: true },
  { t: "PIS", w: 52, dir: true },
  { t: "COFINS", w: 56, dir: true },
  { t: "ISS", w: 54, dir: true },
  { t: "INSS/CPP", w: 56, dir: true },
  { t: "Total", w: 64, dir: true },
  { t: "Efetiva", w: 48, dir: true },
];

function Analise({ dados, entrada, sim, meses }: { dados: DadosAnalise; entrada: EntradaSimulador; sim: ResultadoSimulacao; meses: MesAnalise[] }) {
  const e = dados.empresa;
  const regime = e.taxRegime ? (TAX_REGIME_LABELS[e.taxRegime as TaxRegime] ?? e.taxRegime) : "Regime não informado";
  const fat = meses.reduce((t, m) => t + m.faturamento, 0);
  const comFolha = meses.map(folhaDoMes).filter((v): v is number => v != null);
  const folha = comFolha.reduce((t, v) => t + v, 0);
  const semDado = meses.filter((m) => m.origem === "SEM_DADO").length;
  const atual = sim.cenarios.find((c) => c.chave === sim.atual) ?? null;
  const melhor = sim.cenarios.find((c) => c.chave === sim.melhor) ?? null;
  const economia = atual && melhor && melhor.chave !== atual.chave ? atual.total - melhor.total : 0;
  const geradoEm = new Date().toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo", dateStyle: "short", timeStyle: "short" });

  return (
    <Document title={`Análise — ${e.nome}`} author="SOMA Contabilidade Integrada">
      <Page size="A4" style={st.pagina}>
        <View style={st.topo}>
          <View>
            <Text style={st.titulo}>Análise da empresa</Text>
            <Text style={st.sub}>
              {e.codigo ? `${e.codigo} · ` : ""}
              {e.nome}
            </Text>
            <Text style={st.meta}>
              {regime}
              {e.sujeitoFatorR ? " · sujeita ao Fator R" : ""}
              {e.equiparacaoHospitalar ? " · equiparação hospitalar" : ""} · Últimos 12 meses: {mesAno(meses[0].competencia)} a{" "}
              {mesAno(meses[meses.length - 1].competencia)}
            </Text>
          </View>
          <Image src={`data:image/png;base64,${SOMA_LOGO_PNG_BASE64}`} style={{ height: 40, width: 40 * SOMA_LOGO_PROPORCAO }} />
        </View>

        <View style={st.cartoes}>
          <View style={st.cartao}>
            <Text style={st.cartaoTit}>Faturamento 12 meses</Text>
            <Text style={st.cartaoVal}>{brl(fat)}</Text>
            <Text style={st.cartaoDet}>média {brl(fat / MESES_PDF)}/mês</Text>
          </View>
          <View style={st.cartao}>
            <Text style={st.cartaoTit}>Folha 12 meses</Text>
            <Text style={st.cartaoVal}>{comFolha.length ? brl(folha) : "—"}</Text>
            <Text style={st.cartaoDet}>{comFolha.length ? `${comFolha.length} de 12 meses informados` : "folha não informada"}</Text>
          </View>
          <View style={st.cartao}>
            <Text style={st.cartaoTit}>Fator R médio</Text>
            <Text style={st.cartaoVal}>{sim.fatorRMedio == null ? "—" : pct(sim.fatorRMedio)}</Text>
            <Text style={st.cartaoDet}>
              {sim.proLaboreParaFatorR != null && sim.proLaboreParaFatorR > 0
                ? `pró-labore p/ 28%: ${brl(sim.proLaboreParaFatorR)}/mês`
                : sim.fatorRMedio != null && sim.fatorRMedio >= 0.28
                  ? "acima dos 28% do Anexo III"
                  : "mínimo do Anexo III: 28%"}
            </Text>
          </View>
          <View style={st.cartao}>
            <Text style={st.cartaoTit}>Impostos no regime atual</Text>
            <Text style={st.cartaoVal}>{atual ? brl(atual.total) : "—"}</Text>
            <Text style={st.cartaoDet}>{atual ? `alíquota efetiva ${pct(atual.aliquotaEfetiva)}` : "regime atual fora do simulador"}</Text>
          </View>
        </View>

        <Text style={st.secao}>Faturamento e folha, mês a mês</Text>
        <View style={st.cab}>
          {COLS_MES.map((c) => (
            <Text key={c.t} style={[st.cel, { width: c.w }, c.dir ? st.dir : {}]}>
              {c.t}
            </Text>
          ))}
        </View>
        {meses.map((m) => {
          const f = folhaDoMes(m);
          return (
            <View key={m.competencia} style={st.linha} wrap={false}>
              <Text style={[st.cel, { width: COLS_MES[0].w }]}>{mesAno(m.competencia)}</Text>
              <Text style={[st.cel, st.dir, { width: COLS_MES[1].w }]}>{m.origem === "SEM_DADO" ? "—" : brl(m.faturamento)}</Text>
              <Text style={[st.cel, { width: COLS_MES[2].w, color: m.origem === "SEM_DADO" ? COR.pendente : COR.texto }]}>{ORIGEM[m.origem]}</Text>
              <Text style={[st.cel, st.dir, { width: COLS_MES[3].w }]}>{m.notas || "—"}</Text>
              <Text style={[st.cel, st.dir, { width: COLS_MES[4].w }]}>{m.issRetido ? brl(m.issRetido) : "—"}</Text>
              <Text style={[st.cel, st.dir, { width: COLS_MES[5].w }]}>{f == null ? "—" : brl(f)}</Text>
            </View>
          );
        })}
        <View style={st.linhaTotal}>
          <Text style={[st.cel, { width: COLS_MES[0].w }]}>Total</Text>
          <Text style={[st.cel, st.dir, { width: COLS_MES[1].w }]}>{brl(fat)}</Text>
          <Text style={[st.cel, { width: COLS_MES[2].w }]} />
          <Text style={[st.cel, st.dir, { width: COLS_MES[3].w }]}>{meses.reduce((t, m) => t + m.notas, 0)}</Text>
          <Text style={[st.cel, st.dir, { width: COLS_MES[4].w }]}>{brl(meses.reduce((t, m) => t + m.issRetido, 0))}</Text>
          <Text style={[st.cel, st.dir, { width: COLS_MES[5].w }]}>{comFolha.length ? brl(folha) : "—"}</Text>
        </View>
        {semDado ? <Text style={st.nota}>{semDado} mês(es) sem nota nem receita manual: entram como zero na simulação.</Text> : null}

        <View wrap={false}>
          <Text style={st.secao}>Comparativo de regimes (12 meses)</Text>
          <View style={st.cab}>
            {COLS_REGIME.map((c) => (
              <Text key={c.t} style={[st.cel, { width: c.w }, c.dir ? st.dir : {}]}>
                {c.t}
              </Text>
            ))}
          </View>
          {sim.cenarios.map((c) => (
            <View key={c.chave} style={[st.linha, { fontSize: 7.5 }]}>
              <View style={[st.cel, { width: COLS_REGIME[0].w, flexDirection: "row", flexWrap: "wrap", alignItems: "center" }]}>
                <Text style={{ fontFamily: "Helvetica-Bold" }}>{c.titulo}</Text>
                {c.chave === sim.atual ? <Text style={[st.selo, { backgroundColor: COR.naFundo, color: COR.marinho }]}>atual</Text> : null}
                {c.chave === sim.melhor ? <Text style={[st.selo, { backgroundColor: COR.okFundo, color: COR.ok }]}>menor</Text> : null}
              </View>
              <Text style={[st.cel, st.dir, { width: COLS_REGIME[1].w }]}>{brl(c.impostos.irpj)}</Text>
              <Text style={[st.cel, st.dir, { width: COLS_REGIME[2].w }]}>{brl(c.impostos.csll)}</Text>
              <Text style={[st.cel, st.dir, { width: COLS_REGIME[3].w }]}>{brl(c.impostos.pis)}</Text>
              <Text style={[st.cel, st.dir, { width: COLS_REGIME[4].w }]}>{brl(c.impostos.cofins)}</Text>
              <Text style={[st.cel, st.dir, { width: COLS_REGIME[5].w }]}>{brl(c.impostos.iss)}</Text>
              <Text style={[st.cel, st.dir, { width: COLS_REGIME[6].w }]}>{brl(c.impostos.inss)}</Text>
              <Text style={[st.cel, st.dir, { width: COLS_REGIME[7].w, fontFamily: "Helvetica-Bold" }]}>{brl(c.total)}</Text>
              <Text style={[st.cel, st.dir, { width: COLS_REGIME[8].w }]}>{pct(c.aliquotaEfetiva)}</Text>
            </View>
          ))}
          {economia > 0 && melhor ? (
            <Text style={st.destaque}>
              {melhor.titulo} sairia {brl(economia)} mais barato no período ({brl(economia / MESES_PDF)}/mês).
            </Text>
          ) : null}
        </View>

        {sim.cenarios.some((c) => c.observacoes.length) || sim.avisos.length ? (
          <View wrap={false}>
            <Text style={st.secao}>Observações</Text>
            {sim.cenarios.flatMap((c) => c.observacoes.map((o, i) => <Text key={`${c.chave}-${i}`} style={st.nota}>• {c.titulo}: {o}</Text>))}
            {sim.avisos.map((a, i) => (
              <Text key={`aviso-${i}`} style={st.nota}>
                • {a}
              </Text>
            ))}
          </View>
        ) : null}

        <View wrap={false}>
          <Text style={st.secao}>Parâmetros da simulação</Text>
          <Text style={st.nota}>
            Crescimento {entrada.crescimentoPct}% · Pró-labore {entrada.proLaboreMensal == null ? "o informado mês a mês" : `${brl(entrada.proLaboreMensal)}/mês`} ·
            Salários {entrada.salariosMensal == null ? "o informado mês a mês" : `${brl(entrada.salariosMensal)}/mês`} · Encargos sobre salários no Presumido{" "}
            {entrada.encargosSalariosPct.toLocaleString("pt-BR")}% · Fator R {entrada.sujeitoFatorR ? "sim" : "não"} · ISS {entrada.issAliquotaPct == null ? "—" : `${entrada.issAliquotaPct.toLocaleString("pt-BR")}%`} · Equiparação{" "}
            {entrada.equiparacaoPct}% da receita
          </Text>
          <Text style={st.nota}>Estimativa para apoiar a decisão; não substitui a apuração oficial.</Text>
        </View>

        <View style={st.rodape} fixed>
          <Text>SOMA Contabilidade Integrada · gerado em {geradoEm}</Text>
          <Text render={({ pageNumber, totalPages }) => `${pageNumber}/${totalPages}`} />
        </View>
      </Page>
    </Document>
  );
}

/** PDF da análise dos últimos 12 meses. `entrada.periodo` é forçado para "12m". */
export async function gerarPdfAnaliseRegime(dados: DadosAnalise, entrada: EntradaSimulador): Promise<Buffer> {
  const e12 = { ...entrada, periodo: "12m" };
  const sim = simularEntrada(dados.meses, dados.empresa, dados.ultimo, e12);
  const ultimos12 = new Set(competenciasAteh(dados.ultimo, MESES_PDF));
  const meses = dados.meses.filter((m) => ultimos12.has(m.competencia));
  return renderToBuffer(<Analise dados={dados} entrada={e12} sim={sim} meses={meses} />);
}

export function nomeArquivoAnalisePdf(dados: DadosAnalise): string {
  const nome = dados.empresa.nome.replace(/[\\/:*?"<>|]/g, "").trim();
  return `${dados.empresa.codigo ? `${dados.empresa.codigo} - ` : ""}${nome} - Análise 12 meses.pdf`;
}
