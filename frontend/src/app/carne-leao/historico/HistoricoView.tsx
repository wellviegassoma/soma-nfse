"use client";

import Link from "next/link";
import { useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Card } from "@/components/ui/Card";
import { cn } from "@/lib/cn";
import { NOME_ANALISTA, mesCurto, rotuloMes } from "@/lib/carne-leao/comum";
import { enviarArquivo } from "@/lib/carne-leao/upload-cliente";
import { importarHistoricoAction } from "@/lib/actions/carne-leao";

type Celula = "falta" | "sem" | "historico" | "lancado" | "andamento";
const COR: Record<Celula, string> = {
  lancado: "bg-teal-700",
  historico: "bg-teal-300",
  andamento: "bg-blue-500",
  sem: "bg-slate-200 dark:bg-slate-700",
  falta: "bg-transparent ring-1 ring-inset ring-border",
};
const ROTULO: Record<Celula, string> = { lancado: "feito no sistema e lançado", historico: "histórico importado", andamento: "em andamento no sistema", sem: "sem movimento", falta: "falta trazer" };

export function HistoricoView({
  ano,
  anoAtual,
  grade,
  podeEditar,
}: {
  ano: number;
  anoAtual: number;
  grade: { companyId: string; nome: string; meses: string[] }[];
  podeEditar: boolean;
}) {
  const router = useRouter();
  const [cliente, setCliente] = useState("");
  const [pendente, iniciar] = useTransition();
  const [msg, setMsg] = useState<{ ok?: string; erro?: string } | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const completos = grade.filter((g) => g.meses.every((m) => m !== "falta")).length;

  const importar = (files: File[]) =>
    iniciar(async () => {
      if (!cliente) return setMsg({ erro: "Escolha o cliente antes." });
      const partes: string[] = [];
      for (const f of files) {
        setMsg({ ok: `Lendo ${f.name}…` });
        try {
          const e = await enviarArquivo(f);
          const r = await importarHistoricoAction({ companyId: cliente, pathname: e.pathname, nome: e.nome, mime: e.mime, ano });
          if ("error" in r) {
            partes.push(`${f.name}: ${r.error}`);
            continue;
          }
          partes.push(
            `${f.name}: ${r.inseridos} lançamento(s) em ${r.meses.map((m) => rotuloMes(m)).join(", ") || "nenhum mês"}` +
              (r.repetidos ? `, ${r.repetidos} já existiam` : "") +
              (r.semConta ? `, ${r.semConta} com código sem conta SOMA (ficam com o código do eCAC)` : "") +
              (r.ignoradas ? `, ${r.ignoradas} linha(s) ilegíveis` : "") +
              (r.foraDoAno ? `, ${r.foraDoAno} de outro ano ignoradas` : "") +
              (r.custoUsd ? ` · US$ ${r.custoUsd.toFixed(3)}` : "") +
              (r.observacao ? ` · ${r.observacao}` : ""),
          );
        } catch (err) {
          partes.push(`${f.name}: ${err instanceof Error ? err.message : "falha"}`);
        }
      }
      setMsg({ ok: partes.join("\n") });
      router.refresh();
    });

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold">Histórico de {ano}</h1>
          <p className="max-w-3xl text-sm text-foreground/60">
            Traga o que já foi lançado no eCAC para ter o ano completo de cada cliente. Entra como &quot;lançado&quot; e não gera CSV de novo; serve para a linha do ano, os totais e para o {NOME_ANALISTA}
            comparar os meses. {completos} de {grade.length} clientes com o ano completo.
          </p>
        </div>
        <div className="flex items-center gap-2 text-sm">
          <Link href={`/carne-leao/historico?ano=${ano - 1}`} className="rounded-lg border border-border px-2 py-1">
            ‹
          </Link>
          <span className="font-semibold">{ano}</span>
          {ano < anoAtual && (
            <Link href={`/carne-leao/historico?ano=${ano + 1}`} className="rounded-lg border border-border px-2 py-1">
              ›
            </Link>
          )}
        </div>
      </div>

      {podeEditar && (
        <div className="grid gap-3 md:grid-cols-3">
          <Card className="p-4 md:col-span-2">
            <div className="text-sm font-semibold">Importar para um cliente</div>
            <div className="mt-1 text-xs text-foreground/60">
              <strong>PDF ou print da escrituração</strong> tirado do Carnê-Leão Web (o {NOME_ANALISTA} lê os lançamentos, centavos por cliente), ou <strong>CSV de Pagamentos</strong> que já importamos
              no eCAC este ano (leitura exata, sem IA). Pode mandar vários arquivos do mesmo cliente.
            </div>
            <div className="mt-3 flex flex-wrap items-center gap-2">
              <select value={cliente} onChange={(e) => setCliente(e.target.value)} className="h-9 min-w-64 rounded-lg border border-border bg-surface px-2 text-sm">
                <option value="">Escolha o cliente…</option>
                {grade.map((g) => (
                  <option key={g.companyId} value={g.companyId}>
                    {g.nome}
                  </option>
                ))}
              </select>
              <button type="button" disabled={pendente || !cliente} onClick={() => inputRef.current?.click()} className="h-9 rounded-lg bg-brand px-4 text-sm font-medium text-brand-foreground disabled:opacity-40">
                {pendente ? "Importando…" : "Escolher arquivos"}
              </button>
              <input
                ref={inputRef}
                type="file"
                multiple
                accept=".csv,.txt,application/pdf,image/jpeg,image/png,image/webp"
                className="hidden"
                onChange={(e) => {
                  importar(Array.from(e.target.files ?? []));
                  e.target.value = "";
                }}
              />
            </div>
            {msg && <pre className={cn("mt-3 whitespace-pre-wrap font-sans text-xs", msg.erro ? "text-danger" : "text-foreground/75")}>{msg.erro ?? msg.ok}</pre>}
          </Card>
          <Card className="p-4 text-xs text-foreground/65">
            <div className="text-sm font-semibold text-foreground">Prefere os documentos originais?</div>
            <p className="mt-1">
              Abra o mês do cliente (clique na grade) e solte os boletos e recibos daquele mês, como no fluxo normal. Fica tudo com o documento junto, mas custa mais (cerca de US$ 0,015 por documento) e
              gera CSV: se o mês já foi lançado no eCAC, marque como lançado em vez de importar de novo.
            </p>
          </Card>
        </div>
      )}

      <Card className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead>
            <tr className="text-[11px] uppercase tracking-wide text-foreground/50">
              <th className="px-4 py-2 text-left font-semibold">Cliente</th>
              {Array.from({ length: 12 }, (_, i) => (
                <th key={i} className="px-1 py-2 text-center font-semibold">
                  {mesCurto(i + 1)}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {grade.map((g) => (
              <tr key={g.companyId} className="border-t border-border/70">
                <td className="max-w-64 truncate px-4 py-1.5">{g.nome}</td>
                {g.meses.map((m, i) => (
                  <td key={i} className="px-1 py-1.5 text-center">
                    <Link
                      href={`/carne-leao/${g.companyId}/${ano}-${String(i + 1).padStart(2, "0")}`}
                      title={`${mesCurto(i + 1)}/${ano}: ${ROTULO[m as Celula]}`}
                      className={cn("inline-block h-4 w-4 rounded", COR[m as Celula])}
                    />
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
        <div className="flex flex-wrap gap-4 border-t border-border px-4 py-2 text-[11px] text-foreground/60">
          {(Object.keys(ROTULO) as Celula[]).map((k) => (
            <span key={k} className="flex items-center gap-1.5">
              <span className={cn("inline-block h-3 w-3 rounded", COR[k])} /> {ROTULO[k]}
            </span>
          ))}
        </div>
      </Card>
    </div>
  );
}
