"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { CheckCheck, MessageCircle, Plus, Search } from "lucide-react";
import { cn } from "@/lib/cn";
import { useAtendimentoRealtime } from "@/lib/atendimento/useRealtimeChannel";
import type { TicketResumo } from "@/lib/atendimento/types";
import { NovaConversaModal } from "./NovaConversaModal";
import { formatarDataLista, iniciais } from "./formatos";

// Ordem e rótulos iguais ao Digisac: Minhas (n) · Fila (n) · Todas.
const ABAS = [
  { valor: "minhas", rotulo: "Minhas" },
  { valor: "fila", rotulo: "Fila" },
  { valor: "todas", rotulo: "Todas" },
] as const;

// Beep sintetizado (Web Audio API) — evita depender de um arquivo de
// áudio hospedado. Navegador só libera som depois de alguma interação do
// usuário na página; falha em silêncio antes disso, sem quebrar nada.
function tocarSomNotificacao() {
  try {
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.frequency.value = 880;
    gain.gain.setValueAtTime(0.18, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.35);
    osc.start();
    osc.stop(ctx.currentTime + 0.35);
  } catch {
    // ambiente sem suporte a Web Audio — segue sem som
  }
}

// router.refresh() re-executa o Server Component (InboxShell) que busca a
// lista — mais simples que duplicar a query no cliente. O canal não filtra
// por departamento/atendente porque a aba "Todas" precisa ver qualquer
// mudança; o debounce evita uma tempestade de refresh.
export function TicketListRealtime({
  tickets,
  aba,
  selectedTicketId,
  totalFila,
  totalMinhas,
  departamentos,
}: {
  tickets: TicketResumo[];
  aba: string;
  selectedTicketId?: string;
  totalFila: number;
  totalMinhas: number;
  departamentos: { id: string; nome: string }[];
}) {
  const router = useRouter();
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [busca, setBusca] = useState("");

  const refrescarComDebounce = useCallback(() => {
    if (timerRef.current) clearTimeout(timerRef.current);
    timerRef.current = setTimeout(() => router.refresh(), 400);
  }, [router]);

  useEffect(() => {
    return () => {
      if (timerRef.current) clearTimeout(timerRef.current);
    };
  }, []);

  useAtendimentoRealtime<Record<string, unknown>>(
    "atendimento-tickets-lista",
    { event: "*", table: "atendimento_tickets" },
    (payload) => {
      if ((payload.new as { nao_lida?: boolean } | undefined)?.nao_lida) {
        tocarSomNotificacao();
      }
      refrescarComDebounce();
    },
  );

  // Busca local por nome ou número, sobre a lista já carregada.
  const visiveis = useMemo(() => {
    const termo = busca.trim().toLowerCase();
    const digitos = termo.replace(/\D/g, "");
    if (!termo) return tickets;
    return tickets.filter((t) => {
      const nome = (t.contato?.nome ?? "").toLowerCase();
      const telefone = t.contato?.telefone ?? "";
      return nome.includes(termo) || (digitos.length > 0 && telefone.includes(digitos));
    });
  }, [busca, tickets]);

  return (
    <div className="flex h-full min-h-0 flex-col border-r border-at-border bg-white">
      <div className="flex h-14 shrink-0 items-center gap-3 border-b border-at-border p-2 pl-5">
        <h5 className="flex-1 text-[14px] font-semibold leading-[17.5px] text-at-text">Conversas</h5>
        <NovaConversaModal
          departamentos={departamentos}
          gatilho={(abrir) => (
            <button
              type="button"
              onClick={abrir}
              aria-label="Nova conversa"
              title="Nova conversa"
              className="flex h-8 w-8 items-center justify-center rounded-full text-at-text hover:bg-at-page-bg"
            >
              <Plus size={16} />
            </button>
          )}
        />
      </div>

      <div className="px-3 pt-2">
        <div className="relative">
          <Search size={16} className="pointer-events-none absolute left-4 top-3 text-at-text-muted" />
          <input
            value={busca}
            onChange={(e) => setBusca(e.target.value)}
            placeholder="Pesquisar por nome ou número..."
            className="h-10 w-full rounded-[20px] border border-at-border-input bg-white pl-10 pr-4 text-[14px] text-at-text outline-none placeholder:text-at-text-muted focus:ring-2 focus:ring-at-pill-active-border/30"
          />
        </div>
      </div>

      <div className="flex gap-1 px-3 py-3.5">
        {ABAS.map((item) => {
          const total = item.valor === "fila" ? totalFila : item.valor === "minhas" ? totalMinhas : null;
          const ativa = aba === item.valor;
          return (
            <Link
              key={item.valor}
              href={`/atendimento?aba=${item.valor}`}
              className={cn(
                "flex h-8 items-center rounded-full border px-2.5 text-[14px] font-medium leading-5",
                ativa
                  ? "border-at-pill-active-border bg-at-pill-active-bg text-at-primary"
                  : "border-at-border bg-white text-at-text-strong hover:bg-at-page-bg",
              )}
            >
              {item.rotulo}
              {total !== null && ` (${total})`}
            </Link>
          );
        })}
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto">
        {visiveis.length === 0 && (
          <p className="px-4 py-6 text-center text-[14px] text-at-text-muted">
            {busca ? "Nenhuma conversa encontrada." : "Nenhuma conversa aqui."}
          </p>
        )}
        {visiveis.map((ticket, indice) => {
          const nome = ticket.contato?.nome || ticket.contato?.telefone || "Sem nome";
          const enviadaPorNos =
            ticket.ultima_mensagem_remetente_tipo === "ATENDENTE" ||
            ticket.ultima_mensagem_remetente_tipo === "BOT";
          const selecionado = selectedTicketId === ticket.id;

          return (
            <Link
              key={ticket.id}
              href={`/atendimento/${ticket.id}?aba=${aba}`}
              className={cn(
                "mx-1.5 flex gap-3.5 rounded-lg px-2.5 py-[22px] hover:bg-at-page-bg",
                selecionado && "bg-at-page-bg",
              )}
            >
              <Avatar nome={nome} url={ticket.contato?.avatar_url} />
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-2">
                  <h5 className="min-w-0 flex-1 truncate text-[14px] font-semibold leading-[17.5px] text-at-text">
                    {nome}
                  </h5>
                  {aba === "fila" && !busca && (
                    <span className="shrink-0 text-[12px] leading-[18px] text-at-text-muted">#{indice + 1}</span>
                  )}
                  <span className="shrink-0 text-[12px] leading-[18px] text-at-text-muted">
                    {formatarDataLista(ticket.ultima_mensagem_em ?? ticket.aberto_em)}
                  </span>
                </div>
                <div className="mt-1 flex items-center gap-1">
                  {enviadaPorNos && <CheckCheck size={14} className="shrink-0 text-at-text-muted" />}
                  <span
                    className={cn(
                      "min-w-0 flex-1 truncate text-[12px] leading-[18px]",
                      ticket.nao_lida ? "font-semibold text-at-text" : "text-at-text-muted",
                    )}
                  >
                    {ticket.ultima_mensagem_preview || "Sem mensagens ainda"}
                  </span>
                  {/* O banco só guarda "tem não lida" (sim/não), não a
                      quantidade — então o selo vermelho não leva número. */}
                  {ticket.nao_lida && (
                    <span
                      className="h-2.5 w-2.5 shrink-0 rounded-full bg-at-badge-count"
                      title="Mensagem não lida"
                    />
                  )}
                </div>
              </div>
            </Link>
          );
        })}
      </div>
    </div>
  );
}

// Avatar 44px com o selo do canal (20px) no canto inferior direito.
function Avatar({ nome, url }: { nome: string; url?: string | null }) {
  return (
    <span className="relative h-11 w-11 shrink-0">
      {url ? (
        // eslint-disable-next-line @next/next/no-img-element -- foto vem do WhatsApp, URL externa variável
        <img src={url} alt="" className="h-11 w-11 rounded-full object-cover" />
      ) : (
        <span className="flex h-11 w-11 items-center justify-center rounded-full bg-at-avatar-fallback text-[14px] font-semibold text-at-primary">
          {iniciais(nome)}
        </span>
      )}
      <span className="absolute left-[26px] top-[26px] flex h-5 w-5 items-center justify-center rounded-full border-2 border-white bg-at-chip-connection">
        <MessageCircle size={10} className="text-white" fill="currentColor" />
      </span>
    </span>
  );
}
