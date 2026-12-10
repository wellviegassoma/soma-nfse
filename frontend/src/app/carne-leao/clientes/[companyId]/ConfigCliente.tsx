"use client";

import Link from "next/link";
import { useMemo, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Card } from "@/components/ui/Card";
import { cn } from "@/lib/cn";
import { LISTA_CLASSE, NOME_ANALISTA, OCUPACOES, type Conta } from "@/lib/carne-leao/comum";
import { mesAnteriorBrasilia } from "@/lib/competencia";
import { enviarArquivo } from "@/lib/carne-leao/upload-cliente";
import { lerPlanoClienteAction, salvarClienteAction, salvarDeparaAction } from "@/lib/actions/carne-leao";

type Modo = "PADRAO" | "CODIGO" | "NAO_EXISTE";

export function ConfigCliente({
  cliente,
  contas,
  depara,
  equipe,
  podeEditar,
}: {
  cliente: { id: string; nome: string; documento: string | null; participa: boolean; dependentes: number; cbsSituacao: "AUTO" | "CONTRIBUINTE" | "NANOEMPREENDEDOR"; cbsReducao: number; codigoOcupacao: string | null; responsavelId: string | null; observacoes: string | null };
  contas: Conta[];
  depara: { contaId: string; codigo: string | null; origem: string }[];
  equipe: { id: string; nome: string }[];
  podeEditar: boolean;
}) {
  const router = useRouter();
  const [pendente, iniciar] = useTransition();
  const [msg, setMsg] = useState<{ ok?: string; erro?: string } | null>(null);
  const [form, setForm] = useState({
    participa: cliente.participa,
    ocupacao: cliente.codigoOcupacao ?? "",
    responsavel: cliente.responsavelId ?? "",
    observacoes: cliente.observacoes ?? "",
    dependentes: String(cliente.dependentes),
    cbsSituacao: cliente.cbsSituacao,
    cbsReducao: String(cliente.cbsReducao),
  });
  const exportaveis = useMemo(() => contas.filter((c) => c.lista !== "FORA" && !c.chave.startsWith("duvida")), [contas]);
  const inicial = useMemo(() => {
    const m: Record<string, { modo: Modo; codigo: string }> = {};
    for (const c of exportaveis) {
      const d = depara.find((x) => x.contaId === c.id);
      m[c.id] = !d ? { modo: "PADRAO", codigo: "" } : d.codigo ? { modo: "CODIGO", codigo: d.codigo } : { modo: "NAO_EXISTE", codigo: "" };
    }
    return m;
  }, [exportaveis, depara]);
  const [dp, setDp] = useState(inicial);
  const [origemPrint, setOrigemPrint] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  const salvarCliente = () =>
    iniciar(async () => {
      const r = await salvarClienteAction({
        companyId: cliente.id,
        participa: form.participa,
        codigoOcupacao: form.ocupacao || null,
        responsavelId: form.responsavel || null,
        observacoes: form.observacoes || null,
        dependentes: Number(form.dependentes) || 0,
        cbsSituacao: form.cbsSituacao,
        cbsReducao: Number(form.cbsReducao),
      });
      setMsg("error" in r ? { erro: r.error } : { ok: "Cliente salvo." });
      router.refresh();
    });

  const salvarDepara = () =>
    iniciar(async () => {
      const itens = exportaveis.map((c) => ({ contaId: c.id, modo: dp[c.id].modo, codigo: dp[c.id].codigo || null }));
      const r = await salvarDeparaAction({ companyId: cliente.id, itens, origem: origemPrint ? "PRINT_IA" : "MANUAL" });
      setMsg("error" in r ? { erro: r.error } : { ok: "De-para salvo. O CSV deste cliente já sai com estes códigos." });
      router.refresh();
    });

  const lerPrint = (f: File) =>
    iniciar(async () => {
      setMsg({ ok: `${NOME_ANALISTA} lendo o plano de contas do cliente…` });
      try {
        const e = await enviarArquivo(f);
        const r = await lerPlanoClienteAction({ pathname: e.pathname, nome: e.nome, mime: e.mime });
        if ("error" in r) return setMsg({ erro: r.error });
        const novo = { ...dp };
        for (const s of r.sugestao) {
          const c = exportaveis.find((x) => x.id === s.contaId);
          if (!c) continue;
          if (s.codigo) novo[c.id] = s.codigo === c.codigo_ecac ? { modo: "PADRAO", codigo: "" } : { modo: "CODIGO", codigo: s.codigo };
          else if (!c.oficial) novo[c.id] = { modo: "NAO_EXISTE", codigo: "" };
        }
        setDp(novo);
        setOrigemPrint(true);
        setMsg({ ok: `${r.lidas} conta(s) lida(s) do print. Confira a tabela e clique em Salvar de-para.${r.observacao ? ` ${r.observacao}` : ""}` });
      } catch (e) {
        setMsg({ erro: e instanceof Error ? e.message : "Falha ao ler o print." });
      }
    });

  const faltam = exportaveis.filter((c) => dp[c.id]?.modo === "NAO_EXISTE");
  const campo = "mt-0.5 h-9 w-full rounded-lg border border-border bg-surface px-2 text-sm";

  return (
    <div className="flex flex-col gap-4">
      <div>
        <div className="text-xs text-foreground/55">
          <Link href="/carne-leao/clientes" className="hover:text-brand">
            ‹ Clientes
          </Link>{" "}
          ·{" "}
          <Link href={`/carne-leao/${cliente.id}/${mesAnteriorBrasilia()}`} className="hover:text-brand">
            abrir o mês
          </Link>
        </div>
        <h1 className="flex flex-wrap items-baseline gap-x-3 text-xl font-semibold">
          {cliente.nome}
          {cliente.documento && <span className="text-sm font-normal tabular-nums text-foreground/55">{cliente.documento}</span>}
        </h1>
      </div>
      {msg && <div className={cn("rounded-lg border px-3 py-2 text-sm", msg.erro ? "border-danger/30 bg-danger-soft text-danger" : "border-border bg-surface")}>{msg.erro ?? msg.ok}</div>}

      <Card className="grid gap-3 p-4 sm:grid-cols-4">
        <label className="flex items-center gap-2 text-sm sm:col-span-4">
          <input type="checkbox" checked={form.participa} disabled={!podeEditar} onChange={(e) => setForm({ ...form, participa: e.target.checked })} />
          Faz Carnê-Leão (aparece no painel todo mês)
        </label>
        <label className="text-xs">
          Ocupação (usada se um dia lançarmos rendimentos)
          <select value={form.ocupacao} disabled={!podeEditar} onChange={(e) => setForm({ ...form, ocupacao: e.target.value })} className={campo}>
            <option value="">—</option>
            {OCUPACOES.map((o) => (
              <option key={o.codigo} value={o.codigo}>
                {o.codigo} · {o.rotulo}
              </option>
            ))}
          </select>
        </label>
        <label className="text-xs">
          Responsável (vazio = responsável contábil)
          <select value={form.responsavel} disabled={!podeEditar} onChange={(e) => setForm({ ...form, responsavel: e.target.value })} className={campo}>
            <option value="">—</option>
            {equipe.map((p) => (
              <option key={p.id} value={p.id}>
                {p.nome}
              </option>
            ))}
          </select>
        </label>
        <label className="text-xs">
          Dependentes (R$ 189,59/mês cada)
          <input type="number" min={0} max={20} value={form.dependentes} disabled={!podeEditar} onChange={(e) => setForm({ ...form, dependentes: e.target.value })} className={campo} />
        </label>
        <label className="text-xs">
          CBS/IBS (Reforma, a partir de 2027)
          <select value={form.cbsSituacao} disabled={!podeEditar} onChange={(e) => setForm({ ...form, cbsSituacao: e.target.value as typeof form.cbsSituacao })} className={campo}>
            <option value="AUTO">Automático pela receita (≥ R$ 40.500/ano = contribuinte)</option>
            <option value="CONTRIBUINTE">Contribuinte</option>
            <option value="NANOEMPREENDEDOR">Nanoempreendedor (não paga)</option>
          </select>
        </label>
        <label className="text-xs">
          Redução da alíquota
          <select value={form.cbsReducao} disabled={!podeEditar} onChange={(e) => setForm({ ...form, cbsReducao: e.target.value })} className={campo}>
            <option value="0.6">60% · serviços de saúde (art. 130)</option>
            <option value="0.3">30% · profissão intelectual (art. 127)</option>
            <option value="0">Sem redução</option>
          </select>
        </label>
        <label className="text-xs sm:col-span-2">
          Observações para a equipe
          <input value={form.observacoes} disabled={!podeEditar} onChange={(e) => setForm({ ...form, observacoes: e.target.value })} className={campo} />
        </label>
        {podeEditar && (
          <div className="sm:col-span-4">
            <button type="button" disabled={pendente} onClick={salvarCliente} className="h-9 rounded-lg bg-brand px-4 text-sm font-medium text-brand-foreground disabled:opacity-40">
              Salvar cliente
            </button>
          </div>
        )}
      </Card>

      <Card className="overflow-hidden">
        <div className="flex flex-wrap items-start justify-between gap-3 px-4 py-3">
          <div>
            <div className="font-semibold">De-para: plano SOMA → plano deste cliente no eCAC</div>
            <p className="max-w-3xl text-xs text-foreground/60">
              O {NOME_ANALISTA} classifica sempre no plano SOMA. No CSV, cada conta sai com o código do eCAC deste cliente. &quot;Padrão&quot; = o código do plano SOMA (contas criadas na ordem). Se o cliente
              já tinha contas próprias, mande um print do plano dele no Carnê-Leão Web e o {NOME_ANALISTA} preenche a tabela.
            </p>
          </div>
          {podeEditar && (
            <div className="flex gap-2">
              <button type="button" disabled={pendente} onClick={() => inputRef.current?.click()} className="h-9 rounded-lg border border-border bg-surface px-3 text-sm font-medium disabled:opacity-40">
                ✦ Ler print do plano do cliente
              </button>
              <button type="button" disabled={pendente} onClick={salvarDepara} className="h-9 rounded-lg bg-brand px-3 text-sm font-medium text-brand-foreground disabled:opacity-40">
                Salvar de-para
              </button>
              <input
                ref={inputRef}
                type="file"
                accept="application/pdf,image/jpeg,image/png,image/webp"
                className="hidden"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (f) lerPrint(f);
                  e.target.value = "";
                }}
              />
            </div>
          )}
        </div>
        {faltam.length > 0 && (
          <div className="border-t border-border bg-amber-50/60 px-4 py-2 text-xs text-amber-900 dark:bg-amber-950/30 dark:text-amber-200">
            Criar no Carnê-Leão Web deste cliente: {faltam.map((c) => c.descricao).join(" · ")}. Depois informe o código que o eCAC deu a cada uma.
          </div>
        )}
        <table className="w-full text-sm">
          <thead>
            <tr className="border-t border-border text-left text-[11px] uppercase tracking-wide text-foreground/50">
              <th className="px-4 py-2 font-semibold">Conta SOMA</th>
              <th className="px-2 py-2 font-semibold">Padrão</th>
              <th className="px-2 py-2 font-semibold">No eCAC deste cliente</th>
            </tr>
          </thead>
          <tbody>
            {exportaveis.map((c) => {
              const v = dp[c.id] ?? { modo: "PADRAO", codigo: "" };
              return (
                <tr key={c.id} className="border-t border-border/70">
                  <td className="px-4 py-1.5">
                    <span className={cn("mr-2 rounded-full px-1.5 py-0.5 text-[10px] font-semibold", LISTA_CLASSE[c.lista])}>{c.lista}</span>
                    {c.descricao}
                    {!c.oficial && <span className="ml-1 text-[10px] text-brand">SOMA</span>}
                  </td>
                  <td className="px-2 py-1.5 font-mono text-xs text-foreground/55">{c.codigo_ecac}</td>
                  <td className="px-2 py-1.5">
                    <div className="flex items-center gap-2">
                      <select
                        value={v.modo}
                        disabled={!podeEditar}
                        onChange={(e) => setDp({ ...dp, [c.id]: { modo: e.target.value as Modo, codigo: v.codigo } })}
                        className="h-8 rounded-lg border border-border bg-surface px-2 text-xs"
                      >
                        <option value="PADRAO">Padrão ({c.codigo_ecac})</option>
                        <option value="CODIGO">Outro código</option>
                        <option value="NAO_EXISTE">Não existe (criar)</option>
                      </select>
                      {v.modo === "CODIGO" && (
                        <input
                          value={v.codigo}
                          disabled={!podeEditar}
                          placeholder="01.00031"
                          onChange={(e) => setDp({ ...dp, [c.id]: { modo: "CODIGO", codigo: e.target.value } })}
                          className="h-8 w-28 rounded-lg border border-border bg-surface px-2 font-mono text-xs"
                        />
                      )}
                    </div>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </Card>
    </div>
  );
}
