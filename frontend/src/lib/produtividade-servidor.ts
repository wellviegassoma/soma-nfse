import "server-only";
import crypto from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { createAdminClient } from "@/lib/supabase/admin";
import { COLUNAS_CONFIG, CONFIG_PADRAO, type ConfigProdutividade, type Exclusao, type Regra } from "@/lib/produtividade";

// Lado servidor das rotas chamadas pelo agente (ingest e captura). Usa a
// service role: o agente não tem sessão de usuário, só o token do dispositivo.

export const BUCKET_CAPTURAS = "produtividade-capturas";

// ---- instalação por código (fase 4)

// Sem 0/O, 1/I: o código é lido na tela e digitado em outra máquina.
const ALFABETO_CODIGO = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
export const CODIGO_VALIDADE_MIN = 30;

export function sha256(texto: string): string {
  return crypto.createHash("sha256").update(texto).digest("hex");
}

/** Código de instalação: 8 caracteres (40 bits), válido por 30 minutos e de uso único. */
export function novoCodigoInstalacao(): { codigo: string; hash: string; expira: string } {
  const bytes = crypto.randomBytes(8);
  let codigo = "";
  for (const b of bytes) codigo += ALFABETO_CODIGO[b % 32];
  return {
    codigo: `${codigo.slice(0, 4)}-${codigo.slice(4)}`,
    hash: sha256(codigo),
    expira: new Date(Date.now() + CODIGO_VALIDADE_MIN * 60_000).toISOString(),
  };
}

/** Aceita o código como a pessoa digitar: minúsculas, com ou sem traço e espaços. */
export function normalizarCodigo(texto: string): string | null {
  const limpo = texto.toUpperCase().replace(/[^A-Z0-9]/g, "");
  return limpo.length === 8 ? limpo : null;
}

export type DispositivoAutenticado = { id: string; user_id: string };

/**
 * Valida `Authorization: Bearer <token do dispositivo>`. O banco guarda só o
 * SHA-256. Dispositivo revogado responde como token inválido.
 */
export async function autenticarDispositivo(
  request: Request,
): Promise<{ admin: SupabaseClient; dispositivo: DispositivoAutenticado } | "nao_autorizado" | "erro"> {
  const cabecalho = request.headers.get("authorization") ?? "";
  const token = cabecalho.startsWith("Bearer ") ? cabecalho.slice(7).trim() : "";
  if (token.length < 32 || token.length > 200) return "nao_autorizado";

  const admin = createAdminClient();
  const { data, error } = await admin
    .from("produtividade_dispositivos")
    .select("id, user_id, ativo")
    .eq("token_hash", sha256(token))
    .maybeSingle();
  if (error) return "erro";
  if (!data || !data.ativo) return "nao_autorizado";
  return { admin, dispositivo: { id: data.id as string, user_id: data.user_id as string } };
}

export async function carregarConfig(admin: SupabaseClient): Promise<ConfigProdutividade> {
  const { data } = await admin.from("produtividade_configuracao").select(COLUNAS_CONFIG).maybeSingle();
  return { ...CONFIG_PADRAO, ...((data ?? {}) as Partial<ConfigProdutividade>) };
}

/** Regras que valem para a pessoa (gerais + exceções dela) e todas as exclusões. */
export async function carregarRegrasDe(admin: SupabaseClient, userId: string): Promise<{ regras: Regra[]; exclusoes: Exclusao[] }> {
  const [regras, exclusoes] = await Promise.all([
    admin.from("produtividade_regras").select("tipo, valor, classe, user_id").or(`user_id.is.null,user_id.eq.${userId}`).limit(5000),
    admin.from("produtividade_exclusoes").select("tipo, valor, ocultar").limit(5000),
  ]);
  return { regras: (regras.data ?? []) as Regra[], exclusoes: (exclusoes.data ?? []) as Exclusao[] };
}

/**
 * O que o agente recebe a cada envio. Chaves curtas porque vai em toda
 * resposta: t = tipo (d/p/t), v = valor, c = classe (p/i/n), u = exceção da
 * pessoa, o = ocultar.
 */
export async function configParaAgente(admin: SupabaseClient, userId: string) {
  const [cfg, { regras, exclusoes }] = await Promise.all([carregarConfig(admin), carregarRegrasDe(admin, userId)]);
  return {
    ocioso_segundos: cfg.ocioso_segundos,
    envio_segundos: cfg.envio_segundos,
    expediente: {
      inicio: cfg.expediente_inicio.slice(0, 5),
      fim: cfg.expediente_fim.slice(0, 5),
      dias: cfg.expediente_dias,
    },
    print: {
      ativo: cfg.print_ativo,
      primeiro_s: cfg.print_primeiro_s,
      intervalo_s: cfg.print_intervalo_s,
      max_dia: cfg.print_max_dia,
    },
    regras: regras.map((r) => ({ t: r.tipo[0], v: r.valor, c: r.classe[0], u: !!r.user_id })),
    exclusoes: exclusoes.map((e) => ({ t: e.tipo[0], v: e.valor, o: e.ocultar })),
  };
}
