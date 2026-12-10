import type { ReactNode } from "react";
import Image from "next/image";
import type { Socio } from "@/lib/personalizacao/separacao";
import { fmt } from "./CampoValor";

// Peças comuns dos PDFs da Personalização (capa, números, quadro por sócio,
// extrato). Visual da marca SOMA: azul #1E3A5F + dourado #C9A227.

export const AZUL = "#1E3A5F";
export const DOURADO = "#C9A227";

export const CSS_IMPRESSAO = `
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

export function mesPorExtenso(c: string) {
  const [ano, mes] = c.split("-").map(Number);
  return `${MESES[mes - 1]} de ${ano}`;
}

export const brl = (v: number) => `R$ ${fmt(v)}`;
export const dataBr = (d: string | null) => (d ? d.slice(0, 10).split("-").reverse().join("/") : "");
export const temValor = (r: Record<string, number>) => Object.values(r).some((v) => Math.abs(v) > 0.004);

export function Capa({ titulo, empresa, competencia }: { titulo: string; empresa: string; competencia: string }) {
  const emitidoEm = new Date().toLocaleDateString("pt-BR", { timeZone: "America/Sao_Paulo" });
  return (
    <div className="mb-5 rounded-xl px-7 py-6 text-white" style={{ background: `linear-gradient(135deg, ${AZUL} 0%, #2A4F7C 100%)` }}>
      <div className="flex items-start justify-between gap-6">
        <div>
          <div className="text-[9.5px] font-semibold uppercase tracking-[0.22em]" style={{ color: DOURADO }}>
            {titulo}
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
  );
}

export function Titulo({ children }: { children: ReactNode }) {
  return (
    <div className="mb-2 flex items-center gap-2">
      <span className="h-3.5 w-1 rounded-sm" style={{ background: DOURADO }} />
      <h2 className="text-[12px] font-bold uppercase tracking-wider" style={{ color: AZUL }}>
        {children}
      </h2>
    </div>
  );
}

export function Kpi({ rotulo, valor, nota, destaque }: { rotulo: string; valor: number; nota: string; destaque?: boolean }) {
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

export function Secao({ n, titulo, colunas }: { n: number; titulo: string; colunas: number }) {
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

export function Linha({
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

export function Conta({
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
