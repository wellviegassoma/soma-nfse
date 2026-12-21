"use client";

import { useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { AlertTriangle, CalendarClock, Check, CheckCircle2, Clock, Hourglass, MessageSquareWarning, Quote, Sparkles, TrendingUp } from "lucide-react";
import { cn } from "@/lib/cn";
import { atualizarSinalReuniao } from "@/lib/actions/relacionamento-reunioes";
import type { EmpresaCompleta, TarefaAberta } from "@/lib/relacionamento";
import type { ReuniaoDaEmpresa, SinalReuniao } from "@/lib/relacionamento-reunioes";
import { Cabecalho } from "./Cabecalho";
import { Particularidades } from "./Particularidades";
import { Pessoas } from "./Pessoas";
import { Relacionadas } from "./Relacionadas";
import { Reunioes } from "./Reunioes";

function hojeIso() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

function classificar(t: TarefaAberta, hoje: string) {
  if (t.aguardandoCliente) return { rotulo: "Esperando o cliente", icone: Hourglass, cor: "text-warning", fundo: "bg-warning-soft" };
  if (t.prazo && t.prazo < hoje) return { rotulo: "Atrasada", icone: AlertTriangle, cor: "text-danger", fundo: "bg-danger-soft" };
  return { rotulo: "Conosco", icone: Clock, cor: "text-brand", fundo: "bg-brand-soft" };
}

const SINAL_ESTILO: Record<string, { rotulo: string; icone: typeof Clock; cor: string; fundo: string }> = {
  OPORTUNIDADE: { rotulo: "Oportunidade", icone: TrendingUp, cor: "text-success", fundo: "bg-success-soft" },
  RISCO: { rotulo: "Risco", icone: AlertTriangle, cor: "text-danger", fundo: "bg-danger-soft" },
  RECLAMACAO: { rotulo: "Reclamação", icone: MessageSquareWarning, cor: "text-danger", fundo: "bg-danger-soft" },
};

function dataBr(iso: string) {
  const [a, m, d] = iso.slice(0, 10).split("-");
  return `${d}/${m}/${a.slice(2)}`;
}

function diasDesde(iso: string) {
  return Math.max(0, Math.floor((Date.now() - new Date(iso).getTime()) / 86_400_000));
}

function SeloOrigem({ data, minuto }: { data: string | null; minuto?: string | null }) {
  if (!data) return null;
  return (
    <span className="inline-flex shrink-0 items-center gap-1 rounded-md bg-surface-muted px-1.5 py-0.5 text-[11px] font-medium text-foreground/50">
      <Quote className="h-3 w-3" aria-hidden />
      Reunião {dataBr(data).slice(0, 5)}
      {minuto ? ` · ${minuto.replace(/^00:/, "")}` : ""}
    </span>
  );
}

function ProximaReuniao({
  empresa,
  reunioes,
  sinais,
  modoReuniao,
}: {
  empresa: EmpresaCompleta;
  reunioes: ReuniaoDaEmpresa[];
  sinais: SinalReuniao[];
  modoReuniao: boolean;
}) {
  const router = useRouter();
  const [, startTransition] = useTransition();
  const [resolvidos, setResolvidos] = useState<Set<string>>(new Set());
  const hoje = hojeIso();
  const dataReuniao = new Map(reunioes.map((r) => [r.id, r.realizadaEm]));
  const ultima = reunioes.find((r) => r.status === "APROVADA" && r.realizadaEm)?.realizadaEm ?? null;

  const ordenadas = [...empresa.tarefas].sort((a, b) => {
    const peso = (t: TarefaAberta) => (t.reuniaoId ? 0 : 1) * 10 + (t.aguardandoCliente ? 0 : t.prazo && t.prazo < hoje ? 1 : 2);
    return peso(a) - peso(b) || (a.prazo ?? "9999").localeCompare(b.prazo ?? "9999");
  });
  const visiveis = ordenadas.slice(0, 8);
  const sinaisVisiveis = sinais.filter((s) => !resolvidos.has(s.id) && !modoReuniao);

  function resolver(id: string) {
    setResolvidos((x) => new Set(x).add(id));
    startTransition(async () => {
      await atualizarSinalReuniao({ sinalId: id, status: "RESOLVIDO" });
      router.refresh();
    });
  }

  // Pauta combinada no parecer mais recente que tem uma (só para quem vê a ficha).
  const comPauta = modoReuniao ? null : (reunioes.find((r) => r.parecer?.proximaPauta || r.parecer?.proximaEm) ?? null);
  const vazio = visiveis.length === 0 && sinaisVisiveis.length === 0 && !comPauta;

  return (
    <section className="rounded-xl border-2 border-brand/30 bg-surface p-5 shadow-sm">
      <div className="mb-1 flex items-center justify-between gap-2">
        <h2 className="flex items-center gap-2 text-base font-semibold text-foreground">
          <Sparkles className="h-4 w-4 text-brand" aria-hidden />
          Para a próxima reunião
        </h2>
        <span className="text-xs text-foreground/50">
          {ultima ? `última reunião há ${diasDesde(ultima)} dias` : "nenhuma reunião registrada"}
        </span>
      </div>
      <p className="mb-4 text-xs text-foreground/50">O que está pendente com o cliente, o que prometemos e o que vale puxar na conversa.</p>
      {comPauta?.parecer && (
        <Link
          href={`/admin/relacionamento/reunioes/${comPauta.id}`}
          className="mb-3 flex items-start gap-3 rounded-lg border border-brand/25 bg-brand-soft/40 p-3 hover:bg-brand-soft/70"
        >
          <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-brand-soft">
            <CalendarClock className="h-4 w-4 text-brand" aria-hidden />
          </span>
          <div className="min-w-0 flex-1">
            <p className="text-[11px] font-medium uppercase tracking-wide text-brand">
              Pauta combinada{comPauta.parecer.proximaEm ? ` · conversar até ${dataBr(comPauta.parecer.proximaEm)}` : ""}
            </p>
            <p className="whitespace-pre-line text-sm text-foreground">{comPauta.parecer.proximaPauta || "Próxima conversa marcada no parecer."}</p>
          </div>
          {comPauta.realizadaEm && <SeloOrigem data={comPauta.realizadaEm} />}
        </Link>
      )}
      {vazio ? (
        <div className="flex items-center gap-2 rounded-lg bg-success-soft px-3 py-3 text-sm text-success">
          <CheckCircle2 className="h-4 w-4" /> Nada pendente para esta empresa.
        </div>
      ) : (
        <ul className="flex flex-col gap-1">
          {visiveis.map((t) => {
            const e = classificar(t, hoje);
            const Icone = e.icone;
            return (
              <li key={t.id}>
                <Link href={`/admin/empresas/${t.companyId}/tarefas`} className="flex items-start gap-3 rounded-lg p-2.5 hover:bg-surface-muted/70">
                  <span className={cn("flex h-8 w-8 shrink-0 items-center justify-center rounded-lg", e.fundo)}>
                    <Icone className={cn("h-4 w-4", e.cor)} aria-hidden />
                  </span>
                  <div className="min-w-0 flex-1">
                    <p className="font-medium text-foreground">{t.titulo}</p>
                    <p className="text-sm text-foreground/60">
                      {t.empresa}
                      {t.responsavel && ` · ${t.responsavel.split(" ")[0]}`}
                      {t.prazo && ` · prazo ${dataBr(t.prazo)}`}
                    </p>
                  </div>
                  <div className="hidden shrink-0 flex-col items-end gap-1 sm:flex">
                    <span className={cn("text-[11px] font-medium", e.cor)}>{e.rotulo}</span>
                    {t.reuniaoId && <SeloOrigem data={dataReuniao.get(t.reuniaoId) ?? null} />}
                  </div>
                </Link>
              </li>
            );
          })}
          {sinaisVisiveis.map((s) => {
            const e = SINAL_ESTILO[s.tipo];
            if (!e) return null;
            const Icone = e.icone;
            return (
              <li key={s.id} className="group flex items-start gap-3 rounded-lg p-2.5 hover:bg-surface-muted/70">
                <span className={cn("flex h-8 w-8 shrink-0 items-center justify-center rounded-lg", e.fundo)}>
                  <Icone className={cn("h-4 w-4", e.cor)} aria-hidden />
                </span>
                <div className="min-w-0 flex-1">
                  <p className="font-medium text-foreground">{s.texto}</p>
                  {s.trecho && <p className="text-sm text-foreground/55">“{s.trecho}”</p>}
                </div>
                <div className="hidden shrink-0 flex-col items-end gap-1 sm:flex">
                  <span className={cn("text-[11px] font-medium", e.cor)}>{e.rotulo}</span>
                  <SeloOrigem data={s.reuniaoData} minuto={s.minuto} />
                  {!modoReuniao && (
                    <button
                      type="button"
                      onClick={() => resolver(s.id)}
                      className="inline-flex cursor-pointer items-center gap-1 text-[11px] font-medium text-foreground/40 opacity-0 hover:text-success group-hover:opacity-100"
                    >
                      <Check className="h-3 w-3" /> Resolvido
                    </button>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      )}
      {ordenadas.length > visiveis.length && (
        <p className="mt-2 text-xs text-foreground/50">+ {ordenadas.length - visiveis.length} outras tarefas abertas</p>
      )}
    </section>
  );
}

export function RelacionamentoEmpresa({
  empresa,
  equipe,
  reunioes,
  sinaisAbertos,
  mostrarLinkEmpresa = true,
}: {
  empresa: EmpresaCompleta;
  equipe: { id: string; nome: string }[];
  reunioes: ReuniaoDaEmpresa[];
  sinaisAbertos: SinalReuniao[];
  mostrarLinkEmpresa?: boolean;
}) {
  const [modoReuniao, setModoReuniao] = useState(false);

  return (
    <div className="flex flex-col gap-5">
      <Cabecalho
        empresa={empresa}
        termometro={reunioes.find((r) => r.parecer?.termometro)?.parecer?.termometro ?? null}
        equipe={equipe}
        modoReuniao={modoReuniao}
        setModoReuniao={setModoReuniao}
        mostrarLinkEmpresa={mostrarLinkEmpresa}
      />

      <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_360px]">
        <div className="flex flex-col gap-5">
          <ProximaReuniao empresa={empresa} reunioes={reunioes} sinais={sinaisAbertos} modoReuniao={modoReuniao} />
          <Reunioes
            reunioes={reunioes}
            companyId={empresa.id}
            podeRegistrar={empresa.ficha !== null}
            sugestoes={empresa.pessoas.map((p) => p.nome)}
            modoReuniao={modoReuniao}
          />
        </div>

        <div className="flex flex-col gap-5">
          <Pessoas empresa={empresa} modoReuniao={modoReuniao} />
          {empresa.ficha && !modoReuniao && <Particularidades empresa={empresa} />}
          <Relacionadas empresa={empresa} modoReuniao={modoReuniao} />
        </div>
      </div>
    </div>
  );
}
