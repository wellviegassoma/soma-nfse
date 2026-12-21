import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import {
  finalizarExecucao,
  iniciarExecucao,
  registrarAchados,
  type Achado,
  type Gravidade,
  type OrigemExecucao,
} from "@/lib/agentes/registro";

// Norma — revisão cadastral (docs/norma.md).
//
// 1. RECEITA: renova empresa_receita_cnpj das PJ ativas com mais de 30 dias
//    (BrasilAPI, grátis; Minha Receita de reserva) guardando também opção
//    pelo Simples/MEI, endereço com IBGE e data de abertura.
// 2. JULGAR: norma_julgar() no banco devolve os achados — por empresa quando
//    são poucos e graves, consolidados por regra quando atingem muitas.
// Achado com "aplicar" na evidência ganha o botão "Aplicar dado da Receita"
// (lib/actions/norma.ts, nível 1 pela trava).

const AGENTE = "norma";
const VALIDADE_DIAS = 30;
const PAUSA_MS = 350;

type Receita = {
  cnae_fiscal?: number | string;
  cnae_fiscal_descricao?: string;
  cnaes_secundarios?: { codigo?: number | string; descricao?: string }[];
  qsa?: { nome_socio?: string; qualificacao_socio?: string }[];
  identificador_matriz_filial?: number;
  opcao_pelo_simples?: boolean | null;
  data_opcao_pelo_simples?: string | null;
  data_exclusao_do_simples?: string | null;
  opcao_pelo_mei?: boolean | null;
  data_inicio_atividade?: string | null;
  codigo_municipio_ibge?: number | string | null;
  municipio?: string | null;
  uf?: string | null;
  cep?: string | number | null;
  descricao_tipo_de_logradouro?: string | null;
  logradouro?: string | null;
  numero?: string | null;
  complemento?: string | null;
  bairro?: string | null;
};

async function lerReceita(cnpj: string): Promise<Receita | { erro: string }> {
  const fontes = [`https://brasilapi.com.br/api/cnpj/v1/${cnpj}`, `https://minhareceita.org/${cnpj}`];
  let ultimo = "sem resposta";
  for (const url of fontes) {
    try {
      const r = await fetch(url, { headers: { "User-Agent": "soma-nfse/1.0" }, signal: AbortSignal.timeout(12_000) });
      if (r.status === 404) return { erro: "CNPJ não encontrado na Receita" };
      if (!r.ok) {
        ultimo = `HTTP ${r.status}`;
        continue;
      }
      return (await r.json()) as Receita;
    } catch (e) {
      ultimo = e instanceof Error ? e.message : String(e);
    }
  }
  return { erro: ultimo };
}

const titulo = (s: string | null | undefined) =>
  (s ?? "")
    .toLowerCase()
    .replace(/(^|\s|-)(\p{L})/gu, (_, a: string, b: string) => a + b.toUpperCase())
    .replace(/\b(De|Da|Do|Das|Dos|E)\b/g, (m) => m.toLowerCase())
    .trim() || null;
const data = (s: string | null | undefined) => (s && /^\d{4}-\d{2}-\d{2}/.test(s) ? s.slice(0, 10) : null);
const digitos = (v: unknown) => String(v ?? "").replace(/\D/g, "");

/** Linha de empresa_receita_cnpj a partir da resposta da BrasilAPI/Minha Receita. */
export function linhaReceita(companyId: string, r: Receita) {
  const logradouro = [r.descricao_tipo_de_logradouro, r.logradouro].filter(Boolean).join(" ");
  return {
    company_id: companyId,
    cnae_principal: digitos(r.cnae_fiscal) || null,
    cnae_principal_descricao: r.cnae_fiscal_descricao ?? null,
    cnaes_secundarios: (r.cnaes_secundarios ?? [])
      .filter((c) => digitos(c.codigo) && digitos(c.codigo) !== "0")
      .map((c) => ({ codigo: digitos(c.codigo), descricao: c.descricao ?? "" })),
    qsa: (r.qsa ?? []).map((s) => ({ nome: s.nome_socio ?? "", qualificacao: s.qualificacao_socio ?? "" })),
    matriz_filial: r.identificador_matriz_filial === 2 ? "FILIAL" : r.identificador_matriz_filial === 1 ? "MATRIZ" : null,
    opcao_simples: r.opcao_pelo_simples ?? null,
    opcao_mei: r.opcao_pelo_mei ?? null,
    data_opcao_simples: data(r.data_opcao_pelo_simples),
    data_exclusao_simples: data(r.data_exclusao_do_simples),
    data_abertura: data(r.data_inicio_atividade),
    municipio_ibge: digitos(r.codigo_municipio_ibge) || null,
    municipio_nome: titulo(r.municipio),
    uf: r.uf ?? null,
    cep: digitos(r.cep) || null,
    logradouro: titulo(logradouro),
    numero: r.numero ?? null,
    complemento: titulo(r.complemento),
    bairro: titulo(r.bairro),
    consultado_em: new Date().toISOString(),
    dados_cadastrais_em: new Date().toISOString(),
    erro: null,
  };
}

export async function renovarReceita(admin: SupabaseClient, limiteMs: number, inicio: number) {
  const [{ data: empresas }, { data: lidas }] = await Promise.all([
    admin.from("companies").select("id, cnpj, person_type").eq("ativa", true),
    admin.from("empresa_receita_cnpj").select("company_id, dados_cadastrais_em"),
  ]);
  const porEmpresa = new Map((lidas ?? []).map((l) => [l.company_id as string, l.dados_cadastrais_em as string | null]));
  const corte = Date.now() - VALIDADE_DIAS * 86400_000;
  const fila = (empresas ?? [])
    .filter((e) => e.person_type !== "PF" && digitos(e.cnpj).length === 14)
    .filter((e) => {
      const em = porEmpresa.get(e.id as string);
      return !em || Date.parse(em) < corte;
    })
    // quem nunca foi lido primeiro
    .sort((a, b) => Number(porEmpresa.has(a.id as string)) - Number(porEmpresa.has(b.id as string)));

  let ok = 0;
  let falhas = 0;
  for (const e of fila) {
    if (Date.now() - inicio > limiteMs) break;
    const r = await lerReceita(digitos(e.cnpj));
    if ("erro" in r) {
      falhas += 1;
      // Não apaga o que já existe: só marca o erro se nunca houve leitura boa.
      if (!porEmpresa.has(e.id as string)) {
        await admin.from("empresa_receita_cnpj").upsert({ company_id: e.id, erro: r.erro, consultado_em: new Date().toISOString() }, { onConflict: "company_id" });
      }
    } else {
      const { error } = await admin.from("empresa_receita_cnpj").upsert(linhaReceita(e.id as string, r), { onConflict: "company_id" });
      if (error) falhas += 1;
      else ok += 1;
    }
    await new Promise((res) => setTimeout(res, PAUSA_MS));
  }
  return { naFila: fila.length, ok, falhas, restantes: Math.max(0, fila.length - ok - falhas) };
}

type Linha = { regra: string; chave: string; company_id: string | null; qtd: number; empresas: { id: string; codigo: string | null; nome: string }[]; extra: Record<string, unknown> | null };

const NOMES_RESP: Record<string, string> = { contabil: "contábil", fiscal: "fiscal", dp: "de DP", legalizacao: "de legalização" };

const nomeEmpresa = (l: Linha) => {
  const e = l.empresas?.[0];
  return e ? `${e.codigo ? `#${e.codigo} ` : ""}${e.nome}` : "";
};

const REGRAS: Record<string, { gravidade: Gravidade; titulo: (l: Linha) => string; detalhe: (l: Linha) => string }> = {
  N1: { gravidade: "ALTA", titulo: (l) => `${nomeEmpresa(l)}: sem regime tributário`, detalhe: () => "Sem regime, a empresa fica fora da Serena e do Newton." },
  N2: {
    gravidade: "ALTA",
    titulo: (l) => `${nomeEmpresa(l)}: regime do cadastro não bate com a Receita`,
    detalhe: (l) =>
      `Cadastro: ${l.extra?.cadastro}. Receita: ${l.extra?.opcao_mei ? "MEI" : l.extra?.opcao_simples ? "optante do Simples" : "não optante do Simples"}` +
      `${l.extra?.data_exclusao_simples ? ` (excluída do Simples em ${l.extra.data_exclusao_simples})` : ""}. Regime não é corrigido por botão: confira e ajuste no cadastro.`,
  },
  N3: {
    gravidade: "ALTA",
    titulo: (l) => `${nomeEmpresa(l)}: município do cadastro diferente da Receita`,
    detalhe: (l) => {
      const c = l.extra?.cadastro as { municipio?: string; uf?: string } | undefined;
      const r = l.extra?.receita as { municipio?: string; uf?: string } | undefined;
      return `Cadastro: ${c?.municipio ?? "—"}/${c?.uf ?? "—"}. Receita: ${r?.municipio ?? "—"}/${r?.uf ?? "—"}. O município decide o ISS e a rotina (Serena/Newton).`;
    },
  },
  N4: {
    gravidade: "MEDIA",
    titulo: (l) => `${nomeEmpresa(l)}: CNAE ${l.extra?.cadastro ? "diferente da Receita" : "vazio"}`,
    detalhe: (l) => `Cadastro: ${l.extra?.cadastro || "—"}. Receita: ${l.extra?.receita} — ${l.extra?.descricao_receita ?? ""}.`,
  },
  N5: { gravidade: "ALTA", titulo: (l) => `${nomeEmpresa(l)}: certificado digital vencido`, detalhe: (l) => `Venceu em ${l.extra?.venceu_em}. Busca e emissão de notas com ele falham; renove ou remova.` },
  N6: { gravidade: "ALTA", titulo: (l) => `${nomeEmpresa(l)}: busca de notas sem procuração (E2245)`, detalhe: (l) => `A busca pela procuração da SOMA foi recusada: falta procuração do cliente no e-CAC. ${String(l.extra?.erro ?? "")}` },
  N7: { gravidade: "MEDIA", titulo: (l) => `${l.qtd} empresa(s) de Petrópolis sem CMC`, detalhe: () => "Sem o CMC, a guia de ISS retido de Petrópolis não sai." },
  N8: { gravidade: "MEDIA", titulo: (l) => `${l.qtd} empresa(s) do Presumido sem configuração de ISS`, detalhe: () => "Alíquota padrão (ISS percentual) ou valor e número de profissionais (ISS fixo) faltando: o Newton calcula errado." },
  N9: {
    gravidade: "MEDIA",
    titulo: (l) => `${l.qtd} empresa(s) do Simples sem data de abertura`,
    detalhe: (l) => {
      const n = ((l.extra?.aplicar as { itens?: unknown[] } | undefined)?.itens ?? []).length;
      return `A Serena usa a data de abertura para o RBT12 proporcional. A Receita tem a data de ${n} delas — dá para aplicar de uma vez.`;
    },
  },
  N11: { gravidade: "BAIXA", titulo: (l) => `${l.qtd} empresa(s) com sócios na Receita e nenhum sócio cadastrado`, detalhe: () => "O QSA da Receita já está no sistema; o cadastro de sócios da empresa está vazio." },
  N12: { gravidade: "BAIXA", titulo: (l) => `${l.qtd} cliente(s) sem responsável ${NOMES_RESP[String(l.extra?.responsavel)] ?? ""}`, detalhe: () => "Sem responsável, os avisos dos agentes não têm para quem ir." },
  P1: { gravidade: "MEDIA", titulo: (l) => `${l.qtd} pessoa(s) física(s) sem endereço/município ou com CPF inválido`, detalhe: () => "Carnê-Leão e IRPF dependem do CPF e do município corretos." },
};

export async function julgar(admin: SupabaseClient): Promise<Achado[]> {
  const { data, error } = await admin.rpc("norma_julgar");
  if (error) throw new Error(`norma_julgar: ${error.message}`);
  return ((data ?? []) as Linha[])
    .filter((l) => REGRAS[l.regra])
    .map((l) => {
      const r = REGRAS[l.regra];
      const { aplicar, ...resto } = (l.extra ?? {}) as Record<string, unknown>;
      return {
        chave: l.chave,
        categoria: "cadastro",
        gravidade: r.gravidade,
        titulo: r.titulo(l),
        detalhe: r.detalhe(l),
        evidencia: { regra: l.regra, ...resto, ...(aplicar ? { aplicar } : {}), empresas: l.empresas },
        companyId: l.company_id,
      };
    });
}

export type ResultadoNorma = {
  execucaoId: string;
  status: "OK" | "COM_FALHAS" | "ERRO";
  receita: { naFila: number; ok: number; falhas: number; restantes: number };
  achados: number;
  novos: number;
  resolvidos: number;
  erro?: string;
};

export async function rodarNorma(admin: SupabaseClient, origem: OrigemExecucao, pedidoPor?: string | null, orcamentoMs = 200_000): Promise<ResultadoNorma> {
  const inicio = Date.now();
  const execucaoId = await iniciarExecucao(admin, AGENTE, origem, pedidoPor);
  let receita = { naFila: 0, ok: 0, falhas: 0, restantes: 0 };
  try {
    receita = await renovarReceita(admin, orcamentoMs * 0.85, inicio);
    const achados = await julgar(admin);
    const reg = await registrarAchados(admin, AGENTE, execucaoId, achados, ["cadastro"]);

    const [{ count: ativas }, { count: comReceita }, { count: pfs }] = await Promise.all([
      admin.from("companies").select("id", { count: "exact", head: true }).eq("ativa", true),
      admin.from("empresa_receita_cnpj").select("company_id", { count: "exact", head: true }).not("dados_cadastrais_em", "is", null),
      admin.from("companies").select("id", { count: "exact", head: true }).eq("ativa", true).eq("person_type", "PF"),
    ]);
    const universo = ativas ?? 0;
    const verificados = Math.min(universo, (comReceita ?? 0) + (pfs ?? 0));
    const status = receita.falhas ? "COM_FALHAS" : "OK";
    await finalizarExecucao(admin, execucaoId, {
      status,
      universo,
      verificados,
      pulados: Math.max(0, universo - verificados),
      motivoPulo:
        universo > verificados
          ? `${universo - verificados} empresa(s) ainda sem dados da Receita (continua na próxima rodada${receita.falhas ? `; ${receita.falhas} falha(s) na consulta` : ""}).`
          : null,
      achadosNovos: reg.novos,
      achadosResolvidos: reg.resolvidos,
      resumo: { receita, achados: achados.length, repetidos: reg.repetidos, silenciados: reg.silenciados },
    });
    return { execucaoId, status, receita, achados: achados.length, novos: reg.novos, resolvidos: reg.resolvidos };
  } catch (e) {
    const erro = e instanceof Error ? e.message : String(e);
    await finalizarExecucao(admin, execucaoId, { status: "ERRO", erro, resumo: { receita } });
    return { execucaoId, status: "ERRO", receita, achados: 0, novos: 0, resolvidos: 0, erro };
  }
}
