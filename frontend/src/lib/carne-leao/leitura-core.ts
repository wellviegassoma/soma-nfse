// Chamadas de IA do Carnê-Leão (Aslan). Sem banco — quem lê e grava é
// lib/carne-leao/processar.ts. Mesmo padrão de lib/extratos-leitura-core.ts:
// generateText + Output.object (zod), um documento por chamada, instruções
// fixas com cache de prompt.

import { generateText, Output, type ModelMessage } from "ai";
import { anthropic } from "@ai-sdk/anthropic";
import { z } from "zod";
import { LIMITE_PESSOAL, NOME_ANALISTA, TIPOS_DOCUMENTO, type Conta } from "@/lib/carne-leao/comum";

export const MODELO_LEITURA = process.env.CARNE_LEAO_MODELO || "claude-sonnet-5-5";
export const MODELO_REVISAO = process.env.CARNE_LEAO_MODELO_REVISAO || "claude-opus-5-5";

// US$ por milhão de tokens (mesma tabela de lib/pedido-nota/extrair-core.ts).
const PRECOS: Record<string, { entrada: number; saida: number; cacheLeitura: number; cacheEscrita: number }> = {
  "claude-opus-5-5": { entrada: 4, saida: 20, cacheLeitura: 0.2, cacheEscrita: 5 },
  "claude-sonnet-5-5": { entrada: 2, saida: 10, cacheLeitura: 0.1, cacheEscrita: 2.5 },
  "claude-haiku-5-5": { entrada: 0.1, saida: 0.5, cacheLeitura: 0.01, cacheEscrita: 0.125 },
};

type Uso = {
  inputTokens?: number;
  outputTokens?: number;
  inputTokenDetails?: { cacheReadTokens?: number; cacheWriteTokens?: number; noCacheTokens?: number };
};

function custo(modelo: string, u: Uso): number | null {
  const p = PRECOS[modelo];
  if (!p) return null;
  const leitura = u.inputTokenDetails?.cacheReadTokens ?? 0;
  const escrita = u.inputTokenDetails?.cacheWriteTokens ?? 0;
  const semCache = u.inputTokenDetails?.noCacheTokens ?? Math.max(0, (u.inputTokens ?? 0) - leitura - escrita);
  const c = (semCache * p.entrada + leitura * p.cacheLeitura + escrita * p.cacheEscrita + (u.outputTokens ?? 0) * p.saida) / 1e6;
  return Math.round(c * 1e5) / 1e5;
}

const CACHE = { anthropic: { cacheControl: { type: "ephemeral" as const } } };

// ------------------------------------------------------------- critério

// Critério da skill carne-leao (definido com o Wellington em 20/08/2026) +
// lições do Projeto "Carnê-Leão" (ago–set/2026).
const CRITERIO = `
CRITÉRIO DE CLASSIFICAÇÃO (definido pela SOMA — siga à risca)

Regra geral: despesa com documento em nome da PESSOA FÍSICA (CPF) do cliente, ligada à atividade profissional → DEDUTÍVEL (lista P10), EXCETO:
1. Aquisição de equipamento ou bem durável (celular, computador, máquina, mobiliário, leasing; parcela de aparelho também) → P11 (conta de aquisição).
2. Despesa claramente pessoal ou fora da atividade (mercado, padaria, alimentação, material escolar de filho, TV a cabo residencial, cosmético, academia, remédio de uso pessoal, utensílio doméstico) → conta "fora" (fora do livro-caixa, NÃO vai ao eCAC). O teste é "é óbvio": não force.
3. Exclusão legal expressa, qualquer que seja o pagador: o próprio carnê-leão pago (DARF 0190), imposto complementar/IRPF na DRF, conservação/reforma do imóvel, combustível, estacionamento, locomoção, manutenção de veículo, seguros de vida/carro/residência → a conta P11 correspondente.

Documento em nome de PESSOA JURÍDICA do cliente (a clínica/empresa dele: "Pagador: X Ltda", contracheque emitido por "Ltda") → NÃO é despesa do CPF: use a conta "fora" e diga isso na justificativa.

Zona cinzenta:
- Insumo consumível usado no atendimento (agulha, luva, gaze, seringa, descartáveis, medicamento aplicado em paciente) → dedutível, NÃO é equipamento.
- Locação de equipamento por procedimento/mês (não é compra nem leasing) → dedutível.
- Taxa de máquina de cartão (MDR) → dedutível.
- Serviço profissional terceirizado (contador, marketing, software, jurídico, treinamento) → dedutível.
- Pix/recibo sem descrição para pessoa física → dedutível por padrão, confiança MEDIA, e explique que falta a natureza do gasto.
- Farmácia, mercado, loja de conveniência sem indício de uso profissional → não decida pela suspeita do nome: marque possivel_pessoal=true e escolha a conta que achar mais provável.

Escolha da conta: use SEMPRE a chave de uma conta da lista "PLANO DE CONTAS" abaixo. Prefira a conta mais específica (o nome do fornecedor costuma dizer mais que a descrição genérica). Só use "duvida_p10"/"duvida_p11" quando a classificação Dedutível/Não dedutível estiver clara mas nenhuma conta servir.

Exemplos já decididos: aluguel do consultório no CPF → aluguel; telefone pago pela PJ → fora; celular novo → aquisicao_telefone; luva/agulha/gaze → soma_material_clinico; material escolar da filha → fora; DARF do carnê-leão → carne_leao_pago; espelho no consultório → reforma; honorários contábeis/SOMA → soma_contador; Caçula/papelaria → material_escritorio; drogaria com injetável clínico → soma_material_clinico; padaria/supermercado → fora; Correios para envio de exame → soma_servicos; DRF → imposto_complementar.
`.trim();

function planoTexto(contas: Conta[]): string {
  return contas
    .filter((c) => c.ativa)
    .sort((a, b) => a.ordem - b.ordem)
    .map((c) => `- ${c.chave} [${c.lista === "FORA" ? "FORA DO LIVRO" : c.lista === "P10" ? "DEDUTÍVEL" : "NÃO DEDUTÍVEL"}] ${c.descricao}${c.dica ? ` — ex.: ${c.dica}` : ""}`)
    .join("\n");
}

function instrucoesLeitura(contas: Conta[]) {
  return {
    role: "system" as const,
    content: `Você é o ${NOME_ANALISTA}, analista de IA da SOMA (escritório de contabilidade de profissionais da saúde em Petrópolis). Você monta o livro-caixa do Carnê-Leão de clientes pessoa física: lê cada documento (boleto, recibo, NFS-e, NF-e, cupom, comprovante Pix/TED, fatura, DARF, contracheque) e devolve os lançamentos de DESPESA (pagamentos) que ele comprova.

Regras de leitura:
- Valores em reais como número (1.234,56 → 1234.56). Datas em AAAA-MM-DD. Não invente: o que não estiver no documento fica null.
- A data do lançamento é a do PAGAMENTO (livro-caixa é regime de caixa). Se só houver vencimento (boleto sem comprovante), use o vencimento e diga isso na justificativa.
- Um arquivo pode ter vários documentos (vários recibos num PDF): um lançamento por pagamento. Se o mesmo pagamento aparece duas vezes no arquivo (boleto + comprovante dele), lance UMA vez.
- Cupom com itens de natureza diferente (insumo clínico + item pessoal): separe em dois lançamentos.
- Multa e juros pagos vão separados em multa/juros (o valor é o total pago menos multa e juros).
- RECEBIMENTOS (o cliente recebeu dinheiro: recibo emitido por ele, nota que ele emitiu, salário/pró-labore que ele recebeu) não são lançados aqui — rendimento vem do Receita Saúde. Devolva lista vazia e explique em observacao.
- Documento não financeiro, ilegível ou cortado: diga em observacao; ilegivel=true se não der para ler valor/data.
- contraparte_documento: CPF/CNPJ de QUEM RECEBEU o pagamento, só dígitos.
- em_nome_de: de quem é o documento/pagamento — CPF_CLIENTE (o cliente PF), CNPJ_CLIENTE (empresa do cliente), TERCEIRO (outra pessoa, ex.: cônjuge), NAO_IDENTIFICADO.
- Confiança ALTA só quando valor, data e conta estão claros e a classificação não tem dúvida. Na dúvida, MEDIA ou BAIXA.
- justificativa: UMA frase curta explicando a classificação (quem revisar precisa entender sem perguntar).
- cbs_destacado / ibs_destacado: valores de CBS e IBS destacados na nota (Reforma Tributária: grupo IBS/CBS, "vCBS", "vIBS"); null quando o documento não destaca (recibo, boleto, Pix).
- possivel_pessoal: true quando pode ser despesa pessoal e você não tem certeza (acima de R$ ${LIMITE_PESSOAL} isso vai para a equipe).

${CRITERIO}

PLANO DE CONTAS (use a chave):
${planoTexto(contas)}`,
    providerOptions: CACHE,
  };
}

// ------------------------------------------------------------- leitura

const LancamentoLido = z.object({
  data: z.string().nullable().describe("AAAA-MM-DD do pagamento"),
  valor: z.number().nullable().describe("Valor principal pago (sem multa/juros)"),
  multa: z.number().nullable(),
  juros: z.number().nullable(),
  descricao: z.string().describe("O que foi pago, curto (ex.: 'Aluguel sala 204 - nov/2026')"),
  contraparte_nome: z.string().nullable(),
  contraparte_documento: z.string().nullable(),
  em_nome_de: z.enum(["CPF_CLIENTE", "CNPJ_CLIENTE", "TERCEIRO", "NAO_IDENTIFICADO"]),
  conta_chave: z.string().describe("Chave de uma conta do PLANO DE CONTAS"),
  confianca: z.enum(["ALTA", "MEDIA", "BAIXA"]),
  possivel_pessoal: z.boolean(),
  justificativa: z.string(),
  cbs_destacado: z.number().nullable().describe("CBS destacada no documento para este pagamento (NF-e/NFS-e da Reforma); null se não houver"),
  ibs_destacado: z.number().nullable().describe("IBS (UF + município) destacado no documento; null se não houver"),
});

const RespostaLeitura = z.object({
  eh_documento_financeiro: z.boolean(),
  tipo_documento: z.enum(TIPOS_DOCUMENTO),
  ilegivel: z.boolean(),
  observacao: z.string().nullable().describe("Algo que a equipe precisa saber; null se nada"),
  lancamentos: z.array(LancamentoLido),
});

export type LancamentoLidoIA = z.infer<typeof LancamentoLido>;
export type LeituraIA = z.infer<typeof RespostaLeitura>;

export type Documento =
  | { tipo: "pdf"; dados: Buffer; nome: string }
  | { tipo: "imagem"; dados: Buffer; mediaType: string; nome: string }
  | { tipo: "texto"; texto: string; nome: string };

export type ContextoCliente = {
  nome: string;
  cpfFinal: string | null; // últimos dígitos, para reconhecer sem expor
  cpf: string | null;
  cnpjTecnico: string | null;
  empresasDoCliente: { nome: string; cnpj: string }[];
  competencia: string;
  exemplos: string[]; // decisões anteriores parecidas / regras
};

function contextoTexto(c: ContextoCliente): string {
  return [
    `Cliente: ${c.nome}${c.cpf ? ` (CPF ${c.cpf})` : ""}${c.cnpjTecnico ? ` · CNPJ técnico ${c.cnpjTecnico}` : ""}.`,
    c.empresasDoCliente.length
      ? `Empresas (PJ) do cliente — documento em nome delas é CNPJ_CLIENTE: ${c.empresasDoCliente.map((e) => `${e.nome} (${e.cnpj})`).join("; ")}.`
      : null,
    `Mês do livro-caixa em trabalho: ${c.competencia}.`,
    c.exemplos.length ? `Decisões anteriores da equipe para este cliente:\n${c.exemplos.map((e) => `- ${e}`).join("\n")}` : null,
  ]
    .filter(Boolean)
    .join("\n");
}

export async function lerDocumento(
  doc: Documento,
  contas: Conta[],
  ctx: ContextoCliente,
  modelo = MODELO_LEITURA,
): Promise<{ leitura: LeituraIA; modelo: string; custoUsd: number | null }> {
  const partes: Exclude<ModelMessage["content"], string> = [
    { type: "text", text: `${contextoTexto(ctx)}\nArquivo: ${doc.nome}` } as never,
  ];
  if (doc.tipo === "pdf") partes.push({ type: "file", mediaType: "application/pdf", data: doc.dados, filename: doc.nome } as never);
  else if (doc.tipo === "imagem") partes.push({ type: "file", mediaType: doc.mediaType, data: doc.dados } as never);
  else partes.push({ type: "text", text: doc.texto } as never);

  const r = await generateText({
    model: anthropic(modelo),
    output: Output.object({ schema: RespostaLeitura }),
    instructions: instrucoesLeitura(contas),
    messages: [{ role: "user", content: partes } as ModelMessage],
    maxOutputTokens: 6000,
  });
  return { leitura: r.output, modelo, custoUsd: custo(modelo, r.usage as Uso) };
}

// ------------------------------------------------------------- conferência do mês

const RespostaConferencia = z.object({
  resumo: z.string().describe("2 a 4 frases para a equipe: como está o mês e o que falta"),
  faltando: z.array(
    z.object({
      contraparte: z.string(),
      conta_chave: z.string().nullable(),
      valor_medio: z.number().nullable(),
      motivo: z.string(),
    }),
  ),
  ajustes: z.array(
    z.object({
      lancamento_id: z.string(),
      acao: z.enum(["CONFIRMAR", "TROCAR_CONTA", "MANDAR_PARA_EQUIPE", "DESCARTAR_DUPLICADO"]),
      conta_chave: z.string().nullable(),
      motivo: z.string(),
    }),
  ),
});
export type ConferenciaIA = z.infer<typeof RespostaConferencia>;

export type LinhaConferencia = {
  id: string;
  data: string;
  valor: number;
  contraparte: string;
  descricao: string;
  conta: string;
  situacao: string;
  alertas: string[];
  justificativa: string | null;
};

export async function conferirMes(
  entrada: {
    cliente: string;
    competencia: string;
    lancamentos: LinhaConferencia[];
    historico: string; // resumo dos meses anteriores (recorrentes)
    notasEmitidas: { qtd: number; valor: number };
    arquivosComProblema: string[];
  },
  contas: Conta[],
  modelo = MODELO_LEITURA,
): Promise<{ conferencia: ConferenciaIA; modelo: string; custoUsd: number | null }> {
  const r = await generateText({
    model: anthropic(modelo),
    output: Output.object({ schema: RespostaConferencia }),
    instructions: {
      role: "system",
      content: `Você é o ${NOME_ANALISTA}, analista de IA do Carnê-Leão da SOMA. Agora você CONFERE o livro-caixa de um mês inteiro de um cliente, comparando com os meses anteriores. Seu objetivo é resolver sozinho tudo o que der e só mandar para a equipe o que realmente precisa de um humano.

O que fazer:
1. Pendências (situacao PENDENTE): se o histórico ou o contexto resolve (ex.: o mesmo Pix aparece todo mês e a equipe classificou como limpeza), CONFIRMAR ou TROCAR_CONTA com o motivo. Se não der, deixe como está (não liste).
2. Lançamentos já confirmados pela IA (CONFIRMADO_IA) que parecem errados: TROCAR_CONTA (se tem certeza) ou MANDAR_PARA_EQUIPE (se é dúvida real). Nunca mexa em CONFIRMADO_EQUIPE, CONFIRMADO_REGRA ou HISTORICO.
3. Duplicidade (mesmo pagamento lançado duas vezes, ex.: boleto e Pix): DESCARTAR_DUPLICADO no repetido (o que não é da equipe).
4. Despesa pessoal (suspeita ou certeza de que é fora do livro) acima de R$ ${LIMITE_PESSOAL}: MANDAR_PARA_EQUIPE com a sua sugestão. Abaixo disso, decida você.
5. faltando: despesas RECORRENTES do histórico (apareceram na maioria dos meses anteriores: aluguel, condomínio, energia, internet, contador, conselho…) que não vieram neste mês. Isso vira cobrança de documento ao cliente.
6. resumo: como está o mês, em linguagem simples.

Use só chaves do plano abaixo em conta_chave. Ids de lançamento: copie exatamente.

${CRITERIO}

PLANO DE CONTAS:
${planoTexto(contas)}`,
      providerOptions: CACHE,
    },
    messages: [
      {
        role: "user",
        content: [
          `Cliente: ${entrada.cliente} · mês ${entrada.competencia}`,
          `Notas emitidas no mês (rendimento, só referência): ${entrada.notasEmitidas.qtd} nota(s), R$ ${entrada.notasEmitidas.valor.toFixed(2)}`,
          entrada.arquivosComProblema.length ? `Arquivos com problema de leitura: ${entrada.arquivosComProblema.join("; ")}` : null,
          `Meses anteriores:\n${entrada.historico || "(sem histórico)"}`,
          `Lançamentos do mês (JSON):\n${JSON.stringify(entrada.lancamentos)}`,
        ]
          .filter(Boolean)
          .join("\n\n"),
      },
    ],
    maxOutputTokens: 6000,
  });
  return { conferencia: r.output, modelo, custoUsd: custo(modelo, r.usage as Uso) };
}

// ------------------------------------------------------------- plano do cliente (print)

const RespostaPlano = z.object({
  contas: z.array(
    z.object({
      lista: z.enum(["P10", "P11"]),
      codigo: z.string().describe("NN.NNNNN como aparece no eCAC"),
      descricao: z.string(),
    }),
  ),
  observacao: z.string().nullable(),
});
export type PlanoLidoIA = z.infer<typeof RespostaPlano>;

/** Lê o print/PDF do plano de contas do cliente no Carnê-Leão Web. */
export async function lerPlanoDoCliente(doc: Exclude<Documento, { tipo: "texto" }>): Promise<{ plano: PlanoLidoIA; custoUsd: number | null }> {
  const arquivo =
    doc.tipo === "pdf"
      ? { type: "file" as const, mediaType: "application/pdf", data: doc.dados, filename: doc.nome }
      : { type: "file" as const, mediaType: doc.mediaType, data: doc.dados };
  const r = await generateText({
    model: anthropic(MODELO_LEITURA),
    output: Output.object({ schema: RespostaPlano }),
    instructions:
      "Você lê a tela/print do Plano de Contas do Carnê-Leão Web (eCAC) de um contribuinte. Liste TODAS as contas que aparecem, com a lista (P10 = dedutíveis/'Despesas dedutíveis', P11 = não dedutíveis), o código no formato NN.NNNNN e a descrição exatamente como está. Não invente contas.",
    messages: [{ role: "user", content: [{ type: "text", text: `Arquivo: ${doc.nome}` }, arquivo] }],
    maxOutputTokens: 4000,
  });
  return { plano: r.output, custoUsd: custo(MODELO_LEITURA, r.usage as Uso) };
}

/** Casa as contas lidas do eCAC do cliente com o plano SOMA pela descrição (determinístico). */
export function sugerirDepara(plano: PlanoLidoIA, contas: Conta[]): { conta_id: string; codigo_ecac: string | null }[] {
  const norm = (s: string) =>
    s
      .normalize("NFD")
      .replace(/[̀-ͯ]/g, "")
      .toLowerCase()
      .replace(/[^a-z0-9]/g, "");
  return contas
    .filter((c) => c.lista !== "FORA" && c.ativa && !c.chave.startsWith("duvida"))
    .map((c) => {
      const achada = plano.contas.find((p) => p.lista === c.lista && norm(p.descricao) === norm(c.descricao));
      const parecida =
        achada ??
        plano.contas.find((p) => p.lista === c.lista && (norm(p.descricao).includes(norm(c.descricao)) || norm(c.descricao).includes(norm(p.descricao))));
      const codigo = parecida?.codigo.match(/^\d{2}\.\d{5}$/) ? parecida.codigo : null;
      return { conta_id: c.id, codigo_ecac: codigo };
    });
}

// ------------------------------------------------------------- histórico (escrituração do eCAC)

const RespostaEscrituracao = z.object({
  lancamentos: z.array(
    z.object({
      data: z.string().describe("AAAA-MM-DD"),
      codigo: z.string().describe("Código do pagamento completo, ex.: P10.01.00002"),
      valor: z.number(),
      historico: z.string(),
    }),
  ),
  observacao: z.string().nullable(),
});

/** Lê o PDF/print da escrituração de pagamentos do Carnê-Leão Web (histórico). */
export async function lerEscrituracao(doc: Exclude<Documento, { tipo: "texto" }>): Promise<{
  lancamentos: z.infer<typeof RespostaEscrituracao>["lancamentos"];
  observacao: string | null;
  custoUsd: number | null;
}> {
  const arquivo =
    doc.tipo === "pdf"
      ? { type: "file" as const, mediaType: "application/pdf", data: doc.dados, filename: doc.nome }
      : { type: "file" as const, mediaType: doc.mediaType, data: doc.dados };
  const r = await generateText({
    model: anthropic(MODELO_LEITURA),
    output: Output.object({ schema: RespostaEscrituracao }),
    instructions:
      "Você lê a escrituração (livro-caixa) do Carnê-Leão Web (eCAC) de um contribuinte: a lista de PAGAMENTOS lançados. Devolva todos, cada um com data (AAAA-MM-DD), código completo do pagamento (P10.xx.xxxxx para dedutíveis, P11.xx.xxxxx para não dedutíveis — se a tela mostrar só a conta, monte o código com o prefixo da seção), valor em reais como número e o histórico. Ignore rendimentos e totais. Não invente linhas.",
    messages: [{ role: "user", content: [{ type: "text", text: `Arquivo: ${doc.nome}` }, arquivo] }],
    maxOutputTokens: 16000,
  });
  return { lancamentos: r.output.lancamentos, observacao: r.output.observacao, custoUsd: custo(MODELO_LEITURA, r.usage as Uso) };
}

// ------------------------------------------------------------- demonstrativo anual (eCAC)

const MesDemonstrativo = z.object({
  mes: z.number().int().describe("1 a 12"),
  rendimento: z.number().nullable().describe("Total de rendimentos do mês"),
  dependentes: z.number().nullable(),
  livro_caixa: z.number().nullable(),
  deducao_considerada: z.number().nullable(),
  base_calculo: z.number().nullable(),
  imposto_devido: z.number().nullable(),
  imposto_pago: z.number().nullable(),
  saldo: z.number().nullable().describe("Saldo a pagar (positivo) ou a compensar (negativo)"),
});
const RespostaDemonstrativo = z.object({
  ano: z.number().int().nullable(),
  cpf: z.string().nullable().describe("Só dígitos"),
  meses: z.array(MesDemonstrativo),
  observacao: z.string().nullable(),
});
export type DemonstrativoIA = z.infer<typeof RespostaDemonstrativo>;

/** Lê o "Demonstrativo de apuração do Carnê-Leão" (eCAC) do ano: um mês por coluna. */
export async function lerDemonstrativo(doc: Exclude<Documento, { tipo: "texto" }>): Promise<{ demonstrativo: DemonstrativoIA; custoUsd: number | null }> {
  const arquivo =
    doc.tipo === "pdf"
      ? { type: "file" as const, mediaType: "application/pdf", data: doc.dados, filename: doc.nome }
      : { type: "file" as const, mediaType: doc.mediaType, data: doc.dados };
  const r = await generateText({
    model: anthropic(MODELO_LEITURA),
    output: Output.object({ schema: RespostaDemonstrativo }),
    instructions:
      "Você lê o 'Demonstrativo de apuração do Carnê-Leão' do eCAC (Receita Federal): uma tabela com os meses em colunas e as linhas Rendimentos (Trabalho Não Assalariado/Total), Deduções (Dependentes, Livro Caixa, Total, Dedução Considerada), Cálculo do Imposto Devido (Base de Cálculo, Imposto Devido, Imposto Pago, Saldo a pagar/compensar). Devolva UM item por mês que tenha algum valor, com os números exatamente como estão (1.234,56 → 1234.56; negativo continua negativo). Célula vazia = null. Não invente meses sem dados.",
    messages: [{ role: "user", content: [{ type: "text", text: `Arquivo: ${doc.nome}` }, arquivo] }],
    maxOutputTokens: 4000,
  });
  return { demonstrativo: r.output, custoUsd: custo(MODELO_LEITURA, r.usage as Uso) };
}
