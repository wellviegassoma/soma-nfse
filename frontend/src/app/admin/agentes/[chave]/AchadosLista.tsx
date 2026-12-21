"use client";

import Link from "next/link";
import { useState, useTransition } from "react";
import { avaliarAchado, reabrirAchado, resolverAchado } from "@/lib/actions/agentes";
import { aplicarDadoReceita } from "@/lib/actions/norma";
import { cn } from "@/lib/cn";

export type AchadoTela = {
  id: string;
  categoria: string;
  gravidade: string;
  titulo: string;
  detalhe: string | null;
  evidencia: unknown;
  status: string;
  ocorrencias: number;
  primeira_vez: string;
  ultima_vez: string;
  resolvido_em: string | null;
  resolvido_por: string | null;
  feedback: string | null;
  // Pré-formatados no servidor (fuso de Brasília).
  primeiraTxt: string;
  ultimaTxt: string;
};

const GRAVIDADE: Record<string, string> = {
  CRITICA: "bg-danger text-white",
  ALTA: "bg-danger-soft text-danger",
  MEDIA: "bg-warning-soft text-warning",
  BAIXA: "bg-foreground/5 text-foreground/60",
};
const GRAVIDADE_TEXTO: Record<string, string> = { CRITICA: "Crítica", ALTA: "Alta", MEDIA: "Média", BAIXA: "Baixa" };
const FEEDBACK_TEXTO: Record<string, string> = { PROCEDE: "Procede", NAO_PROCEDE: "Não procede", JA_SABIA: "Já sabia" };

export function AchadosLista({ achados, vazio }: { achados: AchadoTela[]; vazio: string }) {
  if (!achados.length) return <p className="px-5 py-8 text-center text-sm text-foreground/50">{vazio}</p>;
  return (
    <div className="divide-y divide-border">
      {achados.map((a) => (
        <LinhaAchado key={a.id} a={a} />
      ))}
    </div>
  );
}

function LinhaAchado({ a }: { a: AchadoTela }) {
  const [pendente, iniciar] = useTransition();
  const [erro, setErro] = useState<string | null>(null);
  const aberto = a.status === "ABERTO";
  const [ok, setOk] = useState<string | null>(null);
  const ev = (a.evidencia ?? {}) as { aplicar?: { itens?: unknown[] }; empresas?: { id: string; codigo: string | null; nome: string }[] };
  const qtdAplicar = ev.aplicar?.itens?.length ?? 0;
  // Achado consolidado (Norma): lista legível das empresas em vez do JSON.
  const listaEmpresas = (ev.empresas?.length ?? 0) > 1 ? ev.empresas! : null;

  function executar(acao: () => Promise<{ error?: string }>) {
    setErro(null);
    iniciar(async () => {
      const r = await acao();
      if (r.error) setErro(r.error);
    });
  }

  return (
    <div className={cn("flex flex-col gap-2 px-5 py-4", pendente && "opacity-60")}>
      <div className="flex flex-wrap items-center gap-2">
        <span className={cn("rounded px-1.5 py-0.5 text-[11px] font-semibold uppercase tracking-wide", GRAVIDADE[a.gravidade])}>
          {GRAVIDADE_TEXTO[a.gravidade] ?? a.gravidade}
        </span>
        <span className="rounded bg-foreground/5 px-1.5 py-0.5 text-[11px] text-foreground/60">{a.categoria}</span>
        <span className="font-medium text-foreground">{a.titulo}</span>
      </div>
      {a.detalhe && <p className="whitespace-pre-wrap break-words text-sm text-foreground/70">{a.detalhe}</p>}
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-foreground/50">
        <span>Primeira vez {a.primeiraTxt}</span>
        <span>Última {a.ultimaTxt}</span>
        {a.ocorrencias > 1 && <span>{a.ocorrencias} rodadas seguidas</span>}
        {!aberto && (
          <span>
            {a.status === "SILENCIADO" ? "Silenciado" : a.resolvido_por === "AGENTE" ? "Resolvido (sumiu sozinho)" : "Resolvido por pessoa"}
          </span>
        )}
        {a.feedback && <span className="font-medium text-foreground/70">Avaliação: {FEEDBACK_TEXTO[a.feedback]}</span>}
      </div>
      {listaEmpresas && (
        <details className="text-xs">
          <summary className="cursor-pointer text-foreground/60 hover:text-foreground">Ver as {listaEmpresas.length} empresa(s)</summary>
          <ul className="mt-2 max-h-64 columns-1 overflow-auto rounded-lg bg-surface-muted p-3 text-[12px] text-foreground/80 sm:columns-2 lg:columns-3">
            {listaEmpresas.map((e) => (
              <li key={e.id} className="break-inside-avoid">
                <Link href={`/admin/empresas/${e.id}`} className="hover:text-brand hover:underline">
                  {e.codigo ? `#${e.codigo} ` : ""}
                  {e.nome}
                </Link>
              </li>
            ))}
          </ul>
        </details>
      )}
      <details className="text-xs">
        <summary className="cursor-pointer text-foreground/50 hover:text-foreground/80">Evidência</summary>
        <pre className="mt-2 max-h-64 overflow-auto rounded-lg bg-surface-muted p-3 font-mono text-[11px] text-foreground/80">
          {JSON.stringify(a.evidencia, null, 2)}
        </pre>
      </details>
      {aberto && (
        <div className="flex flex-wrap items-center gap-2 pt-1">
          <BotaoFeedback ativo={a.feedback === "PROCEDE"} disabled={pendente} onClick={() => executar(() => avaliarAchado({ id: a.id, feedback: "PROCEDE" }))}>
            Procede
          </BotaoFeedback>
          <BotaoFeedback ativo={a.feedback === "JA_SABIA"} disabled={pendente} onClick={() => executar(() => avaliarAchado({ id: a.id, feedback: "JA_SABIA" }))}>
            Já sabia
          </BotaoFeedback>
          <BotaoFeedback
            ativo={false}
            disabled={pendente}
            title="Silencia: esse problema não volta a aparecer"
            onClick={() => executar(() => avaliarAchado({ id: a.id, feedback: "NAO_PROCEDE" }))}
          >
            Não procede
          </BotaoFeedback>
          <span className="mx-1 h-4 w-px bg-border" />
          <BotaoFeedback ativo={false} disabled={pendente} onClick={() => executar(() => resolverAchado(a.id))}>
            Marcar resolvido
          </BotaoFeedback>
          {qtdAplicar > 0 && (
            <BotaoFeedback
              ativo
              disabled={pendente}
              title="Copia para o cadastro o dado que está na Receita (fica registrado quem aplicou)"
              onClick={() => {
                if (!window.confirm(`Aplicar o dado da Receita no cadastro de ${qtdAplicar} empresa(s)?`)) return;
                setOk(null);
                executar(async () => {
                  const r = await aplicarDadoReceita(a.id);
                  if (r.ok) setOk(r.ok);
                  return r;
                });
              }}
            >
              Aplicar dado da Receita{qtdAplicar > 1 ? ` (${qtdAplicar})` : ""}
            </BotaoFeedback>
          )}
          {ok && <span className="text-xs text-success">{ok}</span>}
          {erro && <span className="text-xs text-danger">{erro}</span>}
        </div>
      )}
      {!aberto && a.resolvido_por === "PESSOA" && (
        <div className="flex flex-wrap items-center gap-2 pt-1">
          <BotaoFeedback
            ativo={false}
            disabled={pendente}
            title={a.status === "SILENCIADO" ? "Desfaz o “Não procede”: volta para os achados abertos" : "Volta para os achados abertos"}
            onClick={() => executar(() => reabrirAchado(a.id))}
          >
            Reabrir
          </BotaoFeedback>
          {erro && <span className="text-xs text-danger">{erro}</span>}
        </div>
      )}
    </div>
  );
}

function BotaoFeedback({
  ativo,
  children,
  ...props
}: { ativo: boolean } & React.ButtonHTMLAttributes<HTMLButtonElement>) {
  return (
    <button
      type="button"
      className={cn(
        "cursor-pointer rounded-md border px-2.5 py-1 text-xs font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-50",
        ativo ? "border-brand bg-brand text-brand-foreground" : "border-border text-foreground/70 hover:bg-surface-muted",
      )}
      {...props}
    >
      {children}
    </button>
  );
}
