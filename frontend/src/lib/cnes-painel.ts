import "server-only";
import { createClient } from "@/lib/supabase/server";
import { hojeSaoPaulo } from "@/app/legalizacao/processos/status";
import { ANTECEDENCIA_PADRAO_DIAS, diasEntre, regraAplicavel, type RegraVencimento } from "@/lib/legalizacao-licencas";
import { carregarContextoCnes, empresasParaCnes, type EstabelecimentoCnes } from "@/lib/cnes-datasus";

// Aba "CNES" da Legalização: uma linha por empresa ativa em que o CNES se
// aplica, com o resultado da última consulta ao DataSUS (cnes_consultas) e
// o vencimento da licença CNES (última atualização + regra do tipo).

export type SituacaoCnes = "VENCIDO" | "VENCENDO" | "EM_DIA" | "DESATIVADO" | "SEM_CNES" | "NAO_CONSULTADO";

export const SITUACAO_CNES: Record<SituacaoCnes, { label: string; tone: "danger" | "warning" | "success" | "neutral" }> = {
  VENCIDO: { label: "Vencido", tone: "danger" },
  VENCENDO: { label: "Vencendo", tone: "warning" },
  EM_DIA: { label: "Em dia", tone: "success" },
  DESATIVADO: { label: "Desativado", tone: "danger" },
  SEM_CNES: { label: "Sem CNES no DataSUS", tone: "neutral" },
  NAO_CONSULTADO: { label: "Não consultado", tone: "neutral" },
};

// Abas da tabela. "com_cnes" é o padrão: é o que a equipe acompanha.
export const FILTROS_CNES = [
  ["com_cnes", "Com CNES"],
  ["vencidos", "Vencidos"],
  ["vencendo", "Vencendo"],
  ["em_dia", "Em dia"],
  ["desativados", "Desativados"],
  ["sem_cnes", "Sem CNES no DataSUS"],
  ["nao_consultados", "Não consultados / falha"],
] as const;
export type FiltroCnes = (typeof FILTROS_CNES)[number][0];

const SITUACOES_DO_FILTRO: Record<FiltroCnes, SituacaoCnes[]> = {
  com_cnes: ["VENCIDO", "VENCENDO", "EM_DIA", "DESATIVADO"],
  vencidos: ["VENCIDO"],
  vencendo: ["VENCENDO"],
  em_dia: ["EM_DIA"],
  desativados: ["DESATIVADO"],
  sem_cnes: ["SEM_CNES"],
  nao_consultados: ["NAO_CONSULTADO"],
};

export type LinhaCnes = {
  companyId: string;
  codigoCliente: string | null;
  empresa: string;
  documento: string | null;
  estabelecimentos: EstabelecimentoCnes[];
  ultimaAtualizacao: string | null;
  vencimento: string | null;
  dias: number | null;
  situacao: SituacaoCnes;
  falha: string | null; // última consulta falhou (os dados são da anterior)
  consultadoEm: string | null;
  renovacaoId: string | null;
};

export type ParametrosCnes = { f: FiltroCnes; q: string };

export function lerParametrosCnes(sp: Record<string, string | string[] | undefined>): ParametrosCnes {
  const f = typeof sp.f === "string" ? sp.f : "";
  return {
    f: (FILTROS_CNES.some(([k]) => k === f) ? f : "com_cnes") as FiltroCnes,
    q: typeof sp.q === "string" ? sp.q.trim() : "",
  };
}

const normalizar = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();

type Consulta = {
  company_id: string;
  verificado_em: string;
  ok: boolean;
  erro: string | null;
  encontrado: boolean | null;
  estabelecimentos: EstabelecimentoCnes[] | null;
  data_carga_datasus: string | null;
};

export async function carregarPainelCnes(p: ParametrosCnes) {
  const supabase = await createClient();
  const ctx = await carregarContextoCnes(supabase);
  if (!ctx) return null;

  const [empresas, { data: consultas }, { data: docs }, { data: renovacoes }, { data: dadosEmpresas }] = await Promise.all([
    empresasParaCnes(supabase, ctx),
    supabase.from("cnes_consultas").select("company_id, verificado_em, ok, erro, encontrado, estabelecimentos, data_carga_datasus"),
    supabase.from("legalizacao_documentos").select("company_id, data_emissao, data_vencimento").eq("tipo_id", ctx.tipoId),
    supabase
      .from("legalizacao_processos")
      .select("id, company_id")
      .eq("tipo_processo", "RENOVACAO")
      .eq("licenca_tipo_id", ctx.tipoId)
      .is("data_conclusao", null)
      .is("arquivado_em", null),
    supabase.from("companies").select("id, codigo_cliente, cnpj, cpf").eq("ativa", true),
  ]);

  const consultaPor = new Map(((consultas ?? []) as Consulta[]).map((c) => [c.company_id, c]));
  const docPor = new Map((docs ?? []).map((d) => [d.company_id as string, d]));
  const renovacaoPor = new Map((renovacoes ?? []).map((r) => [r.company_id as string, r.id as string]));
  const extra = new Map((dadosEmpresas ?? []).map((e) => [e.id as string, e]));
  const hoje = hojeSaoPaulo();

  const todas: LinhaCnes[] = empresas.map((e) => {
    const c = consultaPor.get(e.id);
    const doc = docPor.get(e.id);
    const estabelecimentos = c?.estabelecimentos ?? [];
    const antecedencia =
      regraAplicavel(ctx.regras as RegraVencimento[], ctx.tipoId, e.municipality_ibge_code)?.antecedencia_dias ??
      ANTECEDENCIA_PADRAO_DIAS;
    const vencimento = (doc?.data_vencimento as string | null) ?? null;
    const dias = vencimento ? diasEntre(hoje, vencimento) : null;

    let situacao: SituacaoCnes;
    if (!c || c.encontrado == null) situacao = "NAO_CONSULTADO";
    else if (!c.encontrado) situacao = "SEM_CNES";
    else if (estabelecimentos.length > 0 && estabelecimentos.every((x) => x.desativado)) situacao = "DESATIVADO";
    else if (dias == null) situacao = "NAO_CONSULTADO";
    else if (dias < 0) situacao = "VENCIDO";
    else if (dias <= antecedencia) situacao = "VENCENDO";
    else situacao = "EM_DIA";

    const x = extra.get(e.id);
    return {
      companyId: e.id,
      codigoCliente: (x?.codigo_cliente as string | null) ?? null,
      empresa: e.nome.replace(/^#\S+\s/, ""),
      documento: (x?.cnpj as string | null) || (x?.cpf as string | null) || null,
      estabelecimentos,
      ultimaAtualizacao: (doc?.data_emissao as string | null) ?? null,
      vencimento,
      dias,
      situacao,
      falha: c && !c.ok ? c.erro : null,
      consultadoEm: c?.verificado_em ?? null,
      renovacaoId: renovacaoPor.get(e.id) ?? null,
    };
  });

  const termo = normalizar(p.q);
  const digitos = p.q.replace(/\D/g, "");
  const buscadas = todas.filter((l) => {
    if (!termo) return true;
    const alvo = normalizar(`${l.empresa} ${l.codigoCliente ?? ""} ${l.estabelecimentos.map((e) => `${e.cnes} ${e.nome}`).join(" ")}`);
    return alvo.includes(termo) || (digitos.length >= 3 && (l.documento ?? "").includes(digitos));
  });

  const contagem = Object.fromEntries(
    (Object.keys(SITUACAO_CNES) as SituacaoCnes[]).map((s) => [s, buscadas.filter((l) => l.situacao === s).length]),
  ) as Record<SituacaoCnes, number>;
  // Falha na última consulta também aparece em "Não consultados / falha".
  const naAba = buscadas.filter(
    (l) => SITUACOES_DO_FILTRO[p.f].includes(l.situacao) || (p.f === "nao_consultados" && l.falha),
  );
  // O mais urgente primeiro: vencido há mais tempo no topo.
  naAba.sort(
    (a, b) =>
      (a.dias ?? Number.MAX_SAFE_INTEGER) - (b.dias ?? Number.MAX_SAFE_INTEGER) || a.empresa.localeCompare(b.empresa),
  );

  const ultimaConsulta = ((consultas ?? []) as Consulta[])
    .map((c) => c.verificado_em)
    .sort()
    .at(-1) ?? null;
  const dataCarga = ((consultas ?? []) as Consulta[])
    .map((c) => c.data_carga_datasus)
    .filter(Boolean)
    .sort()
    .at(-1) ?? null;

  return { tipoId: ctx.tipoId, linhas: naAba, contagem, total: buscadas.length, ultimaConsulta, dataCarga };
}
