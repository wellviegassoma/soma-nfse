import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { calcularVencimento, regraAplicavel, type RegraVencimento } from "@/lib/legalizacao-licencas";
import { tipoAplicavel } from "@/app/legalizacao/status";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Supa = SupabaseClient<any, any, any>;

// CNES pelo DataSUS (pedido de 11/12/2026). O site cnes.datasus.gov.br é um
// Angular que lê um serviço público em JSON, sem login nem captcha:
//   /services/estabelecimentos?cnpj=…   (ou ?cpf=… para consultório PF)
//     → lista resumida [{ id: ibge6+cnes, cnes, noFantasia, … }]
//   /services/estabelecimentos/{id}
//     → ficha: dtAtualizacao (dd/mm/aaaa), coMotivoDesab/dsMotivoDesab,
//       nuAlvara/dtExpAlvara, dtCarga (quando o DataSUS carregou a base) …
//
// Vencimento (decisão do Wellington): última atualização do cadastro + 6
// meses. A regra fica em legalizacao_regras_vencimento (tipo CNES,
// MESES_APOS_EMISSAO = 6), e a última atualização vai em data_emissao.

const BASE = "https://cnes.datasus.gov.br/services/estabelecimentos";
export const NOME_TIPO_CNES = "CNES";
const MESES_PADRAO = 6; // se alguém apagar a regra do tipo

export function urlFichaCnes(id: string): string {
  return `https://cnes.datasus.gov.br/pages/estabelecimentos/ficha/index.jsp?coUnidade=${id}`;
}

export type EstabelecimentoCnes = {
  id: string; // ibge6 + cnes, usado na URL da ficha
  cnes: string;
  nome: string;
  municipio: string | null;
  uf: string | null;
  tipo_unidade: string | null;
  ultima_atualizacao: string | null; // YYYY-MM-DD
  desativado: boolean;
  motivo_desativacao: string | null;
  alvara_numero: string | null;
  alvara_emissao: string | null; // YYYY-MM-DD
};

type Resumo = { id?: string; cnes?: string; noFantasia?: string | null; noEmpresarial?: string | null };
type Ficha = {
  id?: string;
  cnes?: string;
  noFantasia?: string | null;
  noEmpresarial?: string | null;
  noMunicipio?: string | null;
  uf?: string | null;
  dsTpUnidade?: string | null;
  dtAtualizacao?: string | null;
  coMotivoDesab?: string | null;
  dsMotivoDesab?: string | null;
  nuAlvara?: string | null;
  dtExpAlvara?: string | null;
  dtCarga?: string | null;
};

const esperar = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** "15/10/2026" ou "2026-03-31 00:00:00.0" → "2026-10-15" / "2026-03-31". */
export function dataDatasus(v: string | null | undefined): string | null {
  const s = (v ?? "").trim();
  let m = /^(\d{2})\/(\d{2})\/(\d{4})/.exec(s);
  if (m) return `${m[3]}-${m[2]}-${m[1]}`;
  m = /^(\d{4})-(\d{2})-(\d{2})/.exec(s);
  return m ? `${m[1]}-${m[2]}-${m[3]}` : null;
}

async function getJson<T>(url: string): Promise<{ ok: true; dados: T } | { ok: false; erro: string }> {
  for (let tentativa = 1; tentativa <= 3; tentativa++) {
    let resp: Response;
    try {
      resp = await fetch(url, {
        headers: {
          // O serviço é o mesmo que o navegador usa na consulta pública.
          "User-Agent": "Mozilla/5.0 (compatible; soma-nfse/1.0)",
          Referer: "https://cnes.datasus.gov.br/",
          Accept: "application/json",
        },
        cache: "no-store",
        signal: AbortSignal.timeout(20_000),
      });
    } catch {
      if (tentativa < 3) {
        await esperar(2000 * tentativa);
        continue;
      }
      return { ok: false, erro: "DataSUS não respondeu." };
    }
    if (resp.status === 429 || resp.status >= 500) {
      if (tentativa < 3) {
        await esperar(3000 * tentativa);
        continue;
      }
      return { ok: false, erro: `DataSUS HTTP ${resp.status}.` };
    }
    if (!resp.ok) return { ok: false, erro: `DataSUS HTTP ${resp.status}.` };
    const texto = await resp.text();
    try {
      return { ok: true, dados: JSON.parse(texto) as T };
    } catch {
      // Fora do ar, o DataSUS às vezes devolve uma página HTML com 200.
      return { ok: false, erro: "DataSUS respondeu sem JSON (fora do ar?)." };
    }
  }
  return { ok: false, erro: "DataSUS indisponível." };
}

export type ResultadoConsultaCnes =
  | { ok: true; buscadoPor: "CNPJ" | "CPF"; estabelecimentos: EstabelecimentoCnes[]; dataCarga: string | null }
  | { ok: false; erro: string };

/** Busca os CNES do documento (CNPJ ou CPF) e lê a ficha de cada um. */
export async function consultarCnes(doc: { cnpj?: string | null; cpf?: string | null }): Promise<ResultadoConsultaCnes> {
  const cnpj = (doc.cnpj ?? "").replace(/\D/g, "");
  const cpf = (doc.cpf ?? "").replace(/\D/g, "");
  const [param, valor, buscadoPor] =
    cnpj.length === 14 ? (["cnpj", cnpj, "CNPJ"] as const) : cpf.length === 11 ? (["cpf", cpf, "CPF"] as const) : [null, null, null];
  if (!param || !buscadoPor) return { ok: false, erro: "Empresa sem CNPJ/CPF válido." };

  const lista = await getJson<Resumo[]>(`${BASE}?${param}=${valor}`);
  if (!lista.ok) return lista;
  if (!Array.isArray(lista.dados)) return { ok: false, erro: "Resposta inesperada do DataSUS." };

  const estabelecimentos: EstabelecimentoCnes[] = [];
  let dataCarga: string | null = null;
  for (const r of lista.dados) {
    if (!r.id || !r.cnes) continue;
    const ficha = await getJson<Ficha>(`${BASE}/${encodeURIComponent(r.id)}`);
    if (!ficha.ok) return { ok: false, erro: `Ficha do CNES ${r.cnes}: ${ficha.erro}` };
    const f = ficha.dados ?? {};
    dataCarga = dataCarga ?? dataDatasus(f.dtCarga);
    const desativado = Boolean((f.coMotivoDesab ?? "").trim());
    estabelecimentos.push({
      id: r.id,
      cnes: r.cnes,
      nome: (f.noFantasia || f.noEmpresarial || r.noFantasia || r.noEmpresarial || "").trim(),
      municipio: f.noMunicipio?.trim() || null,
      uf: f.uf?.trim() || null,
      tipo_unidade: f.dsTpUnidade?.trim() || null,
      ultima_atualizacao: dataDatasus(f.dtAtualizacao),
      desativado,
      motivo_desativacao: desativado ? f.dsMotivoDesab?.trim() || `código ${f.coMotivoDesab?.trim()}` : null,
      alvara_numero: f.nuAlvara?.trim() || null,
      alvara_emissao: dataDatasus(f.dtExpAlvara),
    });
  }
  return { ok: true, buscadoPor, estabelecimentos, dataCarga };
}

export type ContextoCnes = { tipoId: string; aplicaATodas: boolean; regras: RegraVencimento[] };

export async function carregarContextoCnes(supabase: Supa): Promise<ContextoCnes | null> {
  const { data: tipo } = await supabase
    .from("legalizacao_tipos_documento")
    .select("id, aplica_a_todas")
    .eq("nome", NOME_TIPO_CNES)
    .eq("ativo", true)
    .maybeSingle();
  if (!tipo) return null;
  const { data: regras } = await supabase.from("legalizacao_regras_vencimento").select("*").eq("tipo_id", tipo.id);
  return { tipoId: tipo.id, aplicaATodas: tipo.aplica_a_todas, regras: (regras ?? []) as RegraVencimento[] };
}

export type EmpresaCnes = {
  id: string;
  cnpj: string | null;
  cpf: string | null;
  municipality_ibge_code: string | null;
};

/** Empresas ativas em que o tipo CNES se aplica (respeita "não se aplica"). */
export async function empresasParaCnes(supabase: Supa, ctx: ContextoCnes): Promise<(EmpresaCnes & { nome: string })[]> {
  const [{ data: empresas }, { data: excecoes }] = await Promise.all([
    supabase
      .from("companies")
      .select("id, cnpj, cpf, municipality_ibge_code, legal_name, trade_name, codigo_cliente")
      .eq("ativa", true)
      .order("legal_name"),
    supabase.from("legalizacao_tipos_empresas_excecao").select("company_id, aplicavel").eq("tipo_id", ctx.tipoId),
  ]);
  const excecao = new Map((excecoes ?? []).map((x) => [x.company_id as string, x.aplicavel as boolean]));
  return (empresas ?? [])
    .filter((e) => tipoAplicavel(ctx.aplicaATodas, excecao.get(e.id)))
    .filter((e) => e.cnpj || e.cpf)
    .map((e) => ({
      id: e.id,
      cnpj: e.cnpj,
      cpf: e.cpf,
      municipality_ibge_code: e.municipality_ibge_code,
      nome: e.codigo_cliente ? `#${e.codigo_cliente} ${e.trade_name || e.legal_name}` : e.trade_name || e.legal_name,
    }));
}

/**
 * A licença CNES da empresa a partir dos estabelecimentos: entre os ativos
 * (ou todos, se todos estão desativados), o que vence primeiro manda.
 */
export function licencaDosEstabelecimentos(
  estabelecimentos: EstabelecimentoCnes[],
  regra: RegraVencimento | null,
): { numero: string; data_emissao: string | null; data_vencimento: string | null } | null {
  if (estabelecimentos.length === 0) return null;
  const ativos = estabelecimentos.filter((e) => !e.desativado);
  const base = ativos.length > 0 ? ativos : estabelecimentos;
  const vencimento = (d: string | null) => {
    if (!d) return null;
    const v = regra ? calcularVencimento(regra, d) : calcularVencimento({ modo: "MESES_APOS_EMISSAO", dia: null, mes: null, meses: MESES_PADRAO }, d);
    return v ?? null;
  };
  const ordenados = [...base].sort((a, b) =>
    (a.ultima_atualizacao ?? "0000").localeCompare(b.ultima_atualizacao ?? "0000"),
  );
  const maisAntigo = ordenados[0];
  return {
    numero: base.map((e) => e.cnes).join(", ") + (ativos.length === 0 ? " (desativado)" : ""),
    data_emissao: maisAntigo.ultima_atualizacao,
    data_vencimento: vencimento(maisAntigo.ultima_atualizacao),
  };
}

export type ResultadoSyncCnes =
  | { ok: true; encontrado: boolean; desativado: boolean; vencimento: string | null; mudou: boolean }
  | { ok: false; erro: string };

/** Consulta o DataSUS, grava em cnes_consultas e atualiza a licença CNES. */
export async function sincronizarCnesEmpresa(supabase: Supa, empresa: EmpresaCnes, ctx: ContextoCnes): Promise<ResultadoSyncCnes> {
  const r = await consultarCnes(empresa);
  const agora = new Date().toISOString();

  if (!r.ok) {
    // Só marca a falha: os dados da última consulta boa ficam.
    await supabase
      .from("cnes_consultas")
      .upsert({ company_id: empresa.id, verificado_em: agora, ok: false, erro: r.erro }, { onConflict: "company_id" });
    return { ok: false, erro: r.erro };
  }

  const { error: errConsulta } = await supabase.from("cnes_consultas").upsert(
    {
      company_id: empresa.id,
      verificado_em: agora,
      ok: true,
      erro: null,
      encontrado: r.estabelecimentos.length > 0,
      buscado_por: r.buscadoPor,
      estabelecimentos: r.estabelecimentos,
      data_carga_datasus: r.dataCarga,
    },
    { onConflict: "company_id" },
  );
  if (errConsulta) return { ok: false, erro: `Não gravou a consulta: ${errConsulta.message}` };

  const regra = regraAplicavel(ctx.regras, ctx.tipoId, empresa.municipality_ibge_code);
  const licenca = licencaDosEstabelecimentos(r.estabelecimentos, regra);
  const desativado = r.estabelecimentos.length > 0 && r.estabelecimentos.every((e) => e.desativado);
  // Não achou no DataSUS: a licença fica como está ("pendente de cadastro"
  // se nunca houve) — a tela mostra "não encontrado no DataSUS".
  if (!licenca) return { ok: true, encontrado: false, desativado: false, vencimento: null, mudou: false };

  const dados = {
    numero: licenca.numero,
    orgao: "DataSUS (CNES)",
    data_emissao: licenca.data_emissao,
    data_vencimento: licenca.data_vencimento,
  };
  const { data: existente } = await supabase
    .from("legalizacao_documentos")
    .select("id, numero, orgao, data_emissao, data_vencimento")
    .eq("company_id", empresa.id)
    .eq("tipo_id", ctx.tipoId)
    .maybeSingle();

  let mudou = false;
  if (!existente) {
    const { error } = await supabase
      .from("legalizacao_documentos")
      .insert({ company_id: empresa.id, tipo_id: ctx.tipoId, ...dados, origem: "DATASUS" });
    if (error) return { ok: false, erro: `Não gravou a licença CNES: ${error.message}` };
    mudou = true;
  } else if (
    existente.numero !== dados.numero ||
    existente.orgao !== dados.orgao ||
    existente.data_emissao !== dados.data_emissao ||
    existente.data_vencimento !== dados.data_vencimento
  ) {
    // Licença cadastrada à mão (com arquivo) também é atualizada: o
    // DataSUS é a fonte oficial do cadastro. O arquivo fica.
    const { error } = await supabase.from("legalizacao_documentos").update(dados).eq("id", existente.id);
    if (error) return { ok: false, erro: `Não atualizou a licença CNES: ${error.message}` };
    mudou = true;
  }
  return { ok: true, encontrado: true, desativado, vencimento: licenca.data_vencimento, mudou };
}
