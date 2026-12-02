"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { temPermissao } from "@/lib/auth";
import { carregarCertificadoEmissao, AVISO_PROCURACAO } from "@/lib/certificado-emissao";
import { mesCorrenteBrasilia } from "@/lib/competencia";
import { competenciaEstaFechada, mensagemCompetenciaFechada } from "@/lib/competencias-fechadas";
import { logAudit } from "@/lib/audit";
import { uuidLike } from "@/lib/zod-helpers";
import { documentoEmpresa } from "@/lib/formatters";
import { buscarDadosCep } from "@/lib/cep-lookup";
import { registrarNotaEmitidaNoFechamento } from "@/lib/notas-fechamento";
import { calcularRetencoes, lerPercentual, tomadorRetem, type RetencoesNota } from "@/lib/retencoes-nota";
import type { NfseAmbiente } from "@/lib/types";
import { resumoErros, traduzirErrosSefin, type ErroEmissaoTraduzido } from "@/lib/nfse-erros";

export type IssueNfseState =
  { error?: string; success?: boolean; dpsId?: string; motivos?: ErroEmissaoTraduzido[] } | undefined;

const AMBIENTE_MAP: Record<NfseAmbiente, string> = {
  HOMOLOGACAO: "producao_restrita",
  PRODUCAO: "producao",
};

const issueSchema = z.object({
  companyId: uuidLike,
  customerId: uuidLike,
  serviceId: uuidLike,
  amount: z
    .string()
    .trim()
    .min(1, "Informe o valor.")
    .transform((v) => Number(v.replace(",", ".")))
    .refine((n) => Number.isFinite(n) && n > 0, "Valor inválido."),
  description: z.string().trim().min(1, "Informe a descrição."),
  competenceDate: z.string().min(1, "Informe a data."),
});

function round2(n: number): number {
  return Math.round((n + Number.EPSILON) * 100) / 100;
}

/**
 * IM do prestador nas notas de saída que o governo já aceitou desta empresa
 * (até 5 mais recentes, não canceladas). Só devolve se todas trouxerem o
 * mesmo número — divergência fica para conferência humana.
 */
async function imDasNotasAceitas(admin: ReturnType<typeof createAdminClient>, companyId: string): Promise<string | null> {
  const { data } = await admin
    .from("notas_distribuidas")
    .select("xml")
    .eq("company_id", companyId)
    .eq("direcao", "saida")
    .eq("cancelada", false)
    .order("data_emissao", { ascending: false })
    .limit(5);
  const ims = (data ?? [])
    .map((n) => {
      const prest = /<prest>[\s\S]*?<\/prest>/.exec((n.xml as string | null) ?? "")?.[0] ?? "";
      return /<IM>([^<]*)<\/IM>/.exec(prest)?.[1]?.replace(/\D/g, "") || null;
    })
    .filter((v): v is string => Boolean(v));
  if (!ims.length || new Set(ims).size > 1) return null;
  return ims[0];
}

async function logNfseError(
  companyId: string,
  dpsId: string | null,
  technicalMessage: string,
  userMessage: string,
) {
  const supabase = await createClient();
  await supabase.from("nfse_errors").insert({
    company_id: companyId,
    dps_id: dpsId,
    technical_message: technicalMessage,
    user_message: userMessage,
  });
}

/**
 * Próximo número de DPS livre na série, olhando também as notas que a
 * empresa emitiu em OUTRO emissor (notas_distribuidas): quem já usava a
 * mesma série lá fora bate em E0014 aqui (Nine Solutions, série 1 até 17).
 */
async function proximoNumeroDpsLivre(
  admin: ReturnType<typeof createAdminClient>,
  companyId: string,
  serie: string,
): Promise<number> {
  const [{ data: notas }, { data: ultimaDps }] = await Promise.all([
    admin
      .from("notas_distribuidas")
      .select("xml")
      .eq("company_id", companyId)
      .eq("direcao", "saida")
      .order("data_emissao", { ascending: false })
      .limit(300),
    admin
      .from("dps")
      .select("numero_dps")
      .eq("company_id", companyId)
      .eq("serie", serie)
      .order("numero_dps", { ascending: false })
      .limit(1)
      .maybeSingle(),
  ]);
  let maior = Number(ultimaDps?.numero_dps ?? 0);
  for (const n of notas ?? []) {
    const xml = (n.xml as string | null) ?? "";
    const serieXml = xml.match(/<serie>\s*(\d+)\s*<\/serie>/)?.[1];
    const numero = xml.match(/<nDPS>\s*(\d+)\s*<\/nDPS>/)?.[1];
    if (serieXml && numero && Number(serieXml) === Number(serie)) maior = Math.max(maior, Number(numero));
  }
  return maior + 1;
}

export async function issueNfse(_prevState: IssueNfseState, formData: FormData): Promise<IssueNfseState> {
  const companyIdRaw = formData.get("companyId");
  if (typeof companyIdRaw !== "string") return { error: "Empresa inválida." };

  if (!(await temPermissao("notas.emitir", companyIdRaw))) {
    return { error: "Sem permissão para emitir notas dessa empresa." };
  }

  const parsed = issueSchema.safeParse({
    companyId: companyIdRaw,
    customerId: formData.get("customerId"),
    serviceId: formData.get("serviceId"),
    amount: formData.get("amount"),
    description: formData.get("description"),
    competenceDate: formData.get("competenceDate"),
  });
  if (!parsed.success) {
    return { error: parsed.error.issues[0]?.message ?? "Dados inválidos." };
  }
  const { companyId, customerId, serviceId, amount, description, competenceDate } = parsed.data;

  const supabase = await createClient();

  const [companyRes, customerRes, serviceRes] = await Promise.all([
    supabase
      .from("companies")
      .select(
        "cnpj, cpf, municipal_registration, nfse_envia_im, municipality_ibge_code, nfse_ambiente, dps_series, tax_regime, regime_especial_tributacao, iss_tipo, allow_retroactive_emission",
      )
      .eq("id", companyId)
      .single(),
    supabase
      .from("customers")
      .select(
        "cpf_cnpj, name, email, phone, municipal_registration, zip_code, address, number, complement, district, city, state",
      )
      .eq("id", customerId)
      .single(),
    supabase
      .from("services")
      .select(
        "national_tax_code, municipal_tax_code, nbs, cst_pis_cofins, percentual_total_tributos_federal, percentual_total_tributos_estadual, percentual_total_tributos_municipal, aliquota_pis, aliquota_cofins, retencao_pis_cofins_csll_aliquota, retencao_irrf_aliquota, tipo_retencao_issqn, ibscbs_cst, ibscbs_cclasstrib, ibscbs_cind_op",
      )
      .eq("id", serviceId)
      .single(),
  ]);

  const company = companyRes.data;
  const customer = customerRes.data;
  const service = serviceRes.data;

  if (!company) return { error: "Empresa não encontrada." };
  if (!customer) return { error: "Tomador não encontrado." };
  if (!service) return { error: "Serviço não encontrado." };

  // Retenções desta nota: vêm do formulário (ajustáveis por nota, já com o
  // padrão do serviço). Sem os campos (chamada antiga), usa o padrão do
  // serviço como antes. Pessoa física nunca retém.
  const retem = tomadorRetem(customer.cpf_cnpj);
  const retencoes: RetencoesNota = formData.has("issRetido")
    ? {
        issRetido: retem && formData.get("issRetido") === "1",
        aliquotaIss: lerPercentual(formData.get("aliquotaIss")),
        irrfPct: retem ? lerPercentual(formData.get("irrfPct")) : null,
        csrfPct: retem ? lerPercentual(formData.get("csrfPct")) : null,
        inssPct: retem ? lerPercentual(formData.get("inssPct")) : null,
      }
    : {
        issRetido: (service.tipo_retencao_issqn ?? 1) !== 1,
        aliquotaIss: null,
        irrfPct: service.retencao_irrf_aliquota,
        csrfPct: service.retencao_pis_cofins_csll_aliquota,
        inssPct: null,
      };
  const percentuais = [retencoes.aliquotaIss, retencoes.irrfPct, retencoes.csrfPct, retencoes.inssPct];
  if (percentuais.some((v) => v != null && (Number.isNaN(v) || v < 0 || v > 100))) {
    return { error: "Algum percentual de retenção está inválido. Use um número entre 0 e 100." };
  }
  const simples = company.tax_regime === "SIMPLES_NACIONAL";
  if (retencoes.issRetido && simples && !(retencoes.aliquotaIss && retencoes.aliquotaIss > 0)) {
    return { error: "Para reter o ISS de empresa do Simples, informe a alíquota do ISS do mês." };
  }
  const valoresRetidos = calcularRetencoes(amount, retencoes);

  const documentoPrestador = documentoEmpresa(company);
  if (!documentoPrestador || !company.municipality_ibge_code) {
    return {
      error: "Cadastro fiscal incompleto — peça pra SOMA configurar CNPJ/CPF e município antes de emitir.",
    };
  }
  if (!company.allow_retroactive_emission && competenceDate.slice(0, 7) !== mesCorrenteBrasilia()) {
    return {
      error:
        "Essa nota está com competência fora do mês corrente. Emissão retroativa está desabilitada para essa empresa — peça pra SOMA habilitar em Dados fiscais se for necessário.",
    };
  }
  // Trava de competências (Auditoria): vale mesmo com emissão retroativa
  // liberada. Lido com o admin client — cliente não enxerga a tabela (RLS).
  let competenciaFechadaEmissao: boolean;
  try {
    competenciaFechadaEmissao = await competenciaEstaFechada(createAdminClient(), companyId, competenceDate.slice(0, 7));
  } catch {
    return { error: "Não foi possível conferir se a competência está fechada. Tente de novo em instantes." };
  }
  if (competenciaFechadaEmissao) {
    return { error: mensagemCompetenciaFechada(competenceDate.slice(0, 7)) };
  }
  if (
    service.percentual_total_tributos_federal == null ||
    service.percentual_total_tributos_estadual == null ||
    service.percentual_total_tributos_municipal == null
  ) {
    return {
      error:
        "Esse serviço ainda não tem a tributação configurada. Peça pra SOMA completar o cadastro do serviço antes de emitir.",
    };
  }
  if (!service.nbs) {
    return {
      error:
        "Esse serviço ainda não tem o código NBS cadastrado (obrigatório na NFS-e nacional). Peça pra SOMA completar o cadastro do serviço antes de emitir.",
    };
  }

  // CEP do tomador: confere antes de enviar e descobre o código IBGE da
  // cidade dele. Sem isso a nota ia com a cidade da empresa no cMun do
  // tomador — causa nº 1 de recusa (E0240) quando o tomador mora em outra
  // cidade. Se o ViaCEP estiver fora do ar, segue como antes.
  let tomadorCodigoMunicipio: string | undefined;
  const cepTomador = (customer.zip_code ?? "").replace(/\D/g, "");
  if (cepTomador) {
    const cep = await buscarDadosCep(cepTomador);
    const motivoTomador = (mensagem: string) => ({
      error: "O cadastro do tomador precisa de ajuste antes de emitir. Nenhuma nota foi enviada.",
      motivos: [
        {
          mensagem,
          acao: "Abra o cadastro do tomador e corrija o CEP ou a cidade.",
          onde: "tomador" as const,
        },
      ],
    });
    if ("error" in cep) {
      if (cep.error === "CEP não encontrado." || cep.error.startsWith("CEP inválido")) {
        return motivoTomador(`O CEP ${cepTomador} do tomador não existe.`);
      }
    } else {
      const norm = (v: string | null | undefined) =>
        (v ?? "")
          .normalize("NFD")
          .replace(/[\u0300-\u036f]/g, "")
          .toLowerCase()
          .trim();
      if (customer.city && cep.data.cidade && norm(customer.city) !== norm(cep.data.cidade)) {
        return motivoTomador(
          `O CEP ${cepTomador} é de ${cep.data.cidade}/${cep.data.uf}, mas o cadastro do tomador diz ${customer.city}.`,
        );
      }
      tomadorCodigoMunicipio = cep.data.ibge ?? undefined;
    }
  }

  // Certificado: só o service role lê — nunca passa pela sessão do usuário.
  // Sem certificado próprio válido, empresa do Simples emite com o da SOMA
  // por procuração (ver lib/certificado-emissao.ts).
  const admin = createAdminClient();
  const cert = await carregarCertificadoEmissao(admin, companyId, company.tax_regime);
  if ("error" in cert) return { error: cert.error };
  const { pfxBase64, senha, viaProcuracao } = cert;
  const avisoProcuracao = viaProcuracao
    ? [{ mensagem: AVISO_PROCURACAO, acao: "Sem procuração, cadastre o certificado da empresa." }]
    : [];

  // Inscrição municipal do prestador: vai se estiver cadastrada, a menos que
  // o governo já tenha dito que essa empresa não usa (nfse_envia_im = false,
  // aprendido com o E0120 — ver o reenvio automático mais abaixo).
  const enviaIm = Boolean(company.municipal_registration) && company.nfse_envia_im !== false;

  // Numeração atômica — nunca reaproveitada, mesmo se a emissão falhar depois.
  const { data: numeroDps, error: numeroError } = await supabase.rpc("claim_next_dps_number", {
    p_company_id: companyId,
  });
  if (numeroError || numeroDps == null) {
    return { error: "Não foi possível gerar o número da nota. Tente novamente." };
  }

  const payload = {
    prestador: {
      codigo_municipio_ibge: company.municipality_ibge_code,
      cnpj: documentoPrestador,
      ambiente: AMBIENTE_MAP[company.nfse_ambiente as NfseAmbiente],
      inscricao_municipal: enviaIm ? company.municipal_registration : null,
      serie_dps: company.dps_series,
      // CST 00 (Simples) x CST 01-07 (apuração própria) precisa bater com
      // isso — empresa fora do Simples não pode ir com opSimpNac=3.
      opcao_simples_nacional: company.tax_regime === "SIMPLES_NACIONAL" ? 3 : 1,
      // ISS fixo = sociedade uniprofissional: a nota precisa sair como
      // Sociedade de Profissionais (6) mesmo que o regime especial do
      // cadastro tenha ficado em "Nenhum" (caso da Queiroz em 19/11/2026).
      regime_especial_tributacao:
        company.iss_tipo === "FIXO" && !company.regime_especial_tributacao
          ? 6
          : (company.regime_especial_tributacao ?? 0),
    },
    certificado: { pfx_base64: pfxBase64, senha },
    numero_dps: numeroDps,
    tomador_documento: customer.cpf_cnpj,
    tomador_nome: customer.name,
    tomador_email: customer.email,
    tomador_telefone: customer.phone,
    tomador_inscricao_municipal: customer.municipal_registration,
    tomador_cep: customer.zip_code,
    tomador_logradouro: customer.address,
    tomador_numero: customer.number,
    tomador_complemento: customer.complement,
    tomador_bairro: customer.district,
    ...(tomadorCodigoMunicipio ? { tomador_codigo_municipio: tomadorCodigoMunicipio } : {}),
    codigo_tributacao_nacional: service.national_tax_code,
    codigo_tributacao_municipal: service.municipal_tax_code,
    codigo_nbs: service.nbs,
    descricao_servico: description,
    valor_servico: amount,
    data_competencia: competenceDate,
    tipo_retencao_issqn: retencoes.issRetido ? (service.tipo_retencao_issqn === 3 ? 3 : 2) : 1,
    // pAliq só no Simples com ISS retido (obrigatório nesse caso; fora
    // dele o Sefin calcula e recusa se vier sem retenção — E0625).
    ...(retencoes.issRetido && simples && retencoes.aliquotaIss
      ? { aliquota_issqn_informada: retencoes.aliquotaIss }
      : {}),
    ...(service.cst_pis_cofins ? { cst_pis_cofins: service.cst_pis_cofins } : {}),
    percentual_total_tributos_federal: service.percentual_total_tributos_federal,
    percentual_total_tributos_estadual: service.percentual_total_tributos_estadual,
    percentual_total_tributos_municipal: service.percentual_total_tributos_municipal,
    ...(service.aliquota_pis != null || service.aliquota_cofins != null
      ? {
          valor_bc_pis_cofins: amount,
          ...(service.aliquota_pis != null
            ? {
                aliquota_pis: service.aliquota_pis,
                valor_pis_proprio: round2((amount * service.aliquota_pis) / 100),
              }
            : {}),
          ...(service.aliquota_cofins != null
            ? {
                aliquota_cofins: service.aliquota_cofins,
                valor_cofins_proprio: round2((amount * service.aliquota_cofins) / 100),
              }
            : {}),
        }
      : {}),
    ...(valoresRetidos.csrf > 0
      ? { tipo_retencao_pis_cofins: 3, valor_retido_contribuicoes_sociais: valoresRetidos.csrf }
      : {}),
    ...(valoresRetidos.irrf > 0 ? { valor_retido_irrf: valoresRetidos.irrf } : {}),
    ...(valoresRetidos.inss > 0 ? { valor_retido_inss: valoresRetidos.inss } : {}),
    // Reforma Tributária: grupo IBS/CBS só pra quem está fora do Simples
    // (regime normal, obrigatório desde out/2026; Simples só em 2027).
    ...(!simples && service.ibscbs_cst && service.ibscbs_cclasstrib && service.ibscbs_cind_op
      ? {
          ibscbs_cst: service.ibscbs_cst,
          ibscbs_cclasstrib: service.ibscbs_cclasstrib,
          ibscbs_cind_op: service.ibscbs_cind_op,
        }
      : {}),
  };

  let response: Response;
  try {
    response = await fetch(`${process.env.NFSE_ENGINE_URL}/notas/emitir`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Internal-Token": process.env.NFSE_ENGINE_INTERNAL_TOKEN ?? "",
      },
      body: JSON.stringify(payload),
      cache: "no-store",
    });
  } catch {
    await logNfseError(
      companyId,
      null,
      "Falha de conexão com o motor de emissão (NFSE_ENGINE_URL).",
      "Não foi possível emitir esta nota.",
    );
    return { error: "Não foi possível emitir esta nota. Tente novamente em instantes." };
  }

  if (!response.ok) {
    const body = await response.text().catch(() => "");
    // 422 = o motor recusou antes de enviar (dado inválido, certificado) —
    // a mensagem dele já é legível. Outros códigos = falha do motor.
    let detalhe: string | undefined;
    if (response.status === 422) {
      try {
        const d = JSON.parse(body)?.detail;
        if (typeof d === "string") detalhe = d;
      } catch {}
    }
    await logNfseError(
      companyId,
      null,
      `HTTP ${response.status} de /notas/emitir: ${body}`,
      detalhe ?? "Não foi possível emitir esta nota.",
    );
    if (detalhe) {
      return {
        error: "A nota não foi enviada ao governo — há um dado a corrigir antes.",
        motivos: [
          { mensagem: detalhe, acao: "Se não souber o que corrigir, fale com a SOMA." },
          ...avisoProcuracao,
        ],
      };
    }
    return {
      error:
        "O sistema de emissão está com problema agora. Nenhuma nota foi gerada — tente de novo em alguns minutos.",
    };
  }

  const resultado = await response.json();

  const { data: dpsRow, error: dpsError } = await supabase
    .from("dps")
    .insert({
      company_id: companyId,
      customer_id: customerId,
      service_id: serviceId,
      numero_dps: numeroDps,
      serie: company.dps_series,
      id_dps: resultado.id_dps,
      valor: amount,
      descricao: description,
      data_competencia: competenceDate,
      status: resultado.sucesso ? "ACCEPTED" : "REJECTED",
      xml_dps_assinado: resultado.xml_dps_assinado,
    })
    .select("id")
    .single();

  if (dpsError || !dpsRow) {
    await logNfseError(
      companyId,
      null,
      `Emissão retornou sucesso=${resultado.sucesso} mas falhou ao gravar dps: ${dpsError?.message}`,
      resultado.sucesso
        ? "Nota autorizada, mas não foi registrada no sistema."
        : "Nota recusada pelo governo (e não registrada no sistema).",
    );
    if (!resultado.sucesso) {
      // O governo recusou: nenhuma nota existe. Mostra o motivo normalmente.
      return {
        error:
          "O governo recusou a nota. Nenhuma nota foi gerada — corrija o que está abaixo e emita de novo.",
        motivos: [...traduzirErrosSefin(resultado.erros ?? []), ...avisoProcuracao],
      };
    }
    return {
      error:
        "A nota foi AUTORIZADA pelo governo, mas houve um erro ao registrar no sistema. Não emita de novo — contate o suporte da SOMA.",
    };
  }

  if (!resultado.sucesso) {
    const detalhes: unknown[] = resultado.erros ?? [];
    const mensagemTecnica =
      detalhes.map((erro) => (typeof erro === "string" ? erro : JSON.stringify(erro))).join(" | ") ||
      "Sefin Nacional recusou a DPS sem detalhe.";
    const motivos = traduzirErrosSefin(detalhes);
    await logNfseError(
      companyId,
      dpsRow.id,
      viaProcuracao ? `[procuração SOMA] ${mensagemTecnica}` : mensagemTecnica,
      resumoErros(motivos),
    );

    // Inscrição municipal: a exigência é do cadastro da empresa no CNC, não
    // da cidade. Se o governo recusou só por ela (E0120 = não deve ir;
    // E0116 = deve ir), guarda a resposta na empresa e reenvia uma vez com
    // um novo número — sem precisar mexer no cadastro.
    const codigos = new Set(motivos.map((m) => m.codigo).filter(Boolean));
    const jaReenviou = formData.get("_reenvioIm") === "1";
    const novoEnviaIm =
      codigos.has("E0120") && enviaIm
        ? false
        : codigos.has("E0116") && !enviaIm && company.municipal_registration
          ? true
          : null;
    if (novoEnviaIm !== null) {
      await admin.from("companies").update({ nfse_envia_im: novoEnviaIm }).eq("id", companyId);
    }
    // E0116 com a IM errada (ou sem IM no cadastro): o CNC pode ter outro
    // número — na RRAD era o próprio CNPJ, não o CMC de Petrópolis. A fonte
    // confiável é a IM das notas que o governo já aceitou dessa empresa
    // (notas_distribuidas). Achou uma diferente → corrige o cadastro e
    // reenvia uma vez. Visto em produção em 17/11/2026.
    let imCorrigida = false;
    if (codigos.has("E0116") && novoEnviaIm === null) {
      const im = await imDasNotasAceitas(admin, companyId);
      const atual = (company.municipal_registration ?? "").replace(/\D/g, "");
      if (im && im !== atual) {
        await admin.from("companies").update({ municipal_registration: im, nfse_envia_im: true }).eq("id", companyId);
        await logAudit({
          companyId,
          action: "UPDATE",
          entity: "companies",
          entityId: companyId,
          oldValue: { municipal_registration: company.municipal_registration },
          newValue: { municipal_registration: im, motivo: "E0116: IM das notas já aceitas pelo governo" },
        });
        imCorrigida = true;
      }
    }
    // Número de DPS já usado (E0014) — normalmente em outro emissor antes
    // do sistema. Pula pro próximo livre e reenvia uma vez.
    if (codigos.has("E0014")) {
      const livre = await proximoNumeroDpsLivre(admin, companyId, company.dps_series);
      await admin
        .from("companies")
        .update({ dps_next_number: livre })
        .eq("id", companyId)
        .lt("dps_next_number", livre);
      if (formData.get("_reenvioNumero") !== "1" && codigos.size === 1) {
        const reenvio = new FormData();
        for (const [k, v] of formData.entries()) reenvio.append(k, v);
        reenvio.set("_reenvioNumero", "1");
        return issueNfse(_prevState, reenvio);
      }
    }

    // Só reenvia se esse era o único problema — com outro erro junto, a
    // recusa voltaria igual e gastaria mais um número.
    if ((novoEnviaIm !== null || imCorrigida) && !jaReenviou && codigos.size === 1) {
      const reenvio = new FormData();
      for (const [k, v] of formData.entries()) reenvio.append(k, v);
      reenvio.set("_reenvioIm", "1");
      return issueNfse(_prevState, reenvio);
    }

    return {
      error: "O governo recusou a nota. Nenhuma nota foi gerada — corrija o que está abaixo e emita de novo.",
      motivos: [...motivos, ...avisoProcuracao],
    };
  }

  await supabase.from("nfse").insert({
    dps_id: dpsRow.id,
    company_id: companyId,
    access_key: resultado.chave_acesso,
    xml_nfse: resultado.xml_nfse,
  });

  // Fechamento: a nota entra na hora, sem esperar a distribuição do ADN
  // (que pode levar horas). Falha aqui não desfaz a emissão — a
  // sincronização traz a nota depois de qualquer jeito.
  if (resultado.xml_nfse && resultado.chave_acesso) {
    const registro = await registrarNotaEmitidaNoFechamento(
      admin,
      companyId,
      documentoPrestador,
      resultado.xml_nfse,
      resultado.chave_acesso,
    ).catch((e: unknown) => ({ ok: false as const, duplicada: false, mensagem: String(e) }));
    if (!registro.ok && !registro.duplicada) {
      await logNfseError(
        companyId,
        dpsRow.id,
        `Nota emitida, mas não entrou no fechamento: ${registro.mensagem ?? "erro desconhecido"}`,
        "Nota emitida. Ela aparece no fechamento na próxima sincronização.",
      );
    }
  }

  await logAudit({
    companyId,
    action: "ISSUE",
    entity: "nfse",
    entityId: dpsRow.id,
    newValue: { numero_dps: numeroDps, valor: amount, access_key: resultado.chave_acesso },
  });

  revalidatePath(`/empresas/${companyId}`);
  revalidatePath(`/empresas/${companyId}/notas`);
  return { success: true, dpsId: dpsRow.id };
}

export type CancelNfseState = { error?: string; success?: boolean } | undefined;

const cancelSchema = z.object({
  companyId: uuidLike,
  dpsId: uuidLike,
  motivoCodigo: z.enum(["1", "2", "9"]),
  motivoDescricao: z
    .string()
    .trim()
    .min(15, "Descreva o motivo com pelo menos 15 caracteres (exigência do Sefin Nacional).")
    .max(255, "Motivo muito longo (máximo 255 caracteres)."),
});

export async function cancelarNfse(
  _prevState: CancelNfseState,
  formData: FormData,
): Promise<CancelNfseState> {
  const companyIdRaw = formData.get("companyId");
  if (typeof companyIdRaw !== "string") return { error: "Empresa inválida." };

  if (!(await temPermissao("notas.cancelar", companyIdRaw))) {
    return { error: "Sem permissão para cancelar notas dessa empresa." };
  }

  const parsed = cancelSchema.safeParse({
    companyId: companyIdRaw,
    dpsId: formData.get("dpsId"),
    motivoCodigo: formData.get("motivoCodigo"),
    motivoDescricao: formData.get("motivoDescricao"),
  });
  if (!parsed.success) {
    return { error: parsed.error.issues[0]?.message ?? "Dados inválidos." };
  }
  const { companyId, dpsId, motivoCodigo, motivoDescricao } = parsed.data;

  const supabase = await createClient();

  const [{ data: company }, { data: nfseRow }] = await Promise.all([
    supabase.from("companies").select("cnpj, cpf, nfse_ambiente, tax_regime").eq("id", companyId).single(),
    supabase.from("nfse").select("id, access_key, status").eq("dps_id", dpsId).maybeSingle(),
  ]);

  if (!company) return { error: "Empresa não encontrada." };
  const documentoPrestador = documentoEmpresa(company);
  if (!documentoPrestador) return { error: "Empresa sem CNPJ/CPF cadastrado." };
  if (!nfseRow) return { error: "Essa nota ainda não tem NFS-e emitida — nada para cancelar." };
  if (!nfseRow.access_key) return { error: "Essa nota não tem chave de acesso registrada." };
  if (nfseRow.status === "CANCELADA") return { error: "Essa nota já está cancelada." };

  const admin = createAdminClient();
  // Trava de competências (Auditoria): cancelar muda o faturamento do mês.
  const { data: dpsCompetencia } = await admin
    .from("dps")
    .select("data_competencia")
    .eq("id", dpsId)
    .eq("company_id", companyId)
    .maybeSingle();
  const competenciaNota = (dpsCompetencia?.data_competencia as string | null)?.slice(0, 7);
  if (!dpsCompetencia) return { error: "Nota não encontrada." };
  let competenciaFechadaCancelamento: boolean;
  try {
    competenciaFechadaCancelamento = !!competenciaNota && (await competenciaEstaFechada(admin, companyId, competenciaNota));
  } catch {
    return { error: "Não foi possível conferir se a competência está fechada. Tente de novo em instantes." };
  }
  if (competenciaFechadaCancelamento && competenciaNota) {
    return { error: mensagemCompetenciaFechada(competenciaNota) };
  }
  const cert = await carregarCertificadoEmissao(admin, companyId, company.tax_regime);
  if ("error" in cert) return { error: cert.error };
  const { pfxBase64, senha } = cert;

  const payload = {
    certificado: { pfx_base64: pfxBase64, senha },
    ambiente: AMBIENTE_MAP[company.nfse_ambiente as NfseAmbiente],
    chave_nfse: nfseRow.access_key,
    autor_documento: documentoPrestador,
    motivo_codigo: motivoCodigo,
    motivo_descricao: motivoDescricao,
  };

  let response: Response;
  try {
    response = await fetch(`${process.env.NFSE_ENGINE_URL}/notas/cancelar`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Internal-Token": process.env.NFSE_ENGINE_INTERNAL_TOKEN ?? "",
      },
      body: JSON.stringify(payload),
      cache: "no-store",
    });
  } catch {
    await logNfseError(
      companyId,
      dpsId,
      "Falha de conexão com o motor de emissão ao tentar cancelar (NFSE_ENGINE_URL).",
      "Não foi possível cancelar esta nota.",
    );
    return { error: "Não foi possível cancelar esta nota. Tente novamente em instantes." };
  }

  if (!response.ok) {
    const body = await response.text().catch(() => "");
    await logNfseError(
      companyId,
      dpsId,
      `HTTP ${response.status} de /notas/cancelar: ${body}`,
      "Não foi possível cancelar esta nota.",
    );
    return { error: "Não foi possível cancelar esta nota. Confira os dados e tente novamente." };
  }

  const resultado = await response.json();

  if (!resultado.sucesso) {
    const detalhes: unknown[] = resultado.erros ?? [];
    const mensagemTecnica =
      detalhes.map((erro) => (typeof erro === "string" ? erro : JSON.stringify(erro))).join(" | ") ||
      "Sefin Nacional recusou o cancelamento sem detalhe.";
    await logNfseError(companyId, dpsId, mensagemTecnica, "Não foi possível cancelar esta nota.");
    return {
      error:
        "Não foi possível cancelar esta nota — identificamos um problema no cancelamento. Tente novamente ou entre em contato com o suporte da SOMA.",
    };
  }

  await supabase.from("nfse").update({ status: "CANCELADA" }).eq("id", nfseRow.id);
  // Fechamento: marca a mesma nota como cancelada na hora (a sincronização
  // também faria, mas só quando o ADN distribuir o evento).
  if (nfseRow.access_key) {
    await createAdminClient()
      .from("notas_distribuidas")
      .update({ cancelada: true, motivo_cancelamento: motivoDescricao })
      .eq("company_id", companyId)
      .eq("chave_acesso", nfseRow.access_key);
  }
  await supabase.from("nfse_events").insert({
    nfse_id: nfseRow.id,
    type: "CANCELAMENTO",
    reason: motivoDescricao,
  });

  await logAudit({
    companyId,
    action: "CANCEL",
    entity: "nfse",
    entityId: nfseRow.id,
    newValue: { motivo_codigo: motivoCodigo, motivo_descricao: motivoDescricao },
  });

  revalidatePath(`/empresas/${companyId}/notas`);
  revalidatePath(`/empresas/${companyId}/notas/${dpsId}`);
  return { success: true };
}
