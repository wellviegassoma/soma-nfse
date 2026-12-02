"use client";

import { useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { cn } from "@/lib/cn";
import { concluirFase, definirResponsavelProcesso } from "@/lib/actions/legalizacao-processos";
import { Select } from "@/components/ui/Select";
import { StatusBadge } from "./ProcessosTable";
import { ParecerBox } from "./ParecerBox";
import { TIPO_PROCESSO_LABELS, hojeSaoPaulo, type StatusEfetivo } from "./status";

// A partir de quantos dias sem concluir etapa o card ganha o alerta "parado".
export const DIAS_PARADO_ALERTA = 15;

export type CardProcesso = {
  id: string;
  tipo_processo: string;
  nome: string;
  responsavel_id: string | null;
  prazo_final: string | null;
  data_conclusao: string | null;
  status: StatusEfetivo;
  andamento: number;
  etapaAtual: { id: string; nome: string; posicao: number } | null;
  totalEtapas: number;
  diasParado: number;
  parecer: string | null;
  parecer_em: string | null;
  parecer_por: string | null;
  // Parecer escrito antes da última etapa concluída.
  parecerDesatualizado: boolean;
};

export type Coluna = { chave: string; titulo: string; destaque?: boolean; cards: CardProcesso[] };

type Responsavel = { id: string; full_name: string };

export function ProcessosQuadro({
  colunas,
  mostrarTipo,
  podeEditar,
  responsaveis,
}: {
  colunas: Coluna[];
  mostrarTipo: boolean;
  podeEditar: boolean;
  responsaveis: Responsavel[];
}) {
  if (colunas.every((c) => c.cards.length === 0)) {
    return (
      <div className="rounded-xl border border-dashed border-border p-10 text-center text-sm text-foreground/50">
        Nenhum processo encontrado.
      </div>
    );
  }

  return (
    <div className="flex gap-3 overflow-x-auto pb-2">
      {colunas.map((coluna) => (
        <div
          key={coluna.chave}
          className={cn(
            "flex min-w-72 flex-1 shrink-0 flex-col gap-2 rounded-xl bg-surface-muted/60 p-2",
            coluna.destaque && "ring-2 ring-brand/30",
          )}
        >
          <div className="flex items-center justify-between px-1 py-1 text-xs font-semibold text-foreground/70">
            <span>{coluna.titulo}</span>
            <span className="rounded-full bg-surface px-2 py-0.5 text-foreground/50">{coluna.cards.length}</span>
          </div>
          {coluna.cards.length === 0 ? (
            <p className="px-1 pb-2 text-xs text-foreground/40">Nada aqui.</p>
          ) : (
            coluna.cards.map((card) => (
              <ProcessoCard
                key={`${card.id}:${card.responsavel_id ?? ""}:${card.etapaAtual?.id ?? ""}:${card.parecer_em ?? ""}`}
                card={card}
                mostrarTipo={mostrarTipo}
                podeEditar={podeEditar}
                responsaveis={responsaveis}
              />
            ))
          )}
        </div>
      ))}
    </div>
  );
}

function ProcessoCard({
  card,
  mostrarTipo,
  podeEditar,
  responsaveis,
}: {
  card: CardProcesso;
  mostrarTipo: boolean;
  podeEditar: boolean;
  responsaveis: Responsavel[];
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [concluindo, setConcluindo] = useState(false);
  const [passarPara, setPassarPara] = useState(card.responsavel_id ?? "");
  const nomeResponsavel = responsaveis.find((r) => r.id === card.responsavel_id)?.full_name ?? null;
  const parado = card.status !== "CONCLUIDO" && card.diasParado >= DIAS_PARADO_ALERTA;

  function trocarResponsavel(id: string) {
    setError(null);
    startTransition(async () => {
      try {
        await definirResponsavelProcesso(card.id, id || null);
      } catch (err) {
        setError(err instanceof Error ? err.message : "Não foi possível trocar o responsável.");
      }
    });
  }

  function concluirEtapa() {
    if (!card.etapaAtual) return;
    const etapaId = card.etapaAtual.id;
    setError(null);
    startTransition(async () => {
      try {
        const r = await concluirFase(etapaId, card.id, hojeSaoPaulo(), passarPara || null);
        if (r && "redirectTo" in r && r.redirectTo) router.push(r.redirectTo);
        else if (r && "error" in r) setError(r.error);
        else setConcluindo(false);
      } catch (err) {
        setError(err instanceof Error ? err.message : "Não foi possível concluir.");
      }
    });
  }

  return (
    <div className={cn("flex flex-col gap-2 rounded-lg border border-border bg-surface p-3 text-sm", pending && "opacity-60")}>
      <div className="flex items-start justify-between gap-2">
        <Link href={`/legalizacao/processos/${card.id}`} className="min-w-0 font-semibold text-foreground hover:underline">
          {card.nome}
        </Link>
        <StatusBadge status={card.status} />
      </div>

      {mostrarTipo && <div className="text-xs text-foreground/40">{TIPO_PROCESSO_LABELS[card.tipo_processo]}</div>}

      <div className="text-xs text-foreground/60">
        {card.etapaAtual ? (
          <>
            Etapa {card.etapaAtual.posicao}/{card.totalEtapas} — <span className="font-medium">{card.etapaAtual.nome}</span>
          </>
        ) : (
          "Todas as etapas concluídas"
        )}
      </div>

      <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-foreground/50">
        <span>{card.andamento}% concluído</span>
        {card.prazo_final && <span>· prazo {new Date(card.prazo_final + "T00:00:00").toLocaleDateString("pt-BR")}</span>}
        {parado && (
          <span
            className={cn(
              "rounded-full px-2 py-0.5 font-medium",
              card.diasParado >= DIAS_PARADO_ALERTA * 2 ? "bg-danger-soft text-danger" : "bg-warning-soft text-warning",
            )}
            title="Dias desde a última etapa concluída (ou desde o início, se nenhuma foi concluída)"
          >
            parado há {card.diasParado} dias
          </span>
        )}
        {parado && !card.parecer && (
          <span className="rounded-full bg-danger-soft px-2 py-0.5 font-medium text-danger">sem justificativa</span>
        )}
      </div>

      <ParecerBox
        processoId={card.id}
        parecer={card.parecer}
        parecerEm={card.parecer_em}
        autorNome={responsaveis.find((r) => r.id === card.parecer_por)?.full_name ?? null}
        desatualizado={card.parecerDesatualizado}
        podeEditar={podeEditar}
        compacto
      />

      {podeEditar ? (
        <Select
          className="h-8 text-xs"
          value={card.responsavel_id ?? ""}
          disabled={pending}
          onChange={(e) => trocarResponsavel(e.target.value)}
          aria-label="Responsável"
        >
          <option value="">Sem responsável</option>
          {responsaveis.map((r) => (
            <option key={r.id} value={r.id}>
              {r.full_name}
            </option>
          ))}
        </Select>
      ) : (
        <div className="text-xs text-foreground/60">{nomeResponsavel ?? "Sem responsável"}</div>
      )}

      {podeEditar && card.etapaAtual && card.status !== "CONCLUIDO" && (
        concluindo ? (
          <div className="flex flex-col gap-2 rounded-lg border border-border bg-surface-muted/50 p-2">
            <label className="flex flex-col gap-1 text-xs text-foreground/60">
              Concluir “{card.etapaAtual.nome}” hoje e passar para
              <Select className="h-8 text-xs" value={passarPara} disabled={pending} onChange={(e) => setPassarPara(e.target.value)}>
                <option value="">Sem responsável</option>
                {responsaveis.map((r) => (
                  <option key={r.id} value={r.id}>
                    {r.full_name}
                  </option>
                ))}
              </Select>
            </label>
            <div className="flex gap-2">
              <button
                type="button"
                disabled={pending}
                onClick={concluirEtapa}
                className="h-8 flex-1 rounded-lg bg-brand px-2.5 text-xs font-medium text-brand-foreground hover:bg-brand-hover disabled:opacity-50"
              >
                Confirmar
              </button>
              <button
                type="button"
                disabled={pending}
                onClick={() => setConcluindo(false)}
                className="h-8 rounded-lg border border-border px-2.5 text-xs font-medium text-foreground/70 hover:bg-surface-muted disabled:opacity-50"
              >
                Cancelar
              </button>
            </div>
          </div>
        ) : (
          <button
            type="button"
            disabled={pending}
            onClick={() => setConcluindo(true)}
            className="h-8 rounded-lg border border-border px-2.5 text-xs font-medium text-foreground/70 hover:bg-surface-muted disabled:opacity-50"
          >
            Concluir etapa
          </button>
        )
      )}

      {error && <p className="text-xs text-danger">{error}</p>}
    </div>
  );
}
