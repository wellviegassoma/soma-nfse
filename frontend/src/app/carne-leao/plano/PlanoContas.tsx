"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Card } from "@/components/ui/Card";
import { cn } from "@/lib/cn";
import { LISTA_CLASSE, NOME_ANALISTA, codigoPagamento, type Conta, type Lista } from "@/lib/carne-leao/comum";
import { salvarContaAction } from "@/lib/actions/carne-leao";

type Form = { id: string | null; descricao: string; lista: Lista; codigoEcac: string; dica: string; ativa: boolean };

export function PlanoContas({ contas, usos, podeEditar }: { contas: Conta[]; usos: Record<string, number>; podeEditar: boolean }) {
  const router = useRouter();
  const [pendente, iniciar] = useTransition();
  const [form, setForm] = useState<Form | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const soma = contas.filter((c) => !c.oficial && c.lista === "P10" && !c.chave.startsWith("duvida")).sort((a, b) => (a.codigo_ecac ?? "").localeCompare(b.codigo_ecac ?? ""));
  const proximoCodigo = () => {
    const n = Math.max(14, ...soma.map((c) => Number(c.codigo_ecac?.slice(3) ?? 0)).filter((x) => x < 99)) + 1;
    return `01.${String(n).padStart(5, "0")}`;
  };

  const salvar = () =>
    iniciar(async () => {
      if (!form) return;
      setErro(null);
      const r = await salvarContaAction({ id: form.id, descricao: form.descricao, lista: form.lista, codigoEcac: form.codigoEcac || null, dica: form.dica || null, ativa: form.ativa });
      if ("error" in r) return setErro(r.error);
      setForm(null);
      router.refresh();
    });

  const grupos: [Lista, string][] = [
    ["P10", "Dedutíveis (P10): vão para o CSV e reduzem o imposto"],
    ["P11", "Não dedutíveis (P11): vão para o CSV, só registram"],
    ["FORA", "Fora do livro-caixa: não vão para o eCAC"],
  ];
  const campo = "mt-0.5 h-9 w-full rounded-lg border border-border bg-surface px-2 text-sm";

  return (
    <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_360px]">
      <div className="flex flex-col gap-4">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <h1 className="text-xl font-semibold">Plano de contas SOMA</h1>
            <p className="text-sm text-foreground/60">Um plano para todos os clientes. O {NOME_ANALISTA} classifica sempre nele; a &quot;dica&quot; de cada conta entra nas instruções dele.</p>
          </div>
          {podeEditar && (
            <button type="button" className="h-9 rounded-lg bg-brand px-3 text-sm font-medium text-brand-foreground" onClick={() => setForm({ id: null, descricao: "", lista: "P10", codigoEcac: proximoCodigo(), dica: "", ativa: true })}>
              + Nova conta SOMA
            </button>
          )}
        </div>
        {form && (
          <Card className="grid gap-2 p-4 sm:grid-cols-6">
            <label className="text-xs sm:col-span-3">
              Descrição (igual ao nome que vai ter no eCAC)
              <input value={form.descricao} onChange={(e) => setForm({ ...form, descricao: e.target.value })} className={campo} disabled={!!form.id && contas.find((c) => c.id === form.id)?.oficial} />
            </label>
            <label className="text-xs">
              Lista
              <select value={form.lista} onChange={(e) => setForm({ ...form, lista: e.target.value as Lista })} className={campo} disabled={!!form.id && contas.find((c) => c.id === form.id)?.oficial}>
                <option value="P10">Dedutível (P10)</option>
                <option value="P11">Não dedutível (P11)</option>
                <option value="FORA">Fora do livro</option>
              </select>
            </label>
            <label className="text-xs">
              Código no eCAC
              <input value={form.codigoEcac} disabled={form.lista === "FORA" || (!!form.id && contas.find((c) => c.id === form.id)?.oficial)} onChange={(e) => setForm({ ...form, codigoEcac: e.target.value })} className={cn(campo, "font-mono")} />
            </label>
            <label className="flex items-end gap-2 pb-2 text-xs">
              <input type="checkbox" checked={form.ativa} onChange={(e) => setForm({ ...form, ativa: e.target.checked })} /> ativa
            </label>
            <label className="text-xs sm:col-span-5">
              Dica para o {NOME_ANALISTA} (exemplos de fornecedores e do que entra aqui)
              <input value={form.dica} onChange={(e) => setForm({ ...form, dica: e.target.value })} className={campo} />
            </label>
            <div className="flex items-end gap-2">
              <button type="button" disabled={pendente} onClick={salvar} className="h-9 flex-1 rounded-lg bg-brand px-3 text-sm font-medium text-brand-foreground disabled:opacity-40">
                Salvar
              </button>
              <button type="button" onClick={() => setForm(null)} className="h-9 rounded-lg border border-border px-3 text-sm">
                ✕
              </button>
            </div>
            {!form.id && form.lista === "P10" && (
              <div className="text-xs text-amber-800 sm:col-span-6">
                Conta nova = criar no Carnê-Leão Web de cada cliente, depois das que já existem. Se o eCAC der outro número para algum cliente, ajuste no de-para dele.
              </div>
            )}
            {erro && <div className="text-sm text-danger sm:col-span-6">{erro}</div>}
          </Card>
        )}
        {grupos.map(([g, titulo]) => (
          <Card key={g} className="overflow-hidden">
            <div className="px-4 py-2.5 text-sm font-semibold">{titulo}</div>
            <table className="w-full text-sm">
              <tbody>
                {contas
                  .filter((c) => c.lista === g)
                  .map((c) => (
                    <tr key={c.id} className={cn("border-t border-border/70", !c.ativa && "opacity-45")}>
                      <td className="w-36 px-4 py-1.5 font-mono text-xs text-foreground/60">{codigoPagamento(c) ?? "não exporta"}</td>
                      <td className="px-2 py-1.5">
                        <span className={cn("rounded-full px-2 py-0.5 text-xs font-medium", LISTA_CLASSE[c.lista])}>{c.descricao}</span>
                        {!c.oficial && <span className="ml-1.5 text-[10px] font-semibold text-brand">SOMA</span>}
                        {c.dica && <div className="mt-0.5 text-[11px] text-foreground/50">{c.dica}</div>}
                      </td>
                      <td className="w-20 px-2 py-1.5 text-right text-xs text-foreground/50">{usos[c.id] ? `${usos[c.id]} uso(s)` : ""}</td>
                      <td className="w-16 px-2 py-1.5 text-right">
                        {podeEditar && (
                          <button
                            type="button"
                            className="text-xs text-brand hover:underline"
                            onClick={() => setForm({ id: c.id, descricao: c.descricao, lista: c.lista, codigoEcac: c.codigo_ecac ?? "", dica: c.dica ?? "", ativa: c.ativa })}
                          >
                            editar
                          </button>
                        )}
                      </td>
                    </tr>
                  ))}
              </tbody>
            </table>
          </Card>
        ))}
      </div>
      <aside className="flex flex-col gap-4 lg:sticky lg:top-20">
        <Card className="p-4 text-sm">
          <div className="font-semibold">Como o código fica igual em todos os clientes</div>
          <p className="mt-1.5 text-foreground/70">
            As 14 contas oficiais já existem no Carnê-Leão Web de todo mundo. As contas SOMA são criadas <strong>uma vez</strong> no eCAC de cada cliente, <strong>sempre nesta ordem</strong>, e o eCAC
            numera na sequência: ficam com o mesmo código em todos.
          </p>
          <p className="mt-1.5 text-foreground/70">Se algum cliente já tinha contas próprias, ajuste no de-para dele (Clientes › cliente).</p>
        </Card>
        <Card className="p-4 text-sm">
          <div className="font-semibold">Criar no eCAC de cliente novo, nesta ordem</div>
          <div className="mt-0.5 text-xs text-foreground/55">Carnê-Leão Web › Escrituração › Plano de contas › Despesas dedutíveis › Incluir</div>
          <ol className="mt-2 flex flex-col gap-0.5">
            {soma.map((c) => (
              <li key={c.id} className="flex gap-2 text-xs">
                <span className="w-16 font-mono text-foreground/50">{c.codigo_ecac}</span>
                <span>{c.descricao}</span>
              </li>
            ))}
          </ol>
          <div className="mt-2 text-[11px] text-amber-800">Confirmar a numeração no primeiro cliente: crie as contas e importe um CSV pequeno.</div>
        </Card>
      </aside>
    </div>
  );
}
