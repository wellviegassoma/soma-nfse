import "server-only";
import { generateText, Output } from "ai";
import { anthropic } from "@ai-sdk/anthropic";
import { z } from "zod";
import type { SupabaseClient } from "@supabase/supabase-js";
import { custoDaResposta } from "@/lib/whatsapp-assistente/custo";
import { finalizarExecucao, iniciarExecucao, registrarAchados, type Achado, type OrigemExecucao } from "@/lib/agentes/registro";
import { CLASSE_ROTULO, diaBrasilia, somarDias, type ResumoDia } from "@/lib/produtividade";
import { carregarConfig } from "@/lib/produtividade-servidor";
import {
  LIMITES,
  SINAL_ROTULO,
  gerarAlertas,
  indicadores,
  montarPessoas,
  oportunidades,
  pessoaVazia,
  rotuloAtividade,
  variacao,
  type Alerta,
  type Alternancia,
  type Atividade,
  type GestaoDia,
  type Oportunidade,
  type Pessoa,
} from "@/lib/produtividade-gestao";
import { COLUNAS_INVENTARIO_LISTA, avaliarMaquina, type Avaliacao, type InventarioMaquina, type SaudeResumo } from "@/lib/produtividade-maquinas";
import type { SecoesParecer } from "@/lib/produtividade-drucker";

// Drucker — gestor de produtividade (docs/produtividade.md, seção 16).
//
// REGRAS (todo dia útil, sem IA): as exceções dos últimos 7 dias viram
// achados — pessoas (as mesmas regras da tela Gestão), máquinas candidatas a
// upgrade e as maiores candidatas a automação. O que deixa de aparecer é
// resolvido sozinho. Achado alto entra no resumo das 8h do Alfred (só o dono).
//
// PARECER (segunda-feira, ou a pedido): a IA recebe só os números já
// calculados e escreve a análise da semana, guardada em
// produtividade_pareceres e mostrada nas telas da Produtividade.
//
// Ele só aponta. Não fala com funcionário, não muda configuração e os achados
// não viram tarefa de ninguém.

const AGENTE = "drucker";
const MODELO = process.env.DRUCKER_MODELO || "claude-sonnet-5-5";
const DIAS = 7;
const DIAS_SAUDE = 14;
/** Candidata a automação só vira achado acima disto (h/mês projetadas). */
const AUTOMACAO_HORAS_MES = 10;
const SITE = process.env.WHATSAPP_ASSISTENTE_SITE_URL || "https://nfse.somaintegrada.com.br";

type Maquina = { id: string; nome: string; pessoa: string; av: Avaliacao | null };

export type RetratoDrucker = {
  de: string;
  ate: string;
  pessoas: Pessoa[];
  anterior: Map<string, Pessoa>;
  alertas: Alerta[];
  atividades: Atividade[];
  ranking: Oportunidade[];
  medidoPct: number;
  maquinas: Maquina[];
};

const h1 = (segundos: number | null) => (segundos == null ? null : Math.round((segundos / 3600) * 10) / 10);
const p0 = (v: number | null) => (v == null ? null : Math.round(v));

/** Lê tudo o que as telas Gestão, Automação e Máquinas leem, para o mesmo período. */
export async function retratar(admin: SupabaseClient, ate: string): Promise<RetratoDrucker> {
  const de = somarDias(ate, -(DIAS - 1));
  const antesDe = somarDias(de, -DIAS);
  const antesAte = somarDias(de, -1);
  const [resumo, gestao, resumoAntes, gestaoAntes, atividades, alternancias, dispositivos, inventario, saude, cfg] = await Promise.all([
    admin.rpc("produtividade_resumo_dias", { p_inicio: de, p_fim: ate }),
    admin.rpc("produtividade_gestao_dias", { p_inicio: de, p_fim: ate }),
    admin.rpc("produtividade_resumo_dias", { p_inicio: antesDe, p_fim: antesAte }),
    admin.rpc("produtividade_gestao_dias", { p_inicio: antesDe, p_fim: antesAte }),
    admin.rpc("produtividade_atividades", { p_inicio: de, p_fim: ate }),
    admin.rpc("produtividade_alternancias", { p_inicio: de, p_fim: ate }),
    admin.from("produtividade_dispositivos").select("id, user_id, apelido, nome_maquina").eq("ativo", true),
    admin.from("produtividade_inventario").select(COLUNAS_INVENTARIO_LISTA),
    admin.rpc("produtividade_saude_resumo", { p_inicio: somarDias(ate, -(DIAS_SAUDE - 1)), p_fim: ate }),
    carregarConfig(admin),
  ]);
  for (const [nome, r] of Object.entries({ resumo, gestao, resumoAntes, gestaoAntes, atividades, alternancias, dispositivos, inventario, saude })) {
    if (r.error) throw new Error(`${nome}: ${r.error.message}`);
  }

  const mapa = montarPessoas((resumo.data ?? []) as ResumoDia[], (gestao.data ?? []) as GestaoDia[], cfg);
  const anterior = montarPessoas((resumoAntes.data ?? []) as ResumoDia[], (gestaoAntes.data ?? []) as GestaoDia[], cfg);
  const donos = new Set<string>();
  for (const d of dispositivos.data ?? []) {
    const id = d.user_id as string;
    donos.add(id);
    if (!mapa.has(id)) mapa.set(id, pessoaVazia(id));
  }
  const ids = [...new Set([...mapa.keys(), ...donos])];
  const nomes = new Map<string, string>();
  if (ids.length) {
    const { data: perfis } = await admin.from("profiles").select("id, full_name, email").in("id", ids);
    for (const p of perfis ?? []) nomes.set(p.id as string, (p.full_name || p.email || p.id) as string);
  }
  for (const p of mapa.values()) p.nome = nomes.get(p.userId) ?? p.userId;
  const pessoas = [...mapa.values()].sort((a, b) => a.nome.localeCompare(b.nome));

  const lista = (atividades.data ?? []) as Atividade[];
  const diasBase = new Set(((resumo.data ?? []) as ResumoDia[]).map((r) => r.dia)).size;
  const totalAtivo = lista.reduce((s, a) => s + Number(a.segundos), 0);
  const totalMedido = lista.reduce((s, a) => s + Number(a.medido_s), 0);

  const inventarios = new Map(((inventario.data ?? []) as unknown as InventarioMaquina[]).map((i) => [i.dispositivo_id, i]));
  const saudes = new Map(((saude.data ?? []) as SaudeResumo[]).map((s) => [s.dispositivo_id, s]));
  const maquinas = (dispositivos.data ?? []).map((d) => {
    const inv = inventarios.get(d.id as string);
    return {
      id: d.id as string,
      nome: ((d.apelido || d.nome_maquina || "máquina") as string).trim(),
      pessoa: nomes.get(d.user_id as string) ?? "",
      av: inv ? avaliarMaquina(inv, saudes.get(d.id as string) ?? null) : null,
    };
  });

  return {
    de,
    ate,
    pessoas,
    anterior,
    alertas: gerarAlertas(pessoas, anterior),
    atividades: lista,
    ranking: oportunidades(lista, (alternancias.data ?? []) as Alternancia[], diasBase),
    medidoPct: totalAtivo ? Math.round((totalMedido / totalAtivo) * 100) : 0,
    maquinas,
  };
}

/** As exceções como achados do registro único. A chave não leva o período: o mesmo problema na semana seguinte só soma ocorrência. */
export function achadosDoRetrato(r: RetratoDrucker): Achado[] {
  const achados: Achado[] = [];
  const periodo = { de: r.de, ate: r.ate };

  for (const a of r.alertas) {
    achados.push({
      chave: `pessoa:${a.tipo}:${a.userId}`,
      categoria: "equipe",
      gravidade: a.gravidade === "alta" ? "ALTA" : "MEDIA",
      titulo: `${a.nome}: ${a.texto}`,
      detalhe: "Últimos 7 dias. É um convite para conversar, não uma conclusão: o painel mede uso do computador, não entrega.",
      evidencia: { tipo: a.tipo, user_id: a.userId, ...periodo },
    });
  }

  for (const m of r.maquinas) {
    if (!m.av?.candidata) continue;
    achados.push({
      chave: `maquina:${m.id}`,
      categoria: "maquinas",
      gravidade: m.av.nota < 40 ? "ALTA" : "MEDIA",
      titulo: `Máquina ${m.nome}${m.pessoa ? ` (${m.pessoa})` : ""}: nota ${m.av.nota}, candidata a upgrade`,
      detalhe: `${m.av.achados.map((x) => x.texto).join("; ")}. Sugestão: ${m.av.upgrades.join("; ")}.`,
      evidencia: { dispositivo_id: m.id, nota: m.av.nota, upgrades: m.av.upgrades },
    });
  }

  for (const o of r.ranking.filter((x) => x.sinais.length > 0 && x.horasMes >= AUTOMACAO_HORAS_MES).slice(0, 3)) {
    achados.push({
      chave: `automacao:${o.rotulo}`,
      categoria: "automacao",
      gravidade: "MEDIA",
      titulo: `${o.rotulo}: cerca de ${Math.round(o.horasMes)} h por mês com sinais de trabalho manual`,
      detalhe: `${o.sinais.map((s) => SINAL_ROTULO[s]).join(", ")}${o.parceiro ? ` (vai e volta com ${o.parceiro})` : ""}. ${o.pessoas} pessoa(s). Veja em Produtividade → Automação.`,
      evidencia: { rotulo: o.rotulo, horas_mes: Math.round(o.horasMes), sinais: o.sinais, ...periodo },
    });
  }
  return achados;
}

// ---------------------------------------------------------------- parecer (IA)

const RespostaIA = z.object({
  manchete: z.string().describe("Uma frase, até 200 caracteres, com o mais importante da semana. Vai para o WhatsApp do sócio."),
  equipe: z.string().describe("Como a equipe foi no período, contra o período anterior. 1 a 2 parágrafos."),
  pessoas: z.string().describe("Quem pede uma conversa, quem está sobrecarregado, quem está ocioso ou com folga. Uma linha por pessoa, começando pelo nome."),
  automacao: z.string().describe("As candidatas a automação mais fortes, com as horas por mês e o caminho sugerido."),
  maquinas: z.string().describe("Estado dos equipamentos e o que trocar primeiro."),
  proximos_passos: z.array(z.string()).max(5).describe("Até 5 decisões concretas para o sócio tomar nesta semana, da mais importante para a menos."),
});

const INSTRUCOES = `Você é o Drucker, gestor de produtividade da SOMA, um escritório de contabilidade. Você escreve para os sócios o parecer do período, como um gestor experiente de equipes de alto desempenho escreveria: direto, justo e útil para decidir.

Você recebe em JSON os números já calculados pelo sistema (uso do computador de cada pessoa, alertas das regras, atividades, sinais de trabalho manual e estado das máquinas). Regras:

- Não afirme preço, custo, prazo nem facilidade de nada ("é barato", "é rápido"): você não tem esse dado.
- Use só os números recebidos. Nunca invente nem estime um número que não está no JSON. Se um dado falta, diga que falta.
- Aponte com a evidência e não rotule a pessoa. Escreva "40% abaixo da própria média em 4 de 5 dias", nunca "fulano é improdutivo" ou "preguiçoso". A conclusão e a conversa são do sócio.
- O sistema mede uso do computador, não entrega. Reunião, telefone e papel aparecem como tempo parado; diga isso quando apontar ociosidade ou jornada curta, uma vez, sem repetir a cada linha.
- O almoço é contado como tempo parado por decisão do escritório; o campo parado_pct já desconta o almoço.
- Sobrecarga importa tanto quanto ociosidade: quem trabalha fora do expediente ou sem almoço é risco de erro e de saída.
- Quando houver folga numa pessoa e sobrecarga em outra, sugira olhar a redistribuição.
- Em automação, priorize pelas horas por mês e explique o sinal (digitação pesada, copiar e colar, muitos cliques, vai e volta). Sugira o caminho: integração, processamento em lote, modelo de documento ou IA.
- Com poucos dados (menos de ${LIMITES.pessoasParaMediana} pessoas com registro, menos de ${LIMITES.diasMinimos} dias por pessoa, ou período sem dia útil), diga isso logo no começo de "equipe" e não tire conclusão sobre pessoas. Seção sem dado: uma frase dizendo que não há dado.
- Texto simples em português do Brasil, sem markdown, sem asterisco e sem título. Parágrafos curtos. Em "pessoas", uma linha por pessoa. Seja breve: o parecer inteiro cabe em uma tela.`;

function dadosParaIA(r: RetratoDrucker) {
  const comRegistro = r.pessoas.filter((p) => p.diasQualquer > 0);
  return {
    periodo: { de: r.de, ate: r.ate, dias: DIAS },
    observacao: `Expediente de segunda a sexta. Pessoas com registro no período: ${comRegistro.length}. Pessoas com agente instalado: ${r.pessoas.length}.`,
    pessoas: r.pessoas.map((p) => {
      const i = indicadores(p);
      const ant = r.anterior.get(p.userId);
      const parado = Math.max(0, p.ocioso - p.almocoMinutos * 60);
      return {
        nome: p.nome,
        dias_com_uso_no_expediente: p.dias,
        dias_com_algum_registro: p.diasQualquer,
        uso_ativo_por_dia_h: h1(i.ativoDia),
        produtivo_pct: p0(i.produtivoPct),
        improdutivo_pct: p.ativo ? p0((p.improdutivo / p.ativo) * 100) : null,
        nao_classificado_pct: p.ativo ? p0((p.naoClassificado / p.ativo) * 100) : null,
        parado_pct: p.ativo + parado > 0 ? p0((parado / (p.ativo + parado)) * 100) : null,
        concentracao_pct: p0(i.focoPct),
        trocas_de_janela_por_hora: p0(i.trocasHora),
        almoco_medio_min: p0(i.almocoMedio),
        dias_sem_pausa_de_almoco: p.almocoSemPausa,
        fora_do_expediente_por_dia_min: i.foraDia == null ? null : Math.round(i.foraDia / 60),
        variacao_do_tempo_produtivo_pct: ant ? p0(variacao(i.produtivoDia, indicadores(ant).produtivoDia)) : null,
      };
    }),
    alertas_das_regras: r.alertas.map((a) => ({ nome: a.nome, tipo: a.tipo, gravidade: a.gravidade, texto: a.texto })),
    onde_vai_o_tempo: [...r.atividades]
      .sort((a, b) => Number(b.segundos) - Number(a.segundos))
      .slice(0, 10)
      .map((a) => ({ onde: rotuloAtividade(a), classe: CLASSE_ROTULO[a.classe], horas: h1(Number(a.segundos)), pessoas: a.pessoas })),
    automacao: {
      uso_com_contagem_de_teclas_e_cliques_pct: r.medidoPct,
      candidatas: r.ranking.slice(0, 8).map((o) => ({
        onde: o.rotulo,
        horas_por_mes: Math.round(o.horasMes),
        pessoas: o.pessoas,
        sinais: o.sinais.map((s) => SINAL_ROTULO[s]),
        teclas_por_min: p0(o.teclasMin),
        cliques_por_min: p0(o.cliquesMin),
        copias_por_hora: p0(o.copiasHora),
        vai_e_volta_com: o.parceiro,
      })),
    },
    maquinas: r.maquinas.map((m) => ({
      maquina: m.nome,
      pessoa: m.pessoa,
      nota_0_a_100: m.av?.nota ?? null,
      problemas: m.av?.achados.map((x) => x.texto) ?? ["sem inventário ainda"],
      upgrades_sugeridos: m.av?.upgrades ?? [],
    })),
  };
}

export async function escreverParecer(r: RetratoDrucker): Promise<{ manchete: string; secoes: SecoesParecer; dados: unknown; custo: number }> {
  const dados = dadosParaIA(r);
  const resp = await generateText({
    model: anthropic(MODELO),
    output: Output.object({ schema: RespostaIA }),
    instructions: INSTRUCOES,
    messages: [{ role: "user", content: JSON.stringify(dados) }],
    maxOutputTokens: 4000,
  });
  const { manchete, ...secoes } = resp.output;
  return { manchete: manchete.trim().slice(0, 300), secoes, dados, custo: custoDaResposta(MODELO, resp.totalUsage).usd ?? 0 };
}

// ------------------------------------------------------------------- execução

export type ResultadoDrucker = {
  execucaoId: string;
  status: "OK" | "COM_FALHAS" | "ERRO";
  achados: number;
  novos: number;
  resolvidos: number;
  parecerId: string | null;
  /** Por que não houve parecer, quando foi pedido. */
  semParecer?: string;
  erro?: string;
};

export async function rodarDrucker(
  admin: SupabaseClient,
  origem: OrigemExecucao,
  opcoes: { pedidoPor?: string | null; parecer?: boolean; ate?: string } = {},
): Promise<ResultadoDrucker> {
  const execucaoId = await iniciarExecucao(admin, AGENTE, origem, opcoes.pedidoPor);
  // O cron olha até ontem (o dia de hoje mal começou); a pedido, até hoje.
  const hoje = diaBrasilia(Date.now());
  const ate = opcoes.ate ?? (origem === "CRON" ? somarDias(hoje, -1) : hoje);
  let novos = 0;
  let resolvidos = 0;
  let total = 0;
  try {
    const r = await retratar(admin, ate);
    const achados = achadosDoRetrato(r);
    total = achados.length;
    const reg = await registrarAchados(admin, AGENTE, execucaoId, achados, ["equipe", "maquinas", "automacao"]);
    novos = reg.novos;
    resolvidos = reg.resolvidos;

    let parecerId: string | null = null;
    let semParecer: string | undefined;
    let custo = 0;
    let erroParecer: string | undefined;
    if (opcoes.parecer) {
      if (!r.pessoas.some((p) => p.diasQualquer > 0)) {
        semParecer = "Nenhum registro de uso no período: não há o que analisar.";
      } else {
        try {
          const p = await escreverParecer(r);
          custo = p.custo;
          const { data, error } = await admin
            .from("produtividade_pareceres")
            .insert({
              periodo_inicio: r.de,
              periodo_fim: r.ate,
              origem: origem === "CRON" ? "CRON" : "MANUAL",
              manchete: p.manchete,
              secoes: p.secoes,
              dados: p.dados,
              modelo: MODELO,
              custo_usd: p.custo,
              execucao_id: execucaoId,
              pedido_por: opcoes.pedidoPor ?? null,
            })
            .select("id")
            .single();
          if (error) throw new Error(`produtividade_pareceres: ${error.message}`);
          parecerId = data.id as string;
        } catch (e) {
          erroParecer = e instanceof Error ? e.message : String(e);
        }
      }
    }

    const comRegistro = r.pessoas.filter((p) => p.diasQualquer > 0).length;
    const status = erroParecer ? "COM_FALHAS" : "OK";
    await finalizarExecucao(admin, execucaoId, {
      status,
      universo: r.pessoas.length,
      verificados: comRegistro,
      pulados: r.pessoas.length - comRegistro,
      motivoPulo: r.pessoas.length > comRegistro ? `${r.pessoas.length - comRegistro} pessoa(s) com agente e sem registro no período.` : null,
      achadosNovos: reg.novos,
      achadosResolvidos: reg.resolvidos,
      custoUsd: custo,
      resumo: { periodo: { de: r.de, ate: r.ate }, achados: total, repetidos: reg.repetidos, silenciados: reg.silenciados, maquinas: r.maquinas.length, parecer: parecerId, semParecer },
      erro: erroParecer ?? null,
    });
    return { execucaoId, status, achados: total, novos, resolvidos, parecerId, semParecer, erro: erroParecer };
  } catch (e) {
    const erro = e instanceof Error ? e.message : String(e);
    await finalizarExecucao(admin, execucaoId, { status: "ERRO", erro, achadosNovos: novos, achadosResolvidos: resolvidos });
    return { execucaoId, status: "ERRO", achados: total, novos, resolvidos, parecerId: null, erro };
  }
}

// ----------------------------------------------------------- recado ao Alfred

/**
 * O parecer novo desde o último resumo, para a mensagem das 8h do Alfred
 * (lib/agentes/avisos.ts). Só o dono recebe. Devolve "" quando não há.
 */
export async function blocoDrucker(db: SupabaseClient, desde: string): Promise<string> {
  const { data } = await db
    .from("produtividade_pareceres")
    .select("manchete, periodo_inicio, periodo_fim, secoes")
    .gt("criado_em", desde)
    .order("criado_em", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (!data) return "";
  const br = (d: string) => d.slice(5).split("-").reverse().join("/");
  const limpo = (t: string) => t.replace(/[*_~`]/g, "").replace(/\s+/g, " ").trim();
  const passos = (((data.secoes as SecoesParecer | null)?.proximos_passos ?? []) as string[]).slice(0, 3);
  return [
    `📊 *Drucker — parecer de ${br(data.periodo_inicio as string)} a ${br(data.periodo_fim as string)}:* ${limpo(data.manchete as string)}`,
    ...passos.map((p) => `• ${limpo(p).slice(0, 220)}`),
    `Análise completa: ${SITE}/admin/produtividade/drucker`,
  ].join("\n");
}
