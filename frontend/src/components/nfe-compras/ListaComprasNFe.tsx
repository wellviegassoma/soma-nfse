"use client";

import { useState, useTransition } from "react";
import { cn } from "@/lib/cn";
import { COR_CLASSE, ROTULO_CLASSE, type ClasseItem, type ClasseNota } from "@/lib/nfe-compras/classificar";
import type { NotaCompra } from "@/lib/nfe-compras/dados";
import { classificarItemNFeAction, conferirNotaNFeAction } from "@/lib/actions/nfe-compras";

const moeda = (v: number | null | undefined) =>
  Number(v ?? 0).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
const data = (iso: string | null) => (iso ? `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}` : "—");
const cnpj = (d: string | null) =>
  d && d.length === 14 ? d.replace(/^(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})$/, "$1.$2.$3/$4-$5") : d ?? "";

export function EtiquetaClasse({ classe, className }: { classe: ClasseNota; className?: string }) {
  return (
    <span
      className={cn(
        "inline-flex shrink-0 items-center rounded-full px-2 py-0.5 text-[11px] font-semibold ring-1 ring-inset",
        COR_CLASSE[classe],
        className,
      )}
    >
      {ROTULO_CLASSE[classe]}
    </span>
  );
}

const FILTROS: (ClasseNota | "TODAS")[] = ["TODAS", "IMOBILIZADO", "VERIFICAR", "CONSUMO", "OUTROS", "SEM_ITENS"];

const ROTULO_CONFERENCIA = {
  PENDENTE: "A conferir",
  CONFERIDA: "Conferida",
  NAO_RECONHECIDA: "Cliente não reconhece",
} as const;

export function ListaComprasNFe({
  notas,
  mostrarEmpresa = false,
  podeEditar = true,
}: {
  notas: NotaCompra[];
  mostrarEmpresa?: boolean;
  podeEditar?: boolean;
}) {
  const [filtro, setFiltro] = useState<ClasseNota | "TODAS">("TODAS");
  const [aberta, setAberta] = useState<string | null>(null);
  const [pendente, iniciar] = useTransition();
  const [erro, setErro] = useState<string | null>(null);

  const contagem = (c: ClasseNota | "TODAS") =>
    c === "TODAS" ? notas.length : notas.filter((n) => n.classe === c).length;
  const visiveis = filtro === "TODAS" ? notas : notas.filter((n) => n.classe === filtro);

  const executar = (fn: () => Promise<{ erro?: string } | { ok: true }>) =>
    iniciar(async () => {
      setErro(null);
      const r = await fn();
      if ("erro" in r && r.erro) setErro(r.erro);
    });

  return (
    <div>
      <div className="flex flex-wrap gap-2 border-b border-border px-5 py-3">
        {FILTROS.map((f) => {
          const n = contagem(f);
          if (f !== "TODAS" && n === 0) return null;
          return (
            <button
              key={f}
              type="button"
              onClick={() => setFiltro(f)}
              className={cn(
                "rounded-full px-3 py-1 text-xs font-medium ring-1 ring-inset transition-colors",
                filtro === f
                  ? f === "TODAS"
                    ? "bg-foreground text-background ring-foreground"
                    : COR_CLASSE[f]
                  : "text-foreground/60 ring-border hover:bg-surface-muted",
              )}
            >
              {f === "TODAS" ? "Todas" : ROTULO_CLASSE[f]} · {n}
            </button>
          );
        })}
      </div>

      {erro && <p className="px-5 py-2 text-sm text-danger">{erro}</p>}

      {visiveis.length === 0 ? (
        <div className="p-6 text-center text-sm text-foreground/50">Nenhuma compra NF-e neste filtro.</div>
      ) : (
        <div className="divide-y divide-border">
          {visiveis.map((n) => {
            const cancelada = n.situacao !== "AUTORIZADA";
            const destaque = n.classe === "IMOBILIZADO";
            return (
              <div key={n.id} className={cn(destaque && "bg-violet-50/60 dark:bg-violet-500/5")}>
                <button
                  type="button"
                  onClick={() => setAberta(aberta === n.id ? null : n.id)}
                  className="flex w-full items-center gap-4 px-5 py-3 text-left text-sm hover:bg-surface-muted/60"
                >
                  <span className="w-20 shrink-0 text-xs text-foreground/60">{data(n.data_emissao)}</span>
                  <span className="w-16 shrink-0 text-foreground/50">{n.numero ?? "—"}</span>
                  <span className="min-w-0 flex-1">
                    {mostrarEmpresa && n.empresa && (
                      <span className="block truncate text-xs font-medium text-brand">
                        {n.empresa.codigo_cliente ? `${n.empresa.codigo_cliente} · ` : ""}
                        {n.empresa.legal_name}
                      </span>
                    )}
                    <span className="block truncate">{n.emitente_nome ?? "—"}</span>
                    <span className="block text-xs text-foreground/50">
                      {cnpj(n.emitente_cnpj)}
                      {n.emitente_uf ? ` · ${n.emitente_uf}` : ""}
                    </span>
                  </span>
                  <EtiquetaClasse classe={n.classe} />
                  {cancelada && (
                    <span className="shrink-0 rounded bg-danger/10 px-1.5 py-0.5 text-[10px] font-semibold text-danger">
                      {n.situacao === "CANCELADA" ? "cancelada" : "denegada"}
                    </span>
                  )}
                  {n.conferencia !== "PENDENTE" && (
                    <span
                      className={cn(
                        "shrink-0 text-[11px] font-medium",
                        n.conferencia === "CONFERIDA" ? "text-emerald-600" : "text-danger",
                      )}
                    >
                      {ROTULO_CONFERENCIA[n.conferencia]}
                    </span>
                  )}
                  <span className={cn("w-28 shrink-0 text-right font-medium", cancelada && "line-through opacity-50")}>
                    {moeda(n.valor_total)}
                  </span>
                </button>

                {aberta === n.id && (
                  <div className="border-t border-border bg-surface-muted/40 px-5 py-4 text-sm">
                    <div className="mb-3 flex flex-wrap gap-x-6 gap-y-1 text-xs text-foreground/60">
                      <span>Chave {n.chave}</span>
                      {n.natureza_operacao && <span>{n.natureza_operacao}</span>}
                      {n.valor_icms_st ? <span>ICMS-ST {moeda(n.valor_icms_st)}</span> : null}
                      {n.valor_ipi ? <span>IPI {moeda(n.valor_ipi)}</span> : null}
                    </div>

                    {!n.completa ? (
                      <p className="text-xs text-foreground/60">
                        Só chegou o resumo da nota.{" "}
                        {n.ciencia_estado === "ENVIADA"
                          ? "A ciência já foi dada; o XML completo, com os itens, chega numa das próximas consultas."
                          : n.ciencia_estado === "ERRO"
                            ? `A ciência falhou (${n.ciencia_erro ?? "sem detalhe"}); a rotina tenta de novo.`
                            : "A ciência será dada na próxima consulta para liberar o XML completo."}
                      </p>
                    ) : (
                      <table className="w-full text-xs">
                        <thead className="text-left text-foreground/50">
                          <tr>
                            <th className="py-1 pr-3 font-medium">Item</th>
                            <th className="py-1 pr-3 font-medium">NCM</th>
                            <th className="py-1 pr-3 font-medium">CFOP</th>
                            <th className="py-1 pr-3 text-right font-medium">Qtd</th>
                            <th className="py-1 pr-3 text-right font-medium">Unitário</th>
                            <th className="py-1 pr-3 text-right font-medium">Total</th>
                            <th className="py-1 font-medium">Etiqueta</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-border/60">
                          {n.itens.map((i) => {
                            const efetiva = i.classe_manual ?? i.classe_auto;
                            return (
                              <tr key={i.id}>
                                <td className="py-1.5 pr-3">{i.descricao}</td>
                                <td className="py-1.5 pr-3 text-foreground/60">{i.ncm}</td>
                                <td className="py-1.5 pr-3 text-foreground/60">{i.cfop}</td>
                                <td className="py-1.5 pr-3 text-right">
                                  {Number(i.quantidade ?? 0).toLocaleString("pt-BR")} {i.unidade}
                                </td>
                                <td className="py-1.5 pr-3 text-right">{moeda(i.valor_unitario)}</td>
                                <td className="py-1.5 pr-3 text-right">{moeda(i.valor_total)}</td>
                                <td className="py-1.5">
                                  <div className="flex items-center gap-2" title={i.motivo_classe ?? undefined}>
                                    <EtiquetaClasse classe={efetiva} />
                                    {podeEditar && (
                                      <select
                                        aria-label="Trocar etiqueta do item"
                                        disabled={pendente}
                                        value={i.classe_manual ?? ""}
                                        onChange={(e) =>
                                          executar(() =>
                                            classificarItemNFeAction(i.id, (e.target.value || null) as ClasseItem | null),
                                          )
                                        }
                                        className="rounded border border-border bg-surface px-1 py-0.5 text-[11px]"
                                      >
                                        <option value="">automática</option>
                                        <option value="IMOBILIZADO">Imobilizado</option>
                                        <option value="CONSUMO">Consumo</option>
                                        <option value="OUTROS">Outros</option>
                                      </select>
                                    )}
                                  </div>
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    )}

                    {podeEditar && (
                      <div className="mt-4 flex flex-wrap items-center gap-2">
                        <span className="text-xs text-foreground/50">Conferência:</span>
                        {(["CONFERIDA", "NAO_RECONHECIDA", "PENDENTE"] as const).map((c) => (
                          <button
                            key={c}
                            type="button"
                            disabled={pendente || n.conferencia === c}
                            onClick={() => executar(() => conferirNotaNFeAction(n.id, c))}
                            className={cn(
                              "rounded-full px-3 py-1 text-xs font-medium ring-1 ring-inset",
                              n.conferencia === c
                                ? "bg-foreground text-background ring-foreground"
                                : "ring-border hover:bg-surface",
                            )}
                          >
                            {ROTULO_CONFERENCIA[c]}
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
