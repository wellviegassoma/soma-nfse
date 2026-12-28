import { NextResponse } from "next/server";
import agentePublicado from "@/lib/produtividade-agente.json";
import { z } from "zod";
import { autenticarDispositivo, configParaAgente } from "@/lib/produtividade-servidor";

/**
 * Recebe os blocos de uso do agente instalado em cada máquina
 * (docs/produtividade.md, agente-produtividade/).
 *
 * Autorização: `Authorization: Bearer <token do dispositivo>`. O banco guarda
 * só o SHA-256 do token; ele é gerado em /admin/produtividade/dispositivos,
 * aparece uma vez e só serve para ENVIAR dados — não lê nada.
 *
 * O mesmo envio pode trazer o resumo de saúde das últimas horas e, uma vez por
 * dia, o inventário da máquina.
 *
 * Idempotente por (dispositivo, início do bloco): se a resposta se perder e o
 * agente reenviar o lote, nada duplica.
 *
 * Responde com a configuração vigente, que o agente passa a usar: limites,
 * expediente, parâmetros do print, regras de categoria e lista de exclusão.
 */

const LIMITE_TEXTO = 300;
const texto = z
  .string()
  .max(2000)
  .nullish()
  .transform((v) => (v ? v.slice(0, LIMITE_TEXTO) : null));

const contagem = z
  .number()
  .int()
  .min(0)
  .nullish()
  .transform((v) => (v == null ? null : Math.min(v, 100_000)));

const Bloco = z.object({
  inicio: z.string().datetime({ offset: true }),
  fim: z.string().datetime({ offset: true }),
  tipo: z.enum(["ativo", "ocioso"]),
  programa: texto,
  titulo: texto,
  dominio: texto,
  url: texto,
  // Fase 5: quantidades contadas pelo agente 0.5.0 (nunca o conteúdo). Ausentes no agente antigo.
  teclas: contagem,
  cliques: contagem,
  copias: contagem,
});

const pct = z.number().int().min(0).max(100);

// Resumo de uma hora cheia de uso da máquina (fase 3).
const Saude = z.object({
  hora: z.string().datetime({ offset: true }),
  amostras: z.number().int().min(1).max(120),
  cpu_media: pct,
  cpu_pico: pct,
  mem_media: pct,
  mem_pico: pct,
  disco_livre_pct: pct.nullish(),
});

// O Postgres recusa texto com caractere nulo (alguns programas gravam o nome assim no registro
// do Windows): corta no primeiro nulo e tira os demais caracteres de controle.
const limpar = (v: string) => v.split("\u0000")[0].replace(/[\u0001-\u001f\u007f]/g, "").trim();
const curto = z
  .string()
  .max(400)
  .nullish()
  .transform((v) => (v ? limpar(v).slice(0, 200) || null : null));
const inteiro = z.number().int().min(0).max(2_000_000_000).nullish();
const data = z.string().datetime({ offset: true }).nullish();

// Retrato da máquina (fase 3). Listas com teto, para um agente com defeito não encher o banco.
const InventarioCorpo = z.object({
  coletado_em: z.string().datetime({ offset: true }),
  fabricante: curto,
  modelo: curto,
  numero_serie: curto,
  cpu: curto,
  cpu_nucleos: inteiro,
  cpu_threads: inteiro,
  ram_mb: inteiro,
  ram_slots: inteiro,
  memorias: z.array(z.object({ gb: z.number().min(0).max(4096), mhz: z.number().int().min(0).max(100_000) })).max(32).default([]),
  so_nome: curto,
  so_versao: curto,
  so_instalado_em: data,
  ultimo_boot: data,
  boot_ms: inteiro,
  travamentos_app_7d: inteiro,
  travamentos_sistema_7d: inteiro,
  discos: z
    .array(
      z.object({
        modelo: curto,
        tipo: z.enum(["NVMe", "SSD", "HDD", "?"]),
        gb: z.number().int().min(0).max(1_000_000),
        saude: z.enum(["ok", "alerta", "falha", "?"]),
        sistema: z.boolean(),
      }),
    )
    .max(16)
    .default([]),
  volumes: z
    .array(z.object({ letra: z.string().max(10).transform(limpar), total_gb: z.number().int().min(0).max(1_000_000), livre_gb: z.number().int().min(0).max(1_000_000) }))
    .max(26)
    .default([]),
  programas: z
    .array(z.object({ nome: z.string().max(200).transform(limpar), versao: curto, fabricante: curto }))
    .max(1000)
    .default([])
    .transform((lista) => lista.filter((p) => p.nome)),
});

const Corpo = z.object({
  agente_versao: z.string().max(40),
  nome_maquina: z.string().max(100).nullish(),
  usuario_windows: z.string().max(100).nullish(),
  blocos: z.array(Bloco).max(2000),
  saude: z.array(Saude).max(500).optional(),
  inventario: InventarioCorpo.optional(),
});

const UMA_HORA = 60 * 60 * 1000;
const TRINTA_DIAS = 30 * 24 * UMA_HORA;

export async function POST(request: Request) {
  const auth = await autenticarDispositivo(request);
  if (auth === "erro") return NextResponse.json({ error: "erro ao validar o dispositivo" }, { status: 500 });
  // 401 também para revogado: o agente para de tentar e avisa no ícone.
  if (auth === "nao_autorizado") return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  const { admin, dispositivo } = auth;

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
      teclas: ocioso ? null : b.teclas,
      cliques: ocioso ? null : b.cliques,
      copias: ocioso ? null : b.copias,
    });
  }

  if (linhas.length) {
    const { error } = await admin
      .from("produtividade_blocos")
      .upsert(linhas, { onConflict: "dispositivo_id,inicio", ignoreDuplicates: true });
    if (error) return NextResponse.json({ error: "erro ao gravar" }, { status: 500 });
  }

  // Saúde e inventário: se a migration fase_ee ainda não foi aplicada, o erro
  // devolve 500 e o agente reenvia depois — nada se perde.
  if (corpo.saude?.length) {
    const horas = corpo.saude
      .filter((h) => Date.parse(h.hora) <= agora && Date.parse(h.hora) >= agora - TRINTA_DIAS)
      .map((h) => ({ ...h, hora: new Date(h.hora).toISOString(), disco_livre_pct: h.disco_livre_pct ?? null, dispositivo_id: dispositivo.id }));
    if (horas.length) {
      const { error } = await admin.from("produtividade_saude_horaria").upsert(horas, { onConflict: "dispositivo_id,hora" });
      if (error) return NextResponse.json({ error: "erro ao gravar a saúde" }, { status: 500 });
    }
  }
  if (corpo.inventario) {
    const { error } = await admin
      .from("produtividade_inventario")
      .upsert({ ...corpo.inventario, dispositivo_id: dispositivo.id, updated_at: new Date().toISOString() }, { onConflict: "dispositivo_id" });
    if (error) return NextResponse.json({ error: "erro ao gravar o inventário" }, { status: 500 });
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

  return NextResponse.json({
    ok: true,
    gravados: linhas.length,
    descartados,
    config: await configParaAgente(admin, dispositivo.user_id),
    // Versão publicada do agente (fase 4): se for mais nova que a dele, o agente
    // baixa /agente/SomaAgente.exe, confere o SHA-256 e se troca sozinho.
    agente: { versao: agentePublicado.versao, sha256: agentePublicado.sha256 },
  });
}
