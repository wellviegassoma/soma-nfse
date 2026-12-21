import "server-only";
import { createClient } from "@/lib/supabase/server";
import { hojeSaoPaulo } from "@/app/legalizacao/processos/status";
import { diasAte } from "@/lib/conselho-classe-regras";
import { urlFichaCnes } from "@/lib/cnes-datasus";
import {
  CFG,
  ITENS_ALTERACAO_ALVARA,
  PASSOS_VIG,
  calcularVencimento,
  naoVence,
  sugerirVigilancia,
  temCnaeSaude as temSaude,
  type LicencaAnterior,
  type PassoVig,
  type PassoVigOuFim,
  type RegraMunicipio,
  type TipoCiclo,
} from "@/lib/vigilancia-regras";

// Módulos por município — Vigilância Sanitária (docs/vigilancia-sanitaria.md)
// e Alvará de Funcionamento (docs/alvara-funcionamento.md): geração da
// campanha anual (todos os clientes ativos, PJ e PF), vencimento por
// município, sincronia com o SEI (Petrópolis) e o painel da aba.

type Db = Awaited<ReturnType<typeof createClient>>;
export const TIPO_DOC_VIGILANCIA = "Vigilância Sanitária";

type Empresa = {
  id: string;
  codigo_cliente: string | null;
  legal_name: string;
  person_type: "PJ" | "PF";
  cnpj: string | null;
  cpf: string | null;
  cnpj_tecnico: string | null;
  municipality_ibge_code: string | null;
  municipality_name: string | null;
  state: string | null;
  ativa: boolean;
};

type Estab = {
  alvara_numero: string | null;
  alvara_emissao: string | null;
  cnes: string;
  id?: string;
  desativado: boolean;
  ultima_atualizacao?: string | null;
};
type SeiProc = { id: string; company_id: string; numero: string; situacao: string; data_geracao: string | null; ultimo_andamento_em: string | null };
type Passado = {
  licenca_emissao: string | null;
  licenca_validade: string | null;
  concluido_em: string | null;
  cnes_executor?: string | null;
  cnes_parceiro?: string | null;
};
type Alteracao = { company_id: string; id: string; data_conclusao: string; alteracao_itens: string[] };

export async function tipoDocId(db: Db, tipo: TipoCiclo = "VIGILANCIA"): Promise<string | null> {
  const { data } = await db.from("legalizacao_tipos_documento").select("id").eq("nome", CFG[tipo].tipoDocNome).maybeSingle();
  return (data?.id as string) ?? null;
}

/** Tudo o que a geração, o vencimento e o painel precisam, numa leva só. */
async function contexto(db: Db, tipo: TipoCiclo) {
  const tipoId = await tipoDocId(db, tipo);
  const [{ data: empresas }, { data: regras }, { data: licencas }, { data: cnes }, { data: sei }, { data: receita }, { data: alteracoes }] =
    await Promise.all([
      db
        .from("companies")
        .select("id, codigo_cliente, legal_name, person_type, cnpj, cpf, cnpj_tecnico, municipality_ibge_code, municipality_name, state, ativa")
        .limit(5000),
      tipoId ? db.from("legalizacao_regras_vencimento").select("*").eq("tipo_id", tipoId) : Promise.resolve({ data: [] }),
      tipoId
        ? db
            .from("legalizacao_documentos")
            .select("company_id, numero, data_emissao, data_vencimento, nome_arquivo, created_at")
            .eq("tipo_id", tipoId)
        : Promise.resolve({ data: [] }),
      db.from("cnes_consultas").select("company_id, encontrado, estabelecimentos"),
      db
        .from("sei_processos")
        .select("id, company_id, numero, situacao, data_geracao, ultimo_andamento_em")
        .ilike("tipo", tipo === "ALVARA" ? "%ALVAR%" : "%SANIT%")
        .not("company_id", "is", null),
      db.from("empresa_receita_cnpj").select("company_id, cnae_principal, cnaes_secundarios, erro"),
      tipo === "ALVARA"
        ? db
            .from("legalizacao_processos")
            .select("id, company_id, data_conclusao, alteracao_itens")
            .eq("tipo_processo", "ALTERACAO")
            .not("data_conclusao", "is", null)
            .not("company_id", "is", null)
            .overlaps("alteracao_itens", ITENS_ALTERACAO_ALVARA)
        : Promise.resolve({ data: [] }),
    ]);

  const regraPorIbge = new Map<string, RegraMunicipio>();
  let regraPadrao: RegraMunicipio | null = null;
  for (const r of (regras ?? []) as RegraMunicipio[]) {
    if (r.municipality_ibge_code) regraPorIbge.set(r.municipality_ibge_code, r);
    else regraPadrao = r;
  }
  const seiPor = new Map<string, SeiProc[]>();
  for (const s of (sei ?? []) as SeiProc[]) seiPor.set(s.company_id, [...(seiPor.get(s.company_id) ?? []), s]);
  for (const l of seiPor.values()) l.sort((a, b) => (b.data_geracao ?? "").localeCompare(a.data_geracao ?? ""));
  const altPor = new Map<string, Alteracao>();
  for (const a of (alteracoes ?? []) as Alteracao[]) {
    const atual = altPor.get(a.company_id);
    if (!atual || a.data_conclusao > atual.data_conclusao) altPor.set(a.company_id, a);
  }

  return {
    tipo,
    tipoId,
    empresas: (empresas ?? []) as Empresa[],
    regraDe: (ibge: string | null) => (ibge && regraPorIbge.get(ibge)) || regraPadrao,
    regras: (regras ?? []) as RegraMunicipio[],
    licenca: new Map((licencas ?? []).map((l) => [l.company_id as string, l])),
    cnes: new Map(
      (cnes ?? []).map((c) => [c.company_id as string, { encontrado: !!c.encontrado, estab: (c.estabelecimentos ?? []) as Estab[] }]),
    ),
    sei: seiPor,
    receita: new Map((receita ?? []).map((r) => [r.company_id as string, r])),
    alteracao: altPor,
  };
}
type Ctx = Awaited<ReturnType<typeof contexto>>;

/**
 * Documento anterior: obrigação do ano passado → documento cadastrado →
 * (só Vigilância) alvará sanitário informado no CNES.
 */
function licencaAnterior(ctx: Ctx, companyId: string, anoPassado?: Passado | null): LicencaAnterior {
  const doc = CFG[ctx.tipo].doc;
  if (anoPassado?.licenca_emissao || anoPassado?.licenca_validade)
    return { emissao: anoPassado.licenca_emissao, validade: anoPassado.licenca_validade, origem: `${doc} do ano anterior` };
  const l = ctx.licenca.get(companyId);
  if (l && (l.data_emissao || l.data_vencimento)) return { emissao: l.data_emissao, validade: l.data_vencimento, origem: `${doc} cadastrada` };
  // Alvará anexado sem datas (os 105 antigos): vale como documento, com a data em que foi anexado.
  if (l && ctx.tipo === "ALVARA") return { emissao: null, validade: null, origem: "alvará cadastrado (sem datas)" };
  if (ctx.tipo === "VIGILANCIA") {
    const alvaras = (ctx.cnes.get(companyId)?.estab ?? []).filter((e) => e.alvara_emissao).sort((a, b) => b.alvara_emissao!.localeCompare(a.alvara_emissao!));
    if (alvaras[0]) return { emissao: alvaras[0].alvara_emissao, validade: null, origem: "alvará informado no CNES" };
  }
  return null;
}

/** Data de referência do documento anterior (para comparar com a alteração contratual). */
function dataDoAnterior(ctx: Ctx, companyId: string, anoPassado: Passado | null): string | null {
  if (anoPassado?.licenca_emissao) return anoPassado.licenca_emissao;
  if (anoPassado?.concluido_em) return anoPassado.concluido_em.slice(0, 10);
  const l = ctx.licenca.get(companyId);
  return (l?.data_emissao as string | null) ?? ((l?.created_at as string | undefined)?.slice(0, 10) ?? null);
}

function cnaesDe(ctx: Ctx, companyId: string): string[] {
  const r = ctx.receita.get(companyId);
  if (!r) return [];
  return [r.cnae_principal, ...((r.cnaes_secundarios as { codigo: string }[]) ?? []).map((s) => s.codigo)].filter((c): c is string => !!c);
}

const ITEM_TEXTO: Record<string, string> = { ENDERECO: "endereço", ATIVIDADE: "atividade", DENOMINACAO: "denominação" };
const textoAlteracao = (a: Alteracao) =>
  `Alteração contratual concluída em ${a.data_conclusao.split("-").reverse().join("/")}: ${a.alteracao_itens
    .filter((i) => ITENS_ALTERACAO_ALVARA.includes(i))
    .map((i) => ITEM_TEXTO[i] ?? i)
    .join(", ")}`;

/**
 * Situação do Alvará no ano: EM_DIA (já tem alvará válido, sem trabalho) ou
 * ANALISE com o motivo (renovação, sem alvará, alteração contratual).
 */
function situacaoAlvara(ctx: Ctx, e: Empresa, ano: number, anoPassado: Passado | null) {
  const regra = ctx.regraDe(e.municipality_ibge_code);
  const ant = licencaAnterior(ctx, e.id, anoPassado);
  const { vence, origem } = calcularVencimento(regra, ano, ant);
  const alt = ctx.alteracao.get(e.id);
  const dataAnt = ant ? dataDoAnterior(ctx, e.id, anoPassado) : null;
  const desatualizado = !!alt && !!ant && (!dataAnt || alt.data_conclusao > dataAnt);

  let passo: "EM_DIA" | "ANALISE" = "ANALISE";
  let motivo: "EM_DIA" | "RENOVACAO" | "SEM_ALVARA" | "ALTERACAO" | "ANALISE" = "ANALISE";
  let sugestao: "CONFIRMAR" | "VERIFICAR" | "DISPENSAR" = "VERIFICAR";
  const alertas: string[] = [];
  if (!ant) {
    motivo = "SEM_ALVARA";
    alertas.push(e.person_type === "PF" ? "Sem alvará no sistema (autônomo) — conferir" : "Sem alvará no sistema — conferir");
  } else if (desatualizado) {
    motivo = "ALTERACAO";
    sugestao = "CONFIRMAR";
    alertas.push(textoAlteracao(alt!));
  } else if (!regra) {
    alertas.push("Tem alvará anexado");
  } else if (naoVence(regra, ant) || (vence && vence > `${ano}-12-31`)) {
    passo = "EM_DIA";
    motivo = "EM_DIA";
    alertas.push(vence ? `Alvará válido até ${vence.split("-").reverse().join("/")}` : "Alvará indeterminado: não vence");
  } else {
    motivo = "RENOVACAO";
    sugestao = "CONFIRMAR";
    alertas.push(vence ? `Alvará vence em ${vence.split("-").reverse().join("/")}` : "Vencimento desconhecido — conferir");
  }
  if (!regra) alertas.push(`Calendário de ${e.municipality_name ?? "município"} a definir`);
  return { passo, motivo, sugestao, alertas: [...new Set(alertas)], vence, origem, alt: desatualizado ? alt! : null, regra };
}

/**
 * CNES: a situação vem do DataSUS (cnes_consultas + licença CNES que a
 * consulta mantém, com última atualização e vencimento = +6 meses).
 */
function situacaoCnes(ctx: Ctx, e: Empresa) {
  const regra = ctx.regraDe(e.municipality_ibge_code);
  const antecedencia = regra?.antecedencia_dias ?? 30;
  const c = ctx.cnes.get(e.id);
  const doc = ctx.licenca.get(e.id);
  const ult = (doc?.data_emissao as string | null) ?? null;
  const vence = (doc?.data_vencimento as string | null) ?? null;
  const estab = c?.estab ?? [];
  const desativado = estab.length > 0 && estab.every((x) => x.desativado);
  const hoje = hojeSaoPaulo();
  const br = (d: string) => d.split("-").reverse().join("/");

  if (c?.encontrado && estab.length) {
    if (desativado)
      return { passo: "DOCUMENTOS" as const, motivo: "RENOVACAO", sugestao: "CONFIRMAR", alertas: ["Desativado no DataSUS: reativar"], vence, ult, origem: "CNES desativado" };
    const dias = vence ? diasAte(hoje, vence) : null;
    if (dias != null && dias > antecedencia)
      return { passo: "EM_DIA" as const, motivo: "EM_DIA", sugestao: "CONFIRMAR", alertas: [`Atualizado em ${ult ? br(ult) : "—"}`], vence, ult, origem: "6 meses após a atualização" };
    return {
      passo: "DOCUMENTOS" as const,
      motivo: "RENOVACAO",
      sugestao: "CONFIRMAR",
      alertas: [vence ? (dias! < 0 ? `Vencido em ${br(vence)}` : `Vence em ${br(vence)}`) : "Sem data de atualização no DataSUS"],
      vence,
      ult,
      origem: "6 meses após a atualização",
    };
  }
  if (!c || c.encontrado == null)
    return { passo: "ANALISE" as const, motivo: "ANALISE", sugestao: "VERIFICAR", alertas: ["Ainda não consultado no DataSUS"], vence: null, ult: null, origem: "Não consultado" };
  if (e.person_type === "PF")
    return { passo: "ANALISE" as const, motivo: "SEM_ALVARA", sugestao: "VERIFICAR", alertas: ["Sem CNES no DataSUS (PF) — conferir"], vence: null, ult: null, origem: "Sem CNES" };
  const r = ctx.receita.get(e.id);
  if (!r || r.erro || temSaude(cnaesDe(ctx, e.id)))
    return { passo: "ANALISE" as const, motivo: "SEM_ALVARA", sugestao: "VERIFICAR", alertas: ["Saúde sem CNES: cadastrar ou dispensar"], vence: null, ult: null, origem: "Sem CNES" };
  return { passo: "ANALISE" as const, motivo: "ANALISE", sugestao: "DISPENSAR", alertas: ["Nenhum CNAE de saúde"], vence: null, ult: null, origem: "Sem CNES" };
}

/**
 * Giro diário do CNES (depois da consulta ao DataSUS):
 * - em andamento e o DataSUS mostra atualização nova → Em dia (novo vencimento);
 * - Em dia e entrou na antecedência (ou foi desativado) → Dados do cliente.
 * Recebe o cliente do banco (a rotina das 7h usa o admin).
 */
export async function girarCnes(db: Db): Promise<number> {
  const hoje = hojeSaoPaulo();
  const ano = +hoje.slice(5, 7) >= 10 ? +hoje.slice(0, 4) + 1 : +hoje.slice(0, 4);
  const ctx = await contexto(db, "CNES");
  const { data: ciclos } = await db
    .from("legalizacao_ciclos")
    .select("id, company_id, passo, cnes_base, vence_em, municipio_ibge")
    .eq("tipo", "CNES")
    .in("periodo", [ano - 1, ano])
    .not("passo", "in", "(CONCLUIDO,DISPENSADO)");
  const br = (d: string) => d.split("-").reverse().join("/");
  let n = 0;
  for (const c of ciclos ?? []) {
    const doc = ctx.licenca.get(c.company_id);
    const ult = (doc?.data_emissao as string | null) ?? null;
    const vence = (doc?.data_vencimento as string | null) ?? null;
    const estab = ctx.cnes.get(c.company_id)?.estab ?? [];
    const desativado = estab.length > 0 && estab.every((x) => x.desativado);
    const antecedencia = ctx.regraDe(c.municipio_ibge)?.antecedencia_dias ?? 30;
    let para: string | null = null;
    let campos: Record<string, unknown> = {};
    let detalhe = "";

    if (c.passo !== "EM_DIA" && ult && !desativado && (!c.cnes_base || ult > c.cnes_base)) {
      para = "EM_DIA";
      campos = { vence_em: vence, cnes_base: ult, motivo_abertura: "EM_DIA", vencimento_origem: "6 meses após a atualização", pendencia_motivo: null, pendencia_desde: null };
      detalhe = c.cnes_base ? `DataSUS confirmou a atualização de ${br(ult)}` : `CNES apareceu no DataSUS (atualizado em ${br(ult)})`;
    } else if (c.passo === "EM_DIA" && (desativado || (vence && diasAte(hoje, vence) <= antecedencia))) {
      para = "DOCUMENTOS";
      campos = {
        vence_em: vence,
        cnes_base: ult,
        motivo_abertura: "RENOVACAO",
        analise_alertas: [desativado ? "Desativado no DataSUS: reativar" : `Vence em ${vence ? br(vence) : "—"}`],
        docs_pedidos_em: null,
        docs_recebidos_em: null,
        processo_numero: null,
        protocolado_em: null,
      };
      detalhe = desativado ? "CNES desativado no DataSUS: reativar" : `CNES vence em ${br(vence!)}: renovar`;
    } else if (c.passo === "EM_DIA" && vence !== c.vence_em) {
      await db.from("legalizacao_ciclos").update({ vence_em: vence }).eq("id", c.id);
      continue;
    }
    if (!para) continue;
    const { error } = await db.from("legalizacao_ciclos").update({ ...campos, passo: para }).eq("id", c.id).eq("passo", c.passo);
    if (error) continue;
    await db.from("legalizacao_ciclo_eventos").insert({ ciclo_id: c.id, acao: "DATASUS", passo_de: c.passo, passo_para: para, detalhe });
    n++;
  }
  return n;
}

function linhaGerada(ctx: Ctx, e: Empresa, ano: number, anoPassado: Passado | null) {
  const base = {
    company_id: e.id,
    tipo: ctx.tipo,
    periodo: ano,
    municipio_ibge: e.municipality_ibge_code,
    municipio_nome: e.municipality_name,
  };
  if (ctx.tipo === "CNES") {
    const s = situacaoCnes(ctx, e);
    return {
      ...base,
      passo: s.passo,
      motivo_abertura: s.motivo,
      analise_sugestao: s.sugestao,
      analise_alertas: s.alertas,
      vence_em: s.vence,
      vencimento_origem: s.origem,
      cnes_base: s.ult,
      cnes_executor: anoPassado?.cnes_executor ?? null,
      cnes_parceiro: anoPassado?.cnes_parceiro ?? null,
      taxa_aplica: false,
    };
  }
  if (ctx.tipo === "ALVARA") {
    const s = situacaoAlvara(ctx, e, ano, anoPassado);
    return {
      ...base,
      passo: s.passo,
      motivo_abertura: s.motivo,
      alteracao_processo_id: s.alt?.id ?? null,
      analise_sugestao: s.sugestao,
      analise_alertas: s.alertas,
      vence_em: s.vence,
      vencimento_origem: s.origem,
      taxa_aplica: !!s.regra?.tem_taxa,
    };
  }
  const regra = ctx.regraDe(e.municipality_ibge_code);
  const ant = licencaAnterior(ctx, e.id, anoPassado);
  const { vence, origem } = calcularVencimento(regra, ano, ant);
  const r = ctx.receita.get(e.id);
  const sug = sugerirVigilancia({
    pessoaFisica: e.person_type === "PF",
    temCnes: !!ctx.cnes.get(e.id)?.encontrado,
    temLicenca: !!ctx.licenca.get(e.id) || !!anoPassado?.licenca_emissao,
    temSei: (ctx.sei.get(e.id) ?? []).length > 0,
    cnaes: cnaesDe(ctx, e.id),
    semLeituraReceita: e.person_type === "PJ" && (!r || !!r.erro),
  });
  const alertas = [sug.motivo];
  if (!regra) alertas.push(`Calendário de ${e.municipality_name ?? "município"} a definir`);
  else if (!vence && regra.modo === "MESES_APOS_EMISSAO") alertas.push("Sem licença anterior: vencimento desconhecido");
  return {
    ...base,
    analise_sugestao: sug.sugestao,
    analise_alertas: alertas,
    vence_em: vence,
    vencimento_origem: origem,
    taxa_aplica: !!regra?.tem_taxa,
  };
}

export type PreviaVigilancia = {
  ano: number;
  jaGeradas: number;
  linhas: { codigo: string | null; empresa: string; pf: boolean; municipio: string; sugestao: string; motivo: string; vence: string | null }[];
  porMunicipio: Record<string, number>;
  municipiosSemRegra: string[];
};

async function anoAnterior(db: Db, tipo: TipoCiclo, ano: number) {
  const { data } = await db
    .from("legalizacao_ciclos")
    .select("company_id, licenca_emissao, licenca_validade, concluido_em, cnes_executor, cnes_parceiro")
    .eq("tipo", tipo)
    .eq("periodo", ano - 1);
  return new Map((data ?? []).map((p) => [p.company_id as string, p as Passado]));
}

export async function previaVigilancia(ano: number, tipo: TipoCiclo = "VIGILANCIA"): Promise<PreviaVigilancia> {
  const db = await createClient();
  const ctx = await contexto(db, tipo);
  const [{ data: existentes }, passado] = await Promise.all([
    db.from("legalizacao_ciclos").select("company_id").eq("tipo", tipo).eq("periodo", ano),
    anoAnterior(db, tipo, ano),
  ]);
  const ja = new Set((existentes ?? []).map((e) => e.company_id as string));
  const linhas: PreviaVigilancia["linhas"] = [];
  const porMunicipio: Record<string, number> = {};
  const semRegra = new Set<string>();
  for (const e of ctx.empresas.filter((x) => x.ativa && !ja.has(x.id))) {
    const g = linhaGerada(ctx, e, ano, passado.get(e.id) ?? null);
    const mun = e.municipality_name ?? "Sem município";
    porMunicipio[mun] = (porMunicipio[mun] ?? 0) + 1;
    if (!ctx.regraDe(e.municipality_ibge_code)) semRegra.add(mun);
    linhas.push({
      codigo: e.codigo_cliente,
      empresa: e.legal_name,
      pf: e.person_type === "PF",
      municipio: mun,
      sugestao: "passo" in g && g.passo === "EM_DIA" ? "EM_DIA" : "passo" in g && g.passo === "DOCUMENTOS" ? "CONFIRMAR" : g.analise_sugestao,
      motivo: g.analise_alertas.join("; "),
      vence: g.vence_em,
    });
  }
  linhas.sort((a, b) => (a.codigo ?? "zzzz").localeCompare(b.codigo ?? "zzzz", "pt-BR", { numeric: true }));
  return { ano, jaGeradas: ja.size, linhas, porMunicipio, municipiosSemRegra: [...semRegra].sort() };
}

/** Cria as obrigações do ano (idempotente: só acrescenta quem falta). */
export async function gerarVigilancia(ano: number, autor: string, tipo: TipoCiclo = "VIGILANCIA"): Promise<number> {
  const db = await createClient();
  const ctx = await contexto(db, tipo);
  const [{ data: existentes }, passado] = await Promise.all([
    db.from("legalizacao_ciclos").select("company_id").eq("tipo", tipo).eq("periodo", ano),
    anoAnterior(db, tipo, ano),
  ]);
  const ja = new Set((existentes ?? []).map((e) => e.company_id as string));
  const novas = ctx.empresas.filter((x) => x.ativa && !ja.has(x.id)).map((e) => linhaGerada(ctx, e, ano, passado.get(e.id) ?? null));
  let criadas = 0;
  for (let i = 0; i < novas.length; i += 100) {
    const lote = novas.slice(i, i + 100);
    const { data, error } = await db.from("legalizacao_ciclos").insert(lote).select("id, passo");
    if (error) throw new Error(`Falha ao gerar: ${error.message}`);
    criadas += data?.length ?? 0;
    if (data?.length)
      await db.from("legalizacao_ciclo_eventos").insert(
        data.map((d) => ({
          ciclo_id: d.id,
          acao: "GERADO",
          passo_para: d.passo,
          autor,
          detalhe: `Campanha ${ano} (${CFG[tipo].nome})${d.passo === "EM_DIA" ? (tipo === "CNES" ? ": CNES em dia" : ": já tem alvará válido") : d.passo === "DOCUMENTOS" ? ": renovar" : ""}`,
        })),
      );
  }
  return criadas;
}

/**
 * Refaz vencimento e "tem taxa" das obrigações abertas do ano (depois de
 * mudar um calendário). No Alvará, também acerta EM_DIA ↔ ANALISE para quem
 * ainda não foi mexido (o calendário do município define se o alvará vence).
 */
export async function recalcularVencimentos(ano: number, tipo: TipoCiclo = "VIGILANCIA") {
  const db = await createClient();
  const ctx = await contexto(db, tipo);
  const [{ data: ciclos }, passado] = await Promise.all([
    db
      .from("legalizacao_ciclos")
      .select("id, company_id, passo, vence_em, vencimento_origem, taxa_aplica, municipio_ibge, motivo_abertura")
      .eq("tipo", tipo)
      .eq("periodo", ano)
      .not("passo", "in", "(CONCLUIDO,DISPENSADO)"),
    anoAnterior(db, tipo, ano),
  ]);
  const emp = new Map(ctx.empresas.map((e) => [e.id, e]));
  let n = 0;
  for (const c of ciclos ?? []) {
    const regra = ctx.regraDe(c.municipio_ibge);
    const ant = passado.get(c.company_id) ?? null;
    const { vence, origem } = calcularVencimento(regra, ano, licencaAnterior(ctx, c.company_id, ant));
    const taxa = ["ANALISE", "DOCUMENTOS", "EM_DIA"].includes(c.passo) ? !!regra?.tem_taxa : c.taxa_aplica;
    const mudar: Record<string, unknown> = {};
    if (vence !== c.vence_em || origem !== c.vencimento_origem) Object.assign(mudar, { vence_em: vence, vencimento_origem: origem });
    if (taxa !== c.taxa_aplica) mudar.taxa_aplica = taxa;

    let novoPasso: string | null = null;
    if (tipo === "ALVARA" && (c.passo === "ANALISE" || c.passo === "EM_DIA") && c.motivo_abertura !== "ALTERACAO") {
      const e = emp.get(c.company_id);
      if (e) {
        // Só mexe em quem ninguém tocou ainda (só o evento de geração).
        const { count } = await db.from("legalizacao_ciclo_eventos").select("id", { count: "exact", head: true }).eq("ciclo_id", c.id).neq("acao", "GERADO");
        if (!count) {
          const s = situacaoAlvara(ctx, e, ano, ant);
          if (s.passo !== c.passo) {
            novoPasso = s.passo;
            Object.assign(mudar, { passo: s.passo, motivo_abertura: s.motivo, analise_sugestao: s.sugestao, analise_alertas: s.alertas });
          }
        }
      }
    }
    if (Object.keys(mudar).length) {
      await db.from("legalizacao_ciclos").update(mudar).eq("id", c.id).eq("passo", c.passo);
      if (novoPasso)
        await db.from("legalizacao_ciclo_eventos").insert({
          ciclo_id: c.id,
          acao: "CALENDARIO",
          passo_de: c.passo,
          passo_para: novoPasso,
          detalhe: novoPasso === "EM_DIA" ? "Calendário do município: alvará em dia" : "Calendário do município: alvará precisa de atenção",
        });
      n++;
    }
  }
  return n;
}

/**
 * Alteração contratual concluída (endereço, atividade ou denominação):
 * reabre a obrigação do Alvará do cliente no ano — também em município
 * indeterminado. Chamada quando a última fase do processo é concluída.
 */
export async function reabrirAlvaraPorAlteracao(processoId: string): Promise<boolean> {
  const db = await createClient();
  const { data: proc } = await db
    .from("legalizacao_processos")
    .select("id, company_id, tipo_processo, data_conclusao, alteracao_itens")
    .eq("id", processoId)
    .maybeSingle();
  if (!proc?.company_id || proc.tipo_processo !== "ALTERACAO" || !proc.data_conclusao) return false;
  const itens = ((proc.alteracao_itens as string[]) ?? []).filter((i) => ITENS_ALTERACAO_ALVARA.includes(i));
  if (!itens.length) return false;

  const hoje = hojeSaoPaulo();
  const ano = +hoje.slice(5, 7) >= 10 ? +hoje.slice(0, 4) + 1 : +hoje.slice(0, 4);
  const [{ data: ciclos }, { data: emp }] = await Promise.all([
    db
      .from("legalizacao_ciclos")
      .select("id, passo, periodo")
      .eq("tipo", "ALVARA")
      .eq("company_id", proc.company_id)
      .in("periodo", [ano - 1, ano]),
    db.from("companies").select("municipality_ibge_code, municipality_name").eq("id", proc.company_id).maybeSingle(),
  ]);
  const texto = textoAlteracao({ company_id: proc.company_id, id: proc.id, data_conclusao: proc.data_conclusao, alteracao_itens: itens });
  let mexeu = false;
  for (const c of (ciclos ?? []).sort((a, b) => b.periodo - a.periodo).slice(0, 1)) {
    const encerrado = ["EM_DIA", "CONCLUIDO", "DISPENSADO"].includes(c.passo);
    await db
      .from("legalizacao_ciclos")
      .update({
        alteracao_processo_id: proc.id,
        // Endereço pode ter mudado de município: a obrigação segue o novo.
        municipio_ibge: emp?.municipality_ibge_code ?? null,
        municipio_nome: emp?.municipality_name ?? null,
        ...(encerrado
          ? {
              passo: "ANALISE",
              motivo_abertura: "ALTERACAO",
              analise_sugestao: "CONFIRMAR",
              analise_alertas: [texto],
              dispensa_motivo: null,
            }
          : {}),
      })
      .eq("id", c.id);
    await db.from("legalizacao_ciclo_eventos").insert({
      ciclo_id: c.id,
      acao: "ALTERACAO",
      passo_de: c.passo,
      passo_para: encerrado ? "ANALISE" : c.passo,
      detalhe: `${texto}${encerrado ? " — obrigação reaberta" : ""}`,
    });
    mexeu = true;
  }
  if (mexeu) await recalcularVencimentos(ano, "ALVARA");
  return mexeu;
}

// ---------------------------------------------------------------------------
// SEI (Petrópolis): o processo de licença sanitária move o passo sozinho.

const ORDEM: Record<string, number> = Object.fromEntries([...PASSOS_VIG, "CONCLUIDO"].map((p, i) => [p, i]));

/**
 * Para onde o processo do SEI leva a obrigação. Só avança (nunca volta para
 * antes do protocolo): processo aberto ou exigência respondida = aguardando
 * o órgão (passo Licença); EXIGENCIA = passo Exigência.
 */
export function passoPeloSei(passo: string, situacao: string): { para: PassoVigOuFim; exigencia: boolean } {
  if (passo === "CONCLUIDO" || passo === "DISPENSADO") return { para: passo, exigencia: false };
  if (situacao === "EXIGENCIA") return { para: "EXIGENCIA", exigencia: true };
  if (ORDEM[passo] < ORDEM.LICENCA || passo === "EXIGENCIA") return { para: "LICENCA", exigencia: false };
  return { para: passo as PassoVigOuFim, exigencia: false };
}

export function textoSei(numero: string, situacao: string): string {
  return `SEI ${numero}: ${
    situacao === "EXIGENCIA" ? "em exigência" : situacao === "EM_ANDAMENTO" ? "processo em andamento" : "licença emitida — anexe a licença"
  }`;
}

export async function sincronizarSeiVigilancia(ano: number, tipo: TipoCiclo = "VIGILANCIA"): Promise<number> {
  const db = await createClient();
  const [{ data: ciclos }, { data: sei }] = await Promise.all([
    db
      .from("legalizacao_ciclos")
      .select("id, company_id, passo, vence_em, sei_processo_id, processo_numero, exigencia_aplica")
      .eq("tipo", tipo)
      .eq("periodo", ano)
      .in("passo", ["DOCUMENTOS", "TAXA", "PROTOCOLO", "EXIGENCIA", "LICENCA"]),
    db
      .from("sei_processos")
      .select("id, company_id, numero, situacao, data_geracao, tipo")
      .order("data_geracao", { ascending: false }),
  ]);
  const porId = new Map((sei ?? []).map((s) => [s.id as string, s]));
  let movidos = 0;
  for (const c of ciclos ?? []) {
    // Processo vinculado à mão vale sempre. Sem vínculo: o de licença
    // sanitária mais recente da empresa, aberto até ~8 meses antes do
    // vencimento (ou desde o ano anterior, se não há vencimento).
    let p = c.sei_processo_id ? porId.get(c.sei_processo_id) : undefined;
    const auto = CFG[tipo].seiAuto;
    if (!p && auto) {
      const corte = c.vence_em
        ? new Date(Date.parse(c.vence_em) - 240 * 86_400_000).toISOString().slice(0, 10)
        : `${ano - 1}-01-01`;
      p = (sei ?? []).find(
        (s) => s.company_id === c.company_id && auto.test(s.tipo ?? "") && (s.data_geracao ?? "") >= corte,
      );
    }
    if (!p) continue;

    const { para, exigencia } = passoPeloSei(c.passo, p.situacao);
    const campos: Record<string, unknown> = { sei_processo_id: p.id, processo_numero: p.numero };
    if (exigencia) campos.exigencia_aplica = true;
    if (para === c.passo && c.sei_processo_id === p.id) continue;
    if (!c.processo_numero) campos.protocolado_em = p.data_geracao;
    await db.from("legalizacao_ciclos").update({ ...campos, passo: para }).eq("id", c.id).eq("passo", c.passo);
    if (para !== c.passo) {
      movidos++;
      await db.from("legalizacao_ciclo_eventos").insert({
        ciclo_id: c.id,
        acao: "SEI",
        passo_de: c.passo,
        passo_para: para,
        detalhe: textoSei(p.numero, p.situacao),
      });
    }
  }
  return movidos;
}

/**
 * Roda a atualização pelo SEI em todas as campanhas que podem ter obrigação
 * aberta (ano anterior, atual e seguinte). Chamada sozinha ao fim de cada
 * sincronização da extensão do SEI e quando a situação muda à mão. Nunca
 * derruba quem chamou: erro vira 0.
 */
export async function sincronizarSeiVigilanciaTudo(): Promise<number> {
  const hoje = hojeSaoPaulo();
  const ano = +hoje.slice(5, 7) >= 10 ? +hoje.slice(0, 4) + 1 : +hoje.slice(0, 4);
  let n = 0;
  for (const tipo of ["VIGILANCIA", "ALVARA"] as const) {
    for (const a of [ano - 1, ano, ano + 1]) {
      try {
        n += await sincronizarSeiVigilancia(a, tipo);
      } catch (e) {
        console.error(`[${tipo}] sincronia SEI ${a} falhou:`, e);
      }
    }
  }
  return n;
}

// ---------------------------------------------------------------------------
// Painel

export type FiltroVig = PassoVig | "PENDENCIA" | "EM_DIA" | "CONCLUIDO" | "DISPENSADO" | "TODOS";
export type ParametrosVig = { ano: number; p: FiltroVig; m: string; q: string; item: string | null };

export function lerParametrosVig(sp: Record<string, string | string[] | undefined>, anoPadrao: number): ParametrosVig {
  const um = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) ?? "";
  const pBruto = um(sp.p).toUpperCase();
  const p = (["TODOS", "PENDENCIA", "EM_DIA", "CONCLUIDO", "DISPENSADO", ...PASSOS_VIG] as string[]).includes(pBruto) ? (pBruto as FiltroVig) : "ANALISE";
  return { ano: Number(um(sp.ano)) || anoPadrao, p, m: um(sp.m), q: um(sp.q).trim(), item: um(sp.item) || null };
}

export type LinhaVig = {
  id: string;
  companyId: string;
  codigo: string | null;
  empresa: string;
  pf: boolean;
  documento: string | null;
  municipioIbge: string | null;
  municipio: string;
  temRegra: boolean;
  passo: PassoVigOuFim;
  taxaAplica: boolean;
  exigenciaAplica: boolean;
  analiseSugestao: string | null;
  alertas: string[];
  pendencia: string | null;
  dispensaMotivo: string | null;
  venceEm: string | null;
  vencimentoOrigem: string | null;
  dias: number | null;
  antecedencia: number;
  processoNumero: string | null;
  licencaNumero: string | null;
  licencaValidade: string | null;
  cnesAlvara: string | null;
  seiSituacao: string | null;
  motivoAbertura: string | null;
  /** Documento vigente do cliente (licença/alvará com arquivo), para abrir direto. */
  docVigenteId: string | null;
  /** CNES: números no DataSUS e a última atualização. */
  cnesInfo: string | null;
};

export async function carregarPainelVig(p: ParametrosVig, tipo: TipoCiclo = "VIGILANCIA") {
  const db = await createClient();
  const hoje = hojeSaoPaulo();
  const tipoId = await tipoDocId(db, tipo);
  const [{ data: ciclos }, { data: regras }, { data: anos }, { data: cnes }, { data: sei }, { data: ativas }, { data: docs }] = await Promise.all([
    db
      .from("legalizacao_ciclos")
      .select(
        "id, company_id, passo, analise_sugestao, analise_alertas, pendencia_motivo, dispensa_motivo, vence_em, vencimento_origem, municipio_ibge, municipio_nome, taxa_aplica, exigencia_aplica, processo_numero, sei_processo_id, licenca_numero, licenca_validade, motivo_abertura, updated_at, company:companies(codigo_cliente, legal_name, person_type, cnpj, cpf, ativa)",
      )
      .eq("tipo", tipo)
      .eq("periodo", p.ano)
      .limit(5000),
    tipoId ? db.from("legalizacao_regras_vencimento").select("*").eq("tipo_id", tipoId) : Promise.resolve({ data: [] }),
    db.from("legalizacao_ciclos").select("periodo").eq("tipo", tipo).limit(10000),
    db.from("cnes_consultas").select("company_id, estabelecimentos"),
    db.from("sei_processos").select("id, situacao"),
    db.from("companies").select("id").eq("ativa", true).limit(5000),
    tipoId
      ? db.from("legalizacao_documentos").select("id, company_id, nome_arquivo").eq("tipo_id", tipoId).not("blob_pathname", "is", null)
      : Promise.resolve({ data: [] }),
  ]);
  const docVigente = new Map((docs ?? []).map((d) => [d.company_id as string, d.id as string]));

  const regraPorIbge = new Map(((regras ?? []) as RegraMunicipio[]).filter((r) => r.municipality_ibge_code).map((r) => [r.municipality_ibge_code!, r]));
  // Regra sem município = padrão do tipo (o CNES só tem essa: 6 meses, 30 dias antes).
  const regraPadrao = ((regras ?? []) as RegraMunicipio[]).find((r) => !r.municipality_ibge_code);
  const cnesDe = new Map(
    (cnes ?? []).map((c) => {
      const est = (c.estabelecimentos ?? []) as Estab[];
      return [
        c.company_id as string,
        est.length
          ? est.map((x) => `${x.cnes}${x.desativado ? " (desativado)" : ""}`).join(", ") +
            (est[0]?.ultima_atualizacao ? ` · atualizado ${est.map((x) => x.ultima_atualizacao ?? "").sort()[0].split("-").reverse().join("/")}` : "")
          : null,
      ];
    }),
  );
  const alvaraDe = new Map(
    (cnes ?? []).map((c) => {
      const a = ((c.estabelecimentos ?? []) as Estab[]).filter((e) => e.alvara_numero).sort((x, y) => (y.alvara_emissao ?? "").localeCompare(x.alvara_emissao ?? ""))[0];
      return [c.company_id as string, a ? `${a.alvara_numero}${a.alvara_emissao ? ` de ${a.alvara_emissao.split("-").reverse().join("/")}` : ""}` : null];
    }),
  );
  const seiSit = new Map((sei ?? []).map((s) => [s.id as string, s.situacao as string]));

  type E = { codigo_cliente: string | null; legal_name: string; person_type: string; cnpj: string | null; cpf: string | null; ativa: boolean };
  const todas: LinhaVig[] = (ciclos ?? []).map((r) => {
    const e = r.company as unknown as E;
    const regra = (r.municipio_ibge ? regraPorIbge.get(r.municipio_ibge) : undefined) ?? regraPadrao;
    const dias = r.vence_em ? diasAte(hoje, r.vence_em) : null;
    const alertas = r.passo === "ANALISE" ? [...((r.analise_alertas as string[]) ?? [])] : [];
    if (!regra && r.passo !== "DISPENSADO" && !alertas.some((x) => x.includes("a definir"))) alertas.push("Calendário do município a definir");
    if (tipo !== "CNES" && regra?.modo === "MESES_APOS_EMISSAO" && !r.vence_em && !["DISPENSADO", "CONCLUIDO", "EM_DIA"].includes(r.passo))
      alertas.push(`Sem ${CFG[tipo].doc} anterior: confira se está vencida`);
    if (r.sei_processo_id && seiSit.get(r.sei_processo_id) === "LICENCA_EMITIDA" && r.passo === "LICENCA") alertas.push("SEI: licença emitida — anexe");
    if (e && !e.ativa && !["DISPENSADO", "CONCLUIDO", "EM_DIA"].includes(r.passo)) alertas.push("Cliente inativado");
    return {
      id: r.id,
      companyId: r.company_id,
      codigo: e?.codigo_cliente ?? null,
      empresa: e?.legal_name ?? "—",
      pf: e?.person_type === "PF",
      documento: e?.person_type === "PF" ? e.cpf : e?.cnpj,
      municipioIbge: r.municipio_ibge,
      municipio: r.municipio_nome ?? "Sem município",
      temRegra: !!regra,
      passo: r.passo as PassoVigOuFim,
      taxaAplica: r.taxa_aplica,
      exigenciaAplica: r.exigencia_aplica,
      analiseSugestao: r.analise_sugestao,
      alertas,
      pendencia: r.pendencia_motivo,
      dispensaMotivo: r.dispensa_motivo,
      venceEm: r.vence_em,
      vencimentoOrigem: r.vencimento_origem,
      dias,
      antecedencia: regra?.antecedencia_dias ?? 60,
      processoNumero: r.processo_numero,
      licencaNumero: r.licenca_numero,
      licencaValidade: r.licenca_validade,
      cnesAlvara: alvaraDe.get(r.company_id) ?? null,
      seiSituacao: r.sei_processo_id ? seiSit.get(r.sei_processo_id) ?? null : null,
      motivoAbertura: (r.motivo_abertura as string | null) ?? null,
      docVigenteId: docVigente.get(r.company_id) ?? null,
      cnesInfo: tipo === "CNES" ? (cnesDe.get(r.company_id) ?? null) : null,
    };
  });

  const noPasso = (l: LinhaVig) => {
    if (p.p === "TODOS") return true;
    if (p.p === "PENDENCIA") return !!l.pendencia && l.passo !== "CONCLUIDO" && l.passo !== "DISPENSADO";
    return l.passo === p.p;
  };
  const resolvido = (l: LinhaVig) => l.passo === "CONCLUIDO" || l.passo === "EM_DIA";
  const chaveMun = (l: LinhaVig) => (l.temRegra ? (l.municipioIbge ?? "SEM") : "AFAZER");
  const doMun = p.m ? todas.filter((l) => chaveMun(l) === p.m) : todas;

  const funil = Object.fromEntries(
    [...PASSOS_VIG, "EM_DIA", "CONCLUIDO", "DISPENSADO"].map((k) => [
      k,
      {
        total: doMun.filter((l) => l.passo === k).length,
        vencidos: doMun.filter((l) => l.passo === k && l.dias != null && l.dias < 0).length,
      },
    ]),
  ) as Record<PassoVigOuFim, { total: number; vencidos: number }>;
  const pendencias = doMun.filter((l) => l.pendencia && l.passo !== "CONCLUIDO" && l.passo !== "DISPENSADO").length;

  // Filtros por município: os com calendário, e "A definir" por último.
  const municipios = new Map<string, { nome: string; total: number; aqui: number }>();
  for (const l of todas) {
    const k = chaveMun(l);
    const nome = k === "AFAZER" ? "Calendário a definir" : l.municipio;
    const m = municipios.get(k) ?? { nome, total: 0, aqui: 0 };
    m.total++;
    if (noPasso(l)) m.aqui++;
    municipios.set(k, m);
  }

  // Linha do tempo por município com calendário.
  const timeline = ((regras ?? []) as RegraMunicipio[])
    .filter((r) => (tipo === "CNES" ? !r.municipality_ibge_code : !!r.municipality_ibge_code))
    .map((r) => {
      const ls = todas.filter((l) => (tipo === "CNES" || l.municipioIbge === r.municipality_ibge_code) && l.passo !== "DISPENSADO");
      const abertas = ls.filter((l) => !resolvido(l));
      return {
        regra: r,
        total: ls.length,
        concluidas: ls.filter((l) => l.passo === "CONCLUIDO").length,
        emDia: ls.filter((l) => l.passo === "EM_DIA").length,
        vencidas: abertas.filter((l) => l.dias != null && l.dias < 0).length,
        em30: abertas.filter((l) => l.dias != null && l.dias >= 0 && l.dias <= 30).length,
        em60: abertas.filter((l) => l.dias != null && l.dias > 30 && l.dias <= 60).length,
        em90: abertas.filter((l) => l.dias != null && l.dias > 60 && l.dias <= 90).length,
        semVencimento: abertas.filter((l) => l.dias == null).length,
      };
    })
    .filter((t) => t.total > 0)
    .sort((a, b) => b.total - a.total);

  const termo = p.q.toLowerCase();
  const digitos = p.q.replace(/\D/g, "");
  const linhas = doMun
    .filter(noPasso)
    .filter(
      (l) =>
        !termo ||
        l.empresa.toLowerCase().includes(termo) ||
        (l.codigo ?? "").toLowerCase() === termo ||
        (digitos.length >= 4 && (l.documento ?? "").replace(/\D/g, "").includes(digitos)),
    )
    .sort((a, b) => (a.codigo ?? "zzzz").localeCompare(b.codigo ?? "zzzz", "pt-BR", { numeric: true }));

  const comCiclo = new Set(todas.map((l) => l.companyId));
  const fora = (ativas ?? []).filter((a) => !comCiclo.has(a.id as string)).length;

  return {
    hoje,
    linhas,
    funil,
    pendencias,
    municipios: [...municipios.entries()]
      .sort((a, b) => (a[0] === "AFAZER" ? 1 : 0) - (b[0] === "AFAZER" ? 1 : 0) || b[1].total - a[1].total)
      .map(([k, v]) => ({ chave: k, ...v })),
    timeline,
    anosExistentes: [...new Set((anos ?? []).map((a) => a.periodo as number))].sort(),
    cobertura: todas.length ? { ativos: (ativas ?? []).length, fora } : null,
    totais: {
      total: todas.length,
      analisados: todas.filter((l) => l.passo !== "ANALISE").length,
      obrigatorios: todas.filter((l) => l.passo !== "DISPENSADO" && l.passo !== "ANALISE").length,
      concluidos: todas.filter(resolvido).length,
    },
  };
}

export async function carregarDetalheVig(cicloId: string, tipo: TipoCiclo = "VIGILANCIA") {
  const db = await createClient();
  const { data: ciclo } = await db
    .from("legalizacao_ciclos")
    .select("*, company:companies(id, codigo_cliente, legal_name, person_type, cnpj, cpf, cnpj_tecnico, municipality_name)")
    .eq("id", cicloId)
    .eq("tipo", tipo)
    .maybeSingle();
  if (!ciclo) return null;
  const [{ data: eventos }, { data: historico }, { data: sei }, { data: cnes }] = await Promise.all([
    db
      .from("legalizacao_ciclo_eventos")
      .select("id, acao, passo_de, passo_para, detalhe, created_at, autor:profiles(full_name)")
      .eq("ciclo_id", cicloId)
      .order("created_at", { ascending: false })
      .limit(50),
    db
      .from("legalizacao_ciclos")
      .select("id, periodo, passo, licenca_numero, licenca_emissao, licenca_validade, dispensa_motivo")
      .eq("company_id", ciclo.company_id)
      .eq("tipo", tipo)
      .neq("id", cicloId)
      .order("periodo", { ascending: false }),
    ciclo.sei_processo_id
      ? db.from("sei_processos").select("numero, situacao, ultimo_andamento_em, ultimo_andamento_texto").eq("id", ciclo.sei_processo_id).maybeSingle()
      : Promise.resolve({ data: null }),
    db.from("cnes_consultas").select("estabelecimentos").eq("company_id", ciclo.company_id).maybeSingle(),
  ]);
  const tipoIdDet = await tipoDocId(db, tipo);
  const { data: docVig } = tipoIdDet
    ? await db
        .from("legalizacao_documentos")
        .select("id, numero, data_emissao, data_vencimento, nome_arquivo")
        .eq("company_id", ciclo.company_id)
        .eq("tipo_id", tipoIdDet)
        .not("blob_pathname", "is", null)
        .maybeSingle()
    : { data: null };
  const { data: seiDaEmpresa } = await db
    .from("sei_processos")
    .select("id, numero, tipo, situacao, data_geracao")
    .eq("company_id", ciclo.company_id)
    .is("arquivado_em", null)
    .order("data_geracao", { ascending: false })
    .limit(20);
  return {
    ciclo,
    eventos: (eventos ?? []).map((e) => ({
      id: e.id as string,
      detalhe: (e.detalhe as string | null) ?? (e.acao as string),
      created_at: e.created_at as string,
      autor: (e.autor as unknown as { full_name: string | null } | null)?.full_name ?? (e.acao === "SEI" ? "SEI" : null),
    })),
    historico: historico ?? [],
    docVigente: docVig as { id: string; numero: string | null; data_emissao: string | null; data_vencimento: string | null; nome_arquivo: string } | null,
    sei: sei as { numero: string; situacao: string; ultimo_andamento_em: string | null; ultimo_andamento_texto: string | null } | null,
    seiOpcoes: (seiDaEmpresa ?? []).map((s) => ({
      id: s.id as string,
      numero: s.numero as string,
      tipo: (s.tipo as string | null) ?? null,
      situacao: s.situacao as string,
      data: (s.data_geracao as string | null) ?? null,
    })),
    cnesEstab:
      tipo === "CNES"
        ? ((cnes?.estabelecimentos ?? []) as Estab[]).map((e) => ({
            cnes: e.cnes,
            url: e.id ? urlFichaCnes(e.id) : null,
            desativado: !!e.desativado,
            ultima: e.ultima_atualizacao ?? null,
          }))
        : [],
    alvaras: (tipo === "VIGILANCIA" ? ((cnes?.estabelecimentos ?? []) as Estab[]).filter((e) => e.alvara_numero) : []).map((e) => ({
      cnes: e.cnes,
      numero: e.alvara_numero,
      emissao: e.alvara_emissao,
    })),
  };
}

export async function listarRegrasVig(tipo: TipoCiclo = "VIGILANCIA") {
  const db = await createClient();
  const tipoId = await tipoDocId(db, tipo);
  const [{ data: regras }, { data: emp }] = await Promise.all([
    tipoId ? db.from("legalizacao_regras_vencimento").select("*").eq("tipo_id", tipoId) : Promise.resolve({ data: [] }),
    db.from("companies").select("municipality_ibge_code, municipality_name, state").eq("ativa", true).limit(5000),
  ]);
  // Municípios da carteira (por IBGE), com quantos clientes e a regra de cada.
  const mun = new Map<string, { ibge: string; nome: string; uf: string | null; clientes: number }>();
  for (const e of emp ?? []) {
    if (!e.municipality_ibge_code) continue;
    const m = mun.get(e.municipality_ibge_code) ?? { ibge: e.municipality_ibge_code, nome: e.municipality_name ?? e.municipality_ibge_code, uf: e.state, clientes: 0 };
    m.clientes++;
    mun.set(e.municipality_ibge_code, m);
  }
  const regraPor = new Map(((regras ?? []) as RegraMunicipio[]).filter((r) => r.municipality_ibge_code).map((r) => [r.municipality_ibge_code!, r]));
  return {
    tipoId,
    municipios: [...mun.values()].sort((a, b) => b.clientes - a.clientes).map((m) => ({ ...m, regra: regraPor.get(m.ibge) ?? null })),
  };
}

