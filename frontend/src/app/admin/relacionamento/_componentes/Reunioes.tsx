"use client";

import { useState } from "react";
import Link from "next/link";
import { ArrowUpRight, CheckCircle2, ChevronDown, Circle, MessageCircle, Paperclip, Plus } from "lucide-react";
import { cn } from "@/lib/cn";
import type { ReuniaoDaEmpresa } from "@/lib/relacionamento-reunioes";
import { Secao } from "./ui";
import { SeloTermometro } from "./Parecer";
import { RegistrarReuniao } from "./RegistrarReuniao";

const FORMATO: Record<string, string> = { PRESENCIAL: "Presencial", MEET: "Google Meet", VIDEO: "Chamada de vídeo", TELEFONE: "Telefone" };

function origem(r: ReuniaoDaEmpresa) {
  if (r.origem === "MANUAL") return `${FORMATO[r.formato ?? ""] ?? "Registrada à mão"}${r.ataNome ? " · ata anexada" : ""}`;
  return "Google Meet · Gemini";
}

const MESES = ["jan", "fev", "mar", "abr", "mai", "jun", "jul", "ago", "set", "out", "nov", "dez"];
const ROTULO: Record<string, string> = {
  TAREFA_EQUIPE: "Tarefa da equipe",
  PENDENCIA_CLIENTE: "Pendência do cliente",
  COMPROMISSO_SOCIO: "Compromisso nosso",
  DECISAO: "Decisão",
};

function aberto(i: ReuniaoDaEmpresa["itens"][number]) {
  if (i.tipo === "DECISAO") return false;
  if (i.tarefaStatus) return i.tarefaStatus === "A_FAZER" || i.tarefaStatus === "EM_ANDAMENTO";
  return i.status === "PROPOSTO";
}

export function Reunioes({
  reunioes,
  companyId,
  podeRegistrar,
  sugestoes,
  modoReuniao,
}: {
  reunioes: ReuniaoDaEmpresa[];
  companyId: string;
  /** Sócios e o responsável do cliente (quem vê a ficha). */
  podeRegistrar: boolean;
  sugestoes: string[];
  /** Tela compartilhada com o cliente: esconde termômetro e parecer. */
  modoReuniao: boolean;
}) {
  const [aberta, setAberta] = useState<string | null>(reunioes[0]?.id ?? null);
  const [registrando, setRegistrando] = useState(false);

  return (
    <Secao
      titulo="Reuniões"
      icone={MessageCircle}
      acao={
        <div className="flex items-center gap-3">
          <span className="text-xs text-foreground/50">{reunioes.length} no histórico</span>
          {podeRegistrar && (
            <button
              type="button"
              onClick={() => setRegistrando(true)}
              className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-lg bg-brand px-3 text-xs font-medium text-brand-foreground hover:bg-brand-hover"
            >
              <Plus className="h-3.5 w-3.5" /> Registrar reunião
            </button>
          )}
        </div>
      }
    >
      {registrando && <RegistrarReuniao companyId={companyId} sugestoes={sugestoes} aoFechar={() => setRegistrando(false)} />}
      {reunioes.length === 0 ? (
        <div className="rounded-lg border border-dashed border-border p-5 text-center text-sm text-foreground/55">
          Nenhuma reunião ainda.{" "}
          {podeRegistrar
            ? "Use “Registrar reunião” para anexar a ata de uma conversa com o cliente. As do Google Meet também chegam pelo Gemini."
            : "As do Google Meet chegam pelo Gemini e aparecem aqui depois da revisão."}
        </div>
      ) : (
        <div className="flex flex-col gap-3">
          {reunioes.map((r) => {
            const d = r.realizadaEm ? new Date(r.realizadaEm) : null;
            const abertos = r.itens.filter(aberto).length;
            const estaAberta = aberta === r.id;
            return (
              <div key={r.id} className="rounded-lg border border-border">
                <button
                  type="button"
                  onClick={() => setAberta(estaAberta ? null : r.id)}
                  className="flex w-full cursor-pointer items-start gap-3 p-4 text-left hover:bg-surface-muted/60"
                >
                  <div className="flex w-12 shrink-0 flex-col items-center rounded-lg bg-surface-muted py-1.5">
                    <span className="text-base font-semibold leading-none text-foreground">{d ? String(d.getDate()).padStart(2, "0") : "—"}</span>
                    <span className="mt-0.5 text-[11px] uppercase text-foreground/50">{d ? MESES[d.getMonth()] : ""}</span>
                  </div>
                  <div className="min-w-0 flex-1">
                    <p className="font-medium text-foreground">{r.titulo}</p>
                    <p className="mt-0.5 text-xs text-foreground/55">
                      {origem(r)}
                      {r.duracaoMin ? ` · ${r.duracaoMin} min` : ""}
                      {r.participantes.length ? ` · ${r.participantes.join(", ")}` : ""}
                    </p>
                    {r.outrasEmpresas.length > 0 && (
                      <p className="mt-1 flex flex-wrap items-center gap-1 text-[11px] text-foreground/45">
                        também vale para
                        {r.outrasEmpresas.map((e) => (
                          <span key={e.id} title={e.nome} className="rounded bg-surface-muted px-1.5 py-0.5 text-foreground/60">
                            {e.codigo ? `#${e.codigo}` : e.nome}
                          </span>
                        ))}
                      </p>
                    )}
                    {!estaAberta && r.resumo && <p className="mt-2 line-clamp-1 text-sm text-foreground/70">{r.resumo}</p>}
                  </div>
                  <div className="flex shrink-0 items-center gap-2">
                    {!modoReuniao && r.parecer?.termometro && <SeloTermometro valor={r.parecer.termometro} className="hidden sm:inline-flex" />}
                    {r.status === "PROCESSANDO" ? (
                      <span className="rounded-full bg-brand-soft px-2 py-0.5 text-xs font-medium text-brand">Lendo a ata…</span>
                    ) : r.status === "ERRO" ? (
                      <span className="rounded-full bg-danger-soft px-2 py-0.5 text-xs font-medium text-danger">Falhou</span>
                    ) : r.status === "PARA_REVISAR" ? (
                      <span className="rounded-full bg-brand-soft px-2 py-0.5 text-xs font-medium text-brand">Para revisar</span>
                    ) : abertos > 0 ? (
                      <span className="rounded-full bg-warning-soft px-2 py-0.5 text-xs font-medium text-warning">
                        {abertos} aberto{abertos > 1 ? "s" : ""}
                      </span>
                    ) : (
                      <span className="rounded-full bg-success-soft px-2 py-0.5 text-xs font-medium text-success">Em dia</span>
                    )}
                    <ChevronDown className={cn("h-4 w-4 text-foreground/40 transition-transform", estaAberta && "rotate-180")} />
                  </div>
                </button>
                {estaAberta && (
                  <div className="flex flex-col gap-3 border-t border-border p-4">
                    {r.resumo && <p className="text-sm leading-relaxed text-foreground/80">{r.resumo}</p>}
                    {!modoReuniao && r.parecer?.parecer && (
                      <div className="rounded-lg border-l-2 border-brand/50 bg-surface-muted/60 px-3 py-2">
                        <p className="mb-0.5 text-[11px] font-medium uppercase tracking-wide text-foreground/45">
                          Parecer{r.parecer.autor ? ` · ${r.parecer.autor.split(" ")[0]}` : ""}
                        </p>
                        <p className="whitespace-pre-line text-sm leading-relaxed text-foreground/80">{r.parecer.parecer}</p>
                      </div>
                    )}
                    {r.itens.length > 0 && (
                      <ul className="flex flex-col gap-2">
                        {r.itens.map((i) => (
                          <li key={i.id} className="flex items-start gap-2.5 text-sm">
                            {aberto(i) ? (
                              <Circle className="mt-0.5 h-4 w-4 shrink-0 text-warning" aria-hidden />
                            ) : (
                              <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-success" aria-hidden />
                            )}
                            <div className="min-w-0">
                              <p className="text-foreground">{i.texto}</p>
                              <p className="text-xs text-foreground/50">
                                {ROTULO[i.tipo]}
                                {i.quem ? ` · ${i.quem}` : ""}
                                {i.minuto ? ` · ${i.minuto.replace(/^00:/, "")}` : ""}
                                {i.trecho ? ` · “${i.trecho}”` : ""}
                              </p>
                            </div>
                          </li>
                        ))}
                      </ul>
                    )}
                    <div className="flex flex-wrap gap-3">
                      <Link href={`/admin/relacionamento/reunioes/${r.id}`} className="text-xs font-medium text-brand hover:underline">
                        {r.status === "PARA_REVISAR" ? "Revisar reunião" : r.status === "APROVADA" ? "Ver revisão e parecer" : "Abrir reunião"}
                      </Link>
                      {r.ataNome && (
                        <a
                          href={`/api/relacionamento/reunioes/${r.id}/ata`}
                          target="_blank"
                          rel="noreferrer"
                          className="inline-flex items-center gap-1 text-xs font-medium text-foreground/55 hover:text-brand"
                        >
                          <Paperclip className="h-3 w-3" /> Ata
                        </a>
                      )}
                      {r.link && (
                        <a href={r.link} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-xs font-medium text-foreground/55 hover:text-brand">
                          Anotações do Gemini <ArrowUpRight className="h-3 w-3" />
                        </a>
                      )}
                    </div>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </Secao>
  );
}
