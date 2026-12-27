import crypto from "node:crypto";
import { NextResponse } from "next/server";
import { BUCKET_CAPTURAS, autenticarDispositivo, carregarConfig, carregarRegrasDe } from "@/lib/produtividade-servidor";
import { classificar, diaBrasilia, exclusaoQueBate, instante, noExpediente } from "@/lib/produtividade";

/**
 * Recebe um print do agente (docs/produtividade.md, seção 4). Corpo: o JPEG
 * cru. Metadados nos cabeçalhos x-momento (ISO), x-programa, x-dominio e
 * x-titulo (os três últimos em encodeURIComponent).
 *
 * O agente já decide quando capturar; aqui as mesmas travas são conferidas de
 * novo, com as regras do servidor — um agente desatualizado ou adulterado não
 * consegue gravar print fora do expediente, de item excluído ou de uso que
 * não seja improdutivo. Print recusado responde 200 com aceito=false, para o
 * agente descartar em vez de tentar de novo.
 */

const TAMANHO_MAX = 2 * 1024 * 1024;
const SETE_DIAS = 7 * 24 * 3_600_000;

function cabecalho(request: Request, nome: string): string | null {
  const v = request.headers.get(nome);
  if (!v) return null;
  try {
    return decodeURIComponent(v).slice(0, 300) || null;
  } catch {
    return null;
  }
}

function recusar(motivo: string) {
  return NextResponse.json({ ok: true, aceito: false, motivo });
}

export async function POST(request: Request) {
  const auth = await autenticarDispositivo(request);
  if (auth === "erro") return NextResponse.json({ error: "erro ao validar o dispositivo" }, { status: 500 });
  if (auth === "nao_autorizado") return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  const { admin, dispositivo } = auth;

  const momento = Date.parse(request.headers.get("x-momento") ?? "");
  const agora = Date.now();
  if (Number.isNaN(momento) || momento > agora + 10 * 60_000 || momento < agora - SETE_DIAS) return recusar("momento inválido");

  const declarado = Number(request.headers.get("content-length") ?? "0");
  if (declarado > TAMANHO_MAX) return recusar("imagem grande demais");
  const imagem = Buffer.from(await request.arrayBuffer());
  if (imagem.length < 1000 || imagem.length > TAMANHO_MAX) return recusar("tamanho inválido");
  if (!(imagem[0] === 0xff && imagem[1] === 0xd8 && imagem[2] === 0xff)) return recusar("não é JPEG");

  const programa = cabecalho(request, "x-programa");
  const dominio = cabecalho(request, "x-dominio")?.toLowerCase() ?? null;
  const titulo = cabecalho(request, "x-titulo");

  const [cfg, { regras, exclusoes }] = await Promise.all([carregarConfig(admin), carregarRegrasDe(admin, dispositivo.user_id)]);
  if (!cfg.print_ativo) return recusar("print desligado");
  if (!noExpediente(cfg, momento)) return recusar("fora do expediente");
  if (exclusaoQueBate(exclusoes, programa, dominio, titulo)) return recusar("item na lista de exclusão");
  if (classificar(regras, dispositivo.user_id, programa, dominio) !== "improdutivo") return recusar("uso não é improdutivo");

  const dia = diaBrasilia(momento);
  const { count, error: erroContagem } = await admin
    .from("produtividade_capturas")
    .select("id", { count: "exact", head: true })
    .eq("user_id", dispositivo.user_id)
    .gte("momento", new Date(instante(dia, 0)).toISOString())
    .lt("momento", new Date(instante(dia, 24)).toISOString());
  if (erroContagem) return NextResponse.json({ error: "erro ao gravar" }, { status: 500 });
  if ((count ?? 0) >= cfg.print_max_dia) return recusar("teto diário atingido");

  const caminho = `${dispositivo.user_id}/${dia}/${crypto.randomUUID()}.jpg`;
  const { error: erroUpload } = await admin.storage.from(BUCKET_CAPTURAS).upload(caminho, imagem, { contentType: "image/jpeg" });
  if (erroUpload) return NextResponse.json({ error: "erro ao guardar a imagem" }, { status: 500 });

  const { error } = await admin.from("produtividade_capturas").insert({
    dispositivo_id: dispositivo.id,
    user_id: dispositivo.user_id,
    momento: new Date(momento).toISOString(),
    programa,
    dominio,
    titulo,
    caminho,
    tamanho: imagem.length,
  });
  if (error) {
    await admin.storage.from(BUCKET_CAPTURAS).remove([caminho]);
    return NextResponse.json({ error: "erro ao gravar" }, { status: 500 });
  }
  return NextResponse.json({ ok: true, aceito: true });
}
