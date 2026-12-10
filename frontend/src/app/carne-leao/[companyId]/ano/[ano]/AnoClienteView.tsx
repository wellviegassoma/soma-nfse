"use client";

import Link from "next/link";
import { useEffect, useMemo, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Card } from "@/components/ui/Card";
import { cn } from "@/lib/cn";
import { LISTA_CLASSE, NOME_ANALISTA, OCUPACOES, brl, codigoPagamento, dataBr, mesCurto, type Conta, type Lista } from "@/lib/carne-leao/comum";
import type { Alerta, MesApurado } from "@/lib/carne-leao/anual";
import type { DadosAno, LancAno } from "@/lib/carne-leao/anual-dados";
import { enviarArquivo } from "@/lib/carne-leao/upload-cliente";
import { importarDemonstrativoAction } from "@/lib/actions/carne-leao";
import { AslanAvatar } from "../../../AslanAvatar";

const MESES_LONGOS = ["janeiro", "fevereiro", "março", "abril", "maio", "junho", "julho", "agosto", "setembro", "outubro", "novembro", "dezembro"];
const n2 = (v: number | null | undefined) => (v == null ? "—" : v.toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 }));
const brl0 = (v: number) => v.toLocaleString("pt-BR", { style: "currency", currency: "BRL", maximumFractionDigits: 0 });
const pct = (v: number) => `${(v * 100).toLocaleString("pt-BR", { maximumFractionDigits: 1 })}%`;

type Fonte = "ECAC" | "SOMA" | "DIF";

function Saldo({ m }: { m: MesApurado }) {
  if (m.vazio) return <div className="rounded-md py-0.5 text-center text-[10.5px] text-foreground/35">—</div>;
  if (m.saldo == null)
    return <div className="rounded-md bg-surface-muted py-0.5 text-center text-[10.5px] font-semibold text-foreground/55" title="Sem o demonstrativo do eCAC não sabemos o que foi pago">devido {n2(m.impostoSoma)}</div>;
  if (m.saldo > 0.009) return <div className="rounded-md bg-amber-50 py-0.5 text-center text-[10.5px] font-semibold text-amber-700 dark:bg-amber-950 dark:text-amber-300">pagar {n2(m.saldo)}</div>;
  if (m.saldo < -0.009) return <div className="rounded-md bg-indigo-50 py-0.5 text-center text-[10.5px] font-semibold text-indigo-700 dark:bg-indigo-950 dark:text-indigo-300">compensar {n2(-m.saldo)}</div>;
  return <div className="rounded-md bg-emerald-50 py-0.5 text-center text-[10.5px] font-semibold text-emerald-700 dark:bg-emerald-950 dark:text-emerald-300">✓ pago</div>;
}

export function AnoClienteView({ dados, podeEditar }: { dados: DadosAno; podeEditar: boolean }) {
  const router = useRouter();
  const { cliente, ano, resumo, contas, lancamentos, anosComDados } = dados;
  const { meses, totais, cbs } = resumo;
  const porId = useMemo(() => new Map(contas.map((c) => [c.id, c])), [contas]);
  const [fonte, setFonte] = useState<Fonte>(resumo.temEcac ? "ECAC" : "SOMA");
  const [aberto, setAberto] = useState<number | null>(null);
  const [pendente, iniciar] = useTransition();
  const [msg, setMsg] = useState<{ ok?: string; erro?: string } | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const cheios = meses.filter((m) => !m.vazio);
  const escala = Math.max(1, ...cheios.map((m) => Math.max(m.rendimento, m.livroSistema + m.dependentesValor)));
  const imposto = (m: MesApurado) => m.impostoOficial ?? m.impostoSoma;

  useEffect(() => {
    const esc = (e: KeyboardEvent) => e.key === "Escape" && setAberto(null);
    window.addEventListener("keydown", esc);
    return () => window.removeEventListener("keydown", esc);
  }, []);

  const lerDemonstrativo = (f: File) =>
    iniciar(async () => {
      setMsg({ ok: `${NOME_ANALISTA} lendo o demonstrativo…` });
      try {
        const e = await enviarArquivo(f);
        const r = await importarDemonstrativoAction({ companyId: cliente.id, ano, pathname: e.pathname, nome: e.nome, mime: e.mime });
        if ("error" in r) return setMsg({ erro: r.error });
        setFonte("ECAC");
        setMsg({ ok: `Demonstrativo lido: ${r.meses.map((m) => mesCurto(m)).join(", ")}.${r.observacao ? ` ${r.observacao}` : ""}` });
        router.refresh();
      } catch (err) {
        setMsg({ erro: err instanceof Error ? err.message : "Falha ao ler o demonstrativo." });
      }
    });

  const ocupacao = OCUPACOES.find((o) => o.codigo === cliente.codigoOcupacao)?.rotulo;
  const kpis: { t: string; v: string; s: string; cor: string; w: number }[] = [
    {
      t: "Rendimento do ano",
      v: brl0(totais.rendimento),
      s: `${resumo.temEcac ? "Receita Saúde (eCAC)" : "pelas notas emitidas"} · ${brl0(totais.notas)} em notas`,
      cor: "text-blue-700 dark:text-blue-400",
      w: 100,
    },
    { t: "Livro-caixa dedutível", v: brl0(totais.livro), s: totais.rendimento ? `${pct(totais.livro / totais.rendimento)} do rendimento` : "—", cor: "text-teal-700 dark:text-teal-400", w: totais.rendimento ? (totais.livro / totais.rendimento) * 100 : 0 },
    {
      t: resumo.temEcac ? "Imposto devido" : "Imposto devido (cálculo SOMA)",
      v: brl0(totais.imposto),
      s: totais.rendimento ? `alíquota efetiva ${pct(totais.imposto / totais.rendimento)}` : "—",
      cor: "text-amber-600",
      w: totais.rendimento ? (totais.imposto / totais.rendimento) * 400 : 0,
    },
    { t: "Pago (DARF 0190)", v: resumo.temEcac ? brl0(totais.pago) : "—", s: resumo.temEcac ? `${cheios.filter((m) => (m.pago ?? 0) > 0).length} de ${cheios.length} meses` : "vem do demonstrativo do eCAC", cor: "text-emerald-700 dark:text-emerald-400", w: totais.imposto ? (totais.pago / totais.imposto) * 100 : 0 },
    {
      t: "Em aberto",
      v: resumo.temEcac ? brl0(totais.emAberto) : "—",
      s: resumo.temEcac ? (totais.emAberto ? `${cheios.filter((m) => (m.saldo ?? 0) > 0.009).map((m) => mesCurto(m.mes)).join(", ")}${totais.aCompensar ? ` · ${brl0(totais.aCompensar)} a compensar` : ""}` : "nada em aberto") : "leia o demonstrativo",
      cor: totais.emAberto ? "text-rose-600" : "text-emerald-700",
      w: totais.imposto ? (totais.emAberto / totais.imposto) * 300 : 0,
    },
  ];

  const btn = "rounded-lg border border-border bg-surface px-3 py-1.5 text-xs font-medium hover:bg-surface-muted disabled:opacity-40";
  const mAberto = aberto ? meses.find((m) => m.mes === aberto) : null;

  return (
    <div className="flex flex-col gap-4">
      {/* Cabeçalho */}
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <div className="text-xs text-foreground/55 print:hidden">
            <Link href={`/carne-leao?competencia=${ano}-${String(new Date().getMonth() + 1).padStart(2, "0")}`} className="hover:text-brand">
              ‹ Painel
            </Link>
            {" · "}
            <Link href={`/carne-leao/${cliente.id}/${ano}-${String(Math.max(1, cheios[cheios.length - 1]?.mes ?? 1)).padStart(2, "0")}`} className="hover:text-brand">
              mês do cliente
            </Link>
            {[ocupacao, cliente.dependentes ? `${cliente.dependentes} dependente${cliente.dependentes > 1 ? "s" : ""}` : "sem dependentes", cliente.responsavel ? `responsável ${cliente.responsavel}` : null]
              .filter(Boolean)
              .map((t) => ` · ${t}`)}
          </div>
          <h1 className="flex flex-wrap items-baseline gap-x-3 text-xl font-semibold">
            {cliente.nome} · resumo de {ano}
            {cliente.documento && <span className="text-sm font-normal tabular-nums text-foreground/55">{cliente.documento}</span>}
          </h1>
        </div>
        <div className="flex flex-wrap items-center gap-2 print:hidden">
          <div className="inline-flex overflow-hidden rounded-lg border border-border bg-surface">
            {anosComDados.map((a) => (
              <Link key={a} href={`/carne-leao/${cliente.id}/ano/${a}`} className={cn("px-3 py-1.5 text-xs", a === ano ? "bg-brand text-brand-foreground" : "text-foreground/60 hover:bg-surface-muted")}>
                {a}
              </Link>
            ))}
          </div>
          {podeEditar && (
            <>
              <button type="button" disabled={pendente} onClick={() => inputRef.current?.click()} className="rounded-lg bg-violet-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-violet-700 disabled:opacity-40">
                ✦ Ler demonstrativo do eCAC
              </button>
              <input
                ref={inputRef}
                type="file"
                accept="application/pdf,image/jpeg,image/png,image/webp"
                className="hidden"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (f) lerDemonstrativo(f);
                  e.target.value = "";
                }}
              />
            </>
          )}
          <button type="button" className={btn} onClick={() => window.print()}>
            Imprimir / PDF para o cliente
          </button>
        </div>
      </div>

      {msg && <div className={cn("rounded-lg border px-3 py-2 text-sm print:hidden", msg.erro ? "border-danger/30 bg-danger-soft text-danger" : "border-border bg-surface")}>{msg.erro ?? msg.ok}</div>}

      {/* Números do ano */}
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
        {kpis.map((k) => (
          <Card key={k.t} className="p-4">
            <div className="text-[11px] font-semibold uppercase tracking-wide text-foreground/50">{k.t}</div>
            <div className={cn("mt-0.5 text-lg font-semibold tabular-nums", k.cor)}>{k.v}</div>
            <div className="text-xs text-foreground/60">{k.s}</div>
            <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-surface-muted">
              <div className={cn("h-full rounded-full bg-current", k.cor)} style={{ width: `${Math.max(0, Math.min(100, k.w))}%` }} />
            </div>
          </Card>
        ))}
      </div>

      {/* O ano mês a mês */}
      <Card className="p-4">
        <div className="mb-3 flex flex-wrap items-baseline justify-between gap-2">
          <div className="text-sm">
            <strong>O ano mês a mês</strong> <span className="text-xs text-foreground/55 print:hidden">· clique num mês para abrir o que tem dentro</span>
          </div>
          <div className="flex flex-wrap gap-3 text-[11px] text-foreground/65">
            <span className="flex items-center gap-1.5"><i className="inline-block h-2.5 w-2.5 rounded-sm bg-blue-600" />Rendimento</span>
            <span className="flex items-center gap-1.5"><i className="inline-block h-2.5 w-2.5 rounded-sm bg-teal-700" />Livro-caixa</span>
            <span className="flex items-center gap-1.5"><i className="inline-block h-2.5 w-2.5 rounded-sm bg-teal-300" />Dependentes</span>
            <span className="flex items-center gap-1.5"><i className="inline-block h-2.5 w-2.5 rounded-sm bg-amber-500" />Imposto</span>
          </div>
        </div>
        <div className="grid grid-cols-6 gap-2 lg:grid-cols-12">
          {meses.map((m) => {
            const h = (v: number) => `${Math.max(m.vazio ? 0 : 1.5, Math.min(100, (v / escala) * 100))}%`;
            const ded = m.livroSistema + m.dependentesValor;
            return (
              <button
                key={m.mes}
                type="button"
                disabled={m.vazio}
                onClick={() => setAberto(m.mes)}
                aria-label={`${MESES_LONGOS[m.mes - 1]} de ${ano}`}
                className={cn(
                  "flex flex-col gap-1.5 rounded-xl border p-1.5 text-left transition-colors",
                  aberto === m.mes ? "border-brand/40 bg-brand-soft" : "border-transparent hover:border-border hover:bg-surface-muted",
                  m.vazio && "cursor-default opacity-40 hover:border-transparent hover:bg-transparent",
                )}
                title={m.vazio ? "Sem dados" : `Rendimento ${n2(m.rendimento)} · Livro-caixa ${n2(m.livroSistema)} · Imposto ${n2(imposto(m))}`}
              >
                <div className="flex h-36 items-end justify-center gap-1">
                  <div className="w-3 rounded-t bg-gradient-to-b from-blue-500 to-blue-700" style={{ height: h(m.rendimento) }} />
                  <div className="flex w-3 flex-col-reverse overflow-hidden rounded-t" style={{ height: h(ded) }}>
                    <div className="bg-teal-700" style={{ height: ded ? `${(m.livroSistema / ded) * 100}%` : 0 }} />
                    <div className="flex-1 bg-teal-300" />
                  </div>
                  <div className="w-3 rounded-t bg-gradient-to-b from-amber-400 to-amber-600" style={{ height: h(imposto(m)) }} />
                </div>
                <div className="flex h-1.5 justify-center gap-1">
                  {m.difLivro ? <i className="h-1.5 w-1.5 rounded-full bg-rose-600" title="Livro-caixa diferente do eCAC" /> : null}
                  {m.difRendimento && m.difRendimento > 0 ? <i className="h-1.5 w-1.5 rounded-full bg-blue-600" title="Notas acima do Receita Saúde" /> : null}
                  {m.pendentes ? <i className="h-1.5 w-1.5 rounded-full bg-amber-500" title="Pendências da equipe" /> : null}
                </div>
                <div className="text-center text-xs font-semibold text-foreground/80">{mesCurto(m.mes)}</div>
                <Saldo m={m} />
              </button>
            );
          })}
        </div>
      </Card>

      {/* Demonstrativo */}
      <Card className="overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-2 px-4 pt-3 pb-2">
          <div className="text-sm">
            <strong>Demonstrativo de apuração</strong>{" "}
            <span className="text-xs text-foreground/55">
              · formato do eCAC{resumo.temEcac ? "" : " · ainda sem o demonstrativo do eCAC: números calculados pela SOMA"}
            </span>
          </div>
          <div className="inline-flex overflow-hidden rounded-lg border border-border print:hidden">
            {(
              [
                ["ECAC", "eCAC"],
                ["SOMA", "Cálculo SOMA"],
                ["DIF", "Só diferenças"],
              ] as [Fonte, string][]
            ).map(([f, r]) => (
              <button
                key={f}
                type="button"
                disabled={f !== "SOMA" && !resumo.temEcac}
                onClick={() => setFonte(f)}
                className={cn("px-3 py-1.5 text-xs disabled:opacity-35", fonte === f ? "bg-brand text-brand-foreground" : "text-foreground/60 hover:bg-surface-muted")}
              >
                {r}
              </button>
            ))}
          </div>
        </div>
        <Demonstrativo meses={meses} fonte={fonte} aberto={aberto} onMes={setAberto} cbs={cbs} totais={totais} />
        <div className="px-4 py-2 text-[11px] text-foreground/55">
          ● vermelho = eCAC e sistema não batem no mês. Rendimento sem demonstrativo = notas emitidas. Imposto SOMA = tabela mensal 2026 + redutor da Lei 15.270/2025; livro-caixa que sobra passa para o mês seguinte.
        </div>
      </Card>

      {/* CBS/IBS */}
      <Card className="p-4">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <div className="text-sm">
            <strong>CBS/IBS do profissional</strong>{" "}
            <span className="text-xs text-foreground/55">
              · {cbs.contribuinte ? "contribuinte" : "não contribuinte"} ({cbs.motivo}) · redução de {pct(cbs.reducao)}
              {cbs.aliquotaCbs != null ? ` · CBS ${pct(cbs.aliquotaCbs)} + IBS ${pct(cbs.aliquotaIbs ?? 0)}${cbs.estimativa ? " (estimativa: alíquota oficial ainda não publicada)" : ""}` : " · sem alíquota para este ano"}
            </span>
          </div>
          {!cbs.cobrado && <span className="rounded-full bg-surface-muted px-2 py-0.5 text-[11px] text-foreground/60">{ano < 2027 ? "ano-teste: destacado, não cobrado" : "—"}</span>}
        </div>
        {cbs.contribuinte && cbs.aliquotaCbs != null ? (
          <div className="mt-3 grid gap-3 sm:grid-cols-3">
            <div>
              <div className="text-[11px] uppercase tracking-wide text-foreground/50">Débitos (notas emitidas)</div>
              <div className="text-lg font-semibold tabular-nums">{brl(totais.cbsDebito)}</div>
              <div className="text-xs text-foreground/55">estimado: as notas emitidas ainda não trazem CBS</div>
            </div>
            <div>
              <div className="text-[11px] uppercase tracking-wide text-foreground/50">Créditos (despesas da atividade)</div>
              <div className="text-lg font-semibold tabular-nums text-teal-700 dark:text-teal-400">{brl(totais.cbsCredito)}</div>
              <div className="text-xs text-foreground/55">CBS/IBS destacados nas notas recebidas</div>
            </div>
            <div>
              <div className="text-[11px] uppercase tracking-wide text-foreground/50">{cbs.cobrado ? "A recolher" : "Seria a recolher"}</div>
              <div className="text-lg font-semibold tabular-nums text-amber-600">{brl(totais.cbsSaldo)}</div>
              <div className="text-xs text-foreground/55">{cbs.cobrado ? "conferir com a apuração assistida da Receita" : "em 2026 a CBS é só destacada (compensa com PIS/COFINS)"}</div>
            </div>
          </div>
        ) : (
          <div className="mt-2 text-sm text-foreground/60">{cbs.contribuinte ? "Sem alíquota de referência para este ano." : "Abaixo do limite do nanoempreendedor: não paga CBS/IBS (pode optar por pagar para dar crédito aos clientes PJ)."}</div>
        )}
      </Card>

      {/* Alertas do Aslan */}
      <div className="grid gap-3 md:grid-cols-2">
        {resumo.alertas.map((a) => (
          <AlertaCard key={a.titulo} a={a} onMes={(m) => setAberto(m)} />
        ))}
      </div>

      {/* Gaveta do mês */}
      <div className={cn("fixed inset-0 z-30 bg-slate-900/25 transition-opacity print:hidden", mAberto ? "opacity-100" : "pointer-events-none opacity-0")} onClick={() => setAberto(null)} />
      <aside
        className={cn(
          "fixed top-0 right-0 bottom-0 z-40 flex w-full max-w-[520px] flex-col bg-surface shadow-2xl transition-transform duration-200 print:hidden",
          mAberto ? "translate-x-0" : "translate-x-[102%]",
        )}
        aria-label="Detalhe do mês"
        aria-hidden={!mAberto}
      >
        {mAberto && <GavetaMes m={mAberto} ano={ano} companyId={cliente.id} lancamentos={lancamentos.filter((l) => l.mes === mAberto.mes)} porId={porId} temEcac={!!mAberto.ecac} onFechar={() => setAberto(null)} />}
      </aside>
    </div>
  );
}

// ================================================================== demonstrativo

function Demonstrativo({
  meses,
  fonte,
  aberto,
  onMes,
  cbs,
  totais,
}: {
  meses: MesApurado[];
  fonte: Fonte;
  aberto: number | null;
  onMes: (m: number) => void;
  cbs: DadosAno["resumo"]["cbs"];
  totais: DadosAno["resumo"]["totais"];
}) {
  type Linha = { nome: string; fonte?: string; v: (m: MesApurado) => number | null; dif?: (m: MesApurado) => boolean; total?: boolean; so?: boolean; grupo?: undefined };
  type Grupo = { grupo: string };
  const ecac = fonte === "ECAC";
  const soDif = fonte === "DIF";
  const linhas: (Linha | Grupo)[] = [
    { grupo: "Rendimentos" },
    { nome: "Trabalho não assalariado", fonte: ecac ? "Receita Saúde" : "notas emitidas", v: (m) => (ecac ? (m.ecac?.rendimento ?? null) : m.rendimento), dif: (m) => !!m.difRendimento },
    { nome: "Notas emitidas (busca)", fonte: "NFS-e", v: (m) => m.notasValor, dif: (m) => !!m.difRendimento, so: true },
    { grupo: "Deduções" },
    { nome: "Dependentes", v: (m) => (ecac ? (m.ecac?.dependentes ?? null) : m.dependentesValor) },
    { nome: "Livro-caixa", fonte: ecac ? "eCAC" : "sistema", v: (m) => (ecac ? (m.ecac?.livro_caixa ?? null) : m.livroSistema), dif: (m) => !!m.difLivro, so: true },
    ...(soDif ? [{ nome: "Livro-caixa no eCAC", fonte: "eCAC", v: (m: MesApurado) => m.ecac?.livro_caixa ?? null, dif: (m: MesApurado) => !!m.difLivro, so: true }] : []),
    { nome: "Dedução considerada", v: (m) => (ecac ? (m.ecac?.deducao_considerada ?? null) : m.deducao), total: true },
    { grupo: "Cálculo do imposto" },
    { nome: "Base de cálculo", v: (m) => (ecac ? (m.ecac?.base_calculo ?? null) : m.base) },
    { nome: "Imposto devido", fonte: ecac ? "eCAC" : "SOMA", v: (m) => (ecac ? m.impostoOficial : m.impostoSoma), dif: (m) => !!m.difImposto, total: true, so: true },
    ...(soDif ? [{ nome: "Imposto devido (eCAC)", fonte: "eCAC", v: (m: MesApurado) => m.impostoOficial, dif: (m: MesApurado) => !!m.difImposto, so: true }] : []),
    { nome: "Imposto pago (DARF)", v: (m) => m.pago, so: true },
    { nome: "Saldo a pagar / compensar", v: (m) => m.saldo, total: true, so: true },
    ...(cbs.contribuinte && cbs.aliquotaCbs != null
      ? [
          { grupo: `CBS/IBS${cbs.cobrado ? "" : " (ano-teste)"}` } as Grupo,
          { nome: "Débito (estimado)", v: (m: MesApurado) => (m.cbs ? m.cbs.debito + m.cbs.ibsDebito : null) },
          { nome: "Créditos", v: (m: MesApurado) => (m.cbs ? m.cbs.credito + m.cbs.ibsCredito : null) },
          { nome: cbs.cobrado ? "A recolher" : "Seria a recolher", v: (m: MesApurado) => m.cbs?.saldo ?? null, total: true },
        ]
      : []),
  ];
  const visiveis = soDif ? linhas.filter((l) => "grupo" in l && l.grupo || (l as Linha).so) : linhas;
  const somaLinha = (l: Linha) => {
    const vs = meses.filter((m) => !m.vazio).map((m) => l.v(m));
    return vs.some((v) => v != null) ? vs.reduce<number>((s, v) => s + (v ?? 0), 0) : null;
  };
  void totais;
  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[1100px] text-xs">
        <thead>
          <tr className="border-y border-border text-[10.5px] uppercase tracking-wide text-foreground/50">
            <th className="sticky left-0 bg-surface px-4 py-2 text-left font-semibold">{""}</th>
            {meses.map((m) => (
              <th key={m.mes} className={cn("px-2 py-2 text-right font-semibold", aberto === m.mes && "bg-brand-soft")}>
                <button type="button" disabled={m.vazio} onClick={() => onMes(m.mes)} className="hover:text-brand disabled:hover:text-inherit">
                  {mesCurto(m.mes)}
                </button>
              </th>
            ))}
            <th className="px-3 py-2 text-right font-semibold">Ano</th>
          </tr>
        </thead>
        <tbody>
          {visiveis.map((l, i) =>
            "grupo" in l && l.grupo ? (
              <tr key={`g${i}`} className="bg-surface-muted">
                <td colSpan={14} className="sticky left-0 bg-surface-muted px-4 py-1.5 text-[10.5px] font-semibold uppercase tracking-wide text-foreground/60">
                  {l.grupo}
                </td>
              </tr>
            ) : (
              <tr key={(l as Linha).nome} className={cn("border-t border-border/60", (l as Linha).total && "font-semibold")}>
                <td className="sticky left-0 bg-surface px-4 py-1.5 whitespace-nowrap">
                  {(l as Linha).nome}
                  {(l as Linha).fonte && <span className="ml-1.5 text-[10px] font-normal text-foreground/45">{(l as Linha).fonte}</span>}
                </td>
                {meses.map((m) => {
                  const v = m.vazio ? null : (l as Linha).v(m);
                  const dif = !m.vazio && (l as Linha).dif?.(m);
                  return (
                    <td
                      key={m.mes}
                      onClick={() => !m.vazio && onMes(m.mes)}
                      className={cn(
                        "relative cursor-pointer px-2 py-1.5 text-right tabular-nums whitespace-nowrap",
                        aberto === m.mes && "bg-brand-soft/60",
                        v === 0 || v == null ? "text-foreground/35" : v < 0 && "text-indigo-700 dark:text-indigo-300",
                      )}
                    >
                      {v == null ? "—" : n2(v)}
                      {dif && <span className="absolute top-1 right-0.5 h-1.5 w-1.5 rounded-full bg-rose-600" />}
                    </td>
                  );
                })}
                <td className="px-3 py-1.5 text-right tabular-nums font-semibold">{n2(somaLinha(l as Linha))}</td>
              </tr>
            ),
          )}
        </tbody>
      </table>
    </div>
  );
}

// ================================================================== alertas e gaveta

function AlertaCard({ a, onMes }: { a: Alerta; onMes: (m: number) => void }) {
  const estilo = {
    erro: ["bg-rose-50 text-rose-600 dark:bg-rose-950", "!"],
    aviso: ["bg-amber-50 text-amber-700 dark:bg-amber-950", "$"],
    info: ["bg-violet-50 text-violet-700 dark:bg-violet-950", "✦"],
    ok: ["bg-emerald-50 text-emerald-700 dark:bg-emerald-950", "✓"],
  }[a.tom];
  return (
    <Card className="flex gap-3 p-3.5">
      <div className={cn("flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-sm font-bold", estilo[0])}>{estilo[1]}</div>
      <div className="min-w-0 text-sm">
        <div className="font-semibold">{a.titulo}</div>
        <div className="text-xs text-foreground/65">{a.texto}</div>
        {a.meses.length > 0 && (
          <div className="mt-1 flex flex-wrap gap-1 print:hidden">
            {a.meses.map((m) => (
              <button key={m} type="button" onClick={() => onMes(m)} className="rounded-md border border-border px-1.5 py-0.5 text-[11px] hover:bg-surface-muted">
                abrir {mesCurto(m)}
              </button>
            ))}
          </div>
        )}
      </div>
    </Card>
  );
}

function GavetaMes({
  m,
  ano,
  companyId,
  lancamentos,
  porId,
  temEcac,
  onFechar,
}: {
  m: MesApurado;
  ano: number;
  companyId: string;
  lancamentos: LancAno[];
  porId: Map<string, Conta>;
  temEcac: boolean;
  onFechar: () => void;
}) {
  const [abertas, setAbertas] = useState<Set<string>>(new Set());
  const grupos = useMemo(() => {
    const g = new Map<string, { titulo: string; lista: Lista; codigo: string | null; itens: LancAno[]; total: number }>();
    for (const l of lancamentos) {
      if (l.situacao === "PENDENTE") continue;
      const c = l.conta_id ? porId.get(l.conta_id) : null;
      const k = c?.id ?? `h-${l.codigo_ecac_historico}`;
      const lista: Lista = c?.lista ?? (l.codigo_ecac_historico?.startsWith("P11") ? "P11" : "P10");
      const x = g.get(k) ?? { titulo: c?.descricao ?? `Código ${l.codigo_ecac_historico ?? "?"}`, lista, codigo: c ? codigoPagamento(c) : l.codigo_ecac_historico, itens: [], total: 0 };
      x.itens.push(l);
      x.total += l.valor;
      g.set(k, x);
    }
    const ordem: Record<Lista, number> = { P10: 0, P11: 1, FORA: 2 };
    return [...g.entries()].sort((a, b) => ordem[a[1].lista] - ordem[b[1].lista] || b[1].total - a[1].total);
  }, [lancamentos, porId]);
  const pend = lancamentos.filter((l) => l.situacao === "PENDENTE");
  const comp = `${ano}-${String(m.mes).padStart(2, "0")}`;
  const linha = (rot: string, ecac: number | null | undefined, soma: number | null | undefined, opts: { forte?: boolean; dif?: boolean } = {}) => (
    <>
      <span className={cn(opts.forte && "font-semibold")}>{rot}</span>
      <span className={cn("text-right tabular-nums", opts.forte && "font-semibold")}>{temEcac ? n2(ecac ?? null) : "—"}</span>
      <span className={cn("relative pr-2.5 text-right tabular-nums", opts.forte && "font-semibold")}>
        {n2(soma ?? null)}
        {opts.dif && <span className="absolute top-1 right-0 h-1.5 w-1.5 rounded-full bg-rose-600" />}
      </span>
    </>
  );
  return (
    <>
      <div className="flex items-start justify-between gap-3 border-b border-border px-5 py-4">
        <div>
          <div className="text-[11px] font-semibold uppercase tracking-wide text-foreground/50">Mês</div>
          <h2 className="text-lg font-semibold">
            {MESES_LONGOS[m.mes - 1]} de {ano}
          </h2>
          <div className="text-xs text-foreground/55">
            {m.lancado ? "lançado no eCAC" : "ainda não marcado como lançado"} · {m.pendentes ? `${m.pendentes} pendência(s)` : "sem pendências"}
          </div>
        </div>
        <div className="flex gap-2">
          <Link href={`/carne-leao/${companyId}/${comp}`} className="rounded-lg bg-brand px-3 py-1.5 text-xs font-medium text-brand-foreground">
            Abrir o mês
          </Link>
          <button type="button" onClick={onFechar} className="rounded-lg border border-border px-2.5 py-1.5 text-xs" aria-label="Fechar">
            ✕
          </button>
        </div>
      </div>
      <div className="flex flex-1 flex-col gap-4 overflow-y-auto px-5 py-4">
        <Card className="p-3.5">
          <div className="grid grid-cols-[1fr_auto_auto] gap-x-5 gap-y-1.5 text-sm">
            <span />
            <span className="text-right text-[10.5px] font-semibold uppercase tracking-wide text-foreground/50">eCAC</span>
            <span className="text-right text-[10.5px] font-semibold uppercase tracking-wide text-foreground/50">SOMA</span>
            {linha("Rendimento", m.ecac?.rendimento, m.notasValor, { dif: !!m.difRendimento })}
            {linha("Livro-caixa", m.ecac?.livro_caixa, m.livroSistema, { dif: !!m.difLivro })}
            {m.excedenteAnterior > 0 && linha("Sobra de meses anteriores", null, m.excedenteAnterior)}
            {linha("Dependentes", m.ecac?.dependentes, m.dependentesValor)}
            {linha("Base de cálculo", m.ecac?.base_calculo, m.base)}
            {linha("Imposto devido", m.impostoOficial, m.impostoSoma, { forte: true, dif: !!m.difImposto })}
            {temEcac && linha("Pago", m.pago, null)}
            {temEcac && (
              <>
                <span>Saldo</span>
                <span className={cn("text-right font-semibold tabular-nums", (m.saldo ?? 0) > 0.009 ? "text-amber-700" : (m.saldo ?? 0) < -0.009 ? "text-indigo-700" : "text-emerald-700")}>
                  {(m.saldo ?? 0) > 0.009 ? `pagar ${n2(m.saldo)}` : (m.saldo ?? 0) < -0.009 ? `compensar ${n2(-(m.saldo ?? 0))}` : "✓ quitado"}
                </span>
                <span />
              </>
            )}
          </div>
          {m.simplificado && <div className="mt-2 text-[11px] text-foreground/55">O desconto simplificado (R$ 607,20) foi maior que as deduções neste mês.</div>}
          {m.difLivro ? (
            <div className="mt-2 rounded-lg bg-rose-50 px-3 py-2 text-xs text-rose-800 dark:bg-rose-950 dark:text-rose-200">
              Livro-caixa do sistema {m.difLivro > 0 ? "maior" : "menor"} que o do eCAC em {brl(Math.abs(m.difLivro))}.{" "}
              {m.difLivro > 0 ? "Pode faltar importar lançamentos no eCAC." : "O eCAC tem lançamentos que o sistema não tem."}
            </div>
          ) : null}
        </Card>

        {m.cbs && (
          <Card className="p-3.5 text-sm">
            <div className="mb-1 text-[11px] font-semibold uppercase tracking-wide text-foreground/50">CBS/IBS do mês</div>
            <div className="grid grid-cols-3 gap-2">
              <div>
                <div className="text-[11px] text-foreground/55">Débito (estimado)</div>
                <div className="font-semibold tabular-nums">{n2(m.cbs.debito + m.cbs.ibsDebito)}</div>
              </div>
              <div>
                <div className="text-[11px] text-foreground/55">Créditos</div>
                <div className="font-semibold tabular-nums text-teal-700">{n2(m.cbs.credito + m.cbs.ibsCredito)}</div>
              </div>
              <div>
                <div className="text-[11px] text-foreground/55">A recolher</div>
                <div className="font-semibold tabular-nums text-amber-600">{n2(m.cbs.saldo)}</div>
              </div>
            </div>
          </Card>
        )}

        <div>
          <div className="mb-1.5 flex items-baseline justify-between text-[11px] font-semibold uppercase tracking-wide text-foreground/50">
            <span>Livro-caixa por conta</span>
            <span className="tabular-nums">{n2(m.livroSistema + m.livroNaoDedutivel + m.fora)}</span>
          </div>
          {!grupos.length && <div className="rounded-lg border border-dashed border-border px-3 py-4 text-center text-xs text-foreground/55">Nenhum lançamento confirmado neste mês.</div>}
          <div className="flex flex-col gap-1.5">
            {grupos.map(([k, g]) => (
              <div key={k} className="rounded-lg border border-border">
                <button
                  type="button"
                  onClick={() =>
                    setAbertas((s) => {
                      const n = new Set(s);
                      if (n.has(k)) n.delete(k);
                      else n.add(k);
                      return n;
                    })
                  }
                  className="flex w-full items-center gap-2 px-3 py-2 text-left text-sm hover:bg-surface-muted"
                >
                  <span className="w-3 text-[10px] text-foreground/40">{abertas.has(k) ? "▾" : "▸"}</span>
                  <span className={cn("truncate rounded-full px-2 py-0.5 text-[11px] font-semibold", LISTA_CLASSE[g.lista])}>{g.titulo}</span>
                  <span className="font-mono text-[10.5px] text-foreground/45">{g.codigo ?? "não vai ao eCAC"}</span>
                  <span className="ml-auto font-semibold tabular-nums">{n2(g.total)}</span>
                </button>
                {abertas.has(k) && (
                  <div className="border-t border-border/60 px-3 py-1.5">
                    {g.itens.map((l) => (
                      <div key={l.id} className="flex justify-between gap-3 py-1 text-xs">
                        <span className="min-w-0 truncate">
                          <span className="tabular-nums text-foreground/50">{dataBr(l.data).slice(0, 5)}</span> · {l.contraparte_nome || l.descricao}
                          {l.cbs_credito ? <span className="ml-1 text-[10px] text-teal-700">crédito CBS {n2(l.cbs_credito + (l.ibs_credito ?? 0))}</span> : null}
                        </span>
                        <span className="tabular-nums">{n2(l.valor)}</span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            ))}
          </div>
          {pend.length > 0 && (
            <Link href={`/carne-leao/${companyId}/${comp}`} className="mt-2 block rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-800 hover:underline dark:bg-amber-950 dark:text-amber-200">
              {pend.length} lançamento(s) esperando a equipe ({brl(pend.reduce((s, l) => s + l.valor, 0))}) não entram na conta até serem decididos. Abrir o mês ›
            </Link>
          )}
        </div>
        <div className="flex items-center gap-2 text-[11px] text-foreground/50">
          <AslanAvatar tamanho={20} selo={false} /> Números do eCAC vêm do demonstrativo lido pelo {NOME_ANALISTA}; os da SOMA, do livro-caixa e das notas do sistema.
        </div>
      </div>
    </>
  );
}
