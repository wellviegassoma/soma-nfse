"use client";

import Link from "next/link";
import { useMemo, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Card } from "@/components/ui/Card";
import { cn } from "@/lib/cn";
import { somarMeses } from "@/lib/tarefas-comum";
import { NOME_ANALISTA, brl, rotuloMes, type EstadoEtapa } from "@/lib/carne-leao/comum";
import type { FiltroPainel, LinhaPainel, Painel } from "@/lib/carne-leao/painel";
import { baixarDaRota } from "@/lib/carne-leao/upload-cliente";
import { conferirAction, filaDeLeituraAction, lerArquivoAction, marcarLancadosAction, paraConferirAction, puxarNotasAction } from "@/lib/actions/carne-leao";
import { BuscarTodasButton } from "../admin/fechamento/BuscarTodasButton";
import { AslanAvatar } from "./AslanAvatar";

const COR: Record<EstadoEtapa, string> = {
  ok: "border-emerald-500 text-emerald-600",
  pendente: "border-amber-400 text-amber-500",
  problema: "border-rose-500 text-rose-600",
  ia: "border-violet-500 bg-violet-50 text-violet-600 dark:bg-violet-950",
  na: "border-border text-foreground/30",
};
const ICONE: Record<EstadoEtapa, string> = { ok: "✓", pendente: "…", problema: "!", ia: "✦", na: "–" };

const FILTROS: [FiltroPainel, string][] = [
  ["acao", "Precisa de você"],
  ["aslan", `Com o ${NOME_ANALISTA}`],
  ["aguardando", "Aguardando documentos"],
  ["prontos", "Prontos para o eCAC"],
  ["lancados", "Lançados"],
  ["todos", "Todos"],
];

const brl0 = (v: number) => v.toLocaleString("pt-BR", { style: "currency", currency: "BRL", maximumFractionDigits: 0 });

/** Régua do mês: notas emitidas (em cima) × livro-caixa (embaixo), na mesma escala da carteira. */
function Regua({ l, escala }: { l: LinhaPainel; escala: number }) {
  const w = (v: number) => `${Math.max(0, Math.min(100, (v / escala) * 100))}%`;
  const livro = l.totais.P10 + l.totais.P11 + l.totais.FORA;
  return (
    <div className="flex flex-col gap-1" title={`Dedutível ${brl(l.totais.P10)} · Não dedutível ${brl(l.totais.P11)} · Fora do livro ${brl(l.totais.FORA)}`}>
      <div className="flex items-center gap-2">
        <span className="w-12 text-right text-[10px] text-foreground/50">Notas</span>
        <div className="flex h-2 flex-1 overflow-hidden rounded-full bg-surface-muted ring-1 ring-border ring-inset">
          <span className="h-full bg-gradient-to-r from-blue-700 to-blue-500" style={{ width: w(l.notasEmitidas.valor) }} />
        </div>
        <span className="w-20 text-right text-[11px] tabular-nums text-foreground/70">{l.notasEmitidas.qtd ? brl0(l.notasEmitidas.valor) : "sem nota"}</span>
      </div>
      <div className="flex items-center gap-2">
        <span className="w-12 text-right text-[10px] text-foreground/50">Livro</span>
        <div className="flex h-2 flex-1 overflow-hidden rounded-full bg-surface-muted ring-1 ring-border ring-inset">
          <span className="h-full bg-teal-700" style={{ width: w(l.totais.P10) }} />
          <span className="h-full bg-slate-400" style={{ width: w(l.totais.P11) }} />
          <span className="h-full bg-orange-600" style={{ width: w(l.totais.FORA) }} />
        </div>
        <span className="w-20 text-right text-[11px] tabular-nums text-foreground/70">{livro ? brl0(livro) : "—"}</span>
      </div>
    </div>
  );
}

export function PainelCarneLeao({ painel, podeEditar, podeBuscarNotas }: { painel: Painel; podeEditar: boolean; podeBuscarNotas: boolean }) {
  const router = useRouter();
  const { competencia, linhas } = painel;
  const [filtro, setFiltro] = useState<FiltroPainel>(() => (linhas.some((l) => l.situacao === "acao") ? "acao" : "todos"));
  const [busca, setBusca] = useState("");
  const [progresso, setProgresso] = useState<string | null>(null);
  const [msg, setMsg] = useState<{ ok?: string; erro?: string; lista?: string[] } | null>(null);
  const [cobranca, setCobranca] = useState(false);
  const [pendente, iniciar] = useTransition();

  const conta = (f: FiltroPainel) => (f === "todos" ? linhas.length : linhas.filter((l) => l.situacao === f).length);
  const visiveis = useMemo(() => {
    const q = busca.trim().toLowerCase();
    return linhas.filter((l) => (filtro === "todos" || l.situacao === filtro) && (!q || l.nome.toLowerCase().includes(q)));
  }, [linhas, filtro, busca]);
  const escala = useMemo(() => Math.max(1, ...linhas.map((l) => Math.max(l.notasEmitidas.valor, l.totais.P10 + l.totais.P11 + l.totais.FORA))), [linhas]);

  const tot = useMemo(() => {
    const s = (f: (l: LinhaPainel) => number) => linhas.reduce((a, l) => a + f(l), 0);
    return {
      docs: s((l) => l.documentos + l.notasRecebidas),
      fila: s((l) => l.fila),
      custo: s((l) => l.custoUsd),
      notasValor: s((l) => l.notasEmitidas.valor),
      comNota: linhas.filter((l) => l.notasEmitidas.qtd).length,
      ded: s((l) => l.totais.P10),
      nd: s((l) => l.totais.P11),
      fora: s((l) => l.totais.FORA),
      pendencias: s((l) => l.qtd.pendentes),
      prontos: linhas.filter((l) => l.situacao === "prontos" && !l.semMovimento && l.qtd.total > 0).length,
      exportados: linhas.filter((l) => l.exportadoAtual && !l.lancado),
      faltando: linhas.filter((l) => l.faltandoItens.length && !l.lancado),
      lancados: linhas.filter((l) => l.lancado).length,
    };
  }, [linhas]);

  const lerIds = async (ids: string[], rotulo: string) => {
    let lidos = 0;
    let erros = 0;
    let custo = 0;
    for (const [i, id] of ids.entries()) {
      setProgresso(`${rotulo} ${i + 1} de ${ids.length}…`);
      const r = await lerArquivoAction({ arquivoId: id });
      if ("error" in r) erros++;
      else {
        lidos++;
        custo += r.custoUsd ?? 0;
      }
    }
    return { lidos, erros, custo };
  };

  const lerTudo = () =>
    iniciar(async () => {
      setMsg(null);
      let novas = 0;
      for (const [i, l] of linhas.entries()) {
        setProgresso(`Puxando notas recebidas ${i + 1} de ${linhas.length}…`);
        const r = await puxarNotasAction({ companyId: l.companyId, competencia });
        if (!("error" in r)) novas += r.novas;
      }
      const fila = await filaDeLeituraAction(competencia);
      if ("error" in fila) {
        setProgresso(null);
        return setMsg({ erro: fila.error });
      }
      const r = await lerIds(fila.ids, `${NOME_ANALISTA} lendo`);
      setProgresso(null);
      setMsg({ ok: `${novas} nota(s) recebida(s) nova(s). ${r.lidos} documento(s) lido(s)${r.erros ? `, ${r.erros} com erro` : ""} · custo ~US$ ${r.custo.toFixed(2)}.` });
      router.refresh();
    });

  const conferir = (revisao = false) =>
    iniciar(async () => {
      setMsg(null);
      const p = await paraConferirAction(competencia);
      if ("error" in p) return setMsg({ erro: p.error });
      if (!p.ids.length) return setMsg({ ok: `Nada novo para o ${NOME_ANALISTA} conferir.` });
      let ajustes = 0;
      let custo = 0;
      let erros = 0;
      for (const [i, id] of p.ids.entries()) {
        setProgresso(`${NOME_ANALISTA} conferindo ${i + 1} de ${p.ids.length}…`);
        const r = await conferirAction({ competenciaId: id, revisao });
        if ("error" in r) erros++;
        else {
          ajustes += r.ajustes;
          custo += r.custoUsd ?? 0;
        }
      }
      setProgresso(null);
      setMsg({ ok: `${NOME_ANALISTA} conferiu ${p.ids.length - erros} mês(es): ${ajustes} ajuste(s)${erros ? `, ${erros} com erro` : ""} · custo ~US$ ${custo.toFixed(2)}.` });
      router.refresh();
    });

  const gerarZip = () =>
    iniciar(async () => {
      setMsg(null);
      setProgresso("Montando os CSVs…");
      const r = await baixarDaRota(`/api/carne-leao/csv?lote=1&competencia=${competencia}`);
      setProgresso(null);
      if ("error" in r) return setMsg({ erro: r.error, lista: r.problemas });
      setMsg({ ok: "ZIP baixado. Importe cada CSV no Carnê-Leão Web (Escrituração › Importar) e depois marque como lançados." });
      router.refresh();
    });

  const marcarLancados = () => {
    if (!window.confirm(`Marcar ${tot.exportados.length} cliente(s) como lançados no eCAC? Faça isso depois de importar os CSVs.`)) return;
    iniciar(async () => {
      const ids = tot.exportados.map((l) => l.competenciaId).filter(Boolean) as string[];
      const r = await marcarLancadosAction({ competenciaIds: ids });
      setMsg("error" in r ? { erro: r.error } : { ok: `${r.n} marcado(s) como lançados.` });
      router.refresh();
    });
  };

  const textoCobranca = (l: LinhaPainel) =>
    `Olá! Para fecharmos o Carnê-Leão de ${rotuloMes(competencia, true)}, ainda não recebemos: ${l.faltandoItens.map((f) => f.contraparte).join(", ")}. Pode nos enviar por aqui?`;

  const btn = "rounded-lg border border-border bg-surface px-3 py-1.5 text-xs font-medium hover:bg-surface-muted disabled:opacity-40";
  const btnP = "rounded-lg bg-brand px-3 py-1.5 text-xs font-medium text-brand-foreground disabled:opacity-40";
  const btnIa = "rounded-lg bg-violet-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-violet-700 disabled:opacity-40";

  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="flex items-center gap-3">
          <AslanAvatar tamanho={52} />
          <div>
            <h1 className="text-xl font-semibold text-foreground">{NOME_ANALISTA} · Carnê-Leão</h1>
            <p className="text-sm text-foreground/60">
              Analista de IA do livro-caixa dos clientes pessoa física ({linhas.length}). Ele lê, classifica e confere; a equipe vê só as exceções.
            </p>
          </div>
        </div>
        <div className="flex items-center gap-2 text-sm">
          <Link href={`/carne-leao?competencia=${somarMeses(competencia, -1)}`} className="rounded-lg border border-border px-2 py-1" aria-label="Mês anterior">
            ‹
          </Link>
          <span className="font-semibold">Competência {rotuloMes(competencia, true)}</span>
          <Link href={`/carne-leao?competencia=${somarMeses(competencia, 1)}`} className="rounded-lg border border-border px-2 py-1" aria-label="Próximo mês">
            ›
          </Link>
        </div>
      </div>

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Card className="p-4">
          <div className="text-[11px] font-semibold uppercase tracking-wide text-foreground/50">Clientes no mês</div>
          <div className="text-lg font-semibold tabular-nums">{linhas.length}</div>
          <div className="text-xs text-foreground/60">
            {tot.lancados} lançados · {painel.foraDoCarneLeao.length} marcados &quot;não fazer&quot;
          </div>
        </Card>
        <Card className="p-4">
          <div className="text-[11px] font-semibold uppercase tracking-wide text-foreground/50">Documentos</div>
          <div className="text-lg font-semibold tabular-nums">{tot.docs}</div>
          <div className="text-xs text-foreground/60">
            {tot.fila ? `${tot.fila} na fila · ` : ""}custo da IA US$ {tot.custo.toFixed(2)}
          </div>
        </Card>
        <Card className="p-4">
          <div className="text-[11px] font-semibold uppercase tracking-wide text-foreground/50">Notas emitidas (busca)</div>
          <div className="text-lg font-semibold tabular-nums">{brl0(tot.notasValor)}</div>
          <div className="text-xs text-foreground/60">{tot.comNota} cliente(s) com nota · no eCAC o rendimento vem do Receita Saúde</div>
        </Card>
        <Card className="p-4">
          <div className="text-[11px] font-semibold uppercase tracking-wide text-foreground/50">Despesas no livro-caixa</div>
          <div className="text-lg font-semibold tabular-nums">{brl0(tot.ded + tot.nd)}</div>
          <div className="text-xs text-foreground/60">
            <span className="text-teal-700 dark:text-teal-400">{brl0(tot.ded)} dedutíveis</span> · {brl0(tot.nd)} não dedutíveis
            {tot.fora ? ` · ${brl0(tot.fora)} fora` : ""}
          </div>
        </Card>
      </div>

      {podeEditar && (
        <Card className="flex flex-col gap-3 p-4">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <div className="text-sm font-semibold">Fluxo do mês (na ordem)</div>
            <div className="text-xs text-foreground/60">Rotina automática do {NOME_ANALISTA}: lê a fila, puxa notas recebidas e confere os meses às 8h50 e 12h50.</div>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {podeBuscarNotas && (
              <>
                <span className="text-xs text-foreground/50">1.</span>
                <div className="[&_button]:!h-8 [&_button]:!text-xs">
                  <BuscarTodasButton competencia={competencia} empresas={linhas.map((l) => ({ id: l.companyId, nome: l.nome }))} />
                </div>
              </>
            )}
            <span className="text-xs text-foreground/50">2.</span>
            <button type="button" className={btn} disabled={pendente} onClick={lerTudo}>
              Puxar notas recebidas e ler documentos{tot.fila ? ` (${tot.fila})` : ""}
            </button>
            <span className="text-xs text-foreground/50">3.</span>
            <button type="button" className={btnIa} disabled={pendente} onClick={() => conferir(false)}>
              ✦ {NOME_ANALISTA} conferir
            </button>
            <span className="text-xs text-foreground/50">4.</span>
            <button type="button" className={btn} disabled={pendente || !tot.pendencias} onClick={() => setFiltro("acao")}>
              Resolver pendências ({tot.pendencias})
            </button>
            <span className="text-xs text-foreground/50">5.</span>
            <button type="button" className={btnP} disabled={pendente || !tot.prontos} onClick={gerarZip}>
              Gerar CSVs do eCAC ({tot.prontos})
            </button>
            <span className="text-xs text-foreground/50">6.</span>
            <button type="button" className={btn} disabled={pendente || !tot.exportados.length} onClick={marcarLancados}>
              Marcar lançados no eCAC ({tot.exportados.length})
            </button>
            <span className="text-xs text-foreground/50">7.</span>
            <button type="button" className={btn} disabled={!tot.faltando.length} onClick={() => setCobranca((v) => !v)}>
              Documentos que faltam ({tot.faltando.length})
            </button>
          </div>
          {(progresso || msg) && (
            <div className={cn("text-sm", msg?.erro ? "text-danger" : "text-foreground/70")}>
              {progresso ?? msg?.erro ?? msg?.ok}
              {!progresso && msg?.lista?.length ? (
                <ul className="mt-1 list-disc pl-5 text-xs">
                  {msg.lista.slice(0, 12).map((p) => (
                    <li key={p}>{p}</li>
                  ))}
                </ul>
              ) : null}
            </div>
          )}
          {cobranca && (
            <div className="flex flex-col gap-2 border-t border-border pt-3">
              <div className="text-xs text-foreground/60">
                Despesas que vinham todo mês e não chegaram (o {NOME_ANALISTA} compara com os meses anteriores). Copie a mensagem e mande no grupo do cliente.
              </div>
              {tot.faltando.map((l) => (
                <div key={l.companyId} className="flex flex-col gap-1 rounded-lg bg-surface-muted p-3 text-sm sm:flex-row sm:items-center">
                  <div className="font-medium sm:w-56">{l.nome}</div>
                  <div className="flex-1 text-xs text-foreground/70">{l.faltandoItens.map((f) => f.contraparte).join(" · ")}</div>
                  <button type="button" className={btn} onClick={() => navigator.clipboard.writeText(textoCobranca(l)).then(() => setMsg({ ok: `Mensagem de ${l.nome} copiada.` }))}>
                    Copiar mensagem
                  </button>
                </div>
              ))}
            </div>
          )}
        </Card>
      )}

      <div className="flex flex-wrap items-center gap-2">
        {FILTROS.map(([f, r]) => (
          <button
            key={f}
            type="button"
            onClick={() => setFiltro(f)}
            className={cn("rounded-lg px-3 py-1.5 text-sm", filtro === f ? "bg-brand text-brand-foreground" : "border border-border bg-surface text-foreground/70")}
          >
            {r} <strong>{conta(f)}</strong>
          </button>
        ))}
        <input value={busca} onChange={(e) => setBusca(e.target.value)} placeholder="Buscar cliente" className="ml-auto h-9 w-56 rounded-lg border border-border bg-surface px-3 text-sm" />
      </div>

      <Card className="divide-y divide-border">
        {visiveis.length === 0 && (
          <div className="p-8 text-center text-sm text-foreground/60">
            {linhas.length ? "Nenhum cliente neste filtro." : "Nenhum cliente pessoa física ativo. Clientes PF entram aqui sozinhos."}
          </div>
        )}
        {visiveis.map((l) => (
          <div key={l.companyId} className="flex min-w-0 flex-col gap-3 px-4 py-3 xl:flex-row xl:items-center">
            <div className="w-full shrink-0 xl:w-56">
              <Link href={`/carne-leao/${l.companyId}/${competencia}`} className="block truncate text-sm font-medium hover:text-brand" title={l.nome}>
                {l.nome}
              </Link>
              {l.documento && <div className="truncate text-[11px] tabular-nums text-foreground/55">{l.documento}</div>}
              <Link href={`/carne-leao/${l.companyId}/ano/${competencia.slice(0, 4)}`} className="text-[11px] text-brand hover:underline">
                ver o ano
              </Link>
              <div className="text-[11px] text-foreground/50">
                {[l.responsavel, l.origem === "HISTORICO" ? "histórico importado" : null].filter(Boolean).join(" · ") || " "}
              </div>
            </div>
            <Link href={`/carne-leao/${l.companyId}/${competencia}`} className="flex min-w-0 flex-1 items-start overflow-x-auto rounded-lg hover:bg-surface-muted">
              {l.etapas.map((e, i) => (
                <div key={e.chave} className="flex min-w-[78px] flex-1 items-start">
                  <div className="flex flex-1 flex-col items-center text-center">
                    <div className="text-[10px] text-foreground/50">{e.nome}</div>
                    <div className={cn("mt-0.5 flex h-7 w-7 items-center justify-center rounded-full border-2 text-xs font-bold", COR[e.estado])}>{ICONE[e.estado]}</div>
                    <div className="mt-0.5 text-[11px] font-medium leading-tight">{e.titulo}</div>
                    {e.detalhe && <div className="text-[10px] leading-tight text-foreground/50">{e.detalhe}</div>}
                  </div>
                  {i < l.etapas.length - 1 && <div className={cn("mt-[22px] h-0.5 w-3 shrink-0", e.estado === "ok" ? "bg-emerald-400" : "bg-border")} />}
                </div>
              ))}
            </Link>
            <div className="w-full shrink-0 xl:w-72">
              <Regua l={l} escala={escala} />
            </div>
          </div>
        ))}
      </Card>
      <p className="text-xs text-foreground/55">
        A régua compara o que entrou (notas emitidas, buscadas na Receita) com o livro-caixa: <span className="text-teal-700">■ dedutível</span>{" "}
        <span className="text-slate-400">■ não dedutível</span> <span className="text-orange-600">■ fora do livro (pessoal)</span>.
        {painel.foraDoCarneLeao.length > 0 && <> Fora do Carnê-Leão: {painel.foraDoCarneLeao.map((c) => c.nome).join(", ")} (mude em Clientes).</>}
      </p>
    </div>
  );
}
