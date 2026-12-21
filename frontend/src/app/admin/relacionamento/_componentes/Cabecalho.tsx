"use client";

import { useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowUpRight, Eye, EyeOff, Info, Pencil } from "lucide-react";
import { cn } from "@/lib/cn";
import { salvarFichaEmpresa } from "@/lib/actions/relacionamento";
import type { EmpresaCompleta } from "@/lib/relacionamento";
import type { Termometro } from "@/lib/relacionamento-reunioes";
import { BotaoTexto, campo, Erro, iniciais } from "./ui";
import { CLASSE_INFO } from "./classe";
import { SeloTermometro } from "./Parecer";

const CLASSE_COR: Record<string, string> = {
  A: "border-success bg-success-soft text-success",
  B: "border-brand bg-brand-soft text-brand",
  C: "border-warning bg-warning-soft text-warning",
};

function ExplicacaoClasse() {
  return (
    <span className="group relative inline-flex">
      <button
        type="button"
        className="cursor-help rounded-full text-foreground/35 outline-none hover:text-brand focus-visible:text-brand"
        aria-label="O que significa a classe A, B e C"
      >
        <Info className="h-3.5 w-3.5" />
      </button>
      <span
        role="tooltip"
        className="pointer-events-none absolute -left-12 top-full z-30 mt-2 w-72 max-w-[calc(100vw-2rem)] md:left-auto md:right-0 rounded-lg border border-border bg-surface p-3 text-left text-xs leading-relaxed text-foreground/75 opacity-0 shadow-lg transition-opacity group-focus-within:opacity-100 group-hover:opacity-100"
      >
        <span className="mb-2 block font-semibold text-foreground">Classe do cliente</span>
        {(["A", "B", "C"] as const).map((c) => (
          <span key={c} className="mb-1.5 flex gap-2 last:mb-0">
            <span className={cn("flex h-5 w-5 shrink-0 items-center justify-center rounded border text-[11px] font-semibold", CLASSE_COR[c])}>{c}</span>
            <span>
              <span className="font-medium text-foreground">{CLASSE_INFO[c].nome}.</span> {CLASSE_INFO[c].texto}
            </span>
          </span>
        ))}
      </span>
    </span>
  );
}

export function Cabecalho({
  empresa,
  termometro,
  equipe,
  modoReuniao,
  setModoReuniao,
  mostrarLinkEmpresa,
}: {
  empresa: EmpresaCompleta;
  /** Do parecer mais recente (só chega para quem vê a ficha). */
  termometro: Termometro | null;
  equipe: { id: string; nome: string }[];
  modoReuniao: boolean;
  setModoReuniao: (v: boolean) => void;
  /** Na página do Relacionamento mostra o atalho para o cadastro da empresa (na aba da empresa, não). */
  mostrarLinkEmpresa: boolean;
}) {
  const router = useRouter();
  const [editandoContexto, setEditandoContexto] = useState(false);
  const [contexto, setContexto] = useState(empresa.ficha?.contexto ?? "");
  const [erro, setErro] = useState<string | null>(null);
  const [pendente, startTransition] = useTransition();
  const ficha = empresa.ficha;

  function salvar(patch: { classe?: "A" | "B" | "C" | null; contexto?: string; responsavelId?: string | null }, depois?: () => void) {
    setErro(null);
    startTransition(async () => {
      const r = await salvarFichaEmpresa({ companyId: empresa.id, ...patch });
      if (r.error) return setErro(r.error);
      depois?.();
      router.refresh();
    });
  }

  const subtitulo = [empresa.regime, empresa.municipio, empresa.razaoSocial !== empresa.nome ? empresa.razaoSocial : null]
    .filter(Boolean)
    .join(" · ");

  return (
    <header className="rounded-xl border border-border bg-surface p-5 shadow-sm">
      <div className="flex flex-wrap items-center gap-4">
        <div className="flex h-14 w-14 shrink-0 items-center justify-center rounded-2xl bg-brand text-lg font-semibold text-brand-foreground">
          {iniciais(empresa.nome)}
        </div>
        <div className="min-w-[240px] flex-1">
          <h1 className="flex flex-wrap items-center gap-2 text-xl font-semibold text-foreground">
            {empresa.nome}
            {empresa.codigo && (
              <span className="rounded-full bg-surface-muted px-2.5 py-0.5 text-xs font-medium text-foreground/60">#{empresa.codigo}</span>
            )}
            {mostrarLinkEmpresa && (
              <Link href={`/admin/empresas/${empresa.id}/dados-fiscais`} className="rounded-md p-1 text-foreground/30 hover:bg-surface-muted hover:text-foreground/70" title="Abrir o cadastro da empresa">
                <ArrowUpRight className="h-4 w-4" />
              </Link>
            )}
          </h1>
          <p className="text-sm text-foreground/60">{subtitulo || "—"}</p>
          <div className="mt-1 flex items-center gap-1.5 text-sm text-foreground/60">
            Responsável:
            {empresa.podeEditar && !modoReuniao ? (
              <select
                className="cursor-pointer rounded-md border border-transparent bg-transparent px-1 py-0.5 text-sm font-medium text-foreground hover:border-border"
                value={empresa.responsavelId ?? ""}
                disabled={pendente}
                onChange={(e) => salvar({ responsavelId: e.target.value || null })}
              >
                <option value="">ninguém</option>
                {equipe.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.nome}
                  </option>
                ))}
              </select>
            ) : (
              <span className="font-medium text-foreground">{empresa.responsavelNome ?? "ninguém"}</span>
            )}
          </div>
        </div>

        {termometro && !modoReuniao && (
          <div className="flex flex-col items-center gap-1 rounded-xl border border-border px-3 py-2" title="Do parecer da última reunião">
            <span className="text-[11px] font-medium text-foreground/50">Termômetro</span>
            <SeloTermometro valor={termometro} />
          </div>
        )}

        {ficha && !modoReuniao && (
          <div className="flex flex-col items-center gap-1 rounded-xl border border-border px-3 py-2">
            <span className="flex items-center gap-1 text-[11px] font-medium text-foreground/50">
              Classe <ExplicacaoClasse />
            </span>
            <div className="flex gap-1">
              {(["A", "B", "C"] as const).map((c) => (
                <button
                  key={c}
                  type="button"
                  disabled={pendente}
                  onClick={() => salvar({ classe: ficha.classe === c ? null : c })}
                  title={ficha.classe === c ? `Classe ${c} — ${CLASSE_INFO[c].nome}. Clique para tirar.` : `Marcar como classe ${c} — ${CLASSE_INFO[c].nome}`}
                  className={cn(
                    "h-7 w-7 cursor-pointer rounded-md border text-sm font-semibold transition-colors",
                    ficha.classe === c ? CLASSE_COR[c] : "border-transparent text-foreground/30 hover:bg-surface-muted hover:text-foreground/60",
                  )}
                >
                  {c}
                </button>
              ))}
            </div>
          </div>
        )}

        <button
          type="button"
          onClick={() => setModoReuniao(!modoReuniao)}
          className={cn(
            "inline-flex h-10 cursor-pointer items-center gap-2 rounded-lg border px-3 text-sm font-medium transition-colors",
            modoReuniao ? "border-brand bg-brand-soft text-brand" : "border-border bg-surface text-foreground hover:bg-surface-muted",
          )}
          title="Esconde o que é interno (classe, contexto, papéis e particularidades) para compartilhar a tela com o cliente"
        >
          {modoReuniao ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
          {modoReuniao ? "Em reunião" : "Modo reunião"}
        </button>
      </div>

      {ficha && !modoReuniao && (
        <div className="mt-4 border-t border-border pt-4">
          {editandoContexto ? (
            <div>
              <textarea
                className={campo("h-28 resize-y py-2 leading-relaxed")}
                value={contexto}
                autoFocus
                onChange={(e) => setContexto(e.target.value)}
                placeholder="Quem são os sócios, o que importa para eles, o momento do negócio, planos."
              />
              <div className="mt-2 flex gap-2">
                <button
                  type="button"
                  onClick={() => salvar({ contexto }, () => setEditandoContexto(false))}
                  disabled={pendente}
                  className="h-8 cursor-pointer rounded-lg bg-brand px-3 text-xs font-medium text-brand-foreground hover:bg-brand-hover disabled:opacity-60"
                >
                  Salvar
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setContexto(ficha.contexto ?? "");
                    setEditandoContexto(false);
                  }}
                  className="h-8 cursor-pointer rounded-lg border border-border px-3 text-xs font-medium text-foreground/70 hover:bg-surface-muted"
                >
                  Cancelar
                </button>
              </div>
            </div>
          ) : ficha.contexto ? (
            <button
              type="button"
              onClick={() => empresa.podeEditar && setEditandoContexto(true)}
              className="w-full cursor-text whitespace-pre-line rounded-lg text-left text-sm leading-relaxed text-foreground/75 hover:bg-surface-muted/60"
              title={empresa.podeEditar ? "Clique para editar" : undefined}
            >
              {ficha.contexto}
            </button>
          ) : (
            empresa.podeEditar && (
              <BotaoTexto onClick={() => setEditandoContexto(true)}>
                <Pencil className="h-3 w-3" /> Escrever o contexto da empresa (sócios, momento, planos)
              </BotaoTexto>
            )
          )}
        </div>
      )}
      <Erro texto={erro} />
    </header>
  );
}
