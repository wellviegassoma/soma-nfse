import "server-only";
import { generateText, Output } from "ai";
import { anthropic } from "@ai-sdk/anthropic";
import { z } from "zod";
import type { SupabaseClient } from "@supabase/supabase-js";
import { lerRetencoes } from "@/lib/reinf-core";
import { buscarCodigoServicoNacional } from "@/lib/lista-servico-nacional";
import { custoDaResposta } from "@/lib/whatsapp-assistente/custo";
import {
  finalizarExecucao,
  iniciarExecucao,
  registrarAchados,
  type Achado,
  type Gravidade,
  type OrigemExecucao,
} from "@/lib/agentes/registro";

// Sherlock — revisão de todas as notas (docs/sherlock.md).
//
// 1. LER: notas novas de notas_distribuidas (pelo created_at, de onde a
//    última rodada parou). Do XML sai o que as colunas não têm; nas de saída
//    a IA diz se a descrição combina com o código. Grava em sherlock_notas.
// 2. JULGAR: a função sherlock_julgar roda as regras no banco sobre a janela
//    (mês anterior + atual) e devolve os achados já agrupados.
// O julgamento é sempre da janela inteira, então achado que sumiu é dado
// como resolvido pelo próprio Sherlock.

const AGENTE = "sherlock";
const MODELO_IA = process.env.SHERLOCK_MODELO || "claude-haiku-5-5";
const PAGINA_LEITURA = 300;
const LOTE_IA = 40;
const MAX_IA_POR_RODADA = 800;

type Cursor = { created_at: string; id: string };

/** Primeiro dia do mês anterior (Brasília) — início da janela do julgamento. */
export function inicioJanela(agora = new Date()): string {
  const br = new Date(agora.getTime() - 3 * 3600_000);
  const d = new Date(Date.UTC(br.getUTCFullYear(), br.getUTCMonth() - 1, 1));
  return d.toISOString().slice(0, 10);
}

// ---------------------------------------------------------------------------
// Leitura do XML
// ---------------------------------------------------------------------------

function tag(xml: string, nome: string): string | null {
  const m = xml.match(new RegExp(`<${nome}>([^<]*)</${nome}>`));
  return m ? m[1].trim() : null;
}

export function fatosDoXml(xml: string) {
  const opSimp = (xml.match(/<prest>[\s\S]*?<opSimpNac>(\d)<\/opSimpNac>/) ?? [])[1];
  const tpAmb = tag(xml, "tpAmb");
  let ret = { irrf: 0, pis: 0, cofins: 0, csll: 0, cp: 0, iss: 0 };
  let alertas: string[] = [];
  try {
    const r = lerRetencoes(xml);
    ret = r.valores;
    alertas = r.alertas;
  } catch {
    // XML fora do padrão nacional: sem retenções lidas
  }
  return {
    tp_amb: tpAmb ? Number(tpAmb) : null,
    op_simp_nac: opSimp ? Number(opSimp) : null,
    c_loc_incid: tag(xml, "cLocIncid"),
    tem_ibscbs: /<IBSCBS>/.test(xml),
    ret_irrf: ret.irrf,
    ret_pis: ret.pis,
    ret_cofins: ret.cofins,
    ret_csll: ret.csll,
    ret_cp: ret.cp,
    ret_iss: ret.iss,
    alertas_retencao: alertas,
  };
}

// ---------------------------------------------------------------------------
// IA: descrição × código
// ---------------------------------------------------------------------------

const RespostaIA = z.object({
  notas: z.array(
    z.object({
      n: z.number().int(),
      veredito: z.enum(["COMBINA", "NAO_COMBINA", "DUVIDA"]),
      motivo: z.string().max(200),
    }),
  ),
});

const INSTRUCOES_IA = `Você confere notas fiscais de serviço (NFS-e) de um escritório de contabilidade especializado em profissionais e empresas da área da saúde.
Para cada nota você recebe: o código de tributação nacional (cTribNac) com a descrição oficial e a descrição que o emissor escreveu.
Responda se a descrição do serviço combina com o código:
- COMBINA: o serviço descrito é do tipo do código (descrições curtas ou genéricas mas compatíveis também combinam, ex.: "consulta" em código de medicina).
- NAO_COMBINA: o serviço descrito claramente é de outro tipo (ex.: "sessão de psicoterapia" em código de medicina; "aluguel de sala" em código de serviço de saúde; "curso" em código de consulta).
- DUVIDA: descrição vazia, sem sentido ou genérica demais para saber ("serviços prestados", "conforme contrato").
Seja conservador: só marque NAO_COMBINA quando um contador experiente concordaria sem pensar duas vezes. Motivo curto, em português.`;

type NotaParaIA = { n: number; id: string; codigo: string; descricao: string };

export async function julgarDescricoes(lote: NotaParaIA[]): Promise<{ resultados: Map<string, { veredito: string; motivo: string }>; custo: number }> {
  const linhas = lote.map((x) => {
    const c = buscarCodigoServicoNacional(x.codigo);
    const oficial = c ? `${c.descricao}${c.subitem && c.subitem !== c.descricao ? ` (${c.subitem})` : ""}` : "código desconhecido";
    return `#${x.n} | código ${x.codigo}: ${oficial.slice(0, 220)} | descrição da nota: ${x.descricao.replace(/\s+/g, " ").slice(0, 300) || "(vazia)"}`;
  });
  const r = await generateText({
    model: anthropic(MODELO_IA),
    output: Output.object({ schema: RespostaIA }),
    instructions: INSTRUCOES_IA,
    messages: [{ role: "user", content: `Notas:\n${linhas.join("\n")}\n\nResponda uma entrada por nota, usando o número #.` }],
    maxOutputTokens: 4000,
  });
  const porN = new Map(lote.map((x) => [x.n, x.id]));
  const resultados = new Map<string, { veredito: string; motivo: string }>();
  for (const v of r.output.notas) {
    const id = porN.get(v.n);
    if (id) resultados.set(id, { veredito: v.veredito, motivo: v.motivo });
  }
  return { resultados, custo: custoDaResposta(MODELO_IA, r.totalUsage).usd ?? 0 };
}

// ---------------------------------------------------------------------------
// Etapa 1: ler
// ---------------------------------------------------------------------------

async function cursorAtual(admin: SupabaseClient): Promise<Cursor | null> {
  const { data } = await admin
    .from("agente_execucoes")
    .select("resumo")
    .eq("agente", AGENTE)
    .not("resumo->cursor", "is", null)
    .order("iniciado_em", { ascending: false })
    .limit(1)
    .maybeSingle();
  return ((data?.resumo as { cursor?: Cursor } | null)?.cursor ?? null) || null;
}

type ResultadoLeitura = { lidas: number; ia: number; custo: number; cursor: Cursor | null; falhasIa: number; acabou: boolean };

async function lerNotas(admin: SupabaseClient, desde: string, limiteMs: number, inicio: number): Promise<ResultadoLeitura> {
  let cursor = await cursorAtual(admin);
  let lidas = 0;
  let acabou = false;

  while (Date.now() - inicio < limiteMs) {
    let q = admin
      .from("notas_distribuidas")
      .select("id, company_id, direcao, codigo_trib_nacional, descricao_servico, xml, created_at, cancelada")
      .gte("competencia", desde)
      .in("direcao", ["saida", "entrada"])
      .order("created_at", { ascending: true })
      .order("id", { ascending: true })
      .limit(PAGINA_LEITURA);
    if (cursor) q = q.or(`created_at.gt."${cursor.created_at}",and(created_at.eq."${cursor.created_at}",id.gt.${cursor.id})`);
    const { data, error } = await q;
    if (error) throw new Error(`notas_distribuidas: ${error.message}`);
    const notas = data ?? [];
    if (!notas.length) {
      acabou = true;
      break;
    }

    const linhas = notas.map((n) => ({
      nota_id: n.id as string,
      company_id: n.company_id as string,
      ...fatosDoXml(String(n.xml ?? "")),
      precisa_ia: n.direcao === "saida" && !n.cancelada && Boolean(n.codigo_trib_nacional),
      lido_em: new Date().toISOString(),
    }));
    const { error: errUp } = await admin.from("sherlock_notas").upsert(linhas, { onConflict: "nota_id", ignoreDuplicates: false });
    if (errUp) throw new Error(`sherlock_notas: ${errUp.message}`);
    lidas += linhas.length;

    const ultima = notas[notas.length - 1];
    cursor = { created_at: ultima.created_at as string, id: ultima.id as string };
    if (notas.length < PAGINA_LEITURA) {
      acabou = true;
      break;
    }
  }
  return { lidas, ia: 0, custo: 0, cursor, falhasIa: 0, acabou };
}

/** Fila da IA: notas lidas que precisam de avaliação e ainda não têm veredito. */
async function avaliarFilaIA(admin: SupabaseClient, limiteMs: number, inicio: number) {
  let ia = 0;
  let custo = 0;
  let falhasIa = 0;
  while (ia + falhasIa < MAX_IA_POR_RODADA && Date.now() - inicio < limiteMs) {
    const { data: fila, error } = await admin
      .from("sherlock_notas")
      .select("nota_id")
      .eq("precisa_ia", true)
      .is("ia_veredito", null)
      .order("lido_em", { ascending: true })
      .limit(LOTE_IA);
    if (error) throw new Error(`fila da IA: ${error.message}`);
    if (!fila?.length) break;
    const ids = fila.map((f) => f.nota_id as string);
    const { data: notas } = await admin.from("notas_distribuidas").select("id, codigo_trib_nacional, descricao_servico").in("id", ids);
    const lote = (notas ?? []).map((n, k) => ({
      n: k + 1,
      id: n.id as string,
      codigo: String(n.codigo_trib_nacional ?? "").replace(/\D/g, ""),
      descricao: String(n.descricao_servico ?? ""),
    }));
    try {
      const r = await julgarDescricoes(lote);
      custo += r.custo;
      ia += lote.length;
      const agora = new Date().toISOString();
      await Promise.all(
        lote.map((x) => {
          const v = r.resultados.get(x.id) ?? { veredito: "DUVIDA", motivo: "Sem resposta da IA para esta nota." };
          return admin
            .from("sherlock_notas")
            .update({ ia_veredito: v.veredito, ia_motivo: v.motivo.slice(0, 300), ia_modelo: MODELO_IA, ia_em: agora })
            .eq("nota_id", x.id);
        }),
      );
    } catch (e) {
      falhasIa += lote.length;
      console.error("[sherlock] IA:", e instanceof Error ? e.message : e);
      break; // tenta de novo na próxima rodada
    }
  }
  return { ia, custo, falhasIa };
}

// ---------------------------------------------------------------------------
// Etapa 2: julgar
// ---------------------------------------------------------------------------

type Linha = {
  regra: string;
  chave: string;
  company_id: string;
  nota_id: string | null;
  competencia: string | null;
  qtd: number;
  valor: number | null;
  exemplos: unknown;
  extra: Record<string, unknown> | null;
};

const REGRAS: Record<string, { categoria: string; gravidade: Gravidade; titulo: (l: Linha) => string; detalhe: string }> = {
  S1: { categoria: "teste", gravidade: "ALTA", titulo: (l) => `Nota de teste em produção (${String(l.extra?.motivo ?? "")})`, detalhe: "Nota com cara de teste emitida em produção. Se for mesmo teste, precisa ser cancelada." },
  S2: { categoria: "duplicidade", gravidade: "ALTA", titulo: (l) => `${l.qtd} par(es) de notas emitidas em duplicidade`, detalhe: "Só duas notas iguais (mesmo tomador, valor e descrição) na janela, com até 30 minutos entre elas — cara de emissão repetida. Se uma for indevida, cancelar." },
  S3: { categoria: "codigo", gravidade: "MEDIA", titulo: (l) => `Código de serviço ${l.extra?.codigo} fora do cadastro da empresa (${l.qtd} nota(s))`, detalhe: "A empresa emite com um código que não está nos serviços cadastrados no SOMA." },
  S4: { categoria: "codigo", gravidade: "MEDIA", titulo: (l) => `Código ${l.extra?.codigo} incomum para a atividade (CNAE ${l.extra?.cnae}) — ${l.qtd} nota(s)`, detalhe: "Na carteira, menos de 3 empresas da mesma classe de CNAE usam esse item da LC 116. Se estiver certo, marque \"Não procede\" e ele passa a valer como normal para esta empresa." },
  S5: { categoria: "aliquota", gravidade: "ALTA", titulo: (l) => (l.extra?.iss_fixo ? `Alíquota de ISS na nota de empresa com ISS fixo (${l.qtd} nota(s))` : `Alíquota de ISS ${l.extra?.aliquota_nota}% diferente da esperada (${l.extra?.esperada}%) — ${l.qtd} nota(s)`), detalhe: "A alíquota destacada na nota não bate com o cadastro do serviço/empresa." },
  S6: { categoria: "municipio", gravidade: "ALTA", titulo: (l) => `ISS com incidência fora do município da empresa (IBGE ${l.extra?.municipio_incidencia}) — ${l.qtd} nota(s)`, detalhe: "O serviço não está nas exceções do art. 3º da LC 116: o ISS deveria ser do município do estabelecimento." },
  S7a: { categoria: "retencao", gravidade: "MEDIA", titulo: (l) => `Empresa do Simples com retenção federal destacada (${l.qtd} nota(s))`, detalhe: "Simples Nacional é dispensado de IRRF/PIS/COFINS/CSLL retidos. Confira se o tomador descontou indevidamente." },
  S7b: { categoria: "retencao", gravidade: "ALTA", titulo: () => "ISS retido com tomador pessoa física", detalhe: "Pessoa física não retém ISS. A nota precisa ser corrigida." },
  S7c: { categoria: "retencao", gravidade: "MEDIA", titulo: (l) => `Retenção federal fora das alíquotas usuais (${l.qtd} nota(s))`, detalhe: "IRRF diferente de 1%/1,5% ou PIS/COFINS/CSLL diferente de 4,65%/3,65%/1% do valor." },
  S7d: { categoria: "retencao", gravidade: "BAIXA", titulo: (l) => `Total retido da nota não bate com a soma das retenções (${l.qtd} nota(s))`, detalhe: "Mesma conferência da Central Reinf, aplicada às notas de saída." },
  S8: { categoria: "ibscbs", gravidade: "BAIXA", titulo: (l) => `Nota sem grupo IBS/CBS em serviço com cClassTrib cadastrado (${l.qtd} nota(s))`, detalhe: "2026 é ano-teste da Reforma; vale acertar antes de 2027." },
  S9: { categoria: "padrao", gravidade: "MEDIA", titulo: (l) => `Notas muito acima do valor médio da empresa (${l.qtd} nota(s), média R$ ${l.extra?.media_12m})`, detalhe: "Valor acima de 10× a média dos 12 meses anteriores (e de pelo menos R$ 5 mil). Pode ser normal; confira se não houve erro de digitação." },
  S10: { categoria: "competencia", gravidade: "BAIXA", titulo: (l) => `Competência a mais de 45 dias da emissão (${l.qtd} nota(s))`, detalhe: "Competência muito diferente da data de emissão costuma ser erro de preenchimento." },
  S11: { categoria: "ia", gravidade: "MEDIA", titulo: (l) => `Descrição não combina com o código ${l.extra?.codigo} (${l.qtd} nota(s))`, detalhe: "A IA leu a descrição e ela parece de outro tipo de serviço. Veja o motivo em cada exemplo." },
  E1: { categoria: "entrada", gravidade: "ALTA", titulo: (l) => `Notas recebidas sem a retenção que a empresa devia fazer (${l.qtd} nota(s))`, detalhe: "Prestador PJ fora do Simples, serviço sujeito a IRRF/CSRF e nota sem retenção: a empresa (tomadora) deveria reter e recolher. Vira débito na DCTFWeb/Reinf." },
  E2: { categoria: "entrada", gravidade: "MEDIA", titulo: (l) => `Prestador do Simples com retenção federal na nota recebida (${l.qtd} nota(s))`, detalhe: "Retenção normalmente dispensada para optante do Simples." },
  E3: { categoria: "entrada", gravidade: "MEDIA", titulo: (l) => `${l.qtd} par(es) de notas recebidas em duplicidade`, detalhe: "Só duas notas iguais do mesmo prestador, com até 30 minutos entre elas: risco de pagar ou lançar em dobro." },
  E4: { categoria: "entrada", gravidade: "MEDIA", titulo: (l) => `ISS retido em município diferente da empresa (IBGE ${l.extra?.municipio_incidencia}) — ${l.qtd} nota(s)`, detalhe: "Serviço fora das exceções do art. 3º da LC 116: a guia de ISS retido pode estar indo para o município errado." },
};

const CATEGORIAS = [...new Set(Object.values(REGRAS).map((r) => r.categoria))];

async function julgar(admin: SupabaseClient, desde: string): Promise<Achado[]> {
  const linhas: Linha[] = [];
  for (let de = 0; ; de += 1000) {
    const { data, error } = await admin.rpc("sherlock_julgar", { p_desde: desde }).range(de, de + 999);
    if (error) throw new Error(`sherlock_julgar: ${error.message}`);
    linhas.push(...((data ?? []) as Linha[]));
    if (!data || data.length < 1000) break;
  }
  return linhas
    .filter((l) => REGRAS[l.regra])
    .map((l) => {
      const r = REGRAS[l.regra];
      return {
        chave: l.chave,
        categoria: r.categoria,
        gravidade: r.gravidade,
        titulo: r.titulo(l),
        detalhe: `${r.detalhe}${l.valor != null ? `\nValor somado: R$ ${Number(l.valor).toLocaleString("pt-BR", { minimumFractionDigits: 2 })}` : ""}${l.competencia ? ` · competência ${l.competencia}` : ""}`,
        evidencia: { regra: l.regra, notas: l.exemplos, ...(l.extra ?? {}) },
        companyId: l.company_id,
      };
    });
}

// ---------------------------------------------------------------------------
// Rodada
// ---------------------------------------------------------------------------

export type ResultadoSherlock = {
  execucaoId: string;
  status: "OK" | "COM_FALHAS" | "ERRO";
  lidas: number;
  ia: number;
  achados: number;
  novos: number;
  resolvidos: number;
  cobertura: string;
  erro?: string;
};

export async function rodarSherlock(
  admin: SupabaseClient,
  origem: OrigemExecucao,
  pedidoPor?: string | null,
  orcamentoMs = 200_000,
): Promise<ResultadoSherlock> {
  const inicio = Date.now();
  const desde = inicioJanela();
  const execucaoId = await iniciarExecucao(admin, AGENTE, origem, pedidoPor);
  let leitura: ResultadoLeitura = { lidas: 0, ia: 0, custo: 0, cursor: null, falhasIa: 0, acabou: false };
  try {
    leitura = await lerNotas(admin, desde, orcamentoMs * 0.45, inicio);
    const filaIA = await avaliarFilaIA(admin, orcamentoMs * 0.8, inicio);
    leitura = { ...leitura, ia: filaIA.ia, custo: filaIA.custo, falhasIa: filaIA.falhasIa };
    const achados = await julgar(admin, desde);
    const reg = await registrarAchados(admin, AGENTE, execucaoId, achados, CATEGORIAS);
    const { data: cob } = await admin.rpc("sherlock_cobertura", { p_desde: desde }).single();
    const universo = Number((cob as { universo?: number } | null)?.universo ?? 0);
    const lidasTotal = Number((cob as { lidas?: number } | null)?.lidas ?? 0);
    const status = leitura.falhasIa ? "COM_FALHAS" : "OK";
    await finalizarExecucao(admin, execucaoId, {
      status,
      universo,
      verificados: lidasTotal,
      pulados: Math.max(0, universo - lidasTotal),
      motivoPulo: universo > lidasTotal ? "Ainda lendo as notas da janela (continua na próxima rodada)." : leitura.falhasIa ? `IA falhou em ${leitura.falhasIa} nota(s)` : null,
      achadosNovos: reg.novos,
      achadosResolvidos: reg.resolvidos,
      custoUsd: leitura.custo,
      resumo: {
        desde,
        cursor: leitura.cursor,
        lidasNestaRodada: leitura.lidas,
        iaNestaRodada: leitura.ia,
        falhasIa: leitura.falhasIa,
        achados: achados.length,
        repetidos: reg.repetidos,
        silenciados: reg.silenciados,
      },
    });
    return {
      execucaoId,
      status,
      lidas: leitura.lidas,
      ia: leitura.ia,
      achados: achados.length,
      novos: reg.novos,
      resolvidos: reg.resolvidos,
      cobertura: `${lidasTotal}/${universo}`,
    };
  } catch (e) {
    const erro = e instanceof Error ? e.message : String(e);
    await finalizarExecucao(admin, execucaoId, {
      status: "ERRO",
      erro,
      custoUsd: leitura.custo,
      // Guarda o cursor mesmo no erro: a leitura feita não se perde.
      resumo: { desde, cursor: leitura.cursor, lidasNestaRodada: leitura.lidas },
    });
    return { execucaoId, status: "ERRO", lidas: leitura.lidas, ia: leitura.ia, achados: 0, novos: 0, resolvidos: 0, cobertura: "—", erro };
  }
}
