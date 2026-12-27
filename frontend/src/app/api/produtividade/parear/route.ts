import crypto from "node:crypto";
import { NextResponse } from "next/server";
import { z } from "zod";
import { createAdminClient } from "@/lib/supabase/admin";
import { normalizarCodigo, sha256 } from "@/lib/produtividade-servidor";

// Instalação do agente (fase 4, docs/produtividade.md): troca o código de
// instalação, gerado pelo sócio em /admin/produtividade/dispositivos, pelo
// token do dispositivo. Rota pública (PUBLIC_ROUTES): quem chama é o
// instalador, que ainda não tem token. O código vale 30 minutos e uma vez só.

export const runtime = "nodejs";

const Corpo = z.object({
  codigo: z.string().max(40),
  nome_maquina: z.string().max(100).nullish(),
  usuario_windows: z.string().max(100).nullish(),
});

export async function POST(request: Request) {
  const parsed = Corpo.safeParse(await request.json().catch(() => null));
  const codigo = parsed.success ? normalizarCodigo(parsed.data.codigo) : null;
  if (!parsed.success || !codigo) return NextResponse.json({ error: "codigo_invalido" }, { status: 400 });

  const admin = createAdminClient();
  const token = crypto.randomBytes(32).toString("base64url");
  // Uma instrução só: confere código, validade e situação, grava o token novo
  // e queima o código. Dois instaladores com o mesmo código: só um leva.
  const { data, error } = await admin
    .from("produtividade_dispositivos")
    .update({
      token_hash: sha256(token),
      codigo_hash: null,
      codigo_expira: null,
      nome_maquina: parsed.data.nome_maquina ?? null,
      usuario_windows: parsed.data.usuario_windows ?? null,
    })
    .eq("codigo_hash", sha256(codigo))
    .eq("ativo", true)
    .gt("codigo_expira", new Date().toISOString())
    .select("apelido");
  if (error) return NextResponse.json({ error: "erro" }, { status: 500 });
  // Mesma resposta para código errado, vencido ou já usado.
  if (!data?.length) return NextResponse.json({ error: "codigo_invalido" }, { status: 404 });

  return NextResponse.json({ ok: true, token, apelido: data[0].apelido as string });
}
