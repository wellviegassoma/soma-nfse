import { NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { autorizarChamadaInterna } from "@/lib/internal-auth";
import { hojeBrasilia } from "@/lib/competencia";
import { comBatimento } from "@/lib/agentes/batimento";
import { montarResumos } from "@/lib/agentes/resumo-combinados";
import { enviarTexto } from "@/lib/whatsapp-assistente/meta";
import { emailConfigurado, enviarEmail } from "@/lib/email";

export const maxDuration = 60;

/**
 * Dias úteis às 8h (Brasília): resumo matinal do Alfred com os combinados
 * (docs/relacionamento.md). WhatsApp primeiro; se a Meta recusar (fora da
 * janela de 24 h sem modelo aprovado), vai por e-mail. Quem não tem nada
 * vencendo não recebe — menos o dono, que sempre recebe.
 * `?previa=1` só monta e devolve, sem enviar.
 */
async function executar(request: Request) {
  if (!autorizarChamadaInterna(request)) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }
  const previa = new URL(request.url).searchParams.get("previa") === "1";
  const resumos = await montarResumos(createAdminClient(), hojeBrasilia());

  if (previa) {
    return NextResponse.json({ enviado: false, resumos: resumos.map((r) => ({ nome: r.nome, dono: r.dono, vazio: r.vazio, texto: r.texto })) });
  }

  const resultado: { nome: string; canal: "WHATSAPP" | "EMAIL" | "NENHUM"; erro?: string }[] = [];
  for (const r of resumos) {
    if (r.vazio && !r.dono) continue;
    try {
      await enviarTexto(r.telefone, r.texto);
      resultado.push({ nome: r.nome, canal: "WHATSAPP" });
      continue;
    } catch (err) {
      const erro = err instanceof Error ? err.message : String(err);
      if (!emailConfigurado()) {
        resultado.push({ nome: r.nome, canal: "NENHUM", erro });
        continue;
      }
      try {
        await enviarEmail({
          para: r.email,
          assunto: "Alfred — seus combinados de hoje",
          texto: `${r.texto}\n\n(Chegou por e-mail porque o WhatsApp do Alfred só pode escrever primeiro até 24 h depois da sua última mensagem para ele.)`,
          html: `${r.html}<p style="font-size:12px;color:#9ca3af">Chegou por e-mail porque o WhatsApp do Alfred só pode escrever primeiro até 24 h depois da sua última mensagem para ele.</p>`,
        });
        resultado.push({ nome: r.nome, canal: "EMAIL", erro: erro.slice(0, 200) });
      } catch (e2) {
        resultado.push({ nome: r.nome, canal: "NENHUM", erro: `${erro.slice(0, 150)} | e-mail: ${e2 instanceof Error ? e2.message : String(e2)}` });
      }
    }
  }
  return NextResponse.json({ enviado: true, resultado });
}

// Prova de vida para o Heimdall (cron_batimentos).
export const GET = comBatimento(executar);
