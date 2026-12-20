import "server-only";
import { createClient } from "@/lib/supabase/server";
import { hojeSaoPaulo } from "@/app/legalizacao/processos/status";
import {
  CNAE_CONSELHO,
  PASSOS,
  diasAte,
  listaSiglas,
  previaReducao,
  rotuloConselho,
  sugerirConselhos,
  type Passo,
  type PassoOuFim,
} from "@/lib/conselho-classe-regras";

// Conselho de Classe (docs/conselho-de-classe.md): leitura da Receita,
// geração da campanha anual e o painel da aba.

type Db = Awaited<ReturnType<typeof createClient>>;

/** Conselhos que o sistema sabe sugerir pelo CNAE (os outros não geram o alerta "CNAE não exige mais"). */
const SIGLAS_POR_CNAE = new Set<string>(Object.values(CNAE_CONSELHO));

/** Lista de siglas para os seletores: conhecidas + todas as já usadas (empresas e calendários). */
export async function listarSiglasConselho(): Promise<string[]> {
  const db = await createClient();
  const [{ data: a }, { data: b }] = await Promise.all([
    db.from("empresa_conselhos").select("sigla").limit(5000),
    db.from("conselho_calendarios").select("sigla").limit(1000),
  ]);
  return listaSiglas([...(a ?? []), ...(b ?? [])].map((x) => x.sigla as string));
}

// ---------------------------------------------------------------------------
// Receita (BrasilAPI): CNAEs secundários, quadro de sócios e matriz/filial.

type RespostaReceita = {
  cnae_fiscal?: number | null;
  cnae_fiscal_descricao?: string | null;
  cnaes_secundarios?: { codigo?: number | null; descricao?: string | null }[] | null;
  qsa?: { nome_socio?: string | null; qualificacao_socio?: string | null }[] | null;
  descricao_identificador_matriz_filial?: string | null;
  identificador_matriz_filial?: number | null;
};

async function lerReceita(cnpj: string): Promise<RespostaReceita | { erro: string }> {
  const fontes = [`https://brasilapi.com.br/api/cnpj/v1/${cnpj}`, `https://minhareceita.org/${cnpj}`];
  let ultimoErro = "sem resposta";
  for (const url of fontes) {
    try {
      const r = await fetch(url, { headers: { "User-Agent": "soma-nfse/1.0" }, signal: AbortSignal.timeout(12_000) });
      if (r.ok) return (await r.json()) as RespostaReceita;
      ultimoErro = `HTTP ${r.status}`;
      if (r.status === 404) break;
    } catch (e) {
      ultimoErro = e instanceof Error ? e.message : "falha";
    }
  }
  return { erro: ultimoErro };
}

/**
 * Atualiza empresa_receita_cnpj das PJ ativas lidas há mais de `diasValidade`
 * dias (ou nunca). Para no limite de tempo para caber na função.
 */
export async function atualizarReceitaCarteira(opcoes: { diasValidade?: number; limiteMs?: number } = {}) {
  const db = await createClient();
  const diasValidade = opcoes.diasValidade ?? 30;
  const fim = Date.now() + (opcoes.limiteMs ?? 240_000);

  const [{ data: empresas }, { data: lidas }] = await Promise.all([
    db.from("companies").select("id, cnpj").eq("person_type", "PJ").eq("ativa", true),
    db.from("empresa_receita_cnpj").select("company_id, consultado_em, erro"),
  ]);
  const corte = Date.now() - diasValidade * 86_400_000;
  const ultima = new Map((lidas ?? []).map((l) => [l.company_id as string, l]));
  const fila = (empresas ?? []).filter((e) => {
    const l = ultima.get(e.id);
    return !l || l.erro || new Date(l.consultado_em).getTime() < corte;
  });

  let ok = 0;
  let falhas = 0;
  for (const e of fila) {
    if (Date.now() > fim) break;
    const cnpj = (e.cnpj ?? "").replace(/\D/g, "");
    if (cnpj.length !== 14) continue;
    const r = await lerReceita(cnpj);
    if ("erro" in r) {
      falhas++;
      await db
        .from("empresa_receita_cnpj")
        .upsert({ company_id: e.id, erro: r.erro, consultado_em: new Date().toISOString() }, { onConflict: "company_id" });
    } else {
      ok++;
      await db.from("empresa_receita_cnpj").upsert(
        {
          company_id: e.id,
          cnae_principal: r.cnae_fiscal != null ? String(r.cnae_fiscal).padStart(7, "0") : null,
          cnae_principal_descricao: r.cnae_fiscal_descricao ?? null,
          cnaes_secundarios: (r.cnaes_secundarios ?? [])
            .filter((s) => s.codigo)
            .map((s) => ({ codigo: String(s.codigo).padStart(7, "0"), descricao: s.descricao ?? null })),
          qsa: (r.qsa ?? []).map((q) => ({ nome: q.nome_socio ?? null, qualificacao: q.qualificacao_socio ?? null })),
          matriz_filial:
            r.descricao_identificador_matriz_filial ??
            (r.identificador_matriz_filial === 2 ? "FILIAL" : r.identificador_matriz_filial === 1 ? "MATRIZ" : null),
          consultado_em: new Date().toISOString(),
          erro: null,
        },
        { onConflict: "company_id" },
      );
    }
    await new Promise((res) => setTimeout(res, 350)); // BrasilAPI limita rajadas
  }
  return { pendentesAntes: fila.length, ok, falhas, restantes: Math.max(0, fila.length - ok - falhas) };
}

// ---------------------------------------------------------------------------
// Geração da campanha anual

type ReceitaRow = {
  company_id: string;
  cnae_principal: string | null;
  cnaes_secundarios: { codigo: string }[];
  qsa: unknown[];
  matriz_filial: string | null;
  erro: string | null;
};

type EmpresaGeracao = {
  id: string;
  codigo_cliente: string | null;
  legal_name: string;
  cnpj: string | null;
  state: string | null;
};

type ConselhoRow = {
  id: string;
  company_id: string;
  sigla: string;
  uf: string;
  nome_outro: string | null;
  ativo: boolean;
  confirmado_em: string | null;
  justificativa_cnae: string | null;
};

export type LinhaPrevia = {
  companyId: string;
  empresa: string;
  codigo: string | null;
  conselho: string | null; // "CRM-RJ" ou null (sem conselho)
  sugestao: "CONFIRMAR" | "DISPENSAR" | "VERIFICAR";
  alertas: string[];
  novo: boolean; // conselho ainda não existe no cadastro (será criado como sugerido)
};

export type PreviaCampanha = {
  ano: number;
  jaGeradas: number;
  linhas: LinhaPrevia[];
  semReceita: number;
  porConselho: Record<string, number>;
  calendariosFaltando: string[];
};

const cnaesDe = (r: ReceitaRow | undefined) =>
  r ? [r.cnae_principal, ...(r.cnaes_secundarios ?? []).map((s) => s.codigo)].filter((c): c is string => !!c) : [];

async function dadosGeracao(db: Db, ano: number) {
  const [{ data: empresas }, { data: receita }, { data: conselhos }, { data: existentes }, { data: calendarios }] =
    await Promise.all([
      db.from("companies").select("id, codigo_cliente, legal_name, cnpj, state").eq("person_type", "PJ").eq("ativa", true),
      db.from("empresa_receita_cnpj").select("company_id, cnae_principal, cnaes_secundarios, qsa, matriz_filial, erro"),
      db.from("empresa_conselhos").select("id, company_id, sigla, uf, nome_outro, ativo, confirmado_em, justificativa_cnae"),
      db.from("legalizacao_ciclos").select("company_id, empresa_conselho_id").eq("tipo", "CONSELHO").eq("periodo", ano),
      db.from("conselho_calendarios").select("sigla, uf").eq("ano", ano),
    ]);
  return {
    empresas: (empresas ?? []) as EmpresaGeracao[],
    receita: new Map(((receita ?? []) as ReceitaRow[]).map((r) => [r.company_id, r])),
    conselhos: (conselhos ?? []) as ConselhoRow[],
    existentes: new Set((existentes ?? []).map((e) => `${e.company_id}|${e.empresa_conselho_id ?? ""}`)),
    calendarios: new Set((calendarios ?? []).map((c) => `${c.sigla}|${c.uf}`)),
  };
}

/** O que "Gerar obrigações de {ano}" vai criar — nada é gravado aqui. */
export async function previaCampanha(ano: number): Promise<PreviaCampanha> {
  const db = await createClient();
  const d = await dadosGeracao(db, ano);
  const linhas: LinhaPrevia[] = [];
  let semReceita = 0;

  for (const e of d.empresas) {
    const r = d.receita.get(e.id);
    if (!r || r.erro) semReceita++;
    const uf = (e.state ?? "RJ").toUpperCase();
    const sug = sugerirConselhos(cnaesDe(r));
    const doCadastro = d.conselhos.filter((c) => c.company_id === e.id);
    const ativos = doCadastro.filter((c) => c.ativo);

    // Conselhos que já estão no cadastro (ativos).
    for (const c of ativos) {
      if (d.existentes.has(`${e.id}|${c.id}`)) continue;
      const alertas: string[] = [];
      const aindaBate = sug.conselhos.some((s) => s.sigla === c.sigla);
      if (r && !r.erro && !aindaBate && SIGLAS_POR_CNAE.has(c.sigla)) alertas.push("CNAE atual não exige mais este conselho");
      if (!c.confirmado_em) alertas.push("Conselho sugerido pelo CNAE, ainda não conferido");
      linhas.push({
        companyId: e.id,
        empresa: e.legal_name,
        codigo: e.codigo_cliente,
        conselho: rotuloConselho(c),
        sugestao: alertas.length ? "VERIFICAR" : "CONFIRMAR",
        alertas,
        novo: false,
      });
    }
    // Conselhos novos que o CNAE pede (e que nunca foram cadastrados, nem
    // inativados — inativo = a equipe já disse que não precisa).
    for (const s of sug.conselhos) {
      if (doCadastro.some((c) => c.sigla === s.sigla)) continue;
      linhas.push({
        companyId: e.id,
        empresa: e.legal_name,
        codigo: e.codigo_cliente,
        conselho: `${s.sigla === "CRFA" ? "CRFa" : s.sigla}-${uf}`,
        sugestao: "CONFIRMAR",
        alertas: [
          doCadastro.length || d.existentes.size ? `CNAE novo: ${s.cnaes.join(", ")}` : `Pelo CNAE ${s.cnaes.join(", ")}`,
        ],
        novo: true,
      });
    }
    // Sem nenhum conselho: uma linha "sem conselho" para analisar e dispensar.
    const temConselho = ativos.length > 0 || sug.conselhos.some((s) => !doCadastro.some((c) => c.sigla === s.sigla));
    if (!temConselho && !d.existentes.has(`${e.id}|`)) {
      linhas.push({
        companyId: e.id,
        empresa: e.legal_name,
        codigo: e.codigo_cliente,
        conselho: null,
        sugestao: sug.ambiguos.length || !r || r.erro ? "VERIFICAR" : "DISPENSAR",
        alertas: sug.ambiguos.length
          ? [`CNAE de saúde sem conselho definido: ${sug.ambiguos.join("; ")}`]
          : !r || r.erro
            ? ["Sem leitura dos CNAEs na Receita"]
            : ["Nenhum CNAE de saúde"],
        novo: false,
      });
    }
  }

  const porConselho: Record<string, number> = {};
  const faltando = new Set<string>();
  for (const l of linhas) {
    const k = l.conselho ? l.conselho.split("-")[0] : "Sem conselho";
    porConselho[k] = (porConselho[k] ?? 0) + 1;
    if (l.conselho) {
      const [sig, uf] = l.conselho.split("-");
      const sigla = sig === "CRFa" ? "CRFA" : sig;
      if (!d.calendarios.has(`${sigla}|${uf}`)) faltando.add(l.conselho);
    }
  }

  return {
    ano,
    jaGeradas: d.existentes.size,
    linhas,
    semReceita,
    porConselho,
    calendariosFaltando: [...faltando].sort(),
  };
}

/** Cria os ciclos do ano (idempotente: só acrescenta o que falta). */
export async function gerarCampanha(ano: number, autor: string): Promise<{ criados: number; conselhosNovos: number }> {
  const db = await createClient();
  const d = await dadosGeracao(db, ano);
  let criados = 0;
  let conselhosNovos = 0;

  for (const e of d.empresas) {
    const r = d.receita.get(e.id);
    const uf = (e.state ?? "RJ").toUpperCase();
    const sug = sugerirConselhos(cnaesDe(r));
    const doCadastro = d.conselhos.filter((c) => c.company_id === e.id);

    // Conselhos sugeridos pelo CNAE que ainda não existem: cria como sugeridos.
    for (const s of sug.conselhos) {
      if (doCadastro.some((c) => c.sigla === s.sigla)) continue;
      const { data: novo, error } = await db
        .from("empresa_conselhos")
        .insert({
          company_id: e.id,
          sigla: s.sigla,
          uf,
          origem: "CNAE",
          justificativa_cnae: s.cnaes.join(", "),
        })
        .select("id, company_id, sigla, uf, nome_outro, ativo, confirmado_em, justificativa_cnae")
        .single();
      if (!error && novo) {
        doCadastro.push(novo as ConselhoRow);
        conselhosNovos++;
      }
    }

    const ativos = doCadastro.filter((c) => c.ativo);
    const linhas: Record<string, unknown>[] = [];
    for (const c of ativos) {
      if (d.existentes.has(`${e.id}|${c.id}`)) continue;
      const alertas: string[] = [];
      const aindaBate = sug.conselhos.some((s) => s.sigla === c.sigla);
      if (r && !r.erro && !aindaBate && SIGLAS_POR_CNAE.has(c.sigla)) alertas.push("CNAE atual não exige mais este conselho");
      if (!c.confirmado_em) alertas.push(`Sugerido pelo CNAE ${c.justificativa_cnae ?? ""}`.trim());
      linhas.push({
        company_id: e.id,
        tipo: "CONSELHO",
        periodo: ano,
        empresa_conselho_id: c.id,
        analise_sugestao: alertas.some((a) => a.startsWith("CNAE atual")) ? "VERIFICAR" : "CONFIRMAR",
        analise_alertas: alertas,
      });
    }
    if (ativos.length === 0 && !d.existentes.has(`${e.id}|`)) {
      linhas.push({
        company_id: e.id,
        tipo: "CONSELHO",
        periodo: ano,
        empresa_conselho_id: null,
        analise_sugestao: sug.ambiguos.length || !r || r.erro ? "VERIFICAR" : "DISPENSAR",
        analise_alertas: sug.ambiguos.length
          ? [`CNAE de saúde sem conselho definido: ${sug.ambiguos.join("; ")}`]
          : !r || r.erro
            ? ["Sem leitura dos CNAEs na Receita"]
            : ["Nenhum CNAE de saúde"],
      });
    }
    if (!linhas.length) continue;

    const { data: inseridos, error } = await db.from("legalizacao_ciclos").insert(linhas).select("id");
    if (error) throw new Error(`Falha ao gerar a empresa ${e.codigo_cliente ?? e.legal_name}: ${error.message}`);
    criados += inseridos?.length ?? 0;
    if (inseridos?.length) {
      await db
        .from("legalizacao_ciclo_eventos")
        .insert(inseridos.map((i) => ({ ciclo_id: i.id, acao: "GERADO", passo_para: "ANALISE", autor, detalhe: `Campanha ${ano}` })));
    }
  }
  return { criados, conselhosNovos };
}

// ---------------------------------------------------------------------------
// Pré-classificação da redução (passo 2)

/** Recalcula a prévia da redução dos ciclos do ano cujo calendário tem janela. */
export async function recalcularPreviasReducao(ano: number, cicloIds?: string[]) {
  const db = await createClient();
  let q = db
    .from("legalizacao_ciclos")
    .select("id, company_id, empresa_conselho_id, conselho:empresa_conselhos(sigla, uf)")
    .eq("tipo", "CONSELHO")
    .eq("periodo", ano)
    .not("empresa_conselho_id", "is", null);
  if (cicloIds?.length) q = q.in("id", cicloIds);
  const [{ data: ciclos }, { data: cal }] = await Promise.all([
    q,
    db.from("conselho_calendarios").select("sigla, uf, reducao_inicio").eq("ano", ano).not("reducao_inicio", "is", null),
  ]);
  const comReducao = new Set((cal ?? []).map((c) => `${c.sigla}|${c.uf}`));
  const temJanela = (c: { conselho: unknown }) => {
    const cons = c.conselho as { sigla: string; uf: string } | null;
    return !!cons && comReducao.has(`${cons.sigla}|${cons.uf}`);
  };
  const alvo = (ciclos ?? []).filter(temJanela);
  // Conselho sem janela (ou janela apagada): quem ainda está na análise não passa pela redução.
  const semJanela = (ciclos ?? []).filter((c) => !temJanela(c)).map((c) => c.id as string);
  if (semJanela.length) {
    await db.from("legalizacao_ciclos").update({ reducao_aplica: false }).in("id", semJanela).eq("passo", "ANALISE");
  }
  if (!alvo.length) return 0;

  const companyIds = [...new Set(alvo.map((c) => c.company_id as string))];
  const [{ data: receita }, { data: empresas }, { data: notas }, { data: anteriores }] = await Promise.all([
    db.from("empresa_receita_cnpj").select("company_id, cnae_principal, cnaes_secundarios, qsa, matriz_filial, erro").in("company_id", companyIds),
    db.from("companies").select("id, cnpj"),
    db
      .from("notas_distribuidas")
      .select("company_id, prestador_cnpj, codigo_trib_nacional")
      .in("company_id", companyIds)
      .eq("direcao", "entrada")
      .eq("cancelada", false)
      .gte("data_emissao", `${ano - 1}-01-01`)
      .lt("data_emissao", `${ano}-01-01`)
      .or("codigo_trib_nacional.like.0401%,codigo_trib_nacional.like.0403%"),
    db
      .from("legalizacao_ciclos")
      .select("empresa_conselho_id, passo, pendencia_motivo")
      .eq("tipo", "CONSELHO")
      .eq("periodo", ano - 1),
  ]);

  const rec = new Map(((receita ?? []) as ReceitaRow[]).map((r) => [r.company_id, r]));
  const raizDe = (c: string | null) => (c ?? "").replace(/\D/g, "").slice(0, 8);
  const cnpjDe = new Map((empresas ?? []).map((e) => [e.id as string, (e.cnpj as string | null) ?? null]));
  const raizes = new Map<string, number>();
  for (const e of empresas ?? []) {
    const r = raizDe(e.cnpj);
    if (r.length === 8) raizes.set(r, (raizes.get(r) ?? 0) + 1);
  }
  const notasPor = new Map<string, number>();
  for (const n of notas ?? []) {
    if (raizDe(n.prestador_cnpj) === raizDe(cnpjDe.get(n.company_id) ?? null)) continue; // a própria empresa
    notasPor.set(n.company_id, (notasPor.get(n.company_id) ?? 0) + 1);
  }
  const anterior = new Map((anteriores ?? []).map((a) => [a.empresa_conselho_id as string, a]));

  for (const c of alvo) {
    const r = rec.get(c.company_id);
    const raiz = raizDe(cnpjDe.get(c.company_id) ?? null);
    const ant = anterior.get(c.empresa_conselho_id as string);
    const { previa, motivos } = previaReducao({
      cnaes: cnaesDe(r),
      qtdSocios: r && !r.erro ? (r.qsa ?? []).length : null,
      temFilial: r?.matriz_filial === "FILIAL" || (raizes.get(raiz) ?? 0) > 1,
      notasServicoMedicoTomado: notasPor.get(c.company_id) ?? 0,
      anoAnterior: ant ? { concluido: ant.passo === "CONCLUIDO", pendencia: ant.pendencia_motivo } : null,
    });
    await db
      .from("legalizacao_ciclos")
      .update({ reducao_aplica: true, reducao_previa: previa, reducao_previa_motivos: motivos })
      .eq("id", c.id);
  }
  return alvo.length;
}

// ---------------------------------------------------------------------------
// Painel da aba

export type Calendario = {
  id: string;
  sigla: string;
  uf: string;
  ano: number;
  nome: string | null;
  vencimento: string;
  reducao_inicio: string | null;
  reducao_fim: string | null;
  link_portal: string | null;
  observacao: string | null;
};

export type LinhaCiclo = {
  id: string;
  companyId: string;
  codigo: string | null;
  empresa: string;
  cnpj: string | null;
  conselhoId: string | null;
  conselho: string | null; // "CRM-RJ"
  sigla: string | null;
  inscricao: string | null;
  conselhoConfirmado: boolean;
  temAcesso: boolean;
  passo: PassoOuFim;
  pulaReducao: boolean;
  analiseSugestao: string | null;
  alertas: string[];
  pendencia: string | null;
  dispensaMotivo: string | null;
  dispensadoEm?: string | null;
  dispensadoPor?: string | null;
  reducaoPrevia: string | null;
  reducaoMotivos: string[];
  reducaoSituacao: string | null;
  reducaoProtocolo: string | null;
  boletoValor: number | null;
  boletoVencimento: string | null;
  temBoleto: boolean;
  enviadoEm: string | null;
  envioMeio: string | null;
  pagoEm: string | null;
  temCertificado: boolean;
  /** Dias até o próximo prazo que vale para o passo (redução, boleto, vencimento). */
  prazoDias: number | null;
  prazoRotulo: string | null;
  atrasado: boolean;
  ultimaMov: string;
};

export type FiltroPasso = Passo | "PENDENCIA" | "CONCLUIDO" | "DISPENSADO" | "TODOS";

export type ParametrosConselho = { ano: number; p: FiltroPasso; c: string; q: string; item: string | null };

export function lerParametrosConselho(sp: Record<string, string | string[] | undefined>, anoPadrao: number): ParametrosConselho {
  const um = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) ?? "";
  const ano = Number(um(sp.ano)) || anoPadrao;
  const pBruto = um(sp.p).toUpperCase();
  const p = (["TODOS", "PENDENCIA", "CONCLUIDO", "DISPENSADO", ...PASSOS] as string[]).includes(pBruto)
    ? (pBruto as FiltroPasso)
    : "ANALISE";
  return { ano, p, c: um(sp.c).toUpperCase(), q: um(sp.q).trim(), item: um(sp.item) || null };
}

/** Ano da campanha "atual": a partir de outubro, já é a do ano seguinte. */
export function anoCampanhaPadrao(hoje = hojeSaoPaulo()): number {
  const ano = +hoje.slice(0, 4);
  return +hoje.slice(5, 7) >= 10 ? ano + 1 : ano;
}

export async function carregarPainelConselho(p: ParametrosConselho) {
  const db = await createClient();
  const hoje = hojeSaoPaulo();

  const [{ data: ciclos }, { data: calendarios }, { data: anos }] = await Promise.all([
    db
      .from("legalizacao_ciclos")
      .select(
        "id, company_id, empresa_conselho_id, passo, analise_sugestao, analise_alertas, pendencia_motivo, dispensa_motivo, reducao_aplica, reducao_previa, reducao_previa_motivos, reducao_situacao, reducao_protocolo, boleto_valor, boleto_vencimento, boleto_blob_pathname, enviado_em, envio_meio, pago_em, certificado_blob_pathname, updated_at, company:companies(codigo_cliente, legal_name, cnpj), conselho:empresa_conselhos(sigla, uf, nome_outro, inscricao, confirmado_em, senha_cofre_id)",
      )
      .eq("tipo", "CONSELHO")
      .eq("periodo", p.ano)
      .limit(5000),
    db.from("conselho_calendarios").select("*").eq("ano", p.ano).order("sigla"),
    db.from("legalizacao_ciclos").select("periodo").eq("tipo", "CONSELHO").limit(10000),
  ]);

  const cal = (calendarios ?? []) as Calendario[];
  const calDe = new Map(cal.map((c) => [`${c.sigla}|${c.uf}`, c]));

  type C = { sigla: string; uf: string; nome_outro: string | null; inscricao: string | null; confirmado_em: string | null; senha_cofre_id: string | null };
  type E = { codigo_cliente: string | null; legal_name: string; cnpj: string | null };

  const todas: LinhaCiclo[] = (ciclos ?? []).map((r) => {
    const cons = r.conselho as unknown as C | null;
    const emp = r.company as unknown as E;
    const calendario = cons ? calDe.get(`${cons.sigla}|${cons.uf}`) : undefined;
    const passo = r.passo as PassoOuFim;

    let prazoData: string | null = null;
    let prazoRotulo: string | null = null;
    if (calendario) {
      if (passo === "REDUCAO" && calendario.reducao_fim) {
        prazoData = calendario.reducao_fim;
        prazoRotulo = "redução fecha";
      } else if (passo === "PAGAMENTO" && r.boleto_vencimento) {
        prazoData = r.boleto_vencimento;
        prazoRotulo = "boleto vence";
      } else if (passo !== "CONCLUIDO" && passo !== "DISPENSADO" && passo !== "CERTIFICADO") {
        prazoData = calendario.vencimento;
        prazoRotulo = "anuidade vence";
      }
    }
    const prazoDias = prazoData ? diasAte(hoje, prazoData) : null;

    const alertas = r.passo === "ANALISE" ? [...((r.analise_alertas as string[]) ?? [])] : [];
    if (cons && !calendario) alertas.push("Calendário do conselho não definido");
    if (cons && !cons.inscricao && passo !== "ANALISE" && passo !== "DISPENSADO") alertas.push("Sem nº de inscrição");
    if (cons && !cons.senha_cofre_id && (passo === "BOLETO" || passo === "CERTIFICADO")) alertas.push("Sem acesso ao portal no cofre");

    return {
      id: r.id,
      companyId: r.company_id,
      codigo: emp?.codigo_cliente ?? null,
      empresa: emp?.legal_name ?? "—",
      cnpj: emp?.cnpj ?? null,
      conselhoId: r.empresa_conselho_id,
      conselho: cons ? rotuloConselho(cons) : null,
      sigla: cons?.sigla ?? null,
      inscricao: cons?.inscricao ?? null,
      conselhoConfirmado: !!cons?.confirmado_em,
      temAcesso: !!cons?.senha_cofre_id,
      passo,
      pulaReducao: !r.reducao_aplica,
      analiseSugestao: r.analise_sugestao,
      alertas,
      pendencia: r.pendencia_motivo,
      dispensaMotivo: r.dispensa_motivo,
      reducaoPrevia: r.reducao_previa,
      reducaoMotivos: (r.reducao_previa_motivos as string[]) ?? [],
      reducaoSituacao: r.reducao_situacao,
      reducaoProtocolo: r.reducao_protocolo,
      boletoValor: r.boleto_valor != null ? Number(r.boleto_valor) : null,
      boletoVencimento: r.boleto_vencimento,
      temBoleto: !!r.boleto_blob_pathname,
      enviadoEm: r.enviado_em,
      envioMeio: r.envio_meio,
      pagoEm: r.pago_em,
      temCertificado: !!r.certificado_blob_pathname,
      prazoDias,
      prazoRotulo,
      atrasado: prazoDias != null && prazoDias < 0,
      ultimaMov: r.updated_at,
    };
  });

  // Quem dispensou e quando (para revisar dispensas feitas por engano).
  const idsDispensados = todas.filter((l) => l.passo === "DISPENSADO").map((l) => l.id);
  if (idsDispensados.length) {
    const { data: evs } = await db
      .from("legalizacao_ciclo_eventos")
      .select("ciclo_id, created_at, autor:profiles(full_name)")
      .eq("acao", "DISPENSADO")
      .in("ciclo_id", idsDispensados)
      .order("created_at", { ascending: true });
    const ultimo = new Map<string, { em: string; por: string | null }>();
    for (const e of evs ?? []) {
      ultimo.set(e.ciclo_id as string, {
        em: e.created_at as string,
        por: (e.autor as unknown as { full_name: string | null } | null)?.full_name ?? null,
      });
    }
    for (const l of todas) {
      const u = ultimo.get(l.id);
      if (u) {
        l.dispensadoEm = u.em;
        l.dispensadoPor = u.por;
      }
    }
  }

  // Contagens do funil (independentes do filtro de passo; respeitam o conselho).
  const doConselho = p.c ? todas.filter((l) => l.sigla === p.c || (p.c === "SEM" && !l.sigla)) : todas;
  const funil = Object.fromEntries(
    [...PASSOS, "CONCLUIDO", "DISPENSADO"].map((k) => [
      k,
      {
        total: doConselho.filter((l) => l.passo === k).length,
        atrasados: doConselho.filter((l) => l.passo === k && l.atrasado).length,
      },
    ]),
  ) as Record<PassoOuFim, { total: number; atrasados: number }>;
  const pendencias = doConselho.filter((l) => l.pendencia && l.passo !== "CONCLUIDO" && l.passo !== "DISPENSADO").length;

  const noPasso = (l: LinhaCiclo) => {
    if (p.p === "TODOS") return true;
    if (p.p === "PENDENCIA") return !!l.pendencia && l.passo !== "CONCLUIDO" && l.passo !== "DISPENSADO";
    return l.passo === p.p;
  };
  // Filtros por conselho: total no ano (ordem) e quantos há no passo aberto
  // (é o número que aparece — o que o clique vai mostrar).
  const porSigla: Record<string, number> = {};
  const porSiglaNoPasso: Record<string, number> = {};
  for (const l of todas) {
    const k = l.sigla ?? "SEM";
    porSigla[k] = (porSigla[k] ?? 0) + 1;
    if (noPasso(l)) porSiglaNoPasso[k] = (porSiglaNoPasso[k] ?? 0) + 1;
  }

  // Progresso por conselho (linha do tempo).
  const progresso = cal.map((c) => {
    const ls = todas.filter((l) => l.sigla === c.sigla && l.conselho?.endsWith(`-${c.uf}`));
    const ativos = ls.filter((l) => l.passo !== "DISPENSADO");
    return {
      calendario: c,
      total: ativos.length,
      analisados: ativos.filter((l) => l.passo !== "ANALISE").length,
      pagos: ativos.filter((l) => ["CERTIFICADO", "CONCLUIDO"].includes(l.passo)).length,
      concluidos: ativos.filter((l) => l.passo === "CONCLUIDO").length,
    };
  });
  const conselhosSemCalendario = [
    ...new Set(todas.filter((l) => l.alertas.includes("Calendário do conselho não definido")).map((l) => l.conselho!)),
  ].sort();

  // Filtro da tabela.
  const termo = p.q.toLowerCase();
  const digitos = p.q.replace(/\D/g, "");
  const linhas = doConselho
    .filter(noPasso)
    .filter(
      (l) =>
        !termo ||
        l.empresa.toLowerCase().includes(termo) ||
        (l.codigo ?? "").toLowerCase() === termo ||
        (digitos.length >= 4 && (l.cnpj ?? "").replace(/\D/g, "").includes(digitos)),
    )
    .sort((a, b) => {
      // Ordem do código do cliente (pedido de 21/12/2026); empresa com mais de
      // um conselho fica junta, em ordem de sigla. Sem código vai para o fim.
      const c = (a.codigo ?? "zzzz").localeCompare(b.codigo ?? "zzzz", "pt-BR", { numeric: true });
      if (c) return c;
      return (a.conselho ?? "").localeCompare(b.conselho ?? "", "pt-BR");
    });

  const anosExistentes = [...new Set((anos ?? []).map((a) => a.periodo as number))].sort();
  const cobertura = todas.length ? await coberturaCampanha(db, todas) : null;
  const total = todas.length;
  const analisados = todas.filter((l) => l.passo !== "ANALISE").length;
  const obrigatorios = todas.filter((l) => l.passo !== "DISPENSADO" && l.passo !== "ANALISE");
  const concluidos = todas.filter((l) => l.passo === "CONCLUIDO").length;

  return {
    hoje,
    linhas,
    funil,
    pendencias,
    porSigla,
    porSiglaNoPasso,
    progresso,
    conselhosSemCalendario,
    anosExistentes,
    cobertura,
    totais: { total, analisados, obrigatorios: obrigatorios.length, concluidos },
  };
}

export type Cobertura = {
  pjAtivas: number;
  /** PJ ativa sem nenhuma obrigação no ano (cliente novo depois da geração). */
  empresasFora: { codigo: string | null; empresa: string }[];
  /** Conselho ativo no cadastro sem obrigação no ano (acrescentado depois). */
  conselhosFora: { codigo: string | null; empresa: string; conselho: string }[];
  /** Empresa inativada com obrigação ainda em andamento. */
  inativasEmAndamento: { codigo: string | null; empresa: string; conselho: string | null }[];
};

/** Confere se a campanha do ano cobre todas as PJ ativas e todos os conselhos do cadastro. */
async function coberturaCampanha(db: Db, todas: LinhaCiclo[]): Promise<Cobertura> {
  const [{ data: empresas }, { data: conselhos }] = await Promise.all([
    db.from("companies").select("id, codigo_cliente, legal_name, ativa, person_type").eq("person_type", "PJ").limit(5000),
    db.from("empresa_conselhos").select("id, company_id, sigla, uf, nome_outro").eq("ativo", true).limit(5000),
  ]);
  const comCiclo = new Set(todas.map((l) => l.companyId));
  const conselhoComCiclo = new Set(todas.map((l) => l.conselhoId).filter(Boolean));
  const emp = new Map((empresas ?? []).map((e) => [e.id as string, e]));
  const ordem = (a: { codigo: string | null }, b: { codigo: string | null }) =>
    (a.codigo ?? "zzzz").localeCompare(b.codigo ?? "zzzz", "pt-BR", { numeric: true });

  const ativas = (empresas ?? []).filter((e) => e.ativa);
  return {
    pjAtivas: ativas.length,
    empresasFora: ativas
      .filter((e) => !comCiclo.has(e.id))
      .map((e) => ({ codigo: e.codigo_cliente, empresa: e.legal_name }))
      .sort(ordem),
    conselhosFora: (conselhos ?? [])
      .filter((c) => emp.get(c.company_id)?.ativa && comCiclo.has(c.company_id) && !conselhoComCiclo.has(c.id))
      .map((c) => ({ codigo: emp.get(c.company_id)!.codigo_cliente, empresa: emp.get(c.company_id)!.legal_name, conselho: rotuloConselho(c) }))
      .sort(ordem),
    inativasEmAndamento: todas
      .filter((l) => emp.get(l.companyId)?.ativa === false && l.passo !== "CONCLUIDO" && l.passo !== "DISPENSADO")
      .map((l) => ({ codigo: l.codigo, empresa: l.empresa, conselho: l.conselho }))
      .sort(ordem),
  };
}

export type Evento = { id: string; acao: string; passo_de: string | null; passo_para: string | null; detalhe: string | null; created_at: string; autor: string | null };

/** Detalhe de um ciclo para o painel lateral: eventos e anos anteriores. */
export async function carregarDetalheCiclo(cicloId: string) {
  const db = await createClient();
  const { data: ciclo } = await db
    .from("legalizacao_ciclos")
    .select("*, company:companies(id, codigo_cliente, legal_name, cnpj), conselho:empresa_conselhos(*)")
    .eq("id", cicloId)
    .maybeSingle();
  if (!ciclo) return null;

  const cons = ciclo.conselho as { id: string; sigla: string; uf: string; senha_cofre_id: string | null } | null;
  const [{ data: eventos }, { data: historico }, { data: calendario }, { data: cofre }, { data: irmas }] = await Promise.all([
    db
      .from("legalizacao_ciclo_eventos")
      .select("id, acao, passo_de, passo_para, detalhe, created_at, autor:profiles(full_name)")
      .eq("ciclo_id", cicloId)
      .order("created_at", { ascending: false })
      .limit(50),
    cons
      ? db
          .from("legalizacao_ciclos")
          .select("id, periodo, passo, reducao_situacao, boleto_valor, pago_em, certificado_nome_arquivo")
          .eq("empresa_conselho_id", cons.id)
          .neq("id", cicloId)
          .order("periodo", { ascending: false })
      : Promise.resolve({ data: [] }),
    cons
      ? db.from("conselho_calendarios").select("*").eq("sigla", cons.sigla).eq("uf", cons.uf).eq("ano", ciclo.periodo).maybeSingle()
      : Promise.resolve({ data: null }),
    cons?.senha_cofre_id
      ? db.from("senhas_cofre").select("id, servico, usuario").eq("id", cons.senha_cofre_id).maybeSingle()
      : Promise.resolve({ data: null }),
    // Outras obrigações da mesma empresa no mesmo ano (ex.: CRM e CRO).
    db
      .from("legalizacao_ciclos")
      .select("id, passo, conselho:empresa_conselhos(sigla, uf, nome_outro)")
      .eq("company_id", ciclo.company_id)
      .eq("tipo", "CONSELHO")
      .eq("periodo", ciclo.periodo)
      .neq("id", cicloId),
  ]);

  return {
    ciclo,
    eventos: (eventos ?? []).map((e) => ({
      id: e.id,
      acao: e.acao,
      passo_de: e.passo_de,
      passo_para: e.passo_para,
      detalhe: e.detalhe,
      created_at: e.created_at,
      autor: (e.autor as unknown as { full_name: string | null } | null)?.full_name ?? null,
    })) as Evento[],
    historico: historico ?? [],
    calendario: (calendario as Calendario | null) ?? null,
    cofre: cofre as { id: string; servico: string; usuario: string | null } | null,
    irmas: (irmas ?? []).map((i) => {
      const c = i.conselho as unknown as { sigla: string; uf: string; nome_outro: string | null } | null;
      return { id: i.id as string, passo: i.passo as PassoOuFim, conselho: c ? rotuloConselho(c) : "Sem conselho" };
    }),
  };
}
