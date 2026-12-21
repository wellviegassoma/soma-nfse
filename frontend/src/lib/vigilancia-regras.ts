// Regras da Vigilância Sanitária (docs/vigilancia-sanitaria.md) — puras,
// usadas no servidor e na tela.

import { CNAE_AMBIGUO, CNAE_CONSELHO } from "@/lib/conselho-classe-regras";

// Os dois módulos por município (Vigilância Sanitária e Alvará de
// Funcionamento) usam o mesmo chassi; o que muda fica neste CFG.
export type TipoCiclo = "VIGILANCIA" | "ALVARA" | "CNES";

export const CFG: Record<
  TipoCiclo,
  { tipo: TipoCiclo; nome: string; tipoDocNome: string; rota: string; doc: string; Doc: string; seiAuto: RegExp | null }
> = {
  VIGILANCIA: {
    tipo: "VIGILANCIA",
    nome: "Vigilância Sanitária",
    tipoDocNome: "Vigilância Sanitária",
    rota: "/legalizacao/vigilancia",
    doc: "licença",
    Doc: "Licença",
    seiAuto: /SANIT/i,
  },
  ALVARA: {
    tipo: "ALVARA",
    nome: "Alvará de Funcionamento",
    tipoDocNome: "Alvará de Funcionamento",
    rota: "/legalizacao/alvara",
    doc: "alvará",
    Doc: "Alvará",
    // "ALVARÁ / …" no SEI mistura inscrição, paralisação etc.: só o processo vinculado à mão.
    seiAuto: null,
  },
  CNES: {
    tipo: "CNES",
    nome: "CNES",
    tipoDocNome: "CNES",
    rota: "/legalizacao/cnes",
    doc: "CNES",
    Doc: "CNES",
    seiAuto: null,
  },
};

/** Passos de cada tipo. O CNES reaproveita os nomes: dados do cliente, atualização enviada, aguardando DataSUS. */
export function passosDe(tipo: TipoCiclo): readonly PassoVig[] {
  return tipo === "CNES" ? (["ANALISE", "DOCUMENTOS", "PROTOCOLO", "LICENCA"] as const) : PASSOS_VIG;
}

/** Mudanças contratuais que pedem alvará novo (decisão de 21/12/2026). */
export const ITENS_ALTERACAO_ALVARA = ["ENDERECO", "ATIVIDADE", "DENOMINACAO"];

export const PASSOS_VIG = ["ANALISE", "DOCUMENTOS", "TAXA", "PROTOCOLO", "EXIGENCIA", "LICENCA"] as const;
export type PassoVig = (typeof PASSOS_VIG)[number];
export type PassoVigOuFim = PassoVig | "EM_DIA" | "CONCLUIDO" | "DISPENSADO";

export const PASSO_VIG_LABEL: Record<PassoVigOuFim, string> = {
  ANALISE: "Análise",
  DOCUMENTOS: "Documentos",
  TAXA: "Taxa",
  PROTOCOLO: "Protocolo",
  EXIGENCIA: "Exigência",
  LICENCA: "Licença",
  EM_DIA: "Em dia",
  CONCLUIDO: "Concluído",
  DISPENSADO: "Dispensado",
};

export function rotulosPassos(tipo: TipoCiclo): Record<PassoVigOuFim, string> {
  if (tipo === "CNES")
    return { ...PASSO_VIG_LABEL, DOCUMENTOS: "Dados do cliente", PROTOCOLO: "Atualização enviada", LICENCA: "Aguardando DataSUS" };
  return tipo === "ALVARA" ? { ...PASSO_VIG_LABEL, LICENCA: "Alvará" } : PASSO_VIG_LABEL;
}

export function instrucao(tipo: TipoCiclo, passo: PassoVig): string {
  if (tipo === "CNES") {
    if (passo === "ANALISE") return "O cliente não tem CNES no DataSUS. Confirme se precisa cadastrar ou dispense (ex.: atende só em hospital, que tem o CNES).";
    if (passo === "DOCUMENTOS") return "Peça ao cliente o que mudou (profissionais, horários, equipamentos, endereço) e registre quando chegar.";
    if (passo === "PROTOCOLO") return "Faça a atualização (ou o cadastro) no CNES, ou mande para a empresa parceira, e registre o envio.";
    if (passo === "LICENCA") return "Aguardando o DataSUS mostrar a atualização. A consulta é diária: quando aparecer, a linha volta para Em dia sozinha.";
  }
  if (tipo === "ALVARA") {
    if (passo === "ANALISE")
      return "Confira se o cliente precisa de alvará (estabelecimento, endereço, atividade). Se já tem alvará válido, marque em dia ou anexe o existente.";
    if (passo === "LICENCA") return "Aguardando a prefeitura. Quando o alvará sair, anexe aqui (emissão e validade, se tiver) para concluir.";
    if (passo === "PROTOCOLO") return "Abra o processo na prefeitura e registre o número.";
    if (passo === "TAXA") return "Emita a guia da taxa do alvará, envie ao cliente e registre o pagamento.";
  }
  return PASSO_VIG_INSTRUCAO[passo];
}

export const PASSO_VIG_INSTRUCAO: Record<PassoVig, string> = {
  ANALISE: "Confira se o cliente precisa de licença sanitária este ano (atividade, local, mudanças). Confirme ou dispense.",
  DOCUMENTOS: "Peça ao cliente os documentos da renovação (eContador/e-mail) e registre quando chegarem.",
  TAXA: "Emita a guia da taxa da Vigilância, envie ao cliente e registre o pagamento.",
  PROTOCOLO: "Abra o processo no órgão e registre o número. Em Petrópolis, o SEI faz isso sozinho.",
  EXIGENCIA: "O órgão pediu algo (exigência ou vistoria). Resolva com o cliente e registre a resposta.",
  LICENCA: "Aguardando o órgão. Quando a licença sair, anexe aqui (com emissão e validade) para concluir.",
};

export type ModoRegra = "DATA_FIXA" | "MESES_APOS_EMISSAO" | "INDETERMINADO" | "VALIDADE_PROPRIA";

export type RegraMunicipio = {
  id: string;
  municipality_ibge_code: string | null;
  municipality_name: string | null;
  state: string | null;
  modo: ModoRegra;
  dia: number | null;
  mes: number | null;
  meses: number | null;
  antecedencia_dias: number;
  tem_taxa: boolean;
  observacao: string | null;
};

export function descreverRegra(r: RegraMunicipio | null | undefined): string {
  if (!r) return "Calendário a definir";
  if (r.modo === "DATA_FIXA") return `Vence todo ${String(r.dia).padStart(2, "0")}/${String(r.mes).padStart(2, "0")}`;
  if (r.modo === "MESES_APOS_EMISSAO") return `${r.meses} meses após a emissão`;
  if (r.modo === "VALIDADE_PROPRIA") return "Validade própria (a escrita em cada documento)";
  return "Indeterminado (não vence)";
}

const somaMeses = (iso: string, meses: number) => {
  const [a, m, d] = iso.slice(0, 10).split("-").map(Number);
  const dt = new Date(Date.UTC(a, m - 1 + meses, d));
  return dt.toISOString().slice(0, 10);
};

export type LicencaAnterior = { emissao: string | null; validade: string | null; origem: string } | null;

/**
 * Vencimento da obrigação do ano:
 * - data fixa: o dia/mês do município no ano da campanha;
 * - meses após a emissão: validade da licença anterior, ou emissão + meses;
 *   sem licença anterior → null ("sem licença anterior", vai para o topo);
 * - sem renovação ou município sem regra → null.
 */
export function calcularVencimento(
  regra: RegraMunicipio | null | undefined,
  ano: number,
  anterior: LicencaAnterior,
): { vence: string | null; origem: string } {
  if (!regra) return { vence: null, origem: "Calendário do município a definir" };
  if (regra.modo === "DATA_FIXA" && regra.dia && regra.mes) {
    return {
      vence: `${ano}-${String(regra.mes).padStart(2, "0")}-${String(regra.dia).padStart(2, "0")}`,
      origem: "Data fixa do município",
    };
  }
  if (regra.modo === "MESES_APOS_EMISSAO" && regra.meses) {
    if (anterior?.validade) return { vence: anterior.validade, origem: `Validade da ${anterior.origem}` };
    if (anterior?.emissao) return { vence: somaMeses(anterior.emissao, regra.meses), origem: `${anterior.origem} + ${regra.meses} meses` };
    return { vence: null, origem: "Sem licença anterior" };
  }
  if (regra.modo === "VALIDADE_PROPRIA") {
    if (anterior?.validade) return { vence: anterior.validade, origem: `Validade da ${anterior.origem}` };
    return { vence: null, origem: anterior ? "Sem validade escrita: não vence" : "Sem documento anterior" };
  }
  return { vence: null, origem: "Indeterminado: não vence" };
}

/** O município dá prazo indeterminado ao documento anterior? */
export function naoVence(regra: RegraMunicipio | null | undefined, anterior: LicencaAnterior): boolean {
  if (!regra || !anterior) return false;
  return regra.modo === "INDETERMINADO" || (regra.modo === "VALIDADE_PROPRIA" && !anterior.validade);
}

/** CNAE de saúde (qualquer conselho de saúde ou CNAE ambíguo de saúde, grupos 86/87/75). */
export function temCnaeSaude(cnaes: string[]): boolean {
  return cnaes.some((c) => {
    const d = c.replace(/\D/g, "").padStart(7, "0");
    return !!CNAE_CONSELHO[d] || !!CNAE_AMBIGUO[d] || d.startsWith("86") || d.startsWith("87") || d.startsWith("75");
  });
}

export function sugerirVigilancia(e: {
  pessoaFisica: boolean;
  temCnes: boolean;
  temLicenca: boolean;
  temSei: boolean;
  cnaes: string[];
  semLeituraReceita: boolean;
}): { sugestao: "CONFIRMAR" | "VERIFICAR" | "DISPENSAR"; motivo: string } {
  const sinais = [e.temCnes && "tem CNES", e.temLicenca && "tem licença anterior", e.temSei && "tem processo no SEI"].filter(Boolean);
  if (sinais.length) return { sugestao: "CONFIRMAR", motivo: sinais.join(", ") };
  if (e.pessoaFisica) return { sugestao: "VERIFICAR", motivo: "Pessoa física sem CNES, licença ou processo — conferir" };
  if (e.semLeituraReceita) return { sugestao: "VERIFICAR", motivo: "Sem leitura dos CNAEs na Receita" };
  if (temCnaeSaude(e.cnaes)) return { sugestao: "VERIFICAR", motivo: "CNAE de saúde sem CNES, licença ou processo" };
  return { sugestao: "DISPENSAR", motivo: "Nenhum CNAE de saúde" };
}
