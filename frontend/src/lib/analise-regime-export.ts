import "server-only";
import ExcelJS from "exceljs";
import { SOMA_LOGO_PNG_BASE64, SOMA_LOGO_PROPORCAO } from "@/lib/soma-logo-base64";
import { COR } from "@/lib/analista-export";
import {
  competenciasDoPeriodo,
  opcoesPeriodo,
  simularEntrada,
  type EntradaSimulador,
} from "@/lib/analise-regime";
import type { DadosAnalise } from "@/lib/analise-regime-dados";

const argb = (hex: string) => `FF${hex.replace("#", "")}`;
const MOEDA = '"R$" #,##0.00';
const PCT = "0.00%";
const MESES = ["jan", "fev", "mar", "abr", "mai", "jun", "jul", "ago", "set", "out", "nov", "dez"];
const mesCurto = (c: string) => `${MESES[Number(c.slice(5, 7)) - 1]}/${c.slice(0, 4)}`;
const ORIGEM = { NOTA: "Notas", MANUAL: "Manual", SEM_DADO: "Sem dado" } as const;

function cabecalho(wb: ExcelJS.Workbook, ws: ExcelJS.Worksheet, ultimaColuna: number, titulo: string, subtitulo: string) {
  const logo = wb.addImage({ base64: SOMA_LOGO_PNG_BASE64, extension: "png" });
  const altura = 62;
  ws.addImage(logo, { tl: { col: 0.15, row: 0.15 }, ext: { width: altura * SOMA_LOGO_PROPORCAO, height: altura } });
  ws.getRow(1).height = 26;
  ws.getRow(2).height = 20;
  ws.getRow(3).height = 18;
  for (const r of [1, 2, 3]) ws.mergeCells(r, 3, r, ultimaColuna);
  const t = ws.getCell(1, 3);
  t.value = titulo;
  t.font = { bold: true, size: 15, color: { argb: argb(COR.marinho) } };
  const s = ws.getCell(2, 3);
  s.value = subtitulo;
  s.font = { size: 11, bold: true, color: { argb: argb(COR.dourado) } };
  const g = ws.getCell(3, 3);
  g.value = `Gerado em ${new Date().toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo" })} pelo SOMA Gestão`;
  g.font = { size: 9, italic: true, color: { argb: argb(COR.suave) } };
  for (let c = 1; c <= ultimaColuna; c++) ws.getCell(4, c).border = { bottom: { style: "medium", color: { argb: argb(COR.dourado) } } };
  ws.getRow(4).height = 6;
}

function linhaTitulo(row: ExcelJS.Row, ultimaColuna: number) {
  for (let c = 1; c <= ultimaColuna; c++) {
    const cell = row.getCell(c);
    cell.font = { bold: true, color: { argb: "FFFFFFFF" } };
    cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: argb(COR.marinho) } };
    cell.alignment = { vertical: "middle", horizontal: c === 1 ? "left" : "center", wrapText: true };
  }
  row.height = 30;
}

const centavos = (v: number) => Math.round(v * 100) / 100;

export async function gerarExcelAnaliseRegime(dados: DadosAnalise, entrada: EntradaSimulador): Promise<Buffer> {
  const { empresa, ultimo } = dados;
  // Planilha de faturamento começa no primeiro mês com dado.
  const primeiro = dados.meses.findIndex((m) => m.origem !== "SEM_DADO");
  const meses = primeiro > 0 ? dados.meses.slice(primeiro) : dados.meses;
  const nome = `${empresa.codigo ? `${empresa.codigo} · ` : ""}${empresa.nome}`;
  const r = simularEntrada(dados.meses, empresa, ultimo, entrada);
  const periodoRotulo = opcoesPeriodo(ultimo).find((o) => o.valor === entrada.periodo)?.rotulo ?? entrada.periodo;
  const comps = competenciasDoPeriodo(entrada.periodo, ultimo);

  const wb = new ExcelJS.Workbook();
  wb.creator = "SOMA Gestão";

  // ---------------- Simulação
  const ws = wb.addWorksheet("Simulação", { views: [{ showGridLines: false }] });
  const nCen = r.cenarios.length;
  ws.columns = [{ width: 30 }, ...r.cenarios.map(() => ({ width: 26 }))];
  cabecalho(wb, ws, 1 + nCen, `Simulação de regime — ${nome}`, `${periodoRotulo} · ${mesCurto(comps[0])} a ${mesCurto(comps.at(-1)!)}`);

  let row = 6;
  const par = (rotulo: string, valor: string) => {
    ws.getCell(row, 1).value = rotulo;
    ws.getCell(row, 1).font = { color: { argb: argb(COR.suave) } };
    ws.getCell(row, 2).value = valor;
    row++;
  };
  par("Faturamento do período", r.receita.toLocaleString("pt-BR", { style: "currency", currency: "BRL" }));
  par("Crescimento aplicado", `${entrada.crescimentoPct.toLocaleString("pt-BR")}%`);
  par("Pró-labore mensal", entrada.proLaboreMensal != null ? entrada.proLaboreMensal.toLocaleString("pt-BR", { style: "currency", currency: "BRL" }) : "da folha informada");
  par("Salários mensais", entrada.salariosMensal != null ? entrada.salariosMensal.toLocaleString("pt-BR", { style: "currency", currency: "BRL" }) : "da folha informada");
  par("Encargos sobre salários (Presumido)", `${entrada.encargosSalariosPct.toLocaleString("pt-BR")}%`);
  par("Sujeito ao Fator R", entrada.sujeitoFatorR ? "Sim" : "Não");
  if (r.fatorRMedio != null) par("Fator R médio", `${(r.fatorRMedio * 100).toFixed(1).replace(".", ",")}%`);
  row++;

  const cab = ws.getRow(row);
  cab.values = ["", ...r.cenarios.map((c) => `${c.titulo}${c.chave === r.atual ? " (atual)" : ""}${c.chave === r.melhor ? " ★" : ""}`)];
  linhaTitulo(cab, 1 + nCen);
  row++;
  const impostos: [string, keyof (typeof r.cenarios)[number]["impostos"]][] = [
    ["IRPJ", "irpj"],
    ["CSLL", "csll"],
    ["PIS", "pis"],
    ["COFINS", "cofins"],
    ["ISS", "iss"],
    ["INSS patronal / CPP", "inss"],
  ];
  for (const [rot, k] of impostos) {
    const l = ws.getRow(row++);
    l.values = [rot, ...r.cenarios.map((c) => centavos(c.impostos[k]))];
    for (let c = 2; c <= 1 + nCen; c++) l.getCell(c).numFmt = MOEDA;
  }
  const tot = ws.getRow(row++);
  tot.values = ["Total de impostos", ...r.cenarios.map((c) => centavos(c.total))];
  const ali = ws.getRow(row++);
  ali.values = ["Alíquota efetiva", ...r.cenarios.map((c) => c.aliquotaEfetiva)];
  for (let c = 2; c <= 1 + nCen; c++) {
    tot.getCell(c).numFmt = MOEDA;
    ali.getCell(c).numFmt = PCT;
  }
  for (const l of [tot, ali]) {
    l.font = { bold: true };
    for (let c = 1; c <= 1 + nCen; c++) l.getCell(c).fill = { type: "pattern", pattern: "solid", fgColor: { argb: argb(COR.fundo) } };
  }
  row++;
  const melhor = r.cenarios.find((c) => c.chave === r.melhor);
  const atual = r.cenarios.find((c) => c.chave === r.atual);
  if (melhor) {
    ws.mergeCells(row, 1, row, 1 + nCen);
    const c = ws.getCell(row, 1);
    c.value =
      `Mais barato: ${melhor.titulo}.` +
      (atual && atual.chave !== melhor.chave
        ? ` Economia de ${(atual.total - melhor.total).toLocaleString("pt-BR", { style: "currency", currency: "BRL" })} no período em relação ao regime atual.`
        : "");
    c.font = { bold: true, color: { argb: argb(COR.ok) } };
    row += 2;
  }
  for (const cen of r.cenarios) {
    for (const o of cen.observacoes) {
      ws.mergeCells(row, 1, row, 1 + nCen);
      ws.getCell(row, 1).value = `${cen.titulo}: ${o}`;
      ws.getCell(row, 1).font = { size: 9, color: { argb: argb(COR.suave) } };
      row++;
    }
  }
  for (const a of r.avisos) {
    ws.mergeCells(row, 1, row, 1 + nCen);
    ws.getCell(row, 1).value = `Atenção: ${a}`;
    ws.getCell(row, 1).font = { size: 9, color: { argb: argb(COR.pendente) } };
    row++;
  }
  ws.mergeCells(row, 1, row, 1 + nCen);
  ws.getCell(row, 1).value = "Estimativa para comparação (mesmas fórmulas do fechamento). Não inclui Lucro Real nem substitui a apuração oficial.";
  ws.getCell(row, 1).font = { size: 9, italic: true, color: { argb: argb(COR.suave) } };

  // ---------------- Mês a mês da simulação
  const wm = wb.addWorksheet("Simulação mês a mês", { views: [{ showGridLines: false, state: "frozen", ySplit: 6 }] });
  wm.columns = [{ width: 14 }, { width: 18 }, ...r.cenarios.flatMap(() => [{ width: 22 }])];
  cabecalho(wb, wm, 2 + nCen, `Simulação mês a mês — ${nome}`, periodoRotulo);
  const cm = wm.getRow(6);
  cm.values = ["Mês", "Faturamento", ...r.cenarios.map((c) => c.titulo)];
  linhaTitulo(cm, 2 + nCen);
  r.cenarios[0].meses.forEach((m, i) => {
    const l = wm.getRow(7 + i);
    l.values = [mesCurto(m.competencia), centavos(m.receita), ...r.cenarios.map((c) => centavos(c.meses[i].total))];
    for (let c = 2; c <= 2 + nCen; c++) l.getCell(c).numFmt = MOEDA;
    const simples = r.cenarios.findIndex((c) => c.chave === "SIMPLES");
    const det = r.cenarios[simples]?.meses[i].detalhe;
    if (det) l.getCell(3 + simples).note = det;
  });
  const fim = 6 + r.cenarios[0].meses.length;
  const lt = wm.getRow(fim + 1);
  lt.values = ["Total"];
  for (let c = 2; c <= 2 + nCen; c++) {
    const col = wm.getColumn(c).letter;
    lt.getCell(c).value = { formula: `SUM(${col}7:${col}${fim})` };
    lt.getCell(c).numFmt = MOEDA;
  }
  lt.font = { bold: true };

  // ---------------- Faturamento mensal (dados para conta)
  const wf = wb.addWorksheet("Faturamento mensal", { views: [{ showGridLines: false, state: "frozen", ySplit: 6 }] });
  const colunas = ["Competência", "Origem", "Notas", "Faturamento", "ISS retido", "Com equiparação", "Salários", "Pró-labore", "FGTS"];
  wf.columns = colunas.map((_, i) => ({ width: i === 0 ? 14 : i === 1 ? 12 : 16 }));
  cabecalho(wb, wf, colunas.length, `Faturamento mês a mês — ${nome}`, `${mesCurto(meses[0].competencia)} a ${mesCurto(ultimo)}`);
  const cf = wf.getRow(6);
  cf.values = colunas;
  linhaTitulo(cf, colunas.length);
  meses.forEach((m, i) => {
    const l = wf.getRow(7 + i);
    l.values = [
      mesCurto(m.competencia),
      ORIGEM[m.origem],
      m.notas,
      m.origem === "SEM_DADO" ? null : centavos(m.faturamento),
      m.issRetido ? centavos(m.issRetido) : null,
      m.hospitalar ? centavos(m.hospitalar) : null,
      m.salarios,
      m.proLabore,
      m.fgts,
    ];
    for (let c = 4; c <= 9; c++) l.getCell(c).numFmt = MOEDA;
    if (m.origem === "SEM_DADO") l.font = { color: { argb: argb(COR.na) } };
  });
  wf.autoFilter = { from: { row: 6, column: 1 }, to: { row: 6, column: colunas.length } };

  // Totais por ano, com fórmula sobre a própria aba.
  let tr = 7 + meses.length + 1;
  const anos = [...new Set(meses.map((m) => m.competencia.slice(0, 4)))];
  wf.getCell(tr, 1).value = "Totais por ano";
  wf.getCell(tr, 1).font = { bold: true, color: { argb: argb(COR.marinho) } };
  tr++;
  for (const ano of anos) {
    const idx = meses.map((m, i) => (m.competencia.startsWith(ano) ? 7 + i : -1)).filter((i) => i > 0);
    wf.getCell(tr, 1).value = ano;
    wf.getCell(tr, 4).value = { formula: `SUM(D${idx[0]}:D${idx.at(-1)})` };
    wf.getCell(tr, 4).numFmt = MOEDA;
    wf.getCell(tr, 4).font = { bold: true };
    tr++;
  }

  const buf = await wb.xlsx.writeBuffer();
  return Buffer.from(buf);
}

export function nomeArquivoAnaliseRegime(dados: DadosAnalise): string {
  const base = `${dados.empresa.codigo ?? ""} ${dados.empresa.nome}`
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[^A-Za-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");
  return `analise-regime-${base}-${dados.ultimo}.xlsx`;
}
