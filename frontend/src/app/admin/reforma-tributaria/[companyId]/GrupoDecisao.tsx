"use client";

import { useMemo, useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Card } from "@/components/ui/Card";
import { cn } from "@/lib/cn";
import { formatarMoeda } from "@/lib/formatters";
import {
  desvincularEmpresaReforma,
  marcarStatusGrupoReforma,
  vincularEmpresasReforma,
} from "@/lib/actions/reforma-tributaria";
import { ROTULO_STATUS, type StatusAnalise } from "@/lib/reforma-tributaria/analise";
import type { MembroGrupo, TotalGrupo } from "@/lib/reforma-tributaria/grupo";

// `grupo`: nome do grupo de decisão em que o cliente já está (null = nenhum).
type ClienteBusca = { id: string; codigo: string | null; nome: string; razao: string; grupo: string | null };

const normalizar = (s: string) =>
  s
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase();

// "Decisão em conjunto": vincula clientes pelo código (clínica + sócios etc.)
// e mostra cada um e o total do grupo no mesmo ano.
export function GrupoDecisao({
  companyId,
  ano,
  nomeGrupo,
  membros,
  total,
  linkExtra,
  clientes,
}: {
  companyId: string;
  ano: number;
  nomeGrupo: string | null;
  membros: MembroGrupo[];
  total: TotalGrupo | null;
  linkExtra: string; // "?custos=..&b2b=.."
  clientes: ClienteBusca[]; // clientes ativos fora do grupo, para a busca
}) {
  const router = useRouter();
  const [busca, setBusca] = useState("");
  const [escolhidos, setEscolhidos] = useState<ClienteBusca[]>([]);
  const [aberta, setAberta] = useState(false);
  // Busca por nome (fantasia ou razão) ou código; até 8 sugestões.
  const sugestoes = useMemo(() => {
    const q = normalizar(busca.trim().replace(/^#/, ""));
    if (!q) return [];
    const ja = new Set(escolhidos.map((c) => c.id));
    return clientes
      .filter((c) => !ja.has(c.id))
      .filter(
        (c) =>
          (c.codigo != null && (c.codigo === q || c.codigo.replace(/^0+/, "") === q.replace(/^0+/, ""))) ||
          normalizar(c.nome).includes(q) ||
          normalizar(c.razao).includes(q),
      )
      // Livres primeiro; quem já está em outro grupo vem depois, em cinza.
      .sort((a, b) => Number(a.grupo != null) - Number(b.grupo != null))
      .slice(0, 8);
  }, [busca, clientes, escolhidos]);
  const [msg, setMsg] = useState<{ ok?: string; error?: string } | null>(null);
  const [pendente, iniciar] = useTransition();
  const [statusGrupo, setStatusGrupo] = useState<StatusAnalise | "">("");

  const rodar = (fn: () => Promise<{ ok?: string; error?: string } | undefined>, depois?: () => void) => {
    setMsg(null);
    iniciar(async () => {
      const r = await fn();
      setMsg(r ?? null);
      if (r?.ok) {
        depois?.();
        router.refresh();
      }
    });
  };

  const temGrupo = membros.length > 1;
  const v = (n: number | null | undefined) => (n == null ? "—" : formatarMoeda(n));

  return (
    <Card className={cn("p-6", temGrupo && "border-teal-300")}>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-sm font-semibold text-foreground">
            Decisão em conjunto{temGrupo && nomeGrupo ? ` — grupo ${nomeGrupo}` : ""}
          </h2>
          <p className="mt-1 text-xs text-foreground/55">
            Vincule os clientes que precisam ser decididos juntos (ex.: a clínica e os sócios na pessoa física). Valores
            em {ano}: tributos pagos no ano, somando PJ e pessoa física.
          </p>
        </div>
        <div className="flex w-full max-w-md flex-col gap-2 sm:w-auto">
          <div className="flex items-center gap-2">
            <div className="relative flex-1">
              <input
                value={busca}
                onChange={(ev) => {
                  setBusca(ev.target.value);
                  setAberta(true);
                }}
                onFocus={() => setAberta(true)}
                onBlur={() => setTimeout(() => setAberta(false), 150)}
                onKeyDown={(ev) => {
                  if (ev.key === "Enter") {
                    ev.preventDefault();
                    if (sugestoes[0]) {
                      setEscolhidos((s) => [...s, sugestoes[0]]);
                      setBusca("");
                    }
                  }
                }}
                placeholder="Buscar cliente por nome ou código"
                aria-label="Buscar cliente para vincular"
                className="h-9 w-full min-w-[260px] rounded-lg border border-border bg-surface px-3 text-sm text-foreground outline-none focus:border-brand focus:ring-4 focus:ring-brand/15"
              />
              {aberta && sugestoes.length > 0 && (
                <ul className="absolute left-0 top-10 z-20 max-h-80 w-[460px] max-w-[90vw] overflow-y-auto overflow-x-hidden rounded-lg border border-border bg-surface py-1 shadow-lg">
                  {sugestoes.map((c) => (
                    <li key={c.id}>
                      <button
                        type="button"
                        onMouseDown={(ev) => ev.preventDefault()}
                        onClick={() => {
                          setEscolhidos((s) => [...s, c]);
                          setBusca("");
                        }}
                        title={c.grupo ? `Já está no grupo ${c.grupo} — vincular junta os dois grupos` : undefined}
                        className={cn(
                          "flex w-full items-baseline gap-2 px-3 py-1.5 text-left text-sm hover:bg-surface-muted",
                          c.grupo && "bg-surface-muted/60",
                        )}
                      >
                        <span className="w-10 shrink-0 text-xs text-foreground/45">{c.codigo ? `#${c.codigo}` : "—"}</span>
                        <span className={c.grupo ? "text-foreground/40" : "text-foreground"}>
                          {c.nome}
                          {c.grupo && (
                            <span className="ml-1.5 inline-block rounded bg-foreground/10 px-1.5 py-0.5 text-[10px] font-medium text-foreground/55">
                              já no grupo {c.grupo}
                            </span>
                          )}
                        </span>
                      </button>
                    </li>
                  ))}
                </ul>
              )}
              {aberta && busca.trim() && sugestoes.length === 0 && (
                <div className="absolute left-0 right-0 top-10 z-20 rounded-lg border border-border bg-surface px-3 py-2 text-sm text-foreground/55 shadow-lg">
                  Nenhum cliente encontrado.
                </div>
              )}
            </div>
            <button
              type="button"
              disabled={pendente || !escolhidos.length}
              onClick={() =>
                rodar(
                  () => vincularEmpresasReforma(companyId, "", escolhidos.map((c) => c.id)),
                  () => setEscolhidos([]),
                )
              }
              className="h-9 shrink-0 rounded-lg bg-teal-700 px-3 text-sm font-medium text-white hover:bg-teal-800 disabled:opacity-50"
            >
              {pendente ? "Salvando…" : escolhidos.length > 1 ? `Vincular (${escolhidos.length})` : "Vincular"}
            </button>
          </div>
          {escolhidos.some((c) => c.grupo) && (
            <p className="text-xs font-medium text-warning">
              Atenção: {escolhidos.filter((c) => c.grupo).map((c) => c.nome).join(", ")} já{" "}
              {escolhidos.filter((c) => c.grupo).length > 1 ? "estão" : "está"} em outro grupo — vincular junta os grupos
              num só.
            </p>
          )}
          {escolhidos.length > 0 && (
            <div className="flex flex-wrap gap-1.5">
              {escolhidos.map((c) => (
                <span
                  key={c.id}
                  className="inline-flex items-center gap-1 rounded-full border border-teal-300 bg-teal-50 py-0.5 pl-2.5 pr-1 text-xs font-medium text-teal-900"
                >
                  {c.codigo ? `#${c.codigo} ` : ""}
                  {c.nome}
                  <button
                    type="button"
                    aria-label={`Remover ${c.nome}`}
                    onClick={() => setEscolhidos((s) => s.filter((x) => x.id !== c.id))}
                    className="rounded-full px-1 text-teal-700 hover:bg-teal-100"
                  >
                    ×
                  </button>
                </span>
              ))}
            </div>
          )}
        </div>
      </div>
      {msg?.error && <p className="mt-2 text-sm text-danger">{msg.error}</p>}
      {msg?.ok && <p className="mt-2 text-sm text-success">{msg.ok}</p>}

      {temGrupo && total && (
        <>
          {total.alertaLimite && (
            <div className="mt-4 rounded-lg border border-danger/40 bg-danger/10 px-4 py-2.5 text-sm font-medium text-danger">
              {total.alertaLimite}
            </div>
          )}
          <div className="mt-4 overflow-x-auto">
            <table className="w-full min-w-[900px] text-sm">
              <thead>
                <tr className="border-b border-border text-left text-xs text-foreground/55">
                  <th className="px-3 py-2 font-medium">Cliente</th>
                  <th className="px-3 py-2 font-medium">Regime</th>
                  <th className="px-3 py-2 text-right font-medium">Receita 12m</th>
                  <th className="px-3 py-2 text-right font-medium">Hoje (2026)</th>
                  <th className="px-3 py-2 text-right font-medium">{ano} (mesmo regime)</th>
                  <th className="px-3 py-2 font-medium">Melhor opção em {ano}</th>
                  <th className="px-3 py-2 font-medium">Decisão marcada</th>
                  <th className="px-3 py-2" />
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {membros.map((m) => (
                  <tr key={m.id} className={m.id === companyId ? "bg-teal-50/60" : undefined}>
                    <td className="px-3 py-2">
                      <Link href={`/admin/reforma-tributaria/${m.id}${linkExtra}`} className="font-medium text-foreground hover:underline">
                        {m.codigo ? <span className="text-foreground/45">#{m.codigo} </span> : null}
                        {m.nome}
                      </Link>
                      <div className="text-xs text-foreground/50">{m.status}</div>
                    </td>
                    <td className="px-3 py-2 text-foreground/70">{m.regime}</td>
                    <td className="px-3 py-2 text-right tabular-nums">{m.receita > 0 ? formatarMoeda(m.receita) : "sem receita"}</td>
                    <td className="px-3 py-2 text-right tabular-nums">{v(m.hoje)}</td>
                    <td className="px-3 py-2 text-right tabular-nums">{v(m.noAno)}</td>
                    <td className="px-3 py-2">
                      {m.melhor ? (
                        <>
                          <div className="text-xs font-medium text-foreground">{m.melhor.rotulo}</div>
                          <div className="text-xs tabular-nums text-foreground/60">{formatarMoeda(m.melhor.valor)}</div>
                        </>
                      ) : (
                        "—"
                      )}
                    </td>
                    <td className="px-3 py-2">
                      {m.decidido ? (
                        <>
                          <div className="text-xs font-semibold text-yellow-800">{m.decidido.rotulo}</div>
                          <div className="text-xs tabular-nums text-foreground/60">{formatarMoeda(m.decidido.valor)}</div>
                        </>
                      ) : (
                        <span className="text-xs text-foreground/45">manter / a definir</span>
                      )}
                    </td>
                    <td className="px-3 py-2 text-right">
                      <button
                        type="button"
                        disabled={pendente}
                        onClick={() => {
                          if (confirm(`Tirar ${m.nome} do grupo?`)) rodar(() => desvincularEmpresaReforma(m.id));
                        }}
                        className="text-xs font-medium text-foreground/50 hover:text-danger hover:underline"
                      >
                        Tirar do grupo
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr className="border-t-2 border-teal-600 bg-teal-50 font-semibold">
                  <td className="px-3 py-2.5 text-teal-900" colSpan={2}>
                    Total do grupo ({membros.length})
                  </td>
                  <td className="px-3 py-2.5 text-right tabular-nums">{formatarMoeda(total.receitaPj)} <span className="text-xs font-normal text-foreground/50">PJ</span></td>
                  <td className="px-3 py-2.5 text-right tabular-nums">{formatarMoeda(total.hoje)}</td>
                  <td className="px-3 py-2.5 text-right tabular-nums">{formatarMoeda(total.noAno)}</td>
                  <td className="px-3 py-2.5 tabular-nums">
                    {formatarMoeda(total.melhor)}
                    {total.noAno - total.melhor > 1 && (
                      <div className="text-xs font-medium text-success">−{formatarMoeda(total.noAno - total.melhor)}/ano</div>
                    )}
                  </td>
                  <td className="px-3 py-2.5 tabular-nums">
                    {formatarMoeda(total.comDecisoes)}
                    {Math.abs(total.noAno - total.comDecisoes) > 1 && (
                      <div className={cn("text-xs font-medium", total.comDecisoes < total.noAno ? "text-success" : "text-danger")}>
                        {total.comDecisoes < total.noAno ? "−" : "+"}
                        {formatarMoeda(Math.abs(total.noAno - total.comDecisoes))}/ano
                      </div>
                    )}
                  </td>
                  <td />
                </tr>
              </tfoot>
            </table>
          </div>
          <div className="mt-4 flex flex-wrap items-center gap-2 text-sm">
            <span className="text-foreground/60">Aplicar o mesmo status a todo o grupo:</span>
            <select
              value={statusGrupo}
              onChange={(ev) => setStatusGrupo(ev.target.value as StatusAnalise | "")}
              aria-label="Status para o grupo"
              className="h-9 rounded-lg border border-border bg-surface px-2 text-sm text-foreground"
            >
              <option value="">Escolha…</option>
              {(Object.keys(ROTULO_STATUS) as StatusAnalise[]).map((s) => (
                <option key={s} value={s}>
                  {ROTULO_STATUS[s]}
                </option>
              ))}
            </select>
            <button
              type="button"
              disabled={pendente || !statusGrupo}
              onClick={() => statusGrupo && rodar(() => marcarStatusGrupoReforma(companyId, statusGrupo), () => setStatusGrupo(""))}
              className="h-9 rounded-lg border border-teal-700 px-3 font-medium text-teal-800 hover:bg-teal-50 disabled:opacity-50"
            >
              Aplicar
            </button>
            <span className="text-xs text-foreground/45">
              &quot;Melhor opção&quot; soma a melhor de cada um isolado; &quot;Decisão marcada&quot; usa a mudança marcada em cada análise.
            </span>
          </div>
        </>
      )}
    </Card>
  );
}
