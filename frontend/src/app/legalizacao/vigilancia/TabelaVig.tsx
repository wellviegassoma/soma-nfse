"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { cn } from "@/lib/cn";
import { formatarCpfCnpj } from "@/lib/formatters";
import type { FiltroVig, LinhaVig } from "@/lib/vigilancia";
import { passosDe, rotulosPassos, type TipoCiclo } from "@/lib/vigilancia-regras";
import { dataBr } from "@/lib/conselho-classe-regras";
import { confirmarAnaliseVig, dispensarVig } from "@/lib/actions/vigilancia";
import { Regua } from "../conselho/Regua";

const PROXIMA: Record<string, string> = {
  ANALISE: "Analisar",
  DOCUMENTOS: "Registrar documentos",
  TAXA: "Registrar taxa",
  PROTOCOLO: "Registrar protocolo",
  EXIGENCIA: "Responder exigência",
  LICENCA: "Anexar licença",
  EM_DIA: "Ver",
  CONCLUIDO: "Ver",
  DISPENSADO: "Revisar",
};

export function puladosVig(l: { taxaAplica: boolean; exigenciaAplica: boolean }): string[] {
  return [...(l.taxaAplica ? [] : ["TAXA"]), ...(l.exigenciaAplica ? [] : ["EXIGENCIA"])];
}

export function TabelaVig({
  tipo,
  linhas,
  filtro,
  hrefItem,
  selecionado,
  compacta,
}: {
  tipo: TipoCiclo;
  linhas: LinhaVig[];
  filtro: FiltroVig;
  hrefItem: Record<string, string>;
  selecionado: string | null;
  compacta: boolean;
}) {
  const router = useRouter();
  const [marcados, setMarcados] = useState<Set<string>>(new Set());
  const [pendente, startTransition] = useTransition();
  const [msg, setMsg] = useState<{ ok: boolean; texto: string } | null>(null);
  const lote = filtro === "ANALISE";
  const PASSO_VIG_LABEL = rotulosPassos(tipo);
  const proxima = (passo: string) =>
    tipo === "CNES"
      ? ({ DOCUMENTOS: "Registrar dados", PROTOCOLO: "Registrar envio", LICENCA: "Ver" } as Record<string, string>)[passo] ?? PROXIMA[passo]
      : tipo === "ALVARA" && passo === "LICENCA"
        ? "Anexar alvará"
        : PROXIMA[passo];
  const PASSOS = passosDe(tipo);
  const ids = [...marcados];

  function rodar(fn: () => Promise<{ ok: true; mensagem?: string } | { ok: false; erro: string }>) {
    setMsg(null);
    startTransition(async () => {
      const r = await fn();
      setMsg(r.ok ? { ok: true, texto: r.mensagem ?? "Feito." } : { ok: false, texto: r.erro });
      if (r.ok) setMarcados(new Set());
      router.refresh();
    });
  }

  if (!linhas.length) return <div className="p-10 text-center text-sm text-foreground/50">Nada neste passo.</div>;

  const porSugestao = (s: string) => linhas.filter((l) => l.analiseSugestao === s).map((l) => l.id);

  return (
    <div>
      {lote && (
        <div className="flex flex-wrap items-center gap-2 border-b border-border bg-surface-muted/40 px-4 py-2 text-xs">
          <span className="text-foreground/60">{ids.length ? `${ids.length} selecionada(s)` : "Selecione para agir em lote"}</span>
          <button type="button" className="rounded-md px-2 py-1 text-brand hover:bg-surface-muted" onClick={() => setMarcados(new Set(porSugestao("CONFIRMAR")))}>
            Sugeridas p/ confirmar ({porSugestao("CONFIRMAR").length})
          </button>
          <button type="button" className="rounded-md px-2 py-1 text-brand hover:bg-surface-muted" onClick={() => setMarcados(new Set(porSugestao("DISPENSAR")))}>
            Sem CNAE de saúde ({porSugestao("DISPENSAR").length})
          </button>
          <span className="ml-auto flex gap-2">
            <button
              type="button"
              disabled={!ids.length || pendente}
              className="rounded-md border border-border bg-surface px-3 py-1.5 font-medium hover:bg-surface-muted disabled:opacity-40"
              onClick={() => rodar(() => confirmarAnaliseVig(ids))}
            >
              {tipo === "ALVARA" ? "Precisa de alvará" : tipo === "CNES" ? "Precisa cadastrar" : "Precisa de licença"}
            </button>
            <button
              type="button"
              disabled={!ids.length || pendente}
              className="rounded-md border border-border bg-surface px-3 py-1.5 font-medium hover:bg-surface-muted disabled:opacity-40"
              onClick={() => {
                const m = prompt(
                  "Motivo da dispensa (vale para todas as selecionadas):",
                  tipo === "ALVARA" ? "Não tem estabelecimento próprio" : "Não exerce atividade sujeita à Vigilância Sanitária",
                );
                if (m) rodar(() => dispensarVig(ids, m));
              }}
            >
              Dispensar
            </button>
          </span>
        </div>
      )}
      {msg && (
        <div className={cn("border-b border-border px-4 py-2 text-xs", msg.ok ? "bg-success-soft text-success" : "bg-danger-soft text-danger")}>{msg.texto}</div>
      )}
      <div className="overflow-x-auto">
        <table className={cn("w-full text-sm", compacta ? "min-w-[36rem]" : "min-w-[58rem]")}>
          <thead className="border-b border-border text-left text-xs text-foreground/50">
            <tr>
              {lote && (
                <th className="w-8 px-3 py-2">
                  <input
                    type="checkbox"
                    aria-label="Selecionar todas"
                    checked={marcados.size > 0 && marcados.size === linhas.length}
                    onChange={(e) => setMarcados(e.target.checked ? new Set(linhas.map((l) => l.id)) : new Set())}
                  />
                </th>
              )}
              <th className="px-3 py-2 font-medium">Cliente</th>
              <th className="px-3 py-2 font-medium">Município</th>
              <th className="px-3 py-2 font-medium">Passos</th>
              {!compacta && <th className="px-3 py-2 font-medium">Licença / vencimento</th>}
              <th className="px-3 py-2" />
            </tr>
          </thead>
          <tbody className="divide-y divide-border">
            {linhas.map((l) => (
              <tr key={l.id} className={cn("align-top hover:bg-surface-muted/50", selecionado === l.id && "bg-brand/5")}>
                {lote && (
                  <td className="px-3 py-2.5">
                    <input
                      type="checkbox"
                      aria-label={`Selecionar ${l.empresa}`}
                      checked={marcados.has(l.id)}
                      onChange={() =>
                        setMarcados((s) => {
                          const n = new Set(s);
                          if (n.has(l.id)) n.delete(l.id);
                          else n.add(l.id);
                          return n;
                        })
                      }
                    />
                  </td>
                )}
                <td className="px-3 py-2.5">
                  <Link href={hrefItem[l.id]} className="font-medium text-foreground hover:underline">
                    {l.codigo && <span className="mr-1 text-foreground/40">#{l.codigo}</span>}
                    {l.empresa}
                  </Link>
                  <div className="text-xs text-foreground/50">
                    {l.pf && <span className="mr-1 rounded bg-surface-muted px-1 text-[10px] font-semibold text-foreground/60">PF</span>}
                    {formatarCpfCnpj(l.documento) ?? "—"}
                  </div>
                  {l.pendencia && <div className="mt-0.5 text-xs font-medium text-danger">Pendência: {l.pendencia}</div>}
                  {l.passo === "EM_DIA" && <div className="mt-0.5 text-[11px] text-success">Em dia{l.vencimentoOrigem ? ` · ${l.vencimentoOrigem}` : ""}</div>}
                  {l.motivoAbertura === "ALTERACAO" && l.passo !== "EM_DIA" && (
                    <div className="mt-0.5 text-[11px] font-medium text-warning">Reaberta por alteração contratual</div>
                  )}
                  {l.passo === "DISPENSADO" && l.dispensaMotivo && <div className="mt-0.5 text-[11px] text-foreground/50">{l.dispensaMotivo}</div>}
                  {l.alertas.map((a) => (
                    <div key={a} className={cn("mt-0.5 text-[11px]", /^(tem |Nenhum CNAE)/.test(a) ? "text-foreground/45" : "text-warning")}>
                      {/^(tem |Nenhum CNAE)/.test(a) ? a : `⚠ ${a}`}
                    </div>
                  ))}
                </td>
                <td className="px-3 py-2.5 text-xs text-foreground/70">{l.municipio}</td>
                <td className="px-3 py-3">
                  <Regua
                    passo={l.passo === "EM_DIA" ? "CONCLUIDO" : l.passo}
                    pendencia={!!l.pendencia}
                    passos={PASSOS}
                    rotulos={PASSO_VIG_LABEL}
                    pulados={l.passo === "EM_DIA" ? [...PASSOS].slice(1) : tipo === "CNES" ? [] : puladosVig(l)}
                  />
                  <div className="mt-1 text-[11px] text-foreground/50">{PASSO_VIG_LABEL[l.passo]}</div>
                </td>
                {!compacta && (
                  <td className="px-3 py-2.5 text-xs">
                    {l.licencaNumero && <div className="text-foreground/70">nº {l.licencaNumero}</div>}
                    {l.venceEm ? (
                      <div
                        className={cn(
                          l.passo === "CONCLUIDO" || l.passo === "DISPENSADO" || l.passo === "EM_DIA"
                            ? "text-foreground/60"
                            : l.dias! < 0
                              ? "font-semibold text-danger"
                              : l.dias! <= l.antecedencia
                                ? "font-medium text-warning"
                                : "text-foreground/60",
                        )}
                      >
                        vence {dataBr(l.venceEm)}
                        {!["CONCLUIDO", "DISPENSADO", "EM_DIA"].includes(l.passo) && l.dias != null && (
                          <span> · {l.dias < 0 ? `vencida há ${-l.dias}d` : `em ${l.dias}d`}</span>
                        )}
                      </div>
                    ) : (
                      <div className="text-foreground/40">{l.vencimentoOrigem ?? "—"}</div>
                    )}
                    {l.cnesInfo && <div className="text-foreground/70">CNES {l.cnesInfo}</div>}
                    {l.processoNumero && <div className="text-foreground/50">proc. {l.processoNumero}</div>}
                    {l.docVigenteId && (
                      <a
                        href={`/api/legalizacao/documentos/${l.docVigenteId}?abrir=1`}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="font-medium text-brand hover:underline"
                      >
                        Abrir {tipo === "ALVARA" ? "alvará" : "licença"} ↗
                      </a>
                    )}
                  </td>
                )}
                <td className="px-3 py-2.5 text-right">
                  <Link href={hrefItem[l.id]} className="whitespace-nowrap text-xs font-medium text-brand hover:underline">
                    {proxima(l.passo)} →
                  </Link>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
