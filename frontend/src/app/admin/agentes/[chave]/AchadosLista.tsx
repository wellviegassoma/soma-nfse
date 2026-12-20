"use client";

import { useState, useTransition } from "react";
import { avaliarAchado, resolverAchado } from "@/lib/actions/agentes";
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
