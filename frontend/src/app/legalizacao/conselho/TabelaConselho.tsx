"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { cn } from "@/lib/cn";
import { formatarCpfCnpj } from "@/lib/formatters";
import type { FiltroPasso, LinhaCiclo } from "@/lib/conselho-classe";
import { PASSO_LABEL, REDUCAO_PREVIA_LABEL, REDUCAO_SITUACAO_LABEL, dataBr } from "@/lib/conselho-classe-regras";
import { confirmarAnalise, dispensar, registrarEnvio } from "@/lib/actions/conselho-classe";
import { Regua } from "./Regua";

const PROXIMA_ACAO: Record<string, string> = {
  ANALISE: "Analisar",
  REDUCAO: "Registrar redução",
  BOLETO: "Anexar boleto",
  ENVIO: "Registrar envio",
  PAGAMENTO: "Confirmar pagamento",
  CERTIFICADO: "Anexar certificado",
  CONCLUIDO: "Ver",
  DISPENSADO: "Revisar",
};

const hojeLocal = () => new Date().toLocaleDateString("sv-SE", { timeZone: "America/Sao_Paulo" });

export function TabelaConselho({
  linhas,
  filtro,
  hrefItem,
  selecionado,
  compacta,
}: {
  linhas: LinhaCiclo[];
  filtro: FiltroPasso;
  hrefItem: Record<string, string>;
  selecionado: string | null;
  compacta: boolean;
}) {
  const router = useRouter();
  const [marcados, setMarcados] = useState<Set<string>>(new Set());
  const [pendente, startTransition] = useTransition();
  const [msg, setMsg] = useState<{ ok: boolean; texto: string } | null>(null);

  const loteAnalise = filtro === "ANALISE";
  const loteEnvio = filtro === "ENVIO";
  const temLote = loteAnalise || loteEnvio;

  const alternar = (id: string) =>
    setMarcados((s) => {
      const n = new Set(s);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });

  function rodar(fn: () => Promise<{ ok: boolean; mensagem?: string; erro?: string } | { ok: true; mensagem?: string } | { ok: false; erro: string }>) {
    setMsg(null);
    startTransition(async () => {
      const r = await fn();
      setMsg(r.ok ? { ok: true, texto: ("mensagem" in r && r.mensagem) || "Feito." } : { ok: false, texto: ("erro" in r && r.erro) || "Falhou." });
      if (r.ok) setMarcados(new Set());
      router.refresh();
    });
  }

  const ids = [...marcados];
  const sugeridosConfirmar = linhas.filter((l) => l.analiseSugestao === "CONFIRMAR" && l.conselhoId).map((l) => l.id);
  const sugeridosDispensar = linhas.filter((l) => l.analiseSugestao === "DISPENSAR").map((l) => l.id);

  if (linhas.length === 0) {
    return <div className="p-10 text-center text-sm text-foreground/50">Nada neste passo.</div>;
  }

  return (
    <div>
      {temLote && (
        <div className="flex flex-wrap items-center gap-2 border-b border-border bg-surface-muted/40 px-4 py-2 text-xs">
          <span className="text-foreground/60">{ids.length ? `${ids.length} selecionada(s)` : "Selecione para agir em lote"}</span>
          {loteAnalise && (
            <>
              <button type="button" className="rounded-md px-2 py-1 text-brand hover:bg-surface-muted" onClick={() => setMarcados(new Set(sugeridosConfirmar))}>
                Selecionar sugeridas p/ confirmar ({sugeridosConfirmar.length})
              </button>
              <button type="button" className="rounded-md px-2 py-1 text-brand hover:bg-surface-muted" onClick={() => setMarcados(new Set(sugeridosDispensar))}>
                Selecionar sem CNAE de saúde ({sugeridosDispensar.length})
              </button>
              <span className="ml-auto flex gap-2">
                <button
                  type="button"
                  disabled={!ids.length || pendente}
                  className="rounded-md border border-border bg-surface px-3 py-1.5 font-medium hover:bg-surface-muted disabled:opacity-40"
                  onClick={() => rodar(() => confirmarAnalise(ids))}
                >
                  Confirmar conselho
                </button>
                <button
                  type="button"
                  disabled={!ids.length || pendente}
                  className="rounded-md border border-border bg-surface px-3 py-1.5 font-medium hover:bg-surface-muted disabled:opacity-40"
                  onClick={() => {
                    const motivo = prompt("Motivo da dispensa (vale para todas as selecionadas):", "Sem atividade que exija conselho de classe");
                    if (!motivo) return;
                    rodar(() => dispensar(ids, motivo, false));
                  }}
                >
                  Dispensar
                </button>
              </span>
            </>
          )}
          {loteEnvio && (
            <span className="ml-auto flex gap-2">
              <button
                type="button"
                disabled={!ids.length || pendente}
                className="rounded-md border border-border bg-surface px-3 py-1.5 font-medium hover:bg-surface-muted disabled:opacity-40"
                onClick={() => rodar(() => registrarEnvio(ids, hojeLocal(), "ECONTADOR"))}
              >
                Enviados hoje pelo eContador
              </button>
              <button
                type="button"
                disabled={!ids.length || pendente}
                className="rounded-md border border-border bg-surface px-3 py-1.5 font-medium hover:bg-surface-muted disabled:opacity-40"
                onClick={() => rodar(() => registrarEnvio(ids, hojeLocal(), "EMAIL"))}
              >
                Enviados hoje por e-mail
              </button>
            </span>
          )}
        </div>
      )}
      {msg && (
        <div className={cn("border-b border-border px-4 py-2 text-xs", msg.ok ? "bg-success-soft text-success" : "bg-danger-soft text-danger")}>
          {msg.texto}
        </div>
      )}

      <div className="overflow-x-auto">
        <table className={cn("w-full text-sm", compacta ? "min-w-[36rem]" : "min-w-[56rem]")}>
          <thead className="border-b border-border text-left text-xs text-foreground/50">
            <tr>
              {temLote && (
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
              <th className="px-3 py-2 font-medium">Conselho</th>
              <th className="px-3 py-2 font-medium">Passos</th>
              {!compacta && <th className="px-3 py-2 font-medium">Situação</th>}
              {!compacta && <th className="px-3 py-2 font-medium">Prazo</th>}
              <th className="px-3 py-2" />
            </tr>
          </thead>
          <tbody className="divide-y divide-border">
            {linhas.map((l) => (
              <tr key={l.id} className={cn("align-top hover:bg-surface-muted/50", selecionado === l.id && "bg-brand/5")}>
                {temLote && (
                  <td className="px-3 py-2.5">
                    <input type="checkbox" aria-label={`Selecionar ${l.empresa}`} checked={marcados.has(l.id)} onChange={() => alternar(l.id)} />
                  </td>
                )}
                <td className="px-3 py-2.5">
                  <Link href={hrefItem[l.id]} className="font-medium text-foreground hover:underline">
                    {l.codigo && <span className="mr-1 text-foreground/40">#{l.codigo}</span>}
                    {l.empresa}
                  </Link>
                  <div className="text-xs text-foreground/50">{formatarCpfCnpj(l.cnpj) ?? "—"}</div>
                  {l.pendencia && <div className="mt-0.5 text-xs font-medium text-danger">Pendência: {l.pendencia}</div>}
                  {l.alertas.map((a) =>
                    a.startsWith("Sugerido pelo CNAE") || a.startsWith("Pelo CNAE") ? (
                      <div key={a} className="mt-0.5 text-[11px] text-foreground/45">
                        {a}
                      </div>
                    ) : (
                      <div key={a} className="mt-0.5 text-[11px] text-warning">
                        ⚠ {a}
                      </div>
                    ),
                  )}
                </td>
                <td className="px-3 py-2.5 text-xs">
                  {l.conselho ? (
                    <>
                      <div className="font-semibold text-foreground">{l.conselho}</div>
                      <div className="text-foreground/50">{l.inscricao ? `PJ ${l.inscricao}` : "sem nº"}</div>
                    </>
                  ) : (
                    <span className="text-foreground/50">Sem conselho</span>
                  )}
                </td>
                <td className="px-3 py-3">
                  <Regua passo={l.passo} pulaReducao={l.pulaReducao} pendencia={!!l.pendencia} />
                  <div className="mt-1 text-[11px] text-foreground/50">{PASSO_LABEL[l.passo]}</div>
                </td>
                {!compacta && (
                  <td className="px-3 py-2.5 text-xs text-foreground/70">
                    <Situacao l={l} />
                  </td>
                )}
                {!compacta && (
                  <td className={cn("px-3 py-2.5 text-xs", l.atrasado ? "font-semibold text-danger" : l.prazoDias != null && l.prazoDias <= 10 ? "font-medium text-warning" : "text-foreground/60")}>
                    {l.prazoDias != null ? (
                      <>
                        {l.prazoDias < 0 ? `atrasado ${-l.prazoDias}d` : l.prazoDias === 0 ? "hoje" : `${l.prazoDias}d`}
                        <div className="font-normal text-foreground/45">{l.prazoRotulo}</div>
                      </>
                    ) : (
                      "—"
                    )}
                  </td>
                )}
                <td className="px-3 py-2.5 text-right">
                  <Link href={hrefItem[l.id]} className="whitespace-nowrap text-xs font-medium text-brand hover:underline">
                    {PROXIMA_ACAO[l.passo]} →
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

function Situacao({ l }: { l: LinhaCiclo }) {
  switch (l.passo) {
    case "ANALISE":
      return (
        <span className={cn(l.analiseSugestao === "DISPENSAR" ? "text-foreground/50" : l.analiseSugestao === "VERIFICAR" ? "text-warning" : "text-success")}>
          {l.analiseSugestao === "DISPENSAR" ? "Sugestão: dispensar" : l.analiseSugestao === "VERIFICAR" ? "Verificar" : "Sugestão: confirmar"}
        </span>
      );
    case "REDUCAO":
      return l.reducaoSituacao === "PEDIDO" ? (
        <span>Pedido feito{l.reducaoProtocolo ? ` · ${l.reducaoProtocolo}` : ""} — aguardando resultado</span>
      ) : l.reducaoSituacao === "A_FAZER" ? (
        <span className="text-warning">Apta — pedido ainda não feito</span>
      ) : (
        <span
          className={cn(
            l.reducaoPrevia === "PROVAVEL_APTA" ? "text-success" : l.reducaoPrevia === "NAO_APTA" ? "text-foreground/50" : "text-warning",
          )}
          title={l.reducaoMotivos.join("\n")}
        >
          {l.reducaoPrevia ? REDUCAO_PREVIA_LABEL[l.reducaoPrevia] : "Sem pré-classificação"}
        </span>
      );
    case "ENVIO":
    case "PAGAMENTO":
      return (
        <span>
          {l.boletoValor != null && `R$ ${l.boletoValor.toLocaleString("pt-BR", { minimumFractionDigits: 2 })}`}
          {l.boletoVencimento && ` · vence ${dataBr(l.boletoVencimento)}`}
          {l.enviadoEm && <div className="text-foreground/50">enviado {dataBr(l.enviadoEm)}</div>}
        </span>
      );
    case "CERTIFICADO":
      return <span>Pago em {dataBr(l.pagoEm)}</span>;
    case "CONCLUIDO":
      return (
        <span className="text-success">
          Concluída{l.reducaoSituacao ? ` · redução ${REDUCAO_SITUACAO_LABEL[l.reducaoSituacao].toLowerCase()}` : ""}
        </span>
      );
    case "DISPENSADO":
      return (
        <span className="text-foreground/60">
          {l.dispensaMotivo}
          {(l.dispensadoPor || l.dispensadoEm) && (
            <div className="text-[11px] text-foreground/40">
              {l.dispensadoPor ?? "—"}
              {l.dispensadoEm && ` · ${new Date(l.dispensadoEm).toLocaleDateString("pt-BR", { timeZone: "America/Sao_Paulo" })}`}
            </div>
          )}
        </span>
      );
    default:
      return <span>{l.reducaoSituacao ? `Redução: ${REDUCAO_SITUACAO_LABEL[l.reducaoSituacao]}` : "—"}</span>;
  }
}
