"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { requireSomaStaff } from "@/lib/auth";
import { logAudit } from "@/lib/audit";
import { uuidLike } from "@/lib/zod-helpers";
import { buscarDadosCnpj, type DadosCnpj } from "@/lib/cnpj-lookup";
import { isCnpjTecnicoValido, isCpfValido, normalizarCnpjTecnico } from "@/lib/formatters";
import type { ActionState } from "@/lib/actions/auth";

export async function buscarCnpjAction(
  cnpj: string,
): Promise<{ data: DadosCnpj } | { error: string }> {
  await requireSomaStaff();
  const digits = cnpj.replace(/\D/g, "");
  return buscarDadosCnpj(digits);
}

const taxRegimeEnum = z.enum(["SIMPLES_NACIONAL", "LUCRO_PRESUMIDO", "LUCRO_REAL", "IMUNE_ISENTO"]);

export type CriarEmpresaInput = {
  organizationName: string;
  legalName: string;
  tradeName?: string;
  codigoCliente?: string;
  personType: "PF" | "PJ";
  cnpj?: string;
  cpf?: string;
  cnae?: string;
  municipalityIbgeCode?: string;
  municipalityName?: string;
  state?: string;
  addressStreet?: string;
  addressNumber?: string;
  addressComplement?: string;
  addressNeighborhood?: string;
  addressZip?: string;
  taxRegime?: "SIMPLES_NACIONAL" | "LUCRO_PRESUMIDO" | "LUCRO_REAL" | "IMUNE_ISENTO" | "";
};

// Miolo de criação de empresa (organization + company), sem redirect() nem
// FormData — extraído de createCompany pra ser reaproveitado por qualquer
// fluxo que precise criar uma empresa de verdade a partir de dados já
// estruturados (ex.: confirmarClienteAtivo do módulo Comercial).
export async function criarEmpresaComOrganizacao(
  input: CriarEmpresaInput,
): Promise<{ companyId: string } | { error: string }> {
  const supabase = await createClient();

  const { data: org, error: orgError } = await supabase
    .from("organizations")
    .insert({ name: input.organizationName })
    .select("id")
    .single();
  if (orgError || !org) {
    return { error: "Não foi possível criar a organização." };
  }

  const { data: company, error: companyError } = await supabase
    .from("companies")
    .insert({
      organization_id: org.id,
      legal_name: input.legalName,
      trade_name: input.tradeName || null,
      codigo_cliente: input.codigoCliente || null,
      person_type: input.personType,
      cnpj: input.personType === "PJ" ? input.cnpj || null : null,
      cpf: input.personType === "PF" ? input.cpf || null : null,
      cnae: input.cnae || null,
      municipality_ibge_code: input.municipalityIbgeCode || null,
      municipality_name: input.municipalityName || null,
      state: input.state || null,
      address_street: input.addressStreet || null,
      address_number: input.addressNumber || null,
      address_complement: input.addressComplement || null,
      address_neighborhood: input.addressNeighborhood || null,
      address_zip: input.addressZip || null,
      tax_regime: input.personType === "PJ" ? input.taxRegime || null : null,
      regime_especial_tributacao: input.personType === "PF" ? 5 : 0,
    })
    .select("id")
    .single();
  if (companyError || !company) {
    return {
      error:
        companyError?.code === "23505"
          ? companyError.message.includes("codigo_cliente")
            ? "Já existe uma empresa cadastrada com esse código."
            : "Já existe uma empresa cadastrada com esse CNPJ/CPF."
          : "Não foi possível criar a empresa.",
    };
  }

  await logAudit({
    companyId: company.id,
    action: "CREATE",
    entity: "company",
    entityId: company.id,
    newValue: {
      legal_name: input.legalName,
      person_type: input.personType,
      cnpj: input.cnpj ?? null,
      cpf: input.cpf ?? null,
    },
  });

  return { companyId: company.id };
}

const createCompanySchema = z.object({
  organizationName: z.string().trim().min(2, "Informe o nome da empresa/organização."),
  legalName: z.string().trim().min(2, "Informe a razão social."),
  tradeName: z.string().trim().optional(),
  codigoCliente: z.string().trim().optional(),
  personType: z.enum(["PF", "PJ"]).default("PJ"),
  cnpj: z
    .string()
    .trim()
    .optional()
    .transform((v) => (v ? v.replace(/\D/g, "") : undefined)),
  cpf: z
    .string()
    .trim()
    .optional()
    .transform((v) => (v ? v.replace(/\D/g, "") : undefined))
    .refine((v) => v === undefined || isCpfValido(v), "CPF inválido."),
  cnae: z.string().trim().optional(),
  municipalityIbgeCode: z.string().trim().optional(),
  municipalityName: z.string().trim().optional(),
  state: z.string().trim().optional(),
  addressStreet: z.string().trim().optional(),
  addressNumber: z.string().trim().optional(),
  addressComplement: z.string().trim().optional(),
  addressNeighborhood: z.string().trim().optional(),
  addressZip: z.string().trim().optional(),
  taxRegime: taxRegimeEnum.optional().or(z.literal("")),
});

export async function createCompany(
  _prevState: ActionState,
  formData: FormData,
): Promise<ActionState> {
  await requireSomaStaff();

  const parsed = createCompanySchema.safeParse({
    organizationName: formData.get("organizationName"),
    legalName: formData.get("legalName"),
    tradeName: formData.get("tradeName") || undefined,
    codigoCliente: formData.get("codigoCliente") || undefined,
    personType: formData.get("personType") || undefined,
    cnpj: formData.get("cnpj") || undefined,
    cpf: formData.get("cpf") || undefined,
    cnae: formData.get("cnae") || undefined,
    municipalityIbgeCode: formData.get("municipalityIbgeCode") || undefined,
    municipalityName: formData.get("municipalityName") || undefined,
    state: formData.get("state") || undefined,
    addressStreet: formData.get("addressStreet") || undefined,
    addressNumber: formData.get("addressNumber") || undefined,
    addressComplement: formData.get("addressComplement") || undefined,
    addressNeighborhood: formData.get("addressNeighborhood") || undefined,
    addressZip: formData.get("addressZip") || undefined,
    taxRegime: formData.get("taxRegime") || undefined,
  });
  if (!parsed.success) {
    return { error: parsed.error.issues[0]?.message ?? "Dados inválidos." };
  }
  if (parsed.data.personType === "PF" && !parsed.data.cpf) {
    return { error: "Informe o CPF." };
  }

  const resultado = await criarEmpresaComOrganizacao(parsed.data);
  if ("error" in resultado) return { error: resultado.error };

  revalidatePath("/admin/empresas");
  redirect(`/admin/empresas/${resultado.companyId}`);
}

const updateIdentitySchema = z.object({
  companyId: uuidLike,
  legalName: z.string().trim().min(2, "Informe a razão social."),
  tradeName: z.string().trim().optional(),
  codigoCliente: z.string().trim().optional(),
  cnpjTecnico: z.string().trim().optional(),
});

export async function updateCompanyIdentity(
  _prevState: ActionState,
  formData: FormData,
): Promise<ActionState> {
  await requireSomaStaff();

  const parsed = updateIdentitySchema.safeParse({
    companyId: formData.get("companyId"),
    legalName: formData.get("legalName"),
    tradeName: formData.get("tradeName") || undefined,
    codigoCliente: formData.get("codigoCliente") || undefined,
    cnpjTecnico: formData.get("cnpjTecnico") || undefined,
  });
  if (!parsed.success) {
    return { error: parsed.error.issues[0]?.message ?? "Dados inválidos." };
  }
  const { companyId, legalName, tradeName, codigoCliente } = parsed.data;

  const supabase = await createClient();
  const { data: before } = await supabase
    .from("companies")
    .select("legal_name, trade_name, codigo_cliente, person_type, cnpj_tecnico")
    .eq("id", companyId)
    .single();

  // CNPJ técnico (reforma tributária) só existe para pessoa física; em PJ o
  // campo nem aparece no formulário e o valor salvo é sempre nulo.
  const cnpjTecnico = before?.person_type === "PF" ? normalizarCnpjTecnico(parsed.data.cnpjTecnico) || null : null;
  if (cnpjTecnico && !isCnpjTecnicoValido(cnpjTecnico)) {
    return { error: "CNPJ técnico inválido — confira os 14 caracteres e os dígitos verificadores." };
  }

  const { error } = await supabase
    .from("companies")
    .update({
      legal_name: legalName,
      trade_name: tradeName || null,
      codigo_cliente: codigoCliente || null,
      cnpj_tecnico: cnpjTecnico,
    })
    .eq("id", companyId);
  if (error) {
    const duplicado = error.code === "23505";
    return {
      error:
        duplicado && error.message.includes("cnpj_tecnico")
          ? "Esse CNPJ técnico já está cadastrado em outro cliente."
          : duplicado
            ? "Já existe uma empresa cadastrada com esse código."
            : "Não foi possível salvar o nome da empresa.",
    };
  }

  await logAudit({
    companyId,
    action: "UPDATE",
    entity: "company_identity",
    entityId: companyId,
    oldValue: before,
    newValue: { legal_name: legalName, trade_name: tradeName || null, codigo_cliente: codigoCliente || null, cnpj_tecnico: cnpjTecnico },
  });

  revalidatePath(`/admin/empresas/${companyId}`);
  revalidatePath(`/admin/empresas/${companyId}/dados-fiscais`);
  revalidatePath("/admin/empresas");
  return { success: true };
}

const IMPORT_EMPRESAS_THROTTLE_MS = 350;
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

function normalizarCabecalho(v: unknown): string {
  return String(v ?? "")
    .trim()
    .toLowerCase()
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "");
}

function encontrarColuna(linha: Record<string, unknown>, candidatos: string[]): unknown {
  const chaves = Object.keys(linha);
  for (const candidato of candidatos) {
    const chave = chaves.find((k) => normalizarCabecalho(k) === candidato);
    if (chave) return linha[chave];
  }
  return undefined;
}

export type ImportarEmpresasState =
  | {
      error?: string;
      resultado?: {
        importadas: number;
        ignoradas: number;
        erros: { linha: string; motivo: string }[];
      };
    }
  | undefined;

export async function importarEmpresasPlanilha(
  _prevState: ImportarEmpresasState,
  formData: FormData,
): Promise<ImportarEmpresasState> {
  await requireSomaStaff();

  const arquivo = formData.get("file");
  if (!(arquivo instanceof File) || arquivo.size === 0) {
    return { error: "Selecione uma planilha (.xlsx, .xls ou .csv)." };
  }

  const XLSX = await import("xlsx");
  let linhas: Record<string, unknown>[];
  try {
    const buffer = Buffer.from(await arquivo.arrayBuffer());
    const workbook = XLSX.read(buffer, { type: "buffer" });
    const primeiraAba = workbook.SheetNames[0];
    linhas = XLSX.utils.sheet_to_json(workbook.Sheets[primeiraAba], { defval: "" });
  } catch {
    return { error: "Não foi possível ler essa planilha. Confira o formato do arquivo." };
  }

  if (linhas.length === 0) {
    return { error: "A planilha está vazia." };
  }

  const supabase = await createClient();
  const erros: { linha: string; motivo: string }[] = [];
  const vistosNoLote = new Set<string>();
  let importadas = 0;
  let ignoradas = 0;

  for (let i = 0; i < linhas.length; i++) {
    const numeroLinha = `linha ${i + 2}`; // +2: cabeçalho + índice 1-based
    const linha = linhas[i];

    const nomeBruto = encontrarColuna(linha, ["nome", "empresa", "razao social", "razaosocial"]);
    const cnpjBruto = encontrarColuna(linha, ["cnpj"]);
    const cpfBruto = encontrarColuna(linha, ["cpf"]);
    const nome = String(nomeBruto ?? "").trim();
    const cnpjDigits = String(cnpjBruto ?? "").replace(/\D/g, "");
    const cpfDigits = String(cpfBruto ?? "").replace(/\D/g, "");

    if (!cnpjDigits && !cpfDigits) {
      erros.push({ linha: numeroLinha, motivo: "Sem CNPJ nem CPF preenchido." });
      continue;
    }
    if (cnpjDigits && cpfDigits) {
      erros.push({ linha: numeroLinha, motivo: "Preencha só CNPJ ou só CPF, não os dois." });
      continue;
    }
    if (cnpjDigits && cnpjDigits.length !== 14) {
      erros.push({ linha: numeroLinha, motivo: `CNPJ "${cnpjBruto}" inválido (precisa ter 14 dígitos).` });
      continue;
    }
    if (cpfDigits && !isCpfValido(cpfDigits)) {
      erros.push({ linha: numeroLinha, motivo: `CPF "${cpfBruto}" inválido.` });
      continue;
    }

    const documento = cnpjDigits || cpfDigits;
    if (vistosNoLote.has(documento)) {
      ignoradas += 1;
      continue;
    }
    vistosNoLote.add(documento);

    const { data: existente } = await supabase
      .from("companies")
      .select("id")
      .eq(cnpjDigits ? "cnpj" : "cpf", documento)
      .maybeSingle();
    if (existente) {
      ignoradas += 1;
      continue;
    }

    let legalName = nome;
    let dados: DadosCnpj | null = null;
    if (cnpjDigits) {
      const lookup = await buscarDadosCnpj(cnpjDigits);
      await sleep(IMPORT_EMPRESAS_THROTTLE_MS);
      dados = "data" in lookup ? lookup.data : null;
      legalName = dados?.razaoSocial || nome;
      if (!legalName) {
        erros.push({
          linha: numeroLinha,
          motivo: "data" in lookup ? "Sem nome nem razão social." : lookup.error,
        });
        continue;
      }
    } else if (!legalName) {
      erros.push({ linha: numeroLinha, motivo: "Sem nome preenchido (obrigatório pra CPF — não há busca automática)." });
      continue;
    }

    const { data: org, error: orgError } = await supabase
      .from("organizations")
      .insert({ name: nome || legalName })
      .select("id")
      .single();
    if (orgError || !org) {
      erros.push({ linha: numeroLinha, motivo: "Não foi possível criar a organização." });
      continue;
    }

    const { data: company, error: companyError } = await supabase
      .from("companies")
      .insert({
        organization_id: org.id,
        legal_name: legalName,
        trade_name: dados?.nomeFantasia || null,
        person_type: cpfDigits ? "PF" : "PJ",
        cnpj: cnpjDigits || null,
        cpf: cpfDigits || null,
        cnae: dados?.cnae || null,
        municipality_ibge_code: dados?.municipioIbge || null,
        municipality_name: dados?.municipio || null,
        state: dados?.uf || null,
        address_street: dados?.logradouro || null,
        address_number: dados?.numero || null,
        address_complement: dados?.complemento || null,
        address_neighborhood: dados?.bairro || null,
        address_zip: dados?.cep || null,
        tax_regime: dados?.simplesNacional ? "SIMPLES_NACIONAL" : null,
        regime_especial_tributacao: cpfDigits ? 5 : 0,
      })
      .select("id")
      .single();
    if (companyError || !company) {
      erros.push({
        linha: numeroLinha,
        motivo:
          companyError?.code === "23505"
            ? "Já existe uma empresa com esse CNPJ/CPF."
            : "Não foi possível criar a empresa.",
      });
      continue;
    }

    await logAudit({
      companyId: company.id,
      action: "CREATE",
      entity: "company",
      entityId: company.id,
      newValue: { legal_name: legalName, cnpj: cnpjDigits || null, cpf: cpfDigits || null, origem: "importacao_planilha" },
    });

    importadas += 1;
  }

  revalidatePath("/admin/empresas");
  return { resultado: { importadas, ignoradas, erros } };
}

const percentualParaFracao = (v: string | undefined) =>
  v ? Number(v.replace(",", ".")) / 100 : undefined;

// Responsável por área (fase CM): vazio = sem responsável.
const responsavelOpcional = z
  .string()
  .trim()
  .optional()
  .transform((v) => (v && /^[0-9a-f-]{36}$/i.test(v) ? v : null));

const updateFiscalSchema = z.object({
  companyId: uuidLike,
  municipalRegistration: z.string().trim().optional(),
  inscricaoEstadual: z
    .string()
    .trim()
    .optional()
    .transform((v) => (!v ? null : /^isent/i.test(v) ? "ISENTO" : v.replace(/\D/g, "") || null)),
  dataAbertura: z.string().trim().optional(),
  taxRegime: z.enum(["SIMPLES_NACIONAL", "LUCRO_PRESUMIDO", "LUCRO_REAL", "IMUNE_ISENTO"]).optional(),
  cnae: z.string().trim().optional(),
  municipalityIbgeCode: z.string().trim().optional(),
  municipalityName: z.string().trim().optional(),
  state: z.string().trim().optional(),
  addressStreet: z.string().trim().optional(),
  addressNumber: z.string().trim().optional(),
  addressComplement: z.string().trim().optional(),
  addressNeighborhood: z.string().trim().optional(),
  addressZip: z.string().trim().optional().transform((v) => (v ? v.replace(/\D/g, "") || null : null)),
  petropolisCmc: z.string().trim().optional(),
  nfseAmbiente: z.enum(["HOMOLOGACAO", "PRODUCAO"]),
  dpsSeries: z.string().trim().min(1, "Informe a série."),
  dpsNextNumber: z.coerce.number().int().min(1, "Precisa ser maior que zero."),
  regimeEspecialTributacao: z.coerce.number().int().min(0).max(6),
  allowRetroactiveEmission: z.boolean(),
  sujeitoFatorR: z.boolean(),
  irpjCsllApuracaoMensal: z.boolean(),
  equiparacaoHospitalar: z.boolean(),
  issTipo: z.enum(["PERCENTUAL", "FIXO"]),
  issAliquotaPadrao: z.string().optional().transform(percentualParaFracao),
  issValorFixoProfissional: z.string().optional().transform((v) => (v ? Number(v.replace(",", ".")) : undefined)),
  issQuantidadeProfissionais: z.string().optional().transform((v) => (v ? Number(v) : undefined)),
  responsavelContabilId: responsavelOpcional,
  responsavelFiscalId: responsavelOpcional,
  responsavelDpId: responsavelOpcional,
  responsavelLegalizacaoId: responsavelOpcional,
});

export async function updateCompanyFiscal(
  _prevState: ActionState,
  formData: FormData,
): Promise<ActionState> {
  await requireSomaStaff();

  const parsed = updateFiscalSchema.safeParse({
    companyId: formData.get("companyId"),
    municipalRegistration: formData.get("municipalRegistration") || undefined,
    inscricaoEstadual: formData.get("inscricaoEstadual") || undefined,
    dataAbertura: formData.get("dataAbertura") || undefined,
    taxRegime: formData.get("taxRegime") || undefined,
    cnae: formData.get("cnae") || undefined,
    municipalityIbgeCode: formData.get("municipalityIbgeCode") || undefined,
    municipalityName: formData.get("municipalityName") || undefined,
    state: formData.get("state") || undefined,
    addressStreet: formData.get("addressStreet") || undefined,
    addressNumber: formData.get("addressNumber") || undefined,
    addressComplement: formData.get("addressComplement") || undefined,
    addressNeighborhood: formData.get("addressNeighborhood") || undefined,
    addressZip: formData.get("addressZip") || undefined,
    petropolisCmc: formData.get("petropolisCmc") || undefined,
    nfseAmbiente: formData.get("nfseAmbiente"),
    dpsSeries: formData.get("dpsSeries"),
    dpsNextNumber: formData.get("dpsNextNumber"),
    regimeEspecialTributacao: formData.get("regimeEspecialTributacao"),
    allowRetroactiveEmission: formData.get("allowRetroactiveEmission") === "on",
    sujeitoFatorR: formData.get("sujeitoFatorR") === "on",
    irpjCsllApuracaoMensal: formData.get("irpjCsllApuracaoMensal") === "on",
    equiparacaoHospitalar: formData.get("equiparacaoHospitalar") === "on",
    issTipo: formData.get("issTipo") || "PERCENTUAL",
    issAliquotaPadrao: formData.get("issAliquotaPadrao") || undefined,
    issValorFixoProfissional: formData.get("issValorFixoProfissional") || undefined,
    issQuantidadeProfissionais: formData.get("issQuantidadeProfissionais") || undefined,
    responsavelContabilId: formData.get("responsavelContabilId") || undefined,
    responsavelFiscalId: formData.get("responsavelFiscalId") || undefined,
    responsavelDpId: formData.get("responsavelDpId") || undefined,
    responsavelLegalizacaoId: formData.get("responsavelLegalizacaoId") || undefined,
  });
  if (!parsed.success) {
    return { error: parsed.error.issues[0]?.message ?? "Dados inválidos." };
  }
  const { companyId, ...rest } = parsed.data;

  const supabase = await createClient();

  const { data: before } = await supabase
    .from("companies")
    .select(
      "municipal_registration, inscricao_estadual, data_abertura, tax_regime, cnae, municipality_ibge_code, municipality_name, state, address_street, address_number, address_complement, address_neighborhood, address_zip, petropolis_cmc, nfse_ambiente, dps_series, dps_next_number, regime_especial_tributacao, allow_retroactive_emission, sujeito_fator_r, irpj_csll_apuracao_mensal, equiparacao_hospitalar, iss_aliquota_padrao, iss_tipo, iss_valor_fixo_profissional, iss_quantidade_profissionais, responsavel_contabil_id, responsavel_fiscal_id, responsavel_dp_id, responsavel_legalizacao_id",
    )
    .eq("id", companyId)
    .single();

  // Número de DPS nunca pode voltar pra um já usado na série — a emissão
  // seguinte bateria na chave única (company, série, número) depois de já
  // ter ido ao governo.
  const { data: ultimaDps } = await supabase
    .from("dps")
    .select("numero_dps")
    .eq("company_id", companyId)
    .eq("serie", rest.dpsSeries)
    .order("numero_dps", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (ultimaDps && rest.dpsNextNumber <= ultimaDps.numero_dps) {
    return {
      error: `O próximo número da DPS precisa ser maior que ${ultimaDps.numero_dps}, o último já usado na série ${rest.dpsSeries}.`,
    };
  }

  const newValue = {
    municipal_registration: rest.municipalRegistration || null,
    inscricao_estadual: rest.inscricaoEstadual ?? null,
    data_abertura: rest.dataAbertura || null,
    tax_regime: rest.taxRegime || null,
    cnae: rest.cnae || null,
    municipality_ibge_code: rest.municipalityIbgeCode || null,
    municipality_name: rest.municipalityName || null,
    state: rest.state || null,
    address_street: rest.addressStreet || null,
    address_number: rest.addressNumber || null,
    address_complement: rest.addressComplement || null,
    address_neighborhood: rest.addressNeighborhood || null,
    address_zip: rest.addressZip,
    petropolis_cmc: rest.petropolisCmc || null,
    nfse_ambiente: rest.nfseAmbiente,
    dps_series: rest.dpsSeries,
    dps_next_number: rest.dpsNextNumber,
    regime_especial_tributacao: rest.regimeEspecialTributacao,
    allow_retroactive_emission: rest.allowRetroactiveEmission,
    sujeito_fator_r: rest.sujeitoFatorR,
    irpj_csll_apuracao_mensal: rest.irpjCsllApuracaoMensal,
    equiparacao_hospitalar: rest.equiparacaoHospitalar,
    iss_tipo: rest.issTipo,
    iss_aliquota_padrao: rest.issAliquotaPadrao ?? null,
    iss_valor_fixo_profissional: rest.issValorFixoProfissional ?? null,
    iss_quantidade_profissionais: rest.issQuantidadeProfissionais ?? null,
    responsavel_contabil_id: rest.responsavelContabilId,
    responsavel_fiscal_id: rest.responsavelFiscalId,
    responsavel_dp_id: rest.responsavelDpId,
    responsavel_legalizacao_id: rest.responsavelLegalizacaoId,
  };

  const { error } = await supabase.from("companies").update(newValue).eq("id", companyId);

  if (error) return { error: "Não foi possível salvar os dados fiscais." };

  await logAudit({
    companyId,
    action: "UPDATE",
    entity: "company_fiscal",
    entityId: companyId,
    oldValue: before,
    newValue,
  });

  revalidatePath(`/admin/empresas/${companyId}/dados-fiscais`);
  return { success: true };
}

const inativarEmpresaSchema = z.object({
  companyId: uuidLike,
  dataEncerramentoSoma: z
    .string()
    .trim()
    .regex(/^\d{4}-\d{2}-\d{2}$/, "Informe a data de encerramento."),
});

export async function inativarEmpresa(
  _prevState: ActionState,
  formData: FormData,
): Promise<ActionState> {
  await requireSomaStaff();

  const parsed = inativarEmpresaSchema.safeParse({
    companyId: formData.get("companyId"),
    dataEncerramentoSoma: formData.get("dataEncerramentoSoma"),
  });
  if (!parsed.success) {
    return { error: parsed.error.issues[0]?.message ?? "Dados inválidos." };
  }
  const { companyId, dataEncerramentoSoma } = parsed.data;

  const supabase = await createClient();
  const { error } = await supabase
    .from("companies")
    .update({ ativa: false, data_encerramento_soma: dataEncerramentoSoma })
    .eq("id", companyId);

  if (error) return { error: "Não foi possível inativar a empresa." };

  await logAudit({
    companyId,
    action: "UPDATE",
    entity: "company_ativa",
    entityId: companyId,
    newValue: { ativa: false, data_encerramento_soma: dataEncerramentoSoma },
  });

  revalidatePath(`/admin/empresas/${companyId}/dados-fiscais`);
  revalidatePath(`/admin/empresas/${companyId}`);
  revalidatePath("/admin/empresas");
  revalidatePath("/admin");
  return { success: true };
}

export async function reativarEmpresa(
  _prevState: ActionState,
  formData: FormData,
): Promise<ActionState> {
  await requireSomaStaff();

  const parsed = z.object({ companyId: uuidLike }).safeParse({
    companyId: formData.get("companyId"),
  });
  if (!parsed.success) {
    return { error: "Dados inválidos." };
  }
  const { companyId } = parsed.data;

  const supabase = await createClient();
  const { error } = await supabase
    .from("companies")
    .update({ ativa: true, data_encerramento_soma: null })
    .eq("id", companyId);

  if (error) return { error: "Não foi possível reativar a empresa." };

  await logAudit({
    companyId,
    action: "UPDATE",
    entity: "company_ativa",
    entityId: companyId,
    newValue: { ativa: true, data_encerramento_soma: null },
  });

  revalidatePath(`/admin/empresas/${companyId}/dados-fiscais`);
  revalidatePath(`/admin/empresas/${companyId}`);
  revalidatePath("/admin/empresas");
  revalidatePath("/admin");
  return { success: true };
}
