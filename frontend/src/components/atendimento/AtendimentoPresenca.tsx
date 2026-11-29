"use client";

import { useEffect } from "react";
import { createClient } from "@/lib/supabase/client";

const INTERVALO_MS = 60_000;

// Sinal de presença pro painel Agora (migration fase_cr): enquanto alguma
// tela do /atendimento estiver aberta e visível, grava o último sinal a cada
// minuto. Aba escondida não manda nada — depois de 5 minutos a pessoa aparece
// como ausente, igual ao Digisac. Falha aqui nunca atrapalha o atendimento.
export function AtendimentoPresenca({ userId }: { userId: string }) {
  useEffect(() => {
    const supabase = createClient();
    let ativo = true;

    async function sinalizar() {
      if (!ativo || document.visibilityState !== "visible") return;
      await supabase
        .from("atendimento_presenca")
        .upsert({ user_id: userId, ultimo_sinal: new Date().toISOString() }, { onConflict: "user_id" });
    }

    void sinalizar();
    const intervalo = setInterval(() => void sinalizar(), INTERVALO_MS);
    const aoMudarVisibilidade = () => void sinalizar();
    document.addEventListener("visibilitychange", aoMudarVisibilidade);

    return () => {
      ativo = false;
      clearInterval(intervalo);
      document.removeEventListener("visibilitychange", aoMudarVisibilidade);
    };
  }, [userId]);

  return null;
}
