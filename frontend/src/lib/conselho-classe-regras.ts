// Regras do Conselho de Classe (docs/conselho-de-classe.md) — puras, sem
// banco: usadas no servidor (geração da campanha, ações) e no cliente (tela).

// A sigla é livre (só letras, 2 a 10): a lista da tela é a dos conselhos
// conhecidos abaixo + toda sigla que já foi usada no sistema (fase_do).
export type SiglaConselho = string;

/** Conselhos conhecidos, com a área — aparecem sempre na lista. */
export const CONSELHOS_CONHECIDOS: Record<string, string> = {
  CRM: "Medicina",
  CRO: "Odontologia",
  CREFITO: "Fisioterapia e Terapia Ocupacional",
  COREN: "Enfermagem",
  CRN: "Nutrição",
  CRP: "Psicologia",
  CRFA: "Fonoaudiologia",
  CRF: "Farmácia",
  CRBM: "Biomedicina",
  CRMV: "Medicina Veterinária",
  CREF: "Educação Física",
  CRTR: "Técnicos em Radiologia",
  CRESS: "Serviço Social",
  CRC: "Contabilidade",
  CRA: "Administração",
  CAU: "Arquitetura e Urbanismo",
  CREA: "Engenharia e Agronomia",
  CRECI: "Corretores de Imóveis",
  CORE: "Representantes Comerciais",
  CRQ: "Química",
  OAB: "Advocacia",
};

/** "crc", "C.R.C." → "CRC". Devolve null se não for uma sigla válida. */
export function normalizarSigla(s: string | null | undefined): string | null {
  const v = (s ?? "").replace(/[^A-Za-z]/g, "").toUpperCase();
  return /^[A-Z]{2,10}$/.test(v) ? v : null;
}

/** Como a sigla aparece na tela ("CRFA" → "CRFa"). */
export function rotuloSigla(s: string): string {
  return s === "CRFA" ? "CRFa" : s;
}

/** "CRM — Medicina"; sigla nova sem área conhecida fica só a sigla. */
export function nomeSigla(s: string): string {
  return CONSELHOS_CONHECIDOS[s] ? `${rotuloSigla(s)} — ${CONSELHOS_CONHECIDOS[s]}` : rotuloSigla(s);
}

/** Conhecidos (na ordem acima) + siglas já usadas no sistema, sem repetir. */
export function listaSiglas(usadas: string[] = []): string[] {
  const conhecidas = Object.keys(CONSELHOS_CONHECIDOS);
  const extras = [...new Set(usadas.map(normalizarSigla).filter((s): s is string => !!s))]
    .filter((s) => !conhecidas.includes(s) && s !== "OUTRO")
    .sort();
  return [...conhecidas, ...extras];
}

/** "CRM-RJ", "CRC-MG". */
export function rotuloConselho(c: { sigla: string; uf: string; nome_outro?: string | null }): string {
  const base = c.sigla === "OUTRO" ? c.nome_outro || "Outro" : rotuloSigla(c.sigla);
  return `${base}-${c.uf}`;
}

// CNAE (7 dígitos) → conselho que ele exige. Só o que é inequívoco.
export const CNAE_CONSELHO: Record<string, SiglaConselho> = {
  "8630501": "CRM", // ambulatorial com procedimentos cirúrgicos
  "8630502": "CRM", // ambulatorial com exames complementares
  "8630503": "CRM", // restrita a consultas
  "8610101": "CRM", // hospital (exceto pronto-socorro)
  "8610102": "CRM", // pronto-socorro
  "8640201": "CRM",
  "8640203": "CRM",
  "8640204": "CRM",
  "8640205": "CRM", // imagem com radiação
  "8640206": "CRM",
  "8640207": "CRM", // imagem sem radiação
  "8640208": "CRM",
  "8640209": "CRM",
  "8640210": "CRM",
  "8640211": "CRM",
  "8640212": "CRM",
  "8640213": "CRM",
  "8640214": "CRM",
  "8630504": "CRO",
  "8650004": "CREFITO",
  "8650005": "CREFITO", // terapia ocupacional
  "8650001": "COREN",
  "8711502": "COREN",
  "8712300": "COREN",
  "8650002": "CRN",
  "8650003": "CRP",
  "8650006": "CRFA",
  "7500100": "CRMV",
  "4771701": "CRF",
  "4771702": "CRF",
};

// CNAEs de saúde que não dizem o conselho sozinhos.
export const CNAE_AMBIGUO: Record<string, string> = {
  "8630599": "ambulatorial \"outras\"",
  "8650099": "paramédica \"outras\"",
  "8690901": "práticas integrativas",
  "8640202": "laboratório clínico (CRF, CRBM ou CRM)",
  "8640299": "diagnóstico \"outras\"",
  "8630506": "vacinação",
  "8630507": "reprodução assistida",
  "8690999": "saúde \"outras\"",
};

/** 8630503 → "8630-5/03". */
export function formatarCnae(c: string): string {
  const d = c.replace(/\D/g, "").padStart(7, "0");
  return `${d.slice(0, 4)}-${d[4]}/${d.slice(5)}`;
}

export type SugestaoConselho = {
  /** Conselhos exigidos pelos CNAEs, com os CNAEs que justificam cada um. */
  conselhos: { sigla: SiglaConselho; cnaes: string[] }[];
  ambiguos: string[];
};

export function sugerirConselhos(cnaes: string[]): SugestaoConselho {
  const mapa = new Map<SiglaConselho, string[]>();
  const ambiguos: string[] = [];
  for (const bruto of cnaes) {
    const c = bruto.replace(/\D/g, "").padStart(7, "0");
    const sigla = CNAE_CONSELHO[c];
    if (sigla) mapa.set(sigla, [...(mapa.get(sigla) ?? []), formatarCnae(c)]);
    else if (CNAE_AMBIGUO[c]) ambiguos.push(`${formatarCnae(c)} ${CNAE_AMBIGUO[c]}`);
  }
  return { conselhos: [...mapa].map(([sigla, cnaes]) => ({ sigla, cnaes })), ambiguos };
}

// ---------------------------------------------------------------------------
// Passos

export const PASSOS = ["ANALISE", "REDUCAO", "BOLETO", "ENVIO", "PAGAMENTO", "CERTIFICADO"] as const;
export type Passo = (typeof PASSOS)[number];
export type PassoOuFim = Passo | "CONCLUIDO" | "DISPENSADO";

export const PASSO_LABEL: Record<PassoOuFim, string> = {
  ANALISE: "Análise",
  REDUCAO: "Redução",
  BOLETO: "Boleto",
  ENVIO: "Envio",
  PAGAMENTO: "Pagamento",
  CERTIFICADO: "Certificado",
  CONCLUIDO: "Concluído",
  DISPENSADO: "Dispensado",
};

/** O que a equipe precisa fazer no passo — aparece no painel da fila. */
export const PASSO_INSTRUCAO: Record<Passo, string> = {
  ANALISE: "Confira se o conselho ainda vale para a empresa este ano (CNAE, mudanças no ano). Confirme ou dispense.",
  REDUCAO: "Veja se a empresa cumpre os requisitos do CREMERJ e registre o pedido de redução (ou por que não pedir).",
  BOLETO: "Entre no portal do conselho com o acesso do cliente, emita o boleto da anuidade e anexe aqui.",
  ENVIO: "Envie o boleto ao cliente (eContador ou e-mail) e registre o envio.",
  PAGAMENTO: "Confirme que o cliente pagou. Anexe o comprovante, se tiver.",
  CERTIFICADO: "Emita o certificado de regularidade do ano no portal e anexe. Só assim a obrigação fica concluída.",
};

export const REDUCAO_SITUACAO_LABEL: Record<string, string> = {
  NAO_APTA: "Não apta",
  NAO_PEDIR: "Apta, não pedir",
  A_FAZER: "Apta, pedido ainda não feito",
  PEDIDO: "Pedido feito, aguardando",
  DEFERIDO: "Deferida",
  INDEFERIDO: "Indeferida",
};

export const REDUCAO_PREVIA_LABEL: Record<string, string> = {
  PROVAVEL_APTA: "Provável apta",
  NAO_APTA: "Não apta",
  VERIFICAR: "Verificar",
};

export const ENVIO_MEIO_LABEL: Record<string, string> = {
  ECONTADOR: "eContador",
  EMAIL: "E-mail",
  WHATSAPP: "WhatsApp",
  OUTRO: "Outro",
};

export const MOTIVOS_PENDENCIA = [
  "Sem acesso ao portal do conselho",
  "Débito de ano anterior",
  "Aguardando o cliente",
  "Inscrição irregular no conselho",
  "Dados do conselho incompletos",
];

// ---------------------------------------------------------------------------
// Redução do CREMERJ — requisitos (informados em 20/12/2026):
// 1) no máximo dois sócios, pelo menos um médico;
// 2) exclusivamente atividade médica, sem exames complementares;
// 3) sem filial e sem contratar serviço médico de terceiros (PF ou PJ);
// 4) empresa e sócios médicos sem débito de exercícios anteriores.

const CNAE_MEDICO_SEM_EXAME = new Set(["8630501", "8630503"]);
const ehExame = (c: string) => c === "8630502" || c.startsWith("86402");

export type EntradaPreviaReducao = {
  cnaes: string[]; // principal + secundários, 7 dígitos
  qtdSocios: number | null; // null = sem leitura da Receita
  temFilial: boolean;
  notasServicoMedicoTomado: number;
  /** Ciclo do ano anterior do mesmo conselho: null = não houve. */
  anoAnterior: { concluido: boolean; pendencia: string | null } | null;
};

export function previaReducao(e: EntradaPreviaReducao): {
  previa: "PROVAVEL_APTA" | "NAO_APTA" | "VERIFICAR";
  motivos: string[];
} {
  const naoApta: string[] = [];
  const verificar: string[] = [];

  if (e.qtdSocios == null) verificar.push("Sem leitura do quadro de sócios na Receita");
  else if (e.qtdSocios > 2) naoApta.push(`${e.qtdSocios} sócios na Receita (máximo 2)`);
  else if (e.qtdSocios === 0) verificar.push("Quadro de sócios vazio na Receita");

  const cnaes = e.cnaes.map((c) => c.replace(/\D/g, "").padStart(7, "0"));
  const exames = cnaes.filter(ehExame);
  const outros = cnaes.filter((c) => !CNAE_MEDICO_SEM_EXAME.has(c) && !ehExame(c));
  if (exames.length)
    verificar.push(
      `CNAE de exame complementar no cadastro (${exames.map(formatarCnae).join(", ")}) — se não realiza exames, avaliar tirar o CNAE`,
    );
  if (outros.length) verificar.push(`CNAE não exclusivamente médico (${outros.map(formatarCnae).join(", ")})`);

  if (e.temFilial) naoApta.push("Tem filial (outro CNPJ da mesma raiz)");
  if (e.notasServicoMedicoTomado > 0)
    naoApta.push(`${e.notasServicoMedicoTomado} nota(s) de serviço médico tomado no ano anterior`);

  if (e.anoAnterior && !e.anoAnterior.concluido)
    verificar.push("Obrigação do ano anterior não foi concluída — conferir débito");
  if (e.anoAnterior?.pendencia === "Débito de ano anterior") naoApta.push("Pendência de débito no ano anterior");

  if (naoApta.length) return { previa: "NAO_APTA", motivos: [...naoApta, ...verificar] };
  if (verificar.length) return { previa: "VERIFICAR", motivos: verificar };
  return {
    previa: "PROVAVEL_APTA",
    motivos: ["Passou no que dá para checar. Confirmar sócio médico e regularidade no portal."],
  };
}

// ---------------------------------------------------------------------------
// Datas

export function diasAte(hoje: string, data: string): number {
  const a = Date.UTC(+hoje.slice(0, 4), +hoje.slice(5, 7) - 1, +hoje.slice(8, 10));
  const b = Date.UTC(+data.slice(0, 4), +data.slice(5, 7) - 1, +data.slice(8, 10));
  return Math.round((b - a) / 86_400_000);
}

export const dataBr = (d: string | null | undefined) => (d ? d.slice(0, 10).split("-").reverse().join("/") : "—");
