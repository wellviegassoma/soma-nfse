import "server-only";
import ExcelJS from "exceljs";
import JSZip from "jszip";
import { ROTULO_CLASSE, type ClasseItem } from "./classificar";
import type { NotaCompra } from "./dados";

// Exportações das compras NF-e: relatório em Excel e ZIP de XMLs (o Alterdata
// importa o XML da NF-e de entrada direto, um arquivo por nota).

const CONF = { PENDENTE: "A conferir", CONFERIDA: "Conferida", NAO_RECONHECIDA: "Não reconhecida" } as const;
const COR_LINHA: Partial<Record<ClasseItem, string>> = { IMOBILIZADO: "FFEDE9FE", VERIFICAR: "FFFEF3C7" };
const MOEDA = "R$ #,##0.00";

const dataBr = (iso: string | null) => (iso ? `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}` : "");
const situacao = (s: NotaCompra["situacao"]) =>
  s === "AUTORIZADA" ? "Autorizada" : s === "CANCELADA" ? "Cancelada" : "Denegada";

function cabecalho(ws: ExcelJS.Worksheet) {
  const head = ws.getRow(1);
  head.eachCell((cell) => {
    cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF7C3AED" } };
    cell.font = { bold: true, color: { argb: "FFFFFFFF" } };
    cell.alignment = { vertical: "middle", horizontal: "center", wrapText: true };
  });
  head.height = 26;
}

export function nomePasta(n: NotaCompra): string {
  const nome = `${n.empresa?.codigo_cliente ?? ""} ${n.empresa?.legal_name ?? n.company_id}`.trim();
  return nome.replace(/[\\/:*?"<>|]+/g, " ").replace(/\s+/g, " ").slice(0, 80);
}

/** Aba de itens (uma linha por item; nota sem XML completo vira uma linha só). */
export function abaItensCompras(
  workbook: ExcelJS.Workbook,
  notas: NotaCompra[],
  opcoes: { nome: string; comEmpresa: boolean; soClasse?: ClasseItem },
) {
  const ws = workbook.addWorksheet(opcoes.nome, { views: [{ state: "frozen", ySplit: 1 }] });
  ws.columns = [
    ...(opcoes.comEmpresa
      ? [
          { header: "Código", key: "codigo", width: 8 },
          { header: "Empresa", key: "empresa", width: 34 },
        ]
      : []),
    { header: "Data emissão", key: "data", width: 12 },
    { header: "Número", key: "numero", width: 10 },
    { header: "Fornecedor", key: "fornecedor", width: 34 },
    { header: "CNPJ fornecedor", key: "cnpj", width: 18 },
    { header: "UF", key: "uf", width: 5 },
    { header: "Situação", key: "situacao", width: 12 },
    { header: "Etiqueta da nota", key: "classe_nota", width: 20 },
    { header: "Item", key: "item", width: 40 },
    { header: "NCM", key: "ncm", width: 11 },
    { header: "CFOP", key: "cfop", width: 7 },
    { header: "Qtd", key: "qtd", width: 9 },
    { header: "Valor unitário", key: "unit", width: 14, style: { numFmt: MOEDA } },
    { header: "Valor item", key: "valor_item", width: 14, style: { numFmt: MOEDA } },
    { header: "Etiqueta do item", key: "classe_item", width: 20 },
    { header: "Motivo da etiqueta", key: "motivo", width: 36 },
    { header: "Total da nota", key: "total", width: 14, style: { numFmt: MOEDA } },
    { header: "Conferência", key: "conferencia", width: 16 },
    { header: "Chave de acesso", key: "chave", width: 48 },
  ];
  cabecalho(ws);

  for (const n of notas) {
    const base = {
      codigo: n.empresa?.codigo_cliente ?? "",
      empresa: n.empresa?.legal_name ?? "",
      data: dataBr(n.data_emissao),
      numero: n.numero,
      fornecedor: n.emitente_nome,
      cnpj: n.emitente_cnpj,
      uf: n.emitente_uf,
      situacao: situacao(n.situacao),
      classe_nota: ROTULO_CLASSE[n.classe],
      total: Number(n.valor_total ?? 0),
      conferencia: CONF[n.conferencia],
      chave: n.chave,
    };
    const itens = n.itens.length ? n.itens : [null];
    for (const i of itens) {
      const efetiva = i ? (i.classe_manual ?? i.classe_auto) : null;
      if (opcoes.soClasse && efetiva !== opcoes.soClasse) continue;
      const row = ws.addRow({
        ...base,
        item: i?.descricao ?? "(aguardando XML completo)",
        ncm: i?.ncm,
        cfop: i?.cfop,
        qtd: i ? Number(i.quantidade ?? 0) : null,
        unit: i ? Number(i.valor_unitario ?? 0) : null,
        valor_item: i ? Number(i.valor_total ?? 0) : null,
        classe_item: efetiva ? ROTULO_CLASSE[efetiva] : "",
        motivo: i ? (i.classe_manual ? "Etiqueta trocada pela equipe" : (i.motivo_classe ?? "")) : "",
      });
      const cor = efetiva ? COR_LINHA[efetiva] : undefined;
      if (cor) row.eachCell((c) => (c.fill = { type: "pattern", pattern: "solid", fgColor: { argb: cor } }));
    }
  }
  if (ws.rowCount > 1) ws.autoFilter = { from: { row: 1, column: 1 }, to: { row: ws.rowCount, column: ws.columnCount } };
  return ws;
}

/** Relatório completo das compras: resumo por empresa, imobilizado e todos os itens. */
export async function gerarRelatorioCompras(notas: NotaCompra[], titulo: string): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  wb.creator = "SOMA Gestão";
  wb.created = new Date();
  wb.title = titulo;

  const resumo = wb.addWorksheet("Resumo por empresa", { views: [{ state: "frozen", ySplit: 1 }] });
  resumo.columns = [
    { header: "Código", key: "codigo", width: 8 },
    { header: "Empresa", key: "empresa", width: 40 },
    { header: "Compras", key: "qtd", width: 10 },
    { header: "Total comprado", key: "total", width: 16, style: { numFmt: MOEDA } },
    { header: "Imobilizado (itens)", key: "imob", width: 18, style: { numFmt: MOEDA } },
    { header: "Verificar (itens)", key: "verificar", width: 16, style: { numFmt: MOEDA } },
    { header: "Consumo (itens)", key: "consumo", width: 16, style: { numFmt: MOEDA } },
    { header: "Outros (itens)", key: "outros", width: 14, style: { numFmt: MOEDA } },
    { header: "Sem XML (notas)", key: "semxml", width: 14, style: { numFmt: MOEDA } },
    { header: "Canceladas", key: "canceladas", width: 11 },
  ];
  cabecalho(resumo);

  type Linha = { codigo: string; empresa: string; qtd: number; total: number; imob: number; verificar: number; consumo: number; outros: number; semxml: number; canceladas: number };
  const porEmpresa = new Map<string, Linha>();
  for (const n of notas) {
    const l =
      porEmpresa.get(n.company_id) ??
      { codigo: n.empresa?.codigo_cliente ?? "", empresa: n.empresa?.legal_name ?? "", qtd: 0, total: 0, imob: 0, verificar: 0, consumo: 0, outros: 0, semxml: 0, canceladas: 0 };
    porEmpresa.set(n.company_id, l);
    if (n.situacao !== "AUTORIZADA") {
      l.canceladas++;
      continue;
    }
    l.qtd++;
    l.total += Number(n.valor_total ?? 0);
    if (!n.completa) l.semxml += Number(n.valor_total ?? 0);
    for (const i of n.itens) {
      const v = Number(i.valor_total ?? 0);
      const c = i.classe_manual ?? i.classe_auto;
      if (c === "IMOBILIZADO") l.imob += v;
      else if (c === "VERIFICAR") l.verificar += v;
      else if (c === "CONSUMO") l.consumo += v;
      else l.outros += v;
    }
  }
  const linhas = [...porEmpresa.values()].sort(
    (a, b) => (Number(a.codigo) || 1e9) - (Number(b.codigo) || 1e9) || a.empresa.localeCompare(b.empresa),
  );
  for (const l of linhas) {
    const row = resumo.addRow(l);
    if (l.imob > 0) row.getCell("imob").fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFEDE9FE" } };
  }
  const tot = resumo.addRow({
    empresa: "TOTAL",
    qtd: linhas.reduce((s, l) => s + l.qtd, 0),
    total: linhas.reduce((s, l) => s + l.total, 0),
    imob: linhas.reduce((s, l) => s + l.imob, 0),
    verificar: linhas.reduce((s, l) => s + l.verificar, 0),
    consumo: linhas.reduce((s, l) => s + l.consumo, 0),
    outros: linhas.reduce((s, l) => s + l.outros, 0),
    semxml: linhas.reduce((s, l) => s + l.semxml, 0),
    canceladas: linhas.reduce((s, l) => s + l.canceladas, 0),
  });
  tot.font = { bold: true };

  abaItensCompras(wb, notas, { nome: "Imobilizado", comEmpresa: true, soClasse: "IMOBILIZADO" });
  abaItensCompras(wb, notas, { nome: "Verificar", comEmpresa: true, soClasse: "VERIFICAR" });
  abaItensCompras(wb, notas, { nome: "Todos os itens", comEmpresa: true });

  return Buffer.from(await wb.xlsx.writeBuffer());
}

/** ZIP com o XML de cada NF-e completa e autorizada, numa pasta por empresa. */
export async function gerarZipXmlCompras(notas: NotaCompra[], xmls: Map<string, string>) {
  const zip = new JSZip();
  let arquivos = 0;
  for (const n of notas) {
    const xml = xmls.get(n.id);
    if (!xml || n.situacao !== "AUTORIZADA") continue;
    zip.file(`${nomePasta(n)}/${n.chave}-procNFe.xml`, xml);
    arquivos++;
  }
  return { arquivos, buffer: await zip.generateAsync({ type: "nodebuffer", compression: "DEFLATE" }) };
}
