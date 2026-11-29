"use client";

import { useEffect, useRef } from "react";
import { useRouter } from "next/navigation";
import { useAtendimentoRealtime } from "@/lib/atendimento/useRealtimeChannel";

// O painel Agora é um Server Component: este componente só pede pra ele
// recarregar quando um chamado muda (Realtime) e, a cada minuto, pra
// presença (online/ausente) e os tempos de espera andarem sozinhos.
// Mudanças em rajada (várias mensagens chegando) viram um refresh só.
export function AgoraAtualizador() {
  const router = useRouter();
  const pendente = useRef<ReturnType<typeof setTimeout> | null>(null);

  function agendar() {
    if (pendente.current) return;
    pendente.current = setTimeout(() => {
      pendente.current = null;
      router.refresh();
    }, 1500);
  }

  useAtendimentoRealtime("agora-tickets", { event: "*", table: "atendimento_tickets" }, agendar);

  useEffect(() => {
    const intervalo = setInterval(() => router.refresh(), 60_000);
    return () => {
      clearInterval(intervalo);
      if (pendente.current) clearTimeout(pendente.current);
    };
  }, [router]);

  return null;
}
