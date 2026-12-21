// Fase 2 do Relacionamento (docs/relacionamento.md): lê uma "Anotações do
// Gemini" (texto do Google Docs com Observações + Transcrição), acha os
// empresas candidatas na carteira, pede à IA ata, itens e sinais, e grava a
// reunião como PARA_REVISAR. Roda com service role (chamada pela rota de
// importação, sem sessão de usuário).
import "server-only";
import { generateText, Output } from "ai";
import { anthropic } from "@ai-sdk/anthropic";
import { z } from "zod";
import type { SupabaseClient } from "@supabase/supabase-js";

export const MODELO_REUNIAO = process.env.RELACIONAMENTO_MODELO || "claude-sonnet-5-5";
const PRECOS: Record<string, { entrada: number; saida: number }> = {
  "claude-opus-5-5": { entrada: 4, saida: 20 },
  "claude-sonnet-5-5": { entrada: 2, saida: 10 },
  "claude-haiku-5-5": { entrada: 0.1, saida: 0.5 },
};
const LIMITE_TEXTO = 400_000;

// ------------------------------------------------------------ texto do Gemini

export function normalizar(s: string): string {
  return s
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toUpperCase()
    .replace(/[^A-Z0-9 ]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/** Quem falou na transcrição (linhas "Nome: fala" ou "**Nome:** fala"), por número de falas. */
export function falantes(texto: string): string[] {
  const inicio = texto.search(/Transcri[cç][aã]o/i);
  const trecho = inicio >= 0 ? texto.slice(inicio) : texto;
  const conta = new Map<string, number>();
  const re = /^[ \t]*(?:\*\*)?([\p{Lu}][\p{L}.'-]+(?: [\p{L}.'-]+){0,5}):(?:\*\*)?[ \t]+\S/gmu;
  for (const m of trecho.matchAll(re)) {
    const nome = m[1].trim();
    if (/^(Resumo|Decis|Pr[oó]ximas|Detalhes|Observa|Transcri|Notas|Registros)/i.test(nome)) continue;
    conta.set(nome, (conta.get(nome) ?? 0) + 1);
  }
  return [...conta.entries()]
    .filter(([, n]) => n >= 2)
    .sort((a, b) => b[1] - a[1])
    .map(([nome]) => nome);
}

export function dataDoTitulo(titulo: string): string | null {
  const m = titulo.match(/(\d{4})\/(\d{2})\/(\d{2}) (\d{2}):(\d{2})/);
  if (!m) return null;
  return `${m[1]}-${m[2]}-${m[3]}T${m[4]}:${m[5]}:00-03:00`;
}

export function duracaoMin(texto: string): number | null {
  const m = texto.match(/encerrada ap[oó]s (\d{2}):(\d{2}):(\d{2})/i);
  if (!m) return null;
  return Math.max(1, Math.round(Number(m[1]) * 60 + Number(m[2]) + Number(m[3]) / 60));
}

export function ehEventoColetivo(titulo: string): boolean {
  return /^\s*(aula|webinar|live|palestra|treinamento|workshop|curso)\b/i.test(titulo);
}

// ------------------------------------------------------------- candidatos

const PALAVRAS_COMUNS = new Set(
  (
    "LTDA ME EPP EIRELI SS SA CLINICA CLINICAS ODONTOLOGIA ODONTOLOGICA ODONTOLOGICO ODONTO SERVICOS SERVICO MEDICOS " +
    "MEDICO MEDICA MEDICINA MEDICAL SAUDE CENTRO INTEGRADA INTEGRADO ESPECIALIZADA CONSULTORIO SOCIEDADE SIMPLES " +
    "PROFISSIONAL PROFISSIONAIS ASSOCIADOS PERFORMANCE DIAGNOSTICOS DIAGNOSTICO ESTETICA INSTITUTO DR DRA CLINIC " +
    "PETROPOLIS RIO JANEIRO LABORATORIO FISIOTERAPIA PSICOLOGIA NUTRICAO ATENDIMENTO GESTAO PARTICIPACOES HOLDING " +
    "COMERCIO SPORTS HARMONIZACAO FACIAL RADIOLOGIA ORTODONTIA ODONTOPEDIATRIA TREINAMENTO DESENVOLVIMENTO CURSOS " +
    "ATUALIZACAO EMPRESA GRUPO NOVA NOVO BRASIL SOMA CONTABILIDADE DOS DAS DE DA DO E EM"
  ).split(" "),
);

export type Candidato = {
  companyId: string;
  codigo: string | null;
  nome: string;
  socios: string[];
  pontos: number;
  motivos: string[];
};

/** "Joao Silva" bate com "JOAO CARLOS DA SILVA": primeiro e último nome contidos. */
export function mesmoNome(falanteNorm: string, completo: string): number {
  const f = falanteNorm.split(" ").filter((t) => t.length > 1);
  const c = normalizar(completo);
  if (f.length === 0) return 0;
  if (c === f.join(" ")) return 10;
  if (f.length >= 2) {
    const tokens = c.split(" ");
    if (tokens[0] === f[0] && tokens.includes(f[f.length - 1])) return 7;
  }
  return 0;
}

export async function candidatosDaReuniao(
  admin: SupabaseClient,
  texto: string,
  nomesFalantes: string[],
  equipe: string[],
): Promise<{ candidatos: Candidato[]; empresasDosFalantes: Map<string, Set<string>> }> {
  const [{ data: empresas }, { data: qsa }, { data: vinculos }] = await Promise.all([
    admin.from("companies").select("id, codigo_cliente, legal_name, trade_name").eq("ativa", true).limit(5000),
    admin.from("receita_qsa").select("company_id, nome").limit(20000),
    admin.from("rel_pessoa_empresas").select("company_id, rel_pessoas(nome)").limit(20000),
  ]);

  const textoNorm = ` ${normalizar(texto)} `;
  const equipeNorm = new Set(equipe.map(normalizar));
  // Nome e sobrenome de quem é da SOMA aparecem na conversa toda: não servem de pista.
  const tokensEquipe = new Set(equipe.flatMap((n) => normalizar(n).split(" ")));
  const falantesCliente = nomesFalantes.map(normalizar).filter((n) => !equipeNorm.has(n));

  // Quem é quem em cada empresa: sócios da Receita e pessoas cadastradas no Relacionamento.
  const nomesPorEmpresa = new Map<string, { nome: string; fonte: "sócio(a)" | "pessoa cadastrada" }[]>();
  for (const q of (qsa ?? []) as { company_id: string; nome: string }[]) {
    nomesPorEmpresa.set(q.company_id, [...(nomesPorEmpresa.get(q.company_id) ?? []), { nome: q.nome, fonte: "sócio(a)" }]);
  }
  for (const v of (vinculos ?? []) as unknown as { company_id: string; rel_pessoas: { nome: string } | null }[]) {
    if (!v.rel_pessoas) continue;
    nomesPorEmpresa.set(v.company_id, [...(nomesPorEmpresa.get(v.company_id) ?? []), { nome: v.rel_pessoas.nome, fonte: "pessoa cadastrada" }]);
  }

  // Todas as empresas de cada falante do lado do cliente (a reunião vale para todas).
  const empresasDosFalantes = new Map<string, Set<string>>();
  const lista: Candidato[] = [];
  for (const e of (empresas ?? []) as { id: string; codigo_cliente: string | null; legal_name: string; trade_name: string | null }[]) {
    let pontos = 0;
    const motivos: string[] = [];
    const nomes = nomesPorEmpresa.get(e.id) ?? [];

    for (const f of falantesCliente) {
      const achado = nomes.find((n) => mesmoNome(f, n.nome) > 0);
      if (achado) {
        pontos += mesmoNome(f, achado.nome);
        motivos.push(`${f} falou e é ${achado.fonte}`);
        empresasDosFalantes.set(f, (empresasDosFalantes.get(f) ?? new Set()).add(e.id));
      }
    }

    const tokens = new Set(
      normalizar(`${e.trade_name ?? ""} ${e.legal_name}`)
        .split(" ")
        .filter((t) => t.length >= 4 && !PALAVRAS_COMUNS.has(t) && !tokensEquipe.has(t) && !/^\d+$/.test(t)),
    );
    for (const t of tokens) {
      if (textoNorm.includes(` ${t} `)) {
        pontos += 3;
        motivos.push(`"${t.toLowerCase()}" citado`);
      }
    }
    if (pontos > 0) {
      lista.push({
        companyId: e.id,
        codigo: e.codigo_cliente,
        nome: e.trade_name || e.legal_name,
        socios: nomes.filter((n) => n.fonte === "sócio(a)").map((n) => n.nome).slice(0, 8),
        pontos,
        motivos: [...new Set(motivos)].slice(0, 4),
      });
    }
  }
  return { candidatos: lista.sort((a, b) => b.pontos - a.pontos).slice(0, 15), empresasDosFalantes };
}

// ---------------------------------------------------------------------- IA

const RespostaReuniao = z.object({
  tipo: z
    .enum(["CLIENTE", "INTERNA", "EVENTO", "OUTRO"])
    .describe("CLIENTE: conversa da SOMA com um cliente (ou prospect). INTERNA: só gente da SOMA. EVENTO: aula, live, palestra para vários clientes."),
  empresa_id: z.string().nullable().describe("companyId da empresa PRINCIPAL desta reunião (entre os candidatos), ou null se nenhum serve. O sistema liga a reunião também às outras empresas do mesmo sócio."),
  confianca: z.enum(["ALTA", "MEDIA", "BAIXA"]),
  motivo_cliente: z.string().describe("1 frase: por que esse cliente (quem falou, empresas citadas)"),
  titulo: z.string().describe("assunto principal em até 60 caracteres, sem data"),
  resumo: z.string().describe("2 a 3 frases: o que foi tratado e o que ficou combinado"),
  decisoes: z.array(z.string()).describe("decisões tomadas, uma por linha, curtas"),
  itens: z.array(
    z.object({
      tipo: z.enum(["TAREFA_EQUIPE", "PENDENCIA_CLIENTE", "COMPROMISSO_SOCIO", "DECISAO"]),
      texto: z.string().describe("o que fazer, começando por verbo, até 120 caracteres"),
      quem: z.string().nullable().describe("nome de quem ficou de fazer, como aparece na conversa"),
      empresa_id: z.string().nullable().describe("companyId (entre os candidatos) da empresa a que o item se refere, se der para saber"),
      departamento: z.string().nullable().describe("um dos departamentos da lista; obrigatório quando o tipo não é DECISAO (escolha o mais próximo do assunto)"),
      prazo: z.string().nullable().describe("YYYY-MM-DD só se foi falado um prazo (converta 'semana que vem' pela data da reunião)"),
      trecho: z.string().describe("frase curta da transcrição que comprova o item"),
      minuto: z.string().nullable().describe("HH:MM:SS do bloco da transcrição onde está o trecho"),
    }),
  ),
  sinais: z.array(
    z.object({
      tipo: z.enum(["ELOGIO", "RECLAMACAO", "OPORTUNIDADE", "RISCO", "INFO_ESTRATEGICA", "PREFERENCIA", "PAPEL_PESSOA"]),
      texto: z.string().describe("1 frase objetiva, útil para a próxima conversa"),
      etiqueta: z.string().nullable().describe("só para PREFERENCIA: rótulo de até 30 caracteres, ex.: 'Prefere e-mail'"),
      pessoa_nome: z.string().nullable().describe("só para PAPEL_PESSOA: nome da pessoa"),
      trecho: z.string(),
      minuto: z.string().nullable(),
    }),
  ),
});
export type ReuniaoIA = z.infer<typeof RespostaReuniao>;

function instrucoes(departamentos: string[], equipe: string[], ata: boolean): string {
  const fonte = ata
    ? `Você recebe a ATA (ou anotações) de uma reunião com cliente, escrita ou anexada por um sócio da SOMA ao registrá-la no sistema. Normalmente não há transcrição nem marcação de tempo: use minuto = null e, em "trecho", a frase da ata que comprova o item. A empresa do cliente já foi escolhida pelo sócio: o tipo é CLIENTE e empresa_id é a empresa marcada como [ESCOLHIDA] entre os candidatos.`
    : `Você recebe as "Anotações do Gemini" de uma reunião do Google Meet (resumo, decisões, próximas etapas e a transcrição com nome de quem fala e marcações de tempo HH:MM:SS).`;
  return `Você é o assistente de relacionamento da SOMA Contabilidade (escritório contábil de Petrópolis/RJ especializado em profissionais e empresas da saúde). ${fonte} Você prepara o registro para um sócio revisar.

Equipe da SOMA (nunca são o cliente): ${equipe.join(", ")}.
Departamentos possíveis: ${departamentos.join(", ")}.

Regras:
- Escreva em português do Brasil, frases curtas e concretas. Não invente nada que não esteja na conversa.
- Se houver resumo do Gemini, ele ajuda, mas confira tudo na transcrição: ele erra nomes e atribuições.
- Cliente: o cliente é sempre uma EMPRESA da carteira. Escolha empresa_id SOMENTE entre os candidatos fornecidos. Se nenhum servir, null. Confiança ALTA só quando o nome de quem falou ou a empresa citada bate claramente.
- Itens: só o que ficou combinado de ser feito. TAREFA_EQUIPE = trabalho da equipe da SOMA; COMPROMISSO_SOCIO = algo que o sócio da SOMA (quem conduz a reunião) prometeu pessoalmente; PENDENCIA_CLIENTE = o cliente ficou de mandar, responder ou decidir; DECISAO = decidido, sem ação. Não repita o mesmo item com outras palavras.
- Sinais: só o que ajuda a cuidar da relação na próxima conversa — elogio ou reclamação sobre a SOMA, oportunidade de serviço, risco (insatisfação, concorrente, atraso), informação estratégica (planos, família no negócio, patrimônio, sucessão), preferência de comunicação, papel de cada pessoa (quem decide, quem manda documentos). Máximo de 8 sinais.
- NUNCA registre dados sensíveis da LGPD como sinal: saúde de pessoas, religião, política, vida íntima. Se aparecerem, ignore.
- Minuto: use a marcação HH:MM:SS do bloco da transcrição onde está o trecho.`;
}

function custo(modelo: string, u: { inputTokens?: number; outputTokens?: number }): number | null {
  const p = PRECOS[modelo];
  if (!p) return null;
  return Math.round((((u.inputTokens ?? 0) * p.entrada + (u.outputTokens ?? 0) * p.saida) / 1e6) * 1e5) / 1e5;
}

export async function lerReuniaoComIA(params: {
  titulo: string;
  realizadaEm: string | null;
  texto: string;
  candidatos: Candidato[];
  departamentos: string[];
  equipe: string[];
  /** Ata registrada à mão: a empresa já está escolhida. */
  empresaEscolhida?: string | null;
  participantes?: string[];
}): Promise<{ resposta: ReuniaoIA; custoUsd: number | null }> {
  const listaCandidatos = params.candidatos.length
    ? params.candidatos
        .map(
          (c) =>
            `- companyId=${c.companyId}${c.companyId === params.empresaEscolhida ? " [ESCOLHIDA]" : ""} | #${c.codigo ?? "?"} ${c.nome} | sócios: ${c.socios.join(", ") || "—"} | pistas: ${c.motivos.join("; ")}`,
        )
        .join("\n")
    : "(nenhum candidato encontrado na carteira)";

  const r = await generateText({
    model: anthropic(MODELO_REUNIAO),
    output: Output.object({ schema: RespostaReuniao }),
    instructions: instrucoes(params.departamentos, params.equipe, !!params.empresaEscolhida),
    messages: [
      {
        role: "user",
        content: `Título do documento: ${params.titulo}\nData da reunião: ${params.realizadaEm ?? "desconhecida"}${params.participantes?.length ? `\nParticipantes informados: ${params.participantes.join(", ")}` : ""}\n\nCandidatos a cliente:\n${listaCandidatos}\n\n--- DOCUMENTO ---\n${params.texto.slice(0, LIMITE_TEXTO)}`,
      },
    ],
    maxOutputTokens: 8000,
  });
  return { resposta: r.output, custoUsd: custo(MODELO_REUNIAO, r.usage) };
}

// ------------------------------------------------------------ processamento

/**
 * Lê a reunião já gravada (status PROCESSANDO/ERRO), chama a IA e deixa
 * PARA_REVISAR, ligada à empresa principal e a TODAS as empresas do sócio
 * (ou pessoa cadastrada) que participou — decisão de 20/12/2026.
 */
export async function processarReuniao(admin: SupabaseClient, reuniaoId: string): Promise<void> {
  const { data: reuniao } = await admin
    .from("reunioes")
    .select("id, titulo_original, texto, realizada_em, origem, company_principal_id, participantes, criada_por")
    .eq("id", reuniaoId)
    .single();
  if (!reuniao?.texto) return;
  // Registrada à mão na página da empresa: a empresa é a escolhida, nunca adivinhada.
  const manual = reuniao.origem === "MANUAL";
  const escolhida = manual ? ((reuniao.company_principal_id as string | null) ?? null) : null;
  const informados = manual ? ((reuniao.participantes as string[] | null) ?? []) : [];

  try {
    const [{ data: deptos }, { data: perfis }] = await Promise.all([
      admin.from("atendimento_departamentos").select("id, nome").eq("ativo", true),
      admin
        .from("usuario_permissoes")
        .select("user_id, profiles!usuario_permissoes_user_id_fkey(full_name)")
        .eq("permissao", "empresas.ver")
        .is("company_id", null),
    ]);
    const departamentos = (deptos ?? []) as { id: string; nome: string }[];
    const equipe = ((perfis ?? []) as unknown as { user_id: string; profiles: { full_name: string | null } | null }[])
      .filter((p) => p.profiles?.full_name)
      .map((p) => ({ id: p.user_id, nome: p.profiles!.full_name! }));

    const nomesFalantes = [...new Set([...informados, ...falantes(reuniao.texto)])];
    const { candidatos, empresasDosFalantes } = await candidatosDaReuniao(admin, reuniao.texto, nomesFalantes, equipe.map((e) => e.nome));
    if (escolhida && !candidatos.some((c) => c.companyId === escolhida)) {
      const { data: e } = await admin.from("companies").select("id, codigo_cliente, legal_name, trade_name").eq("id", escolhida).single();
      if (e) {
        candidatos.unshift({
          companyId: e.id,
          codigo: e.codigo_cliente,
          nome: e.trade_name || e.legal_name,
          socios: [],
          pontos: 100,
          motivos: ["escolhida por quem registrou"],
        });
      }
    }
    const { resposta, custoUsd } = await lerReuniaoComIA({
      titulo: reuniao.titulo_original ?? "",
      realizadaEm: reuniao.realizada_em,
      texto: reuniao.texto,
      candidatos,
      departamentos: departamentos.map((d) => d.nome),
      equipe: equipe.map((e) => e.nome),
      empresaEscolhida: escolhida,
      participantes: informados,
    });

    const principal = candidatos.find((c) => c.companyId === (escolhida ?? resposta.empresa_id)) ?? null;
    // Evento, conversa interna, ou documento sem nada aproveitável (ex.: reunião sem transcrição).
    const vazia = resposta.tipo === "OUTRO" && resposta.itens.length === 0 && resposta.sinais.length === 0;
    // Quem registrou à mão quer a reunião: nunca ignora.
    const ignorar = !manual && (resposta.tipo === "EVENTO" || resposta.tipo === "INTERNA" || vazia);

    // Empresas da reunião: a principal + todas as dos falantes que são sócios/pessoas dela.
    const empresas = new Set<string>();
    if (principal) {
      empresas.add(principal.companyId);
      for (const ids of empresasDosFalantes.values()) {
        if (ids.has(principal.companyId)) for (const id of ids) empresas.add(id);
      }
    }

    const { data: fichas } = empresas.size
      ? await admin.from("rel_empresa_ficha").select("company_id, responsavel_id").in("company_id", [...empresas])
      : { data: [] as { company_id: string; responsavel_id: string | null }[] };
    const respPorEmpresa = new Map((fichas ?? []).map((f) => [f.company_id as string, f.responsavel_id as string | null]));

    const deptoPorNome = new Map(departamentos.map((d) => [normalizar(d.nome), d.id]));
    const membro = (quem: string | null) => {
      if (!quem) return null;
      const q = normalizar(quem).split(" ")[0];
      return equipe.find((e) => normalizar(e.nome).split(" ")[0] === q)?.id ?? null;
    };

    // Prazo padrão do combinado: data da reunião + 7 dias (nosso) ou + 10 dias (do cliente).
    const base = reuniao.realizada_em ? new Date(reuniao.realizada_em) : new Date();
    const mais = (dias: number) => new Date(base.getTime() + dias * 86_400_000).toISOString().slice(0, 10);
    const criador = (reuniao.criada_por as string | null) ?? null;

    const itens = [];
    for (const [ordem, item] of resposta.itens.entries()) {
      const companyId = item.empresa_id && empresas.has(item.empresa_id) ? item.empresa_id : (principal?.companyId ?? null);
      const departamentoId = item.departamento ? (deptoPorNome.get(normalizar(item.departamento)) ?? null) : null;
      let responsavelId: string | null = null;
      if (item.tipo === "COMPROMISSO_SOCIO" || item.tipo === "TAREFA_EQUIPE") responsavelId = membro(item.quem);
      if (!responsavelId && companyId && departamentoId && item.tipo === "TAREFA_EQUIPE") {
        const { data: tr } = await admin
          .from("tarefa_responsaveis")
          .select("user_id")
          .eq("company_id", companyId)
          .eq("departamento_id", departamentoId)
          .maybeSingle();
        responsavelId = (tr?.user_id as string | undefined) ?? null;
      }
      // Dono: quem foi citado → responsável do cliente → quem registrou (ao aprovar, quem aprovou).
      if (!responsavelId && item.tipo !== "DECISAO" && companyId) responsavelId = respPorEmpresa.get(companyId) ?? null;
      if (!responsavelId && item.tipo !== "DECISAO") responsavelId = criador;
      itens.push({
        reuniao_id: reuniao.id,
        tipo: item.tipo,
        texto: item.texto.slice(0, 300),
        quem: item.quem,
        company_id: item.tipo === "DECISAO" ? null : companyId,
        departamento_id: departamentoId,
        responsavel_id: responsavelId,
        prazo:
          item.tipo === "DECISAO"
            ? null
            : item.prazo && /^\d{4}-\d{2}-\d{2}$/.test(item.prazo)
              ? item.prazo
              : mais(item.tipo === "PENDENCIA_CLIENTE" ? 10 : 7),
        acompanhamento: item.tipo === "PENDENCIA_CLIENTE" ? "COBRAR" : null,
        situacao: item.tipo === "DECISAO" ? null : "ABERTO",
        trecho: item.trecho.slice(0, 500),
        minuto: item.minuto,
        ordem,
      });
    }

    await admin.from("reuniao_itens").delete().eq("reuniao_id", reuniao.id).eq("status", "PROPOSTO");
    await admin.from("reuniao_sinais").delete().eq("reuniao_id", reuniao.id).eq("status", "PROPOSTO");
    await admin.from("reuniao_empresas").delete().eq("reuniao_id", reuniao.id);
    if (!ignorar && empresas.size) {
      await admin
        .from("reuniao_empresas")
        .insert([...empresas].map((id) => ({ reuniao_id: reuniao.id, company_id: id, principal: id === principal?.companyId })));
    }
    if (!ignorar && itens.length) await admin.from("reuniao_itens").insert(itens);
    if (!ignorar && resposta.sinais.length) {
      await admin.from("reuniao_sinais").insert(
        resposta.sinais.slice(0, 8).map((s, ordem) => ({
          reuniao_id: reuniao.id,
          tipo: s.tipo,
          texto: s.texto.slice(0, 400),
          etiqueta: s.etiqueta?.slice(0, 40) ?? null,
          pessoa_nome: s.pessoa_nome,
          trecho: s.trecho.slice(0, 500),
          minuto: s.minuto,
          ordem,
        })),
      );
    }

    await admin
      .from("reunioes")
      .update({
        tipo: manual ? "CLIENTE" : resposta.tipo,
        status: ignorar ? "IGNORADA" : "PARA_REVISAR",
        company_principal_id: principal?.companyId ?? null,
        confianca: manual ? null : resposta.confianca,
        motivo_cliente: manual ? null : resposta.motivo_cliente,
        titulo: resposta.titulo.slice(0, 120),
        resumo: resposta.resumo,
        decisoes: resposta.decisoes,
        participantes: nomesFalantes,
        modelo: MODELO_REUNIAO,
        custo_usd: custoUsd,
        erro: null,
        // Evento/interna não guarda a transcrição (não é de cliente).
        ...(ignorar ? { texto: null } : {}),
      })
      .eq("id", reuniao.id);
  } catch (e) {
    await admin
      .from("reunioes")
      .update({ status: "ERRO", erro: e instanceof Error ? e.message.slice(0, 500) : "Falha ao ler a reunião." })
      .eq("id", reuniao.id);
  }
}
