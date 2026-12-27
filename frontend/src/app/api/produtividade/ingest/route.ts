import crypto from "node:crypto";
import { NextResponse } from "next/server";
import { z } from "zod";
import { createAdminClient } from "@/lib/supabase/admin";

/**
 * Recebe os blocos de uso do agente instalado em cada máquina
 * (docs/produtividade.md, agente-produtividade/).
 *
 * Autorização: `Authorization: Bearer <token do dispositivo>`. O banco guarda
 * só o SHA-256 do token; ele é gerado em /admin/produtividade/dispositivos,
 * aparece uma vez e só serve para ENVIAR dados — não lê nada.
 *
 * Idempotente por (dispositivo, início do bloco): se a resposta se perder e o
 * agente reenviar o lote, nada duplica.
 *
 * Responde com a configuração vigente, que o agente passa a usar.
 */

const LIMITE_TEXTO = 300;
const texto = z
  .string()
  .max(2000)
  .nullish()
  .transform((v) => (v ? v.slice(0, LIMITE_TEXTO) : null));

const Bloco = z.object({
  inicio: z.string().datetime({ offset: true }),
  fim: z.string().datetime({ offset: true }),
  tipo: z.enum(["ativo", "ocioso"]),
  programa: texto,
  titulo: texto,
  dominio: texto,
  url: texto,
});

const Corpo = z.object({
  agente_versao: z.string().max(40),
  nome_maquina: z.string().max(100).nullish(),
  usuario_windows: z.string().max(100).nullish(),
  blocos: z.array(Bloco).max(2000),
});

const UMA_HORA = 60 * 60 * 1000;
const TRINTA_DIAS = 30 * 24 * UMA_HORA;

function hashToken(token: string): string {
  return crypto.createHash("sha256").update(token).digest("hex");
}

export async function POST(request: Request) {
  const cabecalho = request.headers.get("authorization") ?? "";
  const token = cabecalho.startsWith("Bearer ") ? cabecalho.slice(7).trim() : "";
  if (token.length < 32 || token.length > 200) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }

  const admin = createAdminClient();
  const { data: dispositivo, error: erroDispositivo } = await admin
    .from("produtividade_dispositivos")
    .select("id, user_id, ativo")
    .eq("token_hash", hashToken(token))
    .maybeSingle();
  if (erroDispositivo) return NextResponse.json({ error: "erro ao validar o dispositivo" }, { status: 500 });
  // 401 também para revogado: o agente para de tentar e avisa no ícone.
  if (!dispositivo || !dispositivo.ativo) return NextResponse.json({ error: "unauthorized" }, { status: 401 });

  const parsed = Corpo.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: "corpo inválido", detalhes: parsed.error.issues.slice(0, 3) }, { status: 400 });
  }
  const corpo = parsed.data;

  // Bloco absurdo (relógio errado, bug do agente) é descartado, não derruba o lote.
  const agora = Date.now();
  const linhas = [];
  let descartados = 0;
  for (const b of corpo.blocos) {
    const inicio = Date.parse(b.inicio);
    const fim = Date.parse(b.fim);
    const valido =
      fim > inicio && fim - inicio <= UMA_HORA && fim <= agora + 10 * 60 * 1000 && inicio >= agora - TRINTA_DIAS;
    if (!valido) {
      descartados++;
      continue;
    }
    const ocioso = b.tipo === "ocioso";
    linhas.push({
      dispositivo_id: dispositivo.id,
      user_id: dispositivo.user_id,
      inicio: new Date(inicio).toISOString(),
      fim: new Date(fim).toISOString(),
      tipo: b.tipo,
      programa: ocioso ? null : b.programa,
      titulo: ocioso ? null : b.titulo,
      dominio: ocioso ? null : b.dominio?.toLowerCase() ?? null,
      url: ocioso ? null : b.url,
    });
  }

  if (linhas.length) {
    const { error } = await admin
      .from("produtividade_blocos")
      .upsert(linhas, { onConflict: "dispositivo_id,inicio", ignoreDuplicates: true });
    if (error) return NextResponse.json({ error: "erro ao gravar" }, { status: 500 });
  }

  await admin
    .from("produtividade_dispositivos")
    .update({
      ultima_comunicacao: new Date().toISOString(),
      agente_versao: corpo.agente_versao,
      nome_maquina: corpo.nome_maquina ?? null,
      usuario_windows: corpo.usuario_windows ?? null,
    })
    .eq("id", dispositivo.id);

  const { data: cfg } = await admin
    .from("produtividade_configuracao")
    .select("ocioso_segundos, envio_segundos")
    .maybeSingle();

  return NextResponse.json({
    ok: true,
    gravados: linhas.length,
    descartados,
    config: {
      ocioso_segundos: cfg?.ocioso_segundos ?? 180,
      envio_segundos: cfg?.envio_segundos ?? 300,
    },
  });
}
