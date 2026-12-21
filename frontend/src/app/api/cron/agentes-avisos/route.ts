import { NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { autorizarChamadaInterna } from "@/lib/internal-auth";
import { comBatimento } from "@/lib/agentes/batimento";
import { enviarAviso, textoUrgente, urgentesPendentes } from "@/lib/agentes/avisos";
import { destinatarios, paraHtml } from "@/lib/agentes/resumo-combinados";

export const maxDuration = 60;

/**
 * De hora em hora, das 8h50 às 20h50 (Brasília): avisa o dono do que não pode
 * esperar o resumo das 8h (docs/orquestrador.md, "Avisos"). Uma vez por
 * problema. Se nada conseguir sair, tenta de novo na próxima hora.
 * `?previa=1` só monta e devolve, sem enviar.
 */
async function executar(request: Request) {
  if (!autorizarChamadaInterna(request)) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }
  const db = createAdminClient();
  const pendentes = await urgentesPendentes(db);
  if (!pendentes.length) return NextResponse.json({ urgentes: 0 });

  const aviso = textoUrgente(pendentes);
  if (new URL(request.url).searchParams.get("previa") === "1") return NextResponse.json({ enviado: false, urgentes: pendentes.length, texto: aviso.texto });

  const dono = (await destinatarios(db)).find((d) => d.dono);
  if (!dono) return NextResponse.json({ error: "Número do dono não encontrado em WHATSAPP_ASSISTENTE_AUTORIZADOS." }, { status: 500 });
  const entrega = await enviarAviso(db, dono, {
    tipo: "URGENTE",
    ...aviso,
    saudacao: dono.nome,
    html: paraHtml(aviso.texto),
    assunto: "Alfred — alerta dos agentes",
  });
  // 500 = o Heimdall aponta que o alerta não está saindo.
  return NextResponse.json({ urgentes: pendentes.length, ...entrega }, { status: entrega.canal === "NENHUM" ? 500 : 200 });
}

// Prova de vida para o Heimdall (cron_batimentos).
export const GET = comBatimento(executar);
