import crypto from "node:crypto";
import { NextResponse, after } from "next/server";
import { z } from "zod";
import { createAdminClient } from "@/lib/supabase/admin";
import { dataDoTitulo, duracaoMin, ehEventoColetivo, processarReuniao } from "@/lib/relacionamento-gemini";

export const maxDuration = 300;

/**
 * Recebe uma "Anotações do Gemini" do Apps Script instalado no Google do
 * Wellington (docs/relacionamento.md → Importação). Idempotente pelo
 * driveFileId: reenvio de documento já importado não faz nada. A leitura
 * pela IA roda depois da resposta (after), para o Apps Script não esperar.
 *
 * Autorização: `Authorization: Bearer <RELACIONAMENTO_GEMINI_SECRET>` —
 * segredo próprio, para não entregar o CRON_SECRET a um script externo.
 */
function autorizado(request: Request): boolean {
  const esperado = process.env.RELACIONAMENTO_GEMINI_SECRET;
  const recebido = request.headers.get("authorization");
  if (!esperado || !recebido) return false;
  const a = Buffer.from(recebido);
  const b = Buffer.from(`Bearer ${esperado}`);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

const Corpo = z.object({
  driveFileId: z.string().min(10).max(200),
  titulo: z.string().min(1).max(500),
  criadoEm: z.string().max(60).optional().nullable(),
  link: z.string().url().max(500).optional().nullable(),
  texto: z.string().min(1).max(600_000),
});

export async function POST(request: Request) {
  if (!autorizado(request)) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  const parsed = Corpo.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: parsed.error.issues[0]?.message ?? "corpo inválido" }, { status: 400 });
  const { driveFileId, titulo, criadoEm, link, texto } = parsed.data;

  const admin = createAdminClient();
  const { data: existente } = await admin.from("reunioes").select("id, status").eq("drive_file_id", driveFileId).maybeSingle();
  if (existente && existente.status !== "ERRO") {
    return NextResponse.json({ ok: true, situacao: "ja_importada", id: existente.id });
  }

  const realizadaEm = dataDoTitulo(titulo) ?? criadoEm ?? null;

  // Aula/live para vários clientes: registra só que existiu, sem texto e sem IA.
  if (ehEventoColetivo(titulo)) {
    const { data } = await admin
      .from("reunioes")
      .upsert(
        { drive_file_id: driveFileId, titulo_original: titulo, titulo, link, realizada_em: realizadaEm, tipo: "EVENTO", status: "IGNORADA", texto: null },
        { onConflict: "drive_file_id" },
      )
      .select("id")
      .single();
    return NextResponse.json({ ok: true, situacao: "ignorada_evento", id: data?.id });
  }

  // Documento quase vazio (reunião sem conversa): ignora.
  if (texto.replace(/\s+/g, " ").length < 400) {
    const { data } = await admin
      .from("reunioes")
      .upsert(
        { drive_file_id: driveFileId, titulo_original: titulo, link, realizada_em: realizadaEm, tipo: "OUTRO", status: "IGNORADA", texto: null },
        { onConflict: "drive_file_id" },
      )
      .select("id")
      .single();
    return NextResponse.json({ ok: true, situacao: "ignorada_vazia", id: data?.id });
  }

  const { data: reuniao, error } = await admin
    .from("reunioes")
    .upsert(
      {
        drive_file_id: driveFileId,
        origem: "GEMINI",
        titulo_original: titulo,
        link,
        realizada_em: realizadaEm,
        duracao_min: duracaoMin(texto),
        texto,
        status: "PROCESSANDO",
        erro: null,
      },
      { onConflict: "drive_file_id" },
    )
    .select("id")
    .single();
  if (error || !reuniao) return NextResponse.json({ error: "falha ao gravar" }, { status: 500 });

  after(() => processarReuniao(admin, reuniao.id));
  return NextResponse.json({ ok: true, situacao: "recebida", id: reuniao.id });
}
