import ExcelJS from "exceljs";
import { NextResponse } from "next/server";
import { requireAtendimentoAccess } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { buscarTudoHistorico, lerFiltros, nomeEmpresa } from "@/lib/atendimento/historico";

const ROTULO_STATUS = { FILA: "Na fila", ABERTO: "Em atendimento", FECHADO: "Fechado" } as const;

// Planilha do Histórico com os mesmos filtros da tela (sem paginação).
// Datas saem como data de verdade, no horário de São Paulo, pra ordenar e
// filtrar no Excel; duração em minutos, pra dar pra somar e tirar média.
export async function GET(request: Request) {
  await requireAtendimentoAccess();
  const filtros = lerFiltros(Object.fromEntries(new URL(request.url).searchParams));
  const linhas = await buscarTudoHistorico(await createClient(), filtros);

  // Excel não guarda fuso: desloca 3 h pra a célula mostrar o horário de Brasília.
  const brasilia = (iso: string | null) => (iso ? new Date(new Date(iso).getTime() - 3 * 60 * 60 * 1000) : null);
  const agora = Date.now();

  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet("Chamados");
  ws.columns = [
    { header: "Protocolo", key: "protocolo", width: 14 },
    { header: "Contato", key: "contato", width: 30 },
    { header: "Telefone / grupo", key: "telefone", width: 22 },
    { header: "Empresa", key: "empresa", width: 34 },
    { header: "Conexão", key: "conexao", width: 18 },
    { header: "Departamento", key: "departamento", width: 22 },
    { header: "Atendente", key: "atendente", width: 22 },
    { header: "Status", key: "status", width: 15 },
    { header: "Aberto em", key: "aberto", width: 18, style: { numFmt: "dd/mm/yyyy hh:mm" } },
    { header: "Fechado em", key: "fechado", width: 18, style: { numFmt: "dd/mm/yyyy hh:mm" } },
    { header: "Duração (min)", key: "duracao", width: 14 },
    { header: "Assunto", key: "assunto", width: 22 },
    { header: "Resumo", key: "resumo", width: 50 },
  ];
  for (const l of linhas) {
    const fim = l.fechado_em ? new Date(l.fechado_em).getTime() : agora;
    ws.addRow({
      protocolo: l.protocolo,
      contato: l.contato?.nome ?? "",
      telefone: l.contato?.telefone ?? "",
      empresa: nomeEmpresa(l),
      conexao: l.contato?.conexao?.nome ?? "",
      departamento: l.departamento?.nome ?? "",
      atendente: l.atendente?.full_name ?? "",
      status: ROTULO_STATUS[l.status],
      aberto: brasilia(l.aberto_em),
      fechado: brasilia(l.fechado_em),
      duracao: Math.max(0, Math.round((fim - new Date(l.aberto_em).getTime()) / 60000)),
      assunto: l.assunto?.nome ?? "",
      resumo: l.resumo ?? "",
    });
  }
  ws.getRow(1).eachCell((cell) => {
    cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF1D4ED8" } };
    cell.font = { bold: true, color: { argb: "FFFFFFFF" } };
  });
  ws.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: ws.columnCount } };
  ws.views = [{ state: "frozen", ySplit: 1 }];

  const buffer = await wb.xlsx.writeBuffer();
  const hoje = new Date().toLocaleDateString("en-CA", { timeZone: "America/Sao_Paulo" });
  return new NextResponse(new Uint8Array(buffer as ArrayBuffer), {
    headers: {
      "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "Content-Disposition": `attachment; filename="atendimento-historico-${hoje}.xlsx"`,
    },
  });
}
