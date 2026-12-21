"use client";

import { useMemo, useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  AlertTriangle,
  ArrowDownLeft,
  ArrowUpRight,
  Check,
  ChevronDown,
  Clock,
  History,
  Megaphone,
  MoreHorizontal,
  Quote,
  RotateCcw,
} from "lucide-react";
import { cn } from "@/lib/cn";
import {
  adiarCombinado,
  cancelarCombinado,
  carregarEventosCombinado,
  comentarCombinado,
  concluirCombinado,
  editarCombinado,
  reabrirCombinado,
  registrarCobranca,
} from "@/lib/actions/relacionamento-combinados";
import type { Combinado, EventoCombinado } from "@/lib/relacionamento-combinados";
import { campo, Erro } from "./ui";

const CANAIS = [
  { id: "WHATSAPP", rotulo: "WhatsApp" },
  { id: "EMAIL", rotulo: "E-mail" },
  { id: "TELEFONE", rotulo: "Telefone" },
  { id: "REUNIAO", rotulo: "Reunião" },
  { id: "OUTRO", rotulo: "Outro" },
] as const;

const EVENTO: Record<EventoCombinado["tipo"], string> = {
  COBRANCA: "Cobrou",
  ADIAMENTO: "Novo prazo",
  CONCLUIDO: "Concluiu",
  CANCELADO: "Cancelou",
  REABERTO: "Reabriu",
  NOTA: "Nota",
};

function hoje() {
  return new Date(Date.now() - 3 * 3_600_000).toISOString().slice(0, 10);
}

function somaDias(iso: string, dias: number) {
  return new Date(new Date(`${iso}T12:00:00`).getTime() + dias * 86_400_000).toISOString().slice(0, 10);
}

function dataBr(iso: string | null, ano = false) {
  if (!iso) return "—";
  const [a, m, d] = iso.slice(0, 10).split("-");
  return ano ? `${d}/${m}/${a}` : `${d}/${m}`;
}

function diasEntre(de: string, ate: string) {
  return Math.round((new Date(`${ate}T12:00:00`).getTime() - new Date(`${de}T12:00:00`).getTime()) / 86_400_000);
}

function rotuloPrazo(c: Combinado, h: string) {
  if (!c.prazo) return { texto: "sem prazo", cor: "text-foreground/45" };
  if (c.situacao !== "ABERTO") return { texto: dataBr(c.prazo), cor: "text-foreground/45" };
  const d = diasEntre(h, c.prazo);
  if (d < 0) return { texto: `venceu há ${-d} dia${d === -1 ? "" : "s"}`, cor: "text-danger font-medium" };
  if (d === 0) return { texto: "vence hoje", cor: "text-warning font-medium" };
  if (d === 1) return { texto: "vence amanhã", cor: "text-warning" };
  return { texto: `até ${dataBr(c.prazo)}`, cor: "text-foreground/60" };
}

type Painel = "cobrar" | "adiar" | "mais" | null;

function LinhaCombinado({
  c,
  equipe,
  mostrarEmpresa,
  esconderInterno,
  ocultarEmpresaId,
}: {
  c: Combinado;
  equipe: { id: string; nome: string }[];
  mostrarEmpresa: boolean;
  esconderInterno: boolean;
  ocultarEmpresaId?: string;
}) {
  const router = useRouter();
  const [painel, setPainel] = useState<Painel>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [pendente, startTransition] = useTransition();
  const [canal, setCanal] = useState<(typeof CANAIS)[number]["id"]>("WHATSAPP");
  const [nota, setNota] = useState("");
  const [novoPrazo, setNovoPrazo] = useState("");
  const [eventos, setEventos] = useState<EventoCombinado[] | null>(null);
  const h = hoje();
  const prazo = rotuloPrazo(c, h);
  const aberto = c.situacao === "ABERTO";
  const cobrar = c.lado === "CLIENTE" && c.acompanhamento !== "ACOMPANHAR";

  function rodar(acao: () => Promise<{ error?: string }>) {
    setErro(null);
    startTransition(async () => {
      const r = await acao();
      if (r.error) return setErro(r.error);
      setPainel(null);
      setNota("");
      setNovoPrazo("");
      setEventos(null);
      router.refresh();
    });
  }

  function abrir(p: Painel) {
    setErro(null);
    setNota("");
    setNovoPrazo("");
    setPainel(painel === p ? null : p);
    if (p === "mais" && eventos === null) {
      startTransition(async () => setEventos(await carregarEventosCombinado(c.id)));
    }
  }

  return (
    <li className={cn("rounded-lg border bg-surface", c.atrasado ? "border-danger/40" : "border-border", !aberto && "opacity-70")}>
      <div className="flex items-start gap-3 p-3">
        <button
          type="button"
          disabled={pendente}
          onClick={() => rodar(() => (aberto ? concluirCombinado(c.id) : reabrirCombinado(c.id)))}
          className={cn(
            "mt-0.5 flex h-5 w-5 shrink-0 cursor-pointer items-center justify-center rounded-full border transition-colors",
            aberto ? "border-foreground/30 hover:border-success hover:bg-success-soft" : "border-success bg-success text-white",
          )}
          title={aberto ? "Concluir" : "Reabrir"}
          aria-label={aberto ? "Concluir combinado" : "Reabrir combinado"}
        >
          {!aberto && <Check className="h-3 w-3" />}
        </button>

        <div className="min-w-0 flex-1">
          <p className={cn("text-sm font-medium text-foreground", c.situacao === "CANCELADO" && "line-through")}>{c.texto}</p>
          <p className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-foreground/55">
            {mostrarEmpresa && (
              <span
                className={cn(
                  "rounded px-1.5 py-px text-[10px] font-semibold uppercase tracking-wide",
                  c.lado === "NOS" ? "bg-brand-soft text-brand" : "bg-warning-soft text-warning",
                )}
              >
                {c.lado === "NOS" ? "nós" : "cliente"}
              </span>
            )}
            {(mostrarEmpresa || (ocultarEmpresaId && c.companyId !== ocultarEmpresaId)) && (
              <Link href={`/admin/relacionamento/${c.companyId}`} className="font-medium text-foreground/75 hover:text-brand hover:underline">
                {c.codigo ? `#${c.codigo} ` : ""}
                {c.empresa}
              </Link>
            )}
            {!esconderInterno && <span>{c.responsavelNome ? c.responsavelNome.split(" ")[0] : "sem dono"}</span>}
            <span className={prazo.cor}>{prazo.texto}</span>
            {c.lado === "CLIENTE" && !esconderInterno && (
              <span className={cobrar ? "text-warning" : "text-foreground/45"}>
                {cobrar
                  ? c.cobrancas > 0
                    ? `cobrado ${c.cobrancas}x · último ${dataBr(c.ultimaCobrancaEm)}`
                    : "a cobrar"
                  : "só acompanhar"}
              </span>
            )}
            {c.situacao === "CONCLUIDO" && <span className="text-success">concluído {dataBr(c.concluidoEm)}</span>}
            {c.situacao === "CANCELADO" && <span>cancelado</span>}
            <Link
              href={`/admin/relacionamento/reunioes/${c.reuniaoId}`}
              className="inline-flex items-center gap-0.5 text-foreground/40 hover:text-brand"
              title={c.reuniaoTitulo}
            >
              <Quote className="h-3 w-3" /> reunião {dataBr(c.reuniaoData)}
            </Link>
          </p>
        </div>

        {aberto && (
          <div className="flex shrink-0 items-center gap-1">
            {cobrar && !esconderInterno && (
              <button
                type="button"
                onClick={() => abrir("cobrar")}
                className={cn(
                  "inline-flex h-7 cursor-pointer items-center gap-1 rounded-md px-2 text-xs font-medium",
                  painel === "cobrar" ? "bg-warning-soft text-warning" : "text-foreground/55 hover:bg-surface-muted hover:text-foreground",
                )}
              >
                <Megaphone className="h-3.5 w-3.5" /> Cobrei
              </button>
            )}
            <button
              type="button"
              onClick={() => abrir("adiar")}
              className={cn(
                "inline-flex h-7 cursor-pointer items-center gap-1 rounded-md px-2 text-xs font-medium",
                painel === "adiar" ? "bg-brand-soft text-brand" : "text-foreground/55 hover:bg-surface-muted hover:text-foreground",
              )}
            >
              <Clock className="h-3.5 w-3.5" /> Adiar
            </button>
          </div>
        )}
        <button
          type="button"
          onClick={() => abrir("mais")}
          className={cn(
            "inline-flex h-7 w-7 shrink-0 cursor-pointer items-center justify-center rounded-md",
            painel === "mais" ? "bg-surface-muted text-foreground" : "text-foreground/40 hover:bg-surface-muted hover:text-foreground",
          )}
          aria-label="Mais opções e histórico"
        >
          <MoreHorizontal className="h-4 w-4" />
        </button>
      </div>

      {painel === "cobrar" && (
        <div className="flex flex-col gap-2 border-t border-border bg-warning-soft/30 p-3">
          <div className="grid gap-2 sm:grid-cols-[150px_minmax(0,1fr)_160px]">
            <select value={canal} onChange={(e) => setCanal(e.target.value as typeof canal)} className={campo("h-8 cursor-pointer text-xs")}>
              {CANAIS.map((k) => (
                <option key={k.id} value={k.id}>
                  {k.rotulo}
                </option>
              ))}
            </select>
            <input value={nota} onChange={(e) => setNota(e.target.value)} placeholder="O que ele respondeu (opcional)" className={campo("h-8 text-xs")} />
            <input
              type="date"
              value={novoPrazo}
              min={h}
              onChange={(e) => setNovoPrazo(e.target.value)}
              title="Se o cliente prometeu nova data"
              className={campo("h-8 text-xs")}
            />
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={pendente}
              onClick={() => rodar(() => registrarCobranca({ itemId: c.id, canal, nota: nota || undefined, novoPrazo: novoPrazo || undefined }))}
              className="h-8 cursor-pointer rounded-lg bg-brand px-3 text-xs font-medium text-brand-foreground hover:bg-brand-hover disabled:opacity-60"
            >
              Registrar cobrança
            </button>
            <span className="text-[11px] text-foreground/50">A data é opcional: preencha se o cliente prometeu um novo prazo.</span>
          </div>
        </div>
      )}

      {painel === "adiar" && (
        <div className="flex flex-col gap-2 border-t border-border bg-brand-soft/30 p-3">
          <div className="flex flex-wrap gap-1.5">
            {[3, 7, 15, 30].map((d) => {
              const v = somaDias(h, d);
              return (
                <button
                  key={d}
                  type="button"
                  onClick={() => setNovoPrazo(v)}
                  className={cn(
                    "h-7 cursor-pointer rounded-md border px-2 text-xs",
                    novoPrazo === v ? "border-brand bg-brand-soft text-brand" : "border-border text-foreground/60 hover:bg-surface-muted",
                  )}
                >
                  +{d} dias
                </button>
              );
            })}
          </div>
          <div className="grid gap-2 sm:grid-cols-[160px_minmax(0,1fr)_auto]">
            <input type="date" value={novoPrazo} min={h} onChange={(e) => setNovoPrazo(e.target.value)} className={campo("h-8 text-xs")} />
            <input value={nota} onChange={(e) => setNota(e.target.value)} placeholder="Motivo do novo prazo" className={campo("h-8 text-xs")} />
            <button
              type="button"
              disabled={pendente || !novoPrazo}
              onClick={() => rodar(() => adiarCombinado(c.id, novoPrazo, nota))}
              className="h-8 cursor-pointer rounded-lg bg-brand px-3 text-xs font-medium text-brand-foreground hover:bg-brand-hover disabled:opacity-50"
            >
              Salvar prazo
            </button>
          </div>
        </div>
      )}

      {painel === "mais" && (
        <div className="flex flex-col gap-3 border-t border-border bg-surface-muted/40 p-3">
          {!esconderInterno && (
            <div className="grid gap-2 sm:grid-cols-2">
              <label className="flex flex-col gap-1 text-[11px] font-medium text-foreground/55">
                Dono
                <select
                  value={c.responsavelId ?? ""}
                  disabled={pendente}
                  onChange={(e) => e.target.value && rodar(() => editarCombinado({ itemId: c.id, responsavelId: e.target.value }))}
                  className={campo("h-8 cursor-pointer text-xs")}
                >
                  {!c.responsavelId && <option value="">sem dono</option>}
                  {equipe.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.nome}
                    </option>
                  ))}
                </select>
              </label>
              {c.lado === "CLIENTE" && (
                <label className="flex flex-col gap-1 text-[11px] font-medium text-foreground/55">
                  Acompanhamento
                  <select
                    value={c.acompanhamento ?? "COBRAR"}
                    disabled={pendente}
                    onChange={(e) => rodar(() => editarCombinado({ itemId: c.id, acompanhamento: e.target.value as "COBRAR" | "ACOMPANHAR" }))}
                    className={campo("h-8 cursor-pointer text-xs")}
                  >
                    <option value="COBRAR">Cobrar o cliente</option>
                    <option value="ACOMPANHAR">Só acompanhar</option>
                  </select>
                </label>
              )}
            </div>
          )}

          <div className="flex flex-wrap items-center gap-2">
            <input value={nota} onChange={(e) => setNota(e.target.value)} placeholder="Nota ou motivo" className={campo("h-8 min-w-[200px] flex-1 text-xs")} />
            <button
              type="button"
              disabled={pendente || nota.trim().length < 2}
              onClick={() => rodar(() => comentarCombinado(c.id, nota))}
              className="h-8 cursor-pointer rounded-lg border border-border bg-surface px-3 text-xs font-medium text-foreground/70 hover:bg-surface-muted disabled:opacity-50"
            >
              Anotar
            </button>
            {aberto ? (
              <button
                type="button"
                disabled={pendente || nota.trim().length < 3}
                onClick={() => rodar(() => cancelarCombinado(c.id, nota))}
                title="Escreva o motivo no campo ao lado"
                className="h-8 cursor-pointer rounded-lg px-3 text-xs font-medium text-danger hover:bg-danger-soft disabled:opacity-40"
              >
                Não vale mais
              </button>
            ) : (
              <button
                type="button"
                disabled={pendente}
                onClick={() => rodar(() => reabrirCombinado(c.id))}
                className="inline-flex h-8 cursor-pointer items-center gap-1 rounded-lg px-3 text-xs font-medium text-foreground/60 hover:bg-surface-muted"
              >
                <RotateCcw className="h-3.5 w-3.5" /> Reabrir
              </button>
            )}
          </div>

          <div>
            <p className="mb-1.5 flex items-center gap-1 text-[11px] font-medium uppercase tracking-wide text-foreground/45">
              <History className="h-3 w-3" /> Histórico
            </p>
            {eventos === null ? (
              <p className="text-xs text-foreground/45">Carregando…</p>
            ) : eventos.length === 0 ? (
              <p className="text-xs text-foreground/45">Nada registrado ainda. Combinado na reunião de {dataBr(c.reuniaoData, true)}.</p>
            ) : (
              <ul className="flex flex-col gap-1">
                {eventos.map((e) => (
                  <li key={e.id} className="text-xs text-foreground/65">
                    <span className="font-mono text-foreground/40">{dataBr(e.em)}</span> · <span className="font-medium">{EVENTO[e.tipo]}</span>
                    {e.canal ? ` por ${CANAIS.find((k) => k.id === e.canal)?.rotulo ?? e.canal}` : ""}
                    {e.prazoNovo ? ` → ${dataBr(e.prazoNovo)}` : ""}
                    {e.nota ? ` — ${e.nota}` : ""}
                    {e.autor ? <span className="text-foreground/40"> ({e.autor.split(" ")[0]})</span> : null}
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
      )}
      {erro && (
        <div className="px-3 pb-3">
          <Erro texto={erro} />
        </div>
      )}
    </li>
  );
}

type Grupo = { chave: string; titulo: string; icone: typeof Clock; cor: string; itens: Combinado[] };

export function agrupar(lista: Combinado[]): Grupo[] {
  const h = hoje();
  const semana = somaDias(h, 7);
  const g: Grupo[] = [
    { chave: "atrasados", titulo: "Atrasados", icone: AlertTriangle, cor: "text-danger", itens: [] },
    { chave: "semana", titulo: "Hoje e próximos 7 dias", icone: Clock, cor: "text-warning", itens: [] },
    { chave: "proximos", titulo: "Mais adiante", icone: Clock, cor: "text-foreground/55", itens: [] },
    { chave: "fechados", titulo: "Concluídos e cancelados (recentes)", icone: Check, cor: "text-success", itens: [] },
  ];
  for (const c of lista) {
    if (c.situacao !== "ABERTO") g[3].itens.push(c);
    else if (c.atrasado) g[0].itens.push(c);
    else if (!c.prazo || c.prazo > semana) g[2].itens.push(c);
    else g[1].itens.push(c);
  }
  g[3].itens.sort((a, b) => (b.concluidoEm ?? "").localeCompare(a.concluidoEm ?? ""));
  return g;
}

/** Lista agrupada por urgência. Na central mostra a empresa; na página do cliente, não. */
export function ListaCombinados({
  combinados,
  equipe,
  mostrarEmpresa,
  esconderInterno = false,
  fechadosAbertos = false,
  ocultarEmpresaId,
  vazio,
}: {
  combinados: Combinado[];
  equipe: { id: string; nome: string }[];
  mostrarEmpresa: boolean;
  esconderInterno?: boolean;
  fechadosAbertos?: boolean;
  /** Na página do cliente: mostra a empresa só nos combinados de outra empresa do mesmo sócio. */
  ocultarEmpresaId?: string;
  vazio: string;
}) {
  const grupos = useMemo(() => agrupar(combinados), [combinados]);
  const [verFechados, setVerFechados] = useState(fechadosAbertos);
  const abertos = combinados.filter((c) => c.situacao === "ABERTO").length;

  if (combinados.length === 0) {
    return <div className="rounded-lg border border-dashed border-border p-5 text-center text-sm text-foreground/55">{vazio}</div>;
  }

  return (
    <div className="flex flex-col gap-4">
      {abertos === 0 && <div className="rounded-lg bg-success-soft px-3 py-2 text-sm text-success">Nada em aberto.</div>}
      {grupos.map((g) => {
        if (g.itens.length === 0) return null;
        const fechado = g.chave === "fechados";
        const Icone = g.icone;
        return (
          <div key={g.chave}>
            <button
              type="button"
              onClick={() => fechado && setVerFechados((v) => !v)}
              className={cn("mb-2 flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide", g.cor, fechado && "cursor-pointer")}
            >
              <Icone className="h-3.5 w-3.5" /> {g.titulo} · {g.itens.length}
              {fechado && <ChevronDown className={cn("h-3.5 w-3.5 transition-transform", verFechados && "rotate-180")} />}
            </button>
            {(!fechado || verFechados) && (
              <ul className="flex flex-col gap-2">
                {g.itens.map((c) => (
                  <LinhaCombinado key={`${c.id}-${c.situacao}-${c.prazo}-${c.cobrancas}-${c.responsavelId}-${c.acompanhamento}`} c={c} equipe={equipe} mostrarEmpresa={mostrarEmpresa} esconderInterno={esconderInterno} ocultarEmpresaId={ocultarEmpresaId} />
                ))}
              </ul>
            )}
          </div>
        );
      })}
    </div>
  );
}

export function SeloLado({ lado }: { lado: Combinado["lado"] }) {
  return lado === "NOS" ? (
    <span className="inline-flex items-center gap-1 text-brand">
      <ArrowUpRight className="h-3.5 w-3.5" /> Nós prometemos
    </span>
  ) : (
    <span className="inline-flex items-center gap-1 text-warning">
      <ArrowDownLeft className="h-3.5 w-3.5" /> Cliente ficou de fazer
    </span>
  );
}
