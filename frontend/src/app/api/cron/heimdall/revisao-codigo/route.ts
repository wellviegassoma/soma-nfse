import crypto from "node:crypto";
import { NextResponse } from "next/server";
import { z } from "zod";
import { createAdminClient } from "@/lib/supabase/admin";
import { finalizarExecucao, iniciarExecucao, registrarAchados, type Achado } from "@/lib/agentes/registro";

// Revisão noturna de código do Heimdall (docs/orquestrador.md). Fica sob
// /api/cron/ para passar pelo filtro de sessão (lib/supabase/middleware.ts),
// mas NÃO é cron da Vercel nem usa o CRON_SECRET. Quem revisa é
// uma tarefa agendada do Claude Code na nuvem, que lê o repositório no GitHub
// e manda o resultado para cá. O token HEIMDALL_REVISAO_TOKEN só serve para
// isto: ler o último commit revisado e gravar achados da categoria "codigo".
//
// GET  → { ultimoCommit } (de onde a próxima revisão começa)
// POST → registra a execução e os achados

export const maxDuration = 60;

function autorizado(request: Request): boolean {
  const esperado = process.env.HEIMDALL_REVISAO_TOKEN;
  const recebido = request.headers.get("authorization");
  if (!esperado || !recebido) return false;
  const a = Buffer.from(recebido);
  const b = Buffer.from(`Bearer ${esperado}`);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

export async function GET(request: Request) {
  if (!autorizado(request)) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  const db = createAdminClient();
  const { data } = await db
    .from("agente_execucoes")
    .select("resumo, iniciado_em")
    .eq("agente", "heimdall")
    .eq("resumo->>tipo", "revisao_codigo")
    // COM_FALHAS = algum commit pulado (diff grande demais etc.): o ponto de
    // partida avança mesmo assim, senão a noite seguinte refaz tudo.
    .in("status", ["OK", "COM_FALHAS"])
    .order("iniciado_em", { ascending: false })
    .limit(1)
    .maybeSingle();
  const ultimo = (data?.resumo as { ate_commit?: string } | null)?.ate_commit ?? null;
  return NextResponse.json({ ultimoCommit: ultimo, revisadoEm: data?.iniciado_em ?? null });
}

const achadoSchema = z.object({
  gravidade: z.enum(["BAIXA", "MEDIA", "ALTA", "CRITICA"]),
  tipo: z.enum(["bug", "seguranca", "melhoria"]),
  titulo: z.string().min(5).max(200),
  detalhe: z.string().max(3000),
  arquivo: z.string().max(300),
  linha: z.number().int().positive().optional(),
  commit: z.string().regex(/^[0-9a-f]{7,40}$/),
  sugestao: z.string().max(2000).optional(),
});

const corpoSchema = z.object({
  de_commit: z.string().regex(/^[0-9a-f]{7,40}$/).nullable(),
  ate_commit: z.string().regex(/^[0-9a-f]{7,40}$/),
  commits: z.array(z.object({ sha: z.string().max(40), titulo: z.string().max(300) })).max(500),
  revisados: z.number().int().min(0),
  pulados: z.array(z.object({ sha: z.string().max(40), motivo: z.string().max(300) })).max(500).default([]),
  achados: z.array(achadoSchema).max(50),
  resumo: z.string().max(4000),
});

function hash(texto: string): string {
  let h = 5381;
  for (let i = 0; i < texto.length; i++) h = ((h << 5) + h + texto.charCodeAt(i)) | 0;
  return (h >>> 0).toString(16);
}

export async function POST(request: Request) {
  if (!autorizado(request)) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  const p = corpoSchema.safeParse(await request.json().catch(() => null));
  if (!p.success) return NextResponse.json({ error: "corpo inválido", detalhe: p.error.issues.slice(0, 5) }, { status: 400 });
  const c = p.data;

  const db = createAdminClient();
  const execucaoId = await iniciarExecucao(db, "heimdall", "CRON");
  try {
    const achados: Achado[] = c.achados.map((a) => ({
      chave: `codigo:${a.commit.slice(0, 12)}:${a.arquivo}:${hash(a.titulo)}`,
      categoria: "codigo",
      gravidade: a.tipo === "seguranca" && a.gravidade === "BAIXA" ? "MEDIA" : a.gravidade,
      titulo: `${a.tipo === "seguranca" ? "Segurança" : a.tipo === "bug" ? "Bug" : "Melhoria"}: ${a.titulo}`,
      detalhe: [a.detalhe, a.sugestao ? `Sugestão: ${a.sugestao}` : null].filter(Boolean).join("\n\n"),
      evidencia: { arquivo: a.arquivo, linha: a.linha ?? null, commit: a.commit, tipo: a.tipo },
    }));
    // Achado de código não "some sozinho": fica aberto até alguém resolver.
    const reg = await registrarAchados(db, "heimdall", execucaoId, achados, []);
    await finalizarExecucao(db, execucaoId, {
      status: c.pulados.length ? "COM_FALHAS" : "OK",
      universo: c.commits.length,
      verificados: c.revisados,
      pulados: c.pulados.length,
      motivoPulo: c.pulados.map((x) => `${x.sha.slice(0, 7)}: ${x.motivo}`).join(" | ") || null,
      achadosNovos: reg.novos,
      resumo: {
        tipo: "revisao_codigo",
        de_commit: c.de_commit,
        ate_commit: c.ate_commit,
        commits: c.commits.slice(0, 100),
        texto: c.resumo,
      },
    });
    return NextResponse.json({ ok: true, execucaoId, novos: reg.novos, repetidos: reg.repetidos, silenciados: reg.silenciados });
  } catch (e) {
    const erro = e instanceof Error ? e.message : String(e);
    await finalizarExecucao(db, execucaoId, { status: "ERRO", erro, resumo: { tipo: "revisao_codigo" } });
    return NextResponse.json({ error: erro }, { status: 500 });
  }
}
