"use client";

import Link from "next/link";
import { useMemo, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Card } from "@/components/ui/Card";
import { cn } from "@/lib/cn";
import { somarMeses } from "@/lib/tarefas-comum";
import {
  LISTA_CLASSE,
  LISTA_ROTULO,
  NOME_ANALISTA,
  OCUPACOES,
  brl,
  codigoPagamento,
  competenciaDaData,
  dataBr,
  mesCurto,
  rotuloMes,
  type Conta,
  type Lista,
} from "@/lib/carne-leao/comum";
import type { ArquivoMes, LancamentoMes, MesCliente } from "@/lib/carne-leao/painel";
import { aceito, baixarDaRota, enviarArquivo } from "@/lib/carne-leao/upload-cliente";
import {
  aceitarSugestoesAction,
  conferirAction,
  decidirLancamentoAction,
  descartarLancamentoAction,
  ignorarArquivoAction,
  lancamentoManualAction,
  lerArquivoAction,
  marcarMesAction,
  moverParaMesDaDataAction,
  puxarNotasAction,
  registrarArquivosAction,
} from "@/lib/actions/carne-leao";
import { AslanAvatar } from "../../AslanAvatar";

type Msg = { ok?: string; erro?: string; lista?: string[] } | null;

const ANO_COR: Record<MesCliente["ano"][number]["estado"], string> = {
  lancado: "bg-teal-700",
  historico: "bg-teal-300",
  andamento: "bg-blue-500",
  pendente: "bg-amber-500",
  sem_movimento: "bg-slate-300",
  vazio: "bg-transparent",
};
const ANO_TITULO: Record<MesCliente["ano"][number]["estado"], string> = {
  lancado: "lançado no eCAC",
  historico: "histórico importado",
  andamento: "em andamento",
  pendente: "com pendências",
  sem_movimento: "sem movimento",
  vazio: "nada ainda",
};

const STATUS_ARQ: Record<string, { rotulo: string; classe: string }> = {
  ENVIADO: { rotulo: "na fila", classe: "bg-violet-50 text-violet-700 dark:bg-violet-950 dark:text-violet-300" },
  LENDO: { rotulo: "lendo…", classe: "bg-violet-50 text-violet-700 dark:bg-violet-950 dark:text-violet-300" },
  LIDO: { rotulo: "lido", classe: "bg-emerald-50 text-emerald-700 dark:bg-emerald-950 dark:text-emerald-300" },
  ERRO: { rotulo: "erro", classe: "bg-rose-50 text-rose-700 dark:bg-rose-950 dark:text-rose-300" },
  IGNORADO: { rotulo: "ignorado", classe: "bg-slate-100 text-slate-500 dark:bg-slate-800" },
};

function Pill({ lista, children }: { lista: Lista; children: React.ReactNode }) {
  return <span className={cn("inline-flex max-w-full items-center truncate rounded-full px-2 py-0.5 text-[11px] font-semibold", LISTA_CLASSE[lista])}>{children}</span>;
}

function SelectConta({ contas, value, onChange, className }: { contas: Conta[]; value: string; onChange: (v: string) => void; className?: string }) {
  const grupos: [Lista, string][] = [
    ["P10", "Dedutíveis (P10)"],
    ["P11", "Não dedutíveis (P11)"],
    ["FORA", "Fora do livro-caixa"],
  ];
  return (
    <select value={value} onChange={(e) => onChange(e.target.value)} className={cn("h-8 rounded-lg border border-border bg-surface px-2 text-xs", className)}>
      <option value="">Escolha a conta…</option>
      {grupos.map(([g, r]) => (
        <optgroup key={g} label={r}>
          {contas
            .filter((c) => c.lista === g && c.ativa)
            .map((c) => (
              <option key={c.id} value={c.id}>
                {c.descricao}
                {c.codigo_ecac ? ` · ${c.codigo_ecac}` : ""}
              </option>
            ))}
        </optgroup>
      ))}
    </select>
  );
}

export function MesClienteView({ mes, podeEditar }: { mes: MesCliente; podeEditar: boolean }) {
  const router = useRouter();
  const { cliente, competencia, comp, contas, arquivos, lancamentos, notasEmitidas, ano, eventos } = mes;
  const porId = useMemo(() => new Map(contas.map((c) => [c.id, c])), [contas]);
  const porChave = useMemo(() => new Map(contas.map((c) => [c.chave, c])), [contas]);
  const arqPorId = useMemo(() => new Map(arquivos.map((a) => [a.id, a])), [arquivos]);

  const [pendente, iniciar] = useTransition();
  const [progresso, setProgresso] = useState<string | null>(null);
  const [msg, setMsg] = useState<Msg>(null);
  const [selecionado, setSelecionado] = useState<string | null>(() => lancamentos.find((l) => l.situacao === "PENDENTE")?.id ?? lancamentos[0]?.id ?? null);
  const [arquivoAberto, setArquivoAberto] = useState<string | null>(null);
  const [editando, setEditando] = useState<string | null>(null);
  const [manual, setManual] = useState(false);
  const [abertos, setAbertos] = useState<Set<string>>(new Set());
  const [arrastando, setArrastando] = useState(false);
  const [verArquivos, setVerArquivos] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  const ativos = lancamentos.filter((l) => l.situacao !== "DESCARTADO");
  const pendentes = ativos.filter((l) => l.situacao === "PENDENTE");
  const resolvidos = ativos.filter((l) => l.situacao !== "PENDENTE");
  const descartados = lancamentos.filter((l) => l.situacao === "DESCARTADO");
  const listaDe = (l: LancamentoMes): Lista => (l.conta_id ? (porId.get(l.conta_id)?.lista ?? "P10") : l.codigo_ecac_historico?.startsWith("P11") ? "P11" : "P10");
  const tot = (lista: Lista) => ativos.filter((l) => listaDe(l) === lista).reduce((s, l) => s + l.valor + (l.multa ?? 0) + (l.juros ?? 0), 0);
  const qtd = (lista: Lista) => ativos.filter((l) => listaDe(l) === lista).length;
  const fila = arquivos.filter((a) => a.status === "ENVIADO" || a.status === "LENDO" || a.status === "ERRO");
  const custo = arquivos.reduce((s, a) => s + Number(a.ia_custo_usd ?? 0), 0) + Number(comp?.aslan_custo_usd ?? 0);
  const conferido = !!comp?.aslan_conferido_em && comp.aslan_conferido_em >= comp.alterado_em;
  const historico = comp?.origem === "HISTORICO";

  const sel = lancamentos.find((l) => l.id === selecionado) ?? null;
  const arqSel = arquivoAberto ? arqPorId.get(arquivoAberto) : sel?.arquivo_id ? arqPorId.get(sel.arquivo_id) : null;

  const rodar = (fn: () => Promise<{ error?: string } | object>, ok: string) =>
    iniciar(async () => {
      setMsg(null);
      const r = (await fn()) as { error?: string };
      if (r && "error" in r && r.error) setMsg({ erro: r.error });
      else setMsg({ ok });
      router.refresh();
    });

  // ------------------------------------------------------------ upload
  const enviar = (files: File[]) =>
    iniciar(async () => {
      setMsg(null);
      const validos = files.filter(aceito);
      if (!validos.length) return setMsg({ erro: "Envie PDF, JPG, PNG ou WEBP." });
      const enviados = [];
      for (const [i, f] of validos.entries()) {
        setProgresso(`Enviando ${i + 1} de ${validos.length}: ${f.name}`);
        try {
          enviados.push(await enviarArquivo(f));
        } catch (e) {
          setMsg({ erro: `${f.name}: ${e instanceof Error ? e.message : "falha no envio"}` });
        }
      }
      const reg = await registrarArquivosAction({ companyId: cliente.id, competencia, arquivos: enviados });
      if ("error" in reg) {
        setProgresso(null);
        return setMsg({ erro: reg.error });
      }
      let lancs = 0;
      let pend = 0;
      let erros = 0;
      for (const [i, id] of reg.ids.entries()) {
        setProgresso(`${NOME_ANALISTA} lendo ${i + 1} de ${reg.ids.length}…`);
        const r = await lerArquivoAction({ arquivoId: id });
        if ("error" in r) erros++;
        else {
          lancs += r.lancamentos;
          pend += r.pendentes;
        }
        router.refresh();
      }
      setProgresso(null);
      setMsg({
        ok: `${reg.ids.length} arquivo(s) lido(s): ${lancs} lançamento(s), ${pend} para você${erros ? `, ${erros} com erro` : ""}.${reg.repetidos.length ? ` Já estavam aqui: ${reg.repetidos.join(", ")}.` : ""}`,
      });
      router.refresh();
    });

  const lerFila = () =>
    iniciar(async () => {
      for (const [i, a] of fila.entries()) {
        setProgresso(`${NOME_ANALISTA} lendo ${i + 1} de ${fila.length}…`);
        await lerArquivoAction({ arquivoId: a.id });
      }
      setProgresso(null);
      router.refresh();
    });

  const puxarNotas = () =>
    iniciar(async () => {
      setMsg(null);
      setProgresso("Puxando notas recebidas…");
      const r = await puxarNotasAction({ companyId: cliente.id, competencia });
      if ("error" in r) {
        setProgresso(null);
        return setMsg({ erro: r.error });
      }
      for (const [i, id] of r.ids.entries()) {
        setProgresso(`${NOME_ANALISTA} lendo nota ${i + 1} de ${r.ids.length}…`);
        await lerArquivoAction({ arquivoId: id });
      }
      setProgresso(null);
      setMsg({ ok: r.novas ? `${r.novas} nota(s) recebida(s) puxada(s) e lida(s).` : "Nenhuma nota recebida nova neste mês (rode a busca de notas antes, se precisar)." });
      router.refresh();
    });

  const conferir = (revisao: boolean) =>
    iniciar(async () => {
      if (!comp) return;
      setMsg(null);
      setProgresso(revisao ? "Opus revisando o mês…" : `${NOME_ANALISTA} conferindo o mês…`);
      const r = await conferirAction({ competenciaId: comp.id, revisao });
      setProgresso(null);
      setMsg("error" in r ? { erro: r.error } : { ok: `Conferido: ${r.ajustes} ajuste(s), ${r.faltando} recorrente(s) faltando · US$ ${(r.custoUsd ?? 0).toFixed(3)}.` });
      router.refresh();
    });

  const gerarCsv = () =>
    iniciar(async () => {
      if (!comp) return;
      setMsg(null);
      const r = await baixarDaRota(`/api/carne-leao/csv?competenciaId=${comp.id}`);
      setMsg("error" in r ? { erro: r.error, lista: r.problemas } : { ok: "CSV baixado. Importe no Carnê-Leão Web (Escrituração › Importar) e depois marque como lançado." });
      router.refresh();
    });

  // ------------------------------------------------------------ decisões
  const decidir = (l: LancamentoMes, contaId: string, regra: boolean, edicao?: { data: string; valor: number; descricao: string; contraparte_nome: string | null }) =>
    iniciar(async () => {
      setMsg(null);
      const r = await decidirLancamentoAction({ lancamentoId: l.id, contaId, regra: regra ? { escopo: "CLIENTE", comValor: false } : null, edicao });
      if ("error" in r) return setMsg({ erro: r.error });
      setEditando(null);
      const prox = pendentes.find((p) => p.id !== l.id);
      if (prox) setSelecionado(prox.id);
      setMsg({ ok: `Confirmado${r.regraCriada ? `. Virou regra${r.aplicadaEm ? ` e já resolveu mais ${r.aplicadaEm}` : ""}` : ""}.` });
      router.refresh();
    });

  const aceitarTodas = () => {
    const comSugestao = pendentes.filter((l) => l.sugestao?.conta_chave || l.conta_id);
    if (!window.confirm(`Aceitar a sugestão do ${NOME_ANALISTA} nas ${comSugestao.length} pendência(s)?`)) return;
    rodar(() => aceitarSugestoesAction({ lancamentoIds: comSugestao.map((l) => l.id) }), "Sugestões aceitas.");
  };

  // ------------------------------------------------------------ grupos resolvidos por conta
  const gruposResolvidos = useMemo(() => {
    const m = new Map<string, { titulo: string; lista: Lista; codigo: string | null; itens: LancamentoMes[]; total: number }>();
    for (const l of resolvidos) {
      const c = l.conta_id ? porId.get(l.conta_id) : null;
      const k = c?.id ?? `hist-${l.codigo_ecac_historico ?? "?"}`;
      const g = m.get(k) ?? { titulo: c?.descricao ?? `Código ${l.codigo_ecac_historico ?? "?"}`, lista: c?.lista ?? listaDe(l), codigo: c ? codigoPagamento(c) : l.codigo_ecac_historico, itens: [], total: 0 };
      g.itens.push(l);
      g.total += l.valor + (l.multa ?? 0) + (l.juros ?? 0);
      m.set(k, g);
    }
    const ordem: Record<Lista, number> = { P10: 0, P11: 1, FORA: 2 };
    return [...m.entries()].sort((a, b) => ordem[a[1].lista] - ordem[b[1].lista] || b[1].total - a[1].total);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [resolvidos, porId]);

  const alternar = (k: string) =>
    setAbertos((s) => {
      const n = new Set(s);
      if (n.has(k)) n.delete(k);
      else n.add(k);
      return n;
    });

  const ocupacao = OCUPACOES.find((o) => o.codigo === cliente.codigoOcupacao)?.rotulo;
  const btn = "rounded-lg border border-border bg-surface px-3 py-1.5 text-xs font-medium hover:bg-surface-muted disabled:opacity-40";
  const btnP = "rounded-lg bg-brand px-3 py-1.5 text-xs font-medium text-brand-foreground hover:bg-brand-hover disabled:opacity-40";
  const btnIa = "rounded-lg bg-violet-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-violet-700 disabled:opacity-40";

  return (
    <div className="flex flex-col gap-4">
      {/* Cabeçalho */}
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <div className="text-xs text-foreground/55">
            <Link href={`/carne-leao?competencia=${competencia}`} className="hover:text-brand">
              ‹ Painel
            </Link>
            {[ocupacao, cliente.responsavel ? `responsável ${cliente.responsavel}` : null].filter(Boolean).map((t) => ` · ${t}`)}
            {" · "}
            <Link href={`/carne-leao/clientes/${cliente.id}`} className="hover:text-brand">
              configurar
            </Link>
          </div>
          <h1 className="flex flex-wrap items-baseline gap-x-3 text-xl font-semibold">
            {cliente.nome}
            {cliente.documento && <span className="text-sm font-normal tabular-nums text-foreground/55">{cliente.documento}</span>}
          </h1>
          <div className="mt-2 flex flex-wrap items-center gap-1">
            <Link href={`/carne-leao/${cliente.id}/${somarMeses(competencia, -12)}`} className="px-1 text-xs text-foreground/50 hover:text-brand" title="Ano anterior">
              ‹ {Number(competencia.slice(0, 4)) - 1}
            </Link>
            {ano.map((a, i) => (
              <Link
                key={a.competencia}
                href={`/carne-leao/${cliente.id}/${a.competencia}`}
                title={`${rotuloMes(a.competencia, true)}: ${ANO_TITULO[a.estado]}`}
                className={cn(
                  "relative w-11 rounded-md border py-0.5 text-center text-[11px]",
                  a.competencia === competencia ? "border-brand font-semibold text-brand" : "border-border text-foreground/60 hover:bg-surface-muted",
                )}
              >
                {mesCurto(i + 1)}
                <span className={cn("absolute -bottom-1 left-1/2 h-1.5 w-1.5 -translate-x-1/2 rounded-full", ANO_COR[a.estado])} />
              </Link>
            ))}
            <Link href={`/carne-leao/${cliente.id}/${somarMeses(competencia, 12)}`} className="px-1 text-xs text-foreground/50 hover:text-brand" title="Próximo ano">
              {Number(competencia.slice(0, 4)) + 1} ›
            </Link>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Link href={`/carne-leao/${cliente.id}/ano/${competencia.slice(0, 4)}`} className={btn}>
            Ver o ano
          </Link>
        {podeEditar && !historico && (
          <>
            <button type="button" className={btn} disabled={pendente} onClick={() => setManual((v) => !v)}>
              + Lançamento manual
            </button>
            <button type="button" className={btn} disabled={pendente} onClick={puxarNotas}>
              Puxar notas recebidas
            </button>
            <button type="button" className={btnIa} disabled={pendente || !comp || !ativos.length} onClick={() => conferir(false)}>
              ✦ {NOME_ANALISTA} conferir
            </button>
            <button type="button" className={btn} disabled={pendente || !comp || !ativos.length} onClick={() => conferir(true)} title="Revisão do mês inteiro com o modelo mais forte (Opus)">
              Revisão com Opus
            </button>
            <button type="button" className={btnP} disabled={pendente || !comp} onClick={gerarCsv}>
              Gerar CSV do eCAC
            </button>
          </>
        )}
        </div>
      </div>

      {(progresso || msg) && (
        <div className={cn("rounded-lg border px-3 py-2 text-sm", msg?.erro ? "border-danger/30 bg-danger-soft text-danger" : "border-border bg-surface text-foreground/75")}>
          {progresso ?? msg?.erro ?? msg?.ok}
          {!progresso && msg?.lista?.length ? (
            <ul className="mt-1 list-disc pl-5 text-xs">
              {msg.lista.map((p) => (
                <li key={p}>{p}</li>
              ))}
            </ul>
          ) : null}
        </div>
      )}

      {/* Resumo */}
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Card className="p-4">
          <div className="text-[11px] font-semibold uppercase tracking-wide text-foreground/50">Rendimento do mês</div>
          <div className="text-lg font-semibold tabular-nums">{notasEmitidas.qtd ? brl(notasEmitidas.valor) : "—"}</div>
          <span className="mt-1 inline-flex items-center gap-1 rounded-md bg-brand-soft px-2 py-0.5 text-[11px] text-brand">
            ◉ {notasEmitidas.qtd ? `vindo das notas emitidas (${notasEmitidas.qtd} NFS-e)` : "nenhuma nota emitida encontrada"}
          </span>
          <div className="mt-1.5 text-[11px] leading-snug text-foreground/55">
            No eCAC o rendimento entra pelo Receita Saúde. A partir de 2027 o PF emite nota com CNPJ técnico{cliente.cnpjTecnico ? "" : " (cliente ainda sem CNPJ técnico)"}.
          </div>
        </Card>
        <Card className="p-4">
          <div className="text-[11px] font-semibold uppercase tracking-wide text-foreground/50">Dedutível</div>
          <div className="text-lg font-semibold tabular-nums text-teal-700 dark:text-teal-400">{brl(tot("P10"))}</div>
          <div className="text-xs text-foreground/60">{qtd("P10")} lançamento(s) · vai para o CSV (P10)</div>
        </Card>
        <Card className="p-4">
          <div className="text-[11px] font-semibold uppercase tracking-wide text-foreground/50">Não dedutível</div>
          <div className="text-lg font-semibold tabular-nums text-slate-600 dark:text-slate-300">{brl(tot("P11"))}</div>
          <div className="text-xs text-foreground/60">{qtd("P11")} lançamento(s) · vai para o CSV (P11)</div>
        </Card>
        <Card className="p-4">
          <div className="text-[11px] font-semibold uppercase tracking-wide text-foreground/50">Fora do livro-caixa</div>
          <div className="text-lg font-semibold tabular-nums text-orange-700 dark:text-orange-400">{brl(tot("FORA"))}</div>
          <div className="text-xs text-foreground/60">{qtd("FORA")} despesa(s) pessoal(is) · não vão para o eCAC</div>
        </Card>
      </div>

      {/* Conferência do Aslan */}
      {comp && !historico && (ativos.length > 0 || comp.aslan_resumo) && (
        <Card className="flex gap-3 border-violet-200 bg-violet-50/50 p-4 dark:border-violet-900 dark:bg-violet-950/30">
          <AslanAvatar tamanho={36} />
          <div className="min-w-0 flex-1 text-sm">
            {comp.aslan_resumo ? (
              <>
                <div className="text-foreground/85">{comp.aslan_resumo.resumo}</div>
                {comp.aslan_resumo.faltando.length > 0 && (
                  <div className="mt-1.5 text-xs text-amber-800 dark:text-amber-300">
                    <strong>Faltando este mês:</strong>{" "}
                    {comp.aslan_resumo.faltando.map((f) => `${f.contraparte}${f.valor_medio ? ` (~${brl(f.valor_medio)})` : ""}`).join(" · ")}
                  </div>
                )}
                <div className="mt-1 text-[11px] text-foreground/50">
                  {conferido ? "Conferido" : "Mudou depois da conferência"} em{" "}
                  {new Date(comp.aslan_conferido_em!).toLocaleString("pt-BR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" })} ·{" "}
                  {comp.aslan_modelo?.includes("opus") ? "Opus" : "Sonnet"} · custo do mês US$ {custo.toFixed(3)}
                </div>
              </>
            ) : (
              <div className="text-foreground/70">O {NOME_ANALISTA} ainda não conferiu este mês. A rotina confere sozinha às 8h50 e 12h50, ou clique em &quot;{NOME_ANALISTA} conferir&quot;.</div>
            )}
          </div>
        </Card>
      )}

      {/* Lançamento manual */}
      {manual && podeEditar && <LancamentoManual contas={contas} competencia={competencia} companyId={cliente.id} onFim={() => setManual(false)} />}

      <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_400px]">
        <div className="flex min-w-0 flex-col gap-4">
          {/* Documentos */}
          <Card className="overflow-hidden">
            {podeEditar && !historico && (
              <div
                onDragOver={(e) => {
                  e.preventDefault();
                  setArrastando(true);
                }}
                onDragLeave={() => setArrastando(false)}
                onDrop={(e) => {
                  e.preventDefault();
                  setArrastando(false);
                  enviar(Array.from(e.dataTransfer.files));
                }}
                onClick={() => inputRef.current?.click()}
                className={cn(
                  "m-3 cursor-pointer rounded-xl border-2 border-dashed px-4 py-5 text-center text-sm transition-colors",
                  arrastando ? "border-brand bg-brand-soft" : "border-border bg-surface-muted hover:border-brand/50",
                )}
              >
                <div className="font-medium text-foreground/80">
                  Solte aqui os documentos do mês <span className="text-foreground/50">(PDF, foto do WhatsApp, print do Pix)</span>
                </div>
                <div className="mt-0.5 text-xs text-foreground/55">ou clique para escolher · o {NOME_ANALISTA} lê sozinho assim que sobe</div>
                <input
                  ref={inputRef}
                  type="file"
                  multiple
                  accept="application/pdf,image/jpeg,image/png,image/webp"
                  className="hidden"
                  onChange={(e) => {
                    enviar(Array.from(e.target.files ?? []));
                    e.target.value = "";
                  }}
                />
              </div>
            )}
            <button type="button" onClick={() => setVerArquivos((v) => !v)} className="flex w-full items-center gap-2 border-t border-border px-4 py-2.5 text-left text-sm">
              <span className="font-semibold">Documentos</span>
              <span className="text-foreground/55">
                {arquivos.length} · {arquivos.filter((a) => a.origem === "BUSCA_NOTAS").length} da busca de notas
                {fila.length ? ` · ${fila.length} na fila/erro` : ""}
              </span>
              <span className="ml-auto text-xs text-foreground/50">{verArquivos ? "esconder" : "ver"}</span>
            </button>
            {fila.length > 0 && podeEditar && (
              <div className="flex items-center gap-2 border-t border-border bg-amber-50/60 px-4 py-2 text-xs dark:bg-amber-950/30">
                {fila.length} arquivo(s) esperando leitura ou com erro.
                <button type="button" className={btn} disabled={pendente} onClick={lerFila}>
                  Ler agora
                </button>
              </div>
            )}
            {verArquivos && (
              <div className="divide-y divide-border border-t border-border">
                {arquivos.map((a) => (
                  <LinhaArquivo
                    key={a.id}
                    a={a}
                    n={lancamentos.filter((l) => l.arquivo_id === a.id && l.situacao !== "DESCARTADO").length}
                    ativo={arqSel?.id === a.id}
                    podeEditar={podeEditar}
                    pendente={pendente}
                    onAbrir={() => {
                      setArquivoAberto(a.id);
                      setSelecionado(null);
                    }}
                    onReler={(revisao) => rodar(() => lerArquivoAction({ arquivoId: a.id, revisao }), revisao ? "Relido com Opus." : "Relido.")}
                    onIgnorar={(ignorar) => rodar(() => ignorarArquivoAction({ arquivoId: a.id, ignorar }), ignorar ? "Arquivo ignorado." : "Arquivo voltou.")}
                  />
                ))}
                {!arquivos.length && <div className="px-4 py-3 text-xs text-foreground/55">Nenhum documento ainda.</div>}
              </div>
            )}
          </Card>

          {/* Precisa de você */}
          {pendentes.length > 0 && (
            <Card className="overflow-hidden border-amber-300 dark:border-amber-800">
              <div className="flex flex-wrap items-center gap-2 px-4 py-3">
                <span className="rounded-full bg-amber-100 px-2 py-0.5 text-xs font-semibold text-amber-800 dark:bg-amber-900 dark:text-amber-200">Precisa de você</span>
                <span className="text-sm text-foreground/60">{pendentes.length}</span>
                <span className="text-sm font-semibold tabular-nums">{brl(pendentes.reduce((s, l) => s + l.valor, 0))}</span>
                {podeEditar && pendentes.length > 1 && (
                  <button type="button" className={cn(btn, "ml-auto")} disabled={pendente} onClick={aceitarTodas}>
                    Aceitar todas as sugestões
                  </button>
                )}
              </div>
              {pendentes.map((l) => (
                <Pendencia
                  key={l.id}
                  l={l}
                  contas={contas}
                  porId={porId}
                  porChave={porChave}
                  competencia={competencia}
                  selecionado={selecionado === l.id}
                  editando={editando === l.id}
                  podeEditar={podeEditar}
                  pendente={pendente}
                  onSelecionar={() => {
                    setSelecionado(l.id);
                    setArquivoAberto(null);
                  }}
                  onDecidir={(contaId, regra, edicao) => decidir(l, contaId, regra, edicao)}
                  onEditar={() => setEditando(editando === l.id ? null : l.id)}
                  onDescartar={() => rodar(() => descartarLancamentoAction({ lancamentoId: l.id }), "Descartado.")}
                  onMover={() => rodar(() => moverParaMesDaDataAction(l.id), `Movido para ${rotuloMes(competenciaDaData(l.data))}.`)}
                />
              ))}
            </Card>
          )}

          {/* Resolvidos */}
          <Card className="overflow-hidden">
            <div className="flex flex-wrap items-center gap-2 px-4 py-3">
              <span className="rounded-full bg-violet-50 px-2 py-0.5 text-xs font-semibold text-violet-700 dark:bg-violet-950 dark:text-violet-300">
                {historico ? "Histórico importado do eCAC" : `✦ Resolvido (${NOME_ANALISTA}, regras e equipe)`}
              </span>
              <span className="text-sm text-foreground/60">{resolvidos.length} · por conta</span>
              <span className="ml-auto text-sm font-semibold tabular-nums">{brl(resolvidos.reduce((s, l) => s + l.valor + (l.multa ?? 0) + (l.juros ?? 0), 0))}</span>
            </div>
            {!resolvidos.length && (
              <div className="border-t border-border px-4 py-6 text-center text-sm text-foreground/55">
                {arquivos.length ? "Nada resolvido ainda." : `Mande os documentos do mês: o ${NOME_ANALISTA} lança e classifica sozinho.`}
                {podeEditar && !arquivos.length && !comp?.sem_movimento && (
                  <div className="mt-2">
                    <button type="button" className={btn} disabled={pendente} onClick={() => rodar(() => marcarMesAction({ companyId: cliente.id, competencia, marca: "SEM_MOVIMENTO" }), "Marcado sem movimento.")}>
                      Este mês não teve despesa
                    </button>
                  </div>
                )}
              </div>
            )}
            {gruposResolvidos.map(([k, g]) => (
              <div key={k} className="border-t border-border">
                <button type="button" onClick={() => alternar(k)} className="flex w-full items-center gap-2 px-4 py-2 text-left hover:bg-surface-muted">
                  <span className="w-3 text-xs text-foreground/40">{abertos.has(k) ? "▾" : "▸"}</span>
                  <Pill lista={g.lista}>{g.titulo}</Pill>
                  <span className="font-mono text-[11px] text-foreground/45">{g.codigo ?? "não vai ao eCAC"}</span>
                  <span className="text-xs text-foreground/50">{g.itens.length}</span>
                  <span className="ml-auto text-sm tabular-nums">{brl(g.total)}</span>
                </button>
                {abertos.has(k) &&
                  g.itens.map((l) => (
                    <LinhaResolvida
                      key={l.id}
                      l={l}
                      selecionado={selecionado === l.id}
                      onSelecionar={() => {
                        setSelecionado(l.id);
                        setArquivoAberto(null);
                      }}
                    />
                  ))}
              </div>
            ))}
            {descartados.length > 0 && (
              <div className="border-t border-border">
                <button type="button" onClick={() => alternar("__desc")} className="flex w-full items-center gap-2 px-4 py-2 text-left text-xs text-foreground/55 hover:bg-surface-muted">
                  <span className="w-3">{abertos.has("__desc") ? "▾" : "▸"}</span>
                  {descartados.length} descartado(s) (duplicados ou removidos)
                </button>
                {abertos.has("__desc") &&
                  descartados.map((l) => (
                    <div key={l.id} className="flex items-center gap-3 px-4 py-1.5 pl-9 text-xs text-foreground/55">
                      <span className="tabular-nums">{dataBr(l.data).slice(0, 5)}</span>
                      <span className="min-w-0 flex-1 truncate line-through">{l.contraparte_nome || l.descricao}</span>
                      <span className="truncate text-foreground/45">{l.justificativa}</span>
                      <span className="tabular-nums">{brl(l.valor)}</span>
                      {podeEditar && (
                        <button type="button" className="text-brand hover:underline" onClick={() => rodar(() => descartarLancamentoAction({ lancamentoId: l.id, restaurar: true }), "Voltou para pendências.")}>
                          restaurar
                        </button>
                      )}
                    </div>
                  ))}
              </div>
            )}
          </Card>

          {/* Mês */}
          {podeEditar && comp && (
            <div className="flex flex-wrap items-center gap-2 text-xs text-foreground/60">
              {comp.lancado_em ? (
                <>
                  <span className="rounded-full bg-teal-50 px-2 py-0.5 font-semibold text-teal-700 dark:bg-teal-950 dark:text-teal-300">
                    Lançado no eCAC em {new Date(comp.lancado_em).toLocaleDateString("pt-BR")}
                  </span>
                  <button type="button" className="hover:text-brand" onClick={() => rodar(() => marcarMesAction({ companyId: cliente.id, competencia, marca: "NAO_LANCADO" }), "Desmarcado.")}>
                    desfazer
                  </button>
                </>
              ) : (
                <button
                  type="button"
                  className={btn}
                  disabled={pendente || !comp.exportado_em}
                  title={comp.exportado_em ? "" : "Gere o CSV antes"}
                  onClick={() => rodar(() => marcarMesAction({ companyId: cliente.id, competencia, marca: "LANCADO" }), "Marcado como lançado no eCAC.")}
                >
                  Marcar como lançado no eCAC
                </button>
              )}
              {comp.exportado_em && <span>CSV gerado em {new Date(comp.exportado_em).toLocaleString("pt-BR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" })}</span>}
              {comp.sem_movimento && (
                <button type="button" className="hover:text-brand" onClick={() => rodar(() => marcarMesAction({ companyId: cliente.id, competencia, marca: "COM_MOVIMENTO" }), "Desmarcado.")}>
                  sem movimento · desfazer
                </button>
              )}
            </div>
          )}

          {eventos.length > 0 && (
            <details className="text-xs text-foreground/60">
              <summary className="cursor-pointer">Histórico do mês ({eventos.length})</summary>
              <ul className="mt-2 flex flex-col gap-1">
                {eventos.map((e, i) => (
                  <li key={i}>
                    <span className="tabular-nums text-foreground/45">{new Date(e.created_at).toLocaleString("pt-BR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" })}</span> ·{" "}
                    {e.quem ?? "—"} · {e.descricao}
                  </li>
                ))}
              </ul>
            </details>
          )}
        </div>

        {/* Documento ao lado */}
        <aside className="lg:sticky lg:top-20">
          <VisaoDocumento arquivo={arqSel ?? null} lancamento={arquivoAberto ? null : sel} porId={porId} />
        </aside>
      </div>
    </div>
  );
}

// ================================================================== peças

function LinhaArquivo({
  a,
  n,
  ativo,
  podeEditar,
  pendente,
  onAbrir,
  onReler,
  onIgnorar,
}: {
  a: ArquivoMes;
  n: number;
  ativo: boolean;
  podeEditar: boolean;
  pendente: boolean;
  onAbrir: () => void;
  onReler: (revisao: boolean) => void;
  onIgnorar: (ignorar: boolean) => void;
}) {
  const st = STATUS_ARQ[a.status] ?? STATUS_ARQ.ENVIADO;
  return (
    <div className={cn("flex flex-wrap items-center gap-2 px-4 py-2 text-xs", ativo && "bg-brand-soft")}>
      <button type="button" onClick={onAbrir} className="min-w-0 flex-1 truncate text-left text-sm hover:text-brand" title={a.nome_arquivo}>
        {a.origem === "BUSCA_NOTAS" ? "🧾 " : ""}
        {a.nome_arquivo}
      </button>
      <span className={cn("rounded-full px-2 py-0.5 font-semibold", st.classe)}>{st.rotulo}</span>
      {a.tipo_documento && <span className="text-foreground/50">{a.tipo_documento.toLowerCase()}</span>}
      <span className="text-foreground/50">{n} lanç.</span>
      {a.ia_custo_usd != null && <span className="text-foreground/40">US$ {Number(a.ia_custo_usd).toFixed(3)}</span>}
      {podeEditar && (
        <span className="flex gap-2">
          <button type="button" disabled={pendente} className="text-brand hover:underline disabled:opacity-40" onClick={() => onReler(false)}>
            reler
          </button>
          <button type="button" disabled={pendente} className="text-violet-600 hover:underline disabled:opacity-40" onClick={() => onReler(true)} title="Ler de novo com o Opus (mais caro, mais preciso)">
            reler com Opus
          </button>
          <button type="button" disabled={pendente} className="text-foreground/50 hover:underline disabled:opacity-40" onClick={() => onIgnorar(a.status !== "IGNORADO")}>
            {a.status === "IGNORADO" ? "voltar" : "ignorar"}
          </button>
        </span>
      )}
      {(a.erro || a.observacao_ia) && <div className={cn("basis-full text-[11px]", a.erro ? "text-danger" : "text-foreground/55")}>{a.erro ?? a.observacao_ia}</div>}
    </div>
  );
}

function Pendencia({
  l,
  contas,
  porId,
  porChave,
  competencia,
  selecionado,
  editando,
  podeEditar,
  pendente,
  onSelecionar,
  onDecidir,
  onEditar,
  onDescartar,
  onMover,
}: {
  l: LancamentoMes;
  contas: Conta[];
  porId: Map<string, Conta>;
  porChave: Map<string, Conta>;
  competencia: string;
  selecionado: boolean;
  editando: boolean;
  podeEditar: boolean;
  pendente: boolean;
  onSelecionar: () => void;
  onDecidir: (contaId: string, regra: boolean, edicao?: { data: string; valor: number; descricao: string; contraparte_nome: string | null }) => void;
  onEditar: () => void;
  onDescartar: () => void;
  onMover: () => void;
}) {
  const sugerida = (l.sugestao?.conta_chave && porChave.get(l.sugestao.conta_chave)) || (l.conta_id ? porId.get(l.conta_id) : null) || null;
  const [conta, setConta] = useState(sugerida?.id ?? "");
  const [regra, setRegra] = useState(Boolean(l.contraparte_documento));
  const [ed, setEd] = useState({ data: l.data, valor: String(l.valor).replace(".", ","), descricao: l.descricao, contraparte_nome: l.contraparte_nome ?? "" });
  const fora = porChave.get("fora");
  const dataFora = competenciaDaData(l.data) !== competencia;
  const dup = l.alertas.some((a) => a.codigo === "DUPLICIDADE");
  return (
    <div
      className={cn("relative border-t border-border px-4 py-3", selecionado ? "bg-brand-soft/70" : "hover:bg-surface-muted")}
      onClick={onSelecionar}
      role="button"
      tabIndex={0}
      onKeyDown={(e) => e.key === "Enter" && onSelecionar()}
    >
      {selecionado && <span className="absolute inset-y-0 left-0 w-[3px] bg-brand" />}
      <div className="flex items-start gap-3">
        <span className="w-12 shrink-0 pt-0.5 text-xs tabular-nums text-foreground/55">{dataBr(l.data).slice(0, 5)}</span>
        <div className="min-w-0 flex-1">
          <div className="truncate text-sm font-medium">{l.contraparte_nome || l.descricao}</div>
          <div className="truncate text-xs text-foreground/60">{l.contraparte_nome ? l.descricao : ""}</div>
          <div className="mt-1 flex flex-wrap gap-1">
            {l.alertas.map((a) => (
              <span key={a.codigo} className="rounded bg-amber-50 px-1.5 py-0.5 text-[11px] text-amber-800 dark:bg-amber-950 dark:text-amber-300">
                {a.mensagem}
              </span>
            ))}
          </div>
          {l.sugestao?.motivo && (
            <div className="mt-1.5 text-xs text-violet-800 dark:text-violet-300">
              <strong>✦ {NOME_ANALISTA}:</strong> {l.sugestao.motivo}
              {sugerida && (
                <>
                  {" "}
                  Sugestão: <Pill lista={sugerida.lista}>{sugerida.descricao}</Pill>
                </>
              )}
            </div>
          )}
        </div>
        <span className="shrink-0 text-sm font-semibold tabular-nums">{brl(l.valor)}</span>
      </div>
      {podeEditar && (
        <div className="mt-2 flex flex-wrap items-center gap-2 pl-15" onClick={(e) => e.stopPropagation()}>
          {sugerida && !dup && (
            <button type="button" disabled={pendente} className="rounded-lg bg-brand px-3 py-1.5 text-xs font-medium text-brand-foreground disabled:opacity-40" onClick={() => onDecidir(sugerida.id, regra)}>
              Aceitar sugestão
            </button>
          )}
          <SelectConta contas={contas} value={conta} onChange={setConta} className="max-w-56" />
          <button type="button" disabled={pendente || !conta} className="rounded-lg border border-border bg-surface px-3 py-1.5 text-xs font-medium disabled:opacity-40" onClick={() => onDecidir(conta, regra)}>
            Usar esta conta
          </button>
          {fora && (
            <button type="button" disabled={pendente} className="rounded-lg border border-orange-200 bg-orange-50 px-3 py-1.5 text-xs font-medium text-orange-800 disabled:opacity-40 dark:border-orange-900 dark:bg-orange-950 dark:text-orange-300" onClick={() => onDecidir(fora.id, false)}>
              Fora do livro
            </button>
          )}
          {dup && (
            <button type="button" disabled={pendente} className="rounded-lg border border-border bg-surface px-3 py-1.5 text-xs font-medium disabled:opacity-40" onClick={onDescartar}>
              É duplicado: descartar
            </button>
          )}
          {dataFora && (
            <button type="button" disabled={pendente} className="rounded-lg border border-border bg-surface px-3 py-1.5 text-xs font-medium disabled:opacity-40" onClick={onMover}>
              Mover para {rotuloMes(competenciaDaData(l.data))}
            </button>
          )}
          <button type="button" className="text-xs text-brand hover:underline" onClick={onEditar}>
            {editando ? "fechar" : "editar valores"}
          </button>
          {!dup && (
            <button type="button" className="text-xs text-foreground/50 hover:underline" onClick={onDescartar}>
              descartar
            </button>
          )}
          <label className="flex items-center gap-1.5 text-xs text-foreground/65" title="Da próxima vez, o mesmo fornecedor deste cliente cai direto nesta conta, sem passar pela equipe.">
            <input type="checkbox" checked={regra} onChange={(e) => setRegra(e.target.checked)} />
            virar regra para {l.contraparte_nome ? l.contraparte_nome.split(" ").slice(0, 3).join(" ") : "este fornecedor"}
          </label>
        </div>
      )}
      {editando && podeEditar && (
        <div className="mt-3 grid gap-2 rounded-lg border border-border bg-surface p-3 sm:grid-cols-4" onClick={(e) => e.stopPropagation()}>
          <label className="text-xs">
            Data do pagamento
            <input type="date" value={ed.data} onChange={(e) => setEd({ ...ed, data: e.target.value })} className="mt-0.5 h-8 w-full rounded-lg border border-border bg-surface px-2" />
          </label>
          <label className="text-xs">
            Valor
            <input inputMode="decimal" value={ed.valor} onChange={(e) => setEd({ ...ed, valor: e.target.value })} className="mt-0.5 h-8 w-full rounded-lg border border-border bg-surface px-2 tabular-nums" />
          </label>
          <label className="text-xs sm:col-span-2">
            Fornecedor / quem recebeu
            <input value={ed.contraparte_nome} onChange={(e) => setEd({ ...ed, contraparte_nome: e.target.value })} className="mt-0.5 h-8 w-full rounded-lg border border-border bg-surface px-2" />
          </label>
          <label className="text-xs sm:col-span-3">
            Descrição (vai no histórico do eCAC)
            <input value={ed.descricao} onChange={(e) => setEd({ ...ed, descricao: e.target.value })} className="mt-0.5 h-8 w-full rounded-lg border border-border bg-surface px-2" />
          </label>
          <div className="flex items-end">
            <button
              type="button"
              disabled={pendente || !conta}
              className="h-8 w-full rounded-lg bg-brand px-3 text-xs font-medium text-brand-foreground disabled:opacity-40"
              onClick={() => onDecidir(conta, regra, { data: ed.data, valor: Number(ed.valor.replace(/\./g, "").replace(",", ".")), descricao: ed.descricao, contraparte_nome: ed.contraparte_nome || null })}
            >
              Salvar e confirmar
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

function LinhaResolvida({ l, selecionado, onSelecionar }: { l: LancamentoMes; selecionado: boolean; onSelecionar: () => void }) {
  const quem =
    l.situacao === "CONFIRMADO_REGRA" ? "regra" : l.situacao === "CONFIRMADO_EQUIPE" ? "equipe" : l.situacao === "HISTORICO" ? "eCAC" : `✦ ${NOME_ANALISTA}`;
  return (
    <button
      type="button"
      onClick={onSelecionar}
      className={cn("relative flex w-full items-center gap-3 px-4 py-1.5 pl-9 text-left text-sm", selecionado ? "bg-brand-soft" : "hover:bg-surface-muted")}
    >
      {selecionado && <span className="absolute inset-y-0 left-0 w-[3px] bg-brand" />}
      <span className="w-11 shrink-0 text-xs tabular-nums text-foreground/55">{dataBr(l.data).slice(0, 5)}</span>
      <span className="min-w-0 flex-1 truncate">{l.contraparte_nome || l.descricao}</span>
      <span className="hidden shrink-0 text-[11px] text-foreground/45 sm:inline">{quem}</span>
      <span className="w-24 shrink-0 text-right tabular-nums">{brl(l.valor + (l.multa ?? 0) + (l.juros ?? 0))}</span>
    </button>
  );
}

function VisaoDocumento({ arquivo, lancamento, porId }: { arquivo: ArquivoMes | null; lancamento: LancamentoMes | null; porId: Map<string, Conta> }) {
  const conta = lancamento?.conta_id ? porId.get(lancamento.conta_id) : null;
  const ehImagem = arquivo?.mime?.startsWith("image/");
  const ehPdf = arquivo?.mime?.includes("pdf") || /\.pdf$/i.test(arquivo?.nome_arquivo ?? "");
  const src = arquivo ? `/api/carne-leao/arquivos/${arquivo.id}?inline=1` : null;
  return (
    <Card className="overflow-hidden">
      <div className="flex items-center gap-2 border-b border-border px-4 py-2.5 text-xs">
        <span className="min-w-0 flex-1 truncate font-semibold">{arquivo?.nome_arquivo ?? (lancamento ? "Lançamento sem arquivo" : "Documento")}</span>
        {src && arquivo?.origem !== "BUSCA_NOTAS" && (
          <a href={src} target="_blank" rel="noreferrer" className="text-brand hover:underline">
            abrir
          </a>
        )}
      </div>
      <div className="bg-surface-muted">
        {!arquivo && !lancamento && <div className="px-4 py-16 text-center text-sm text-foreground/50">Clique num lançamento para ver o documento de onde ele veio.</div>}
        {arquivo?.origem === "BUSCA_NOTAS" && (
          <div className="px-4 py-6 text-sm text-foreground/70">
            🧾 Nota fiscal recebida pelo cliente, puxada direto da busca de notas da Receita. Não precisou subir arquivo.
          </div>
        )}
        {src && arquivo && arquivo.origem !== "BUSCA_NOTAS" && ehImagem && (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={src} alt={arquivo.nome_arquivo} className="max-h-[60vh] w-full object-contain" />
        )}
        {src && arquivo && arquivo.origem !== "BUSCA_NOTAS" && ehPdf && <iframe src={src} title={arquivo.nome_arquivo} className="h-[60vh] w-full bg-white" />}
        {lancamento && !arquivo && <div className="px-4 py-6 text-sm text-foreground/60">{lancamento.origem === "HISTORICO" ? "Veio do histórico do eCAC." : "Lançado à mão pela equipe."}</div>}
      </div>
      {lancamento && (
        <div className="flex flex-col gap-1.5 border-t border-border p-4 text-sm">
          <div className="flex items-baseline justify-between gap-2">
            <span className="font-medium">{lancamento.contraparte_nome || lancamento.descricao}</span>
            <span className="font-semibold tabular-nums">{brl(lancamento.valor)}</span>
          </div>
          <div className="text-xs text-foreground/60">
            {dataBr(lancamento.data)} · {lancamento.descricao}
            {lancamento.contraparte_documento ? ` · doc ${lancamento.contraparte_documento.length === 14 ? "CNPJ" : "CPF"} ${lancamento.contraparte_documento}` : ""}
            {lancamento.em_nome_de ? ` · em nome de ${lancamento.em_nome_de === "CPF_CLIENTE" ? "CPF do cliente" : lancamento.em_nome_de === "CNPJ_CLIENTE" ? "empresa do cliente" : lancamento.em_nome_de === "TERCEIRO" ? "terceiro" : "não identificado"}` : ""}
            {lancamento.multa ? ` · multa ${brl(lancamento.multa)}` : ""}
            {lancamento.cbs_credito != null && (lancamento.cbs_credito || lancamento.ibs_credito) ? ` · crédito CBS/IBS ${brl(Number(lancamento.cbs_credito) + Number(lancamento.ibs_credito ?? 0))}` : ""}
            {lancamento.juros ? ` · juros ${brl(lancamento.juros)}` : ""}
          </div>
          {conta && (
            <div className="flex flex-wrap items-center gap-2">
              <Pill lista={conta.lista}>{conta.descricao}</Pill>
              <span className="font-mono text-[11px] text-foreground/45">{codigoPagamento(conta) ?? LISTA_ROTULO.FORA}</span>
            </div>
          )}
          {lancamento.justificativa && (
            <div className="rounded-lg bg-violet-50 px-3 py-2 text-xs text-violet-900 dark:bg-violet-950 dark:text-violet-200">
              {lancamento.origem === "IA" || lancamento.origem === "REGRA" ? <strong>✦ {NOME_ANALISTA}: </strong> : null}
              {lancamento.justificativa}
              {lancamento.confianca && <span className="text-violet-600/70"> · confiança {lancamento.confianca.toLowerCase()}</span>}
            </div>
          )}
        </div>
      )}
    </Card>
  );
}

function LancamentoManual({ contas, competencia, companyId, onFim }: { contas: Conta[]; competencia: string; companyId: string; onFim: () => void }) {
  const router = useRouter();
  const [f, setF] = useState({ data: `${competencia}-01`, valor: "", descricao: "", contraparte: "", conta: "" });
  const [erro, setErro] = useState<string | null>(null);
  const [pendente, iniciar] = useTransition();
  const salvar = () =>
    iniciar(async () => {
      const r = await lancamentoManualAction({
        companyId,
        competencia,
        data: f.data,
        valor: Number(f.valor.replace(/\./g, "").replace(",", ".")),
        descricao: f.descricao,
        contraparte_nome: f.contraparte || null,
        contaId: f.conta,
      });
      if ("error" in r) return setErro(r.error);
      onFim();
      router.refresh();
    });
  return (
    <Card className="grid gap-2 p-4 sm:grid-cols-6">
      <label className="text-xs">
        Data do pagamento
        <input type="date" value={f.data} onChange={(e) => setF({ ...f, data: e.target.value })} className="mt-0.5 h-9 w-full rounded-lg border border-border bg-surface px-2 text-sm" />
      </label>
      <label className="text-xs">
        Valor
        <input inputMode="decimal" placeholder="0,00" value={f.valor} onChange={(e) => setF({ ...f, valor: e.target.value })} className="mt-0.5 h-9 w-full rounded-lg border border-border bg-surface px-2 text-sm tabular-nums" />
      </label>
      <label className="text-xs sm:col-span-2">
        Descrição
        <input value={f.descricao} onChange={(e) => setF({ ...f, descricao: e.target.value })} className="mt-0.5 h-9 w-full rounded-lg border border-border bg-surface px-2 text-sm" />
      </label>
      <label className="text-xs sm:col-span-2">
        Fornecedor
        <input value={f.contraparte} onChange={(e) => setF({ ...f, contraparte: e.target.value })} className="mt-0.5 h-9 w-full rounded-lg border border-border bg-surface px-2 text-sm" />
      </label>
      <label className="text-xs sm:col-span-4">
        Conta
        <SelectConta contas={contas} value={f.conta} onChange={(v) => setF({ ...f, conta: v })} className="mt-0.5 h-9 w-full text-sm" />
      </label>
      <div className="flex items-end gap-2 sm:col-span-2">
        <button type="button" disabled={pendente || !f.conta} onClick={salvar} className="h-9 flex-1 rounded-lg bg-brand px-3 text-sm font-medium text-brand-foreground disabled:opacity-40">
          Lançar
        </button>
        <button type="button" onClick={onFim} className="h-9 rounded-lg border border-border px-3 text-sm">
          Cancelar
        </button>
      </div>
      {erro && <div className="text-sm text-danger sm:col-span-6">{erro}</div>}
    </Card>
  );
}
