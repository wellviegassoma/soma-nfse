import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { classificarDirecao, documentosDaNota } from "@/lib/notas-distribuidas";
import { extrairNotaDeXml, type NotaExtraidaXml } from "@/lib/xml-nota";
import { carregarTrava, competenciaDaNota, competenciaFechada, reterNotas } from "@/lib/competencias-fechadas";

export type OrigemNotaFechamento = "importado_manual" | "emitido_sistema";

/**
 * Grava uma nota em `notas_distribuidas` (a base do fechamento) a partir do
 * XML. Usado na importação manual de XML e na emissão pelo próprio sistema
 * — nesse caso a nota aparece no fechamento na hora, sem esperar a
 * distribuição do ADN (que pode levar horas). Quando a sincronização trouxer
 * a mesma nota, o upsert por (company_id, chave_acesso) não duplica.
 */
export async function salvarNotaNoFechamento(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  admin: SupabaseClient<any, any, any>,
  companyId: string,
  documentoEmpresa: string,
  nota: NotaExtraidaXml & { chaveAcesso: string },
  origem: OrigemNotaFechamento,
): Promise<{ ok: true; retida?: boolean } | { ok: false; duplicada: boolean; mensagem?: string }> {
  const docs = documentosDaNota(nota.prestadorCnpj, nota.tomadorCnpj, nota.xml, documentoEmpresa);
  const linha = {
    company_id: companyId,
    nsu: null,
    origem,
    chave_acesso: nota.chaveAcesso,
    direcao: classificarDirecao(docs.prestador, docs.tomador, documentoEmpresa),
    cancelada: false,
    motivo_cancelamento: null,
    numero: nota.numero,
    data_emissao: nota.dataEmissao,
    competencia: nota.competencia,
    bate_competencia: true,
    prestador_cnpj: nota.prestadorCnpj,
    prestador_nome: nota.prestadorNome,
    tomador_cnpj: docs.tomador,
    tomador_no_intermediario: docs.tomadorNoIntermediario,
    tomador_nome: nota.tomadorNome,
    descricao_servico: nota.descricaoServico,
    local_incidencia: nota.localIncidencia,
    codigo_trib_nacional: nota.codigoTribNacional,
    codigo_nbs: nota.codigoNbs,
    aliquota_issqn: nota.aliquotaIssqn,
    valor_servico: nota.valorServico,
    valor_issqn: nota.valorIssqn,
    valor_pis: nota.valorPis,
    valor_cofins: nota.valorCofins,
    valor_ret_cp: nota.valorRetCp,
    valor_ret_irrf: nota.valorRetIrrf,
    valor_ret_csll: nota.valorRetCsll,
    xml: nota.xml,
  };

  // Trava de competências (Auditoria): nota de competência fechada que
  // ainda não está no banco vai para aprovação em vez de entrar direto.
  const competencia = competenciaDaNota(nota.competencia, nota.dataEmissao);
  let fechada = false;
  if (competencia) {
    try {
      fechada = competenciaFechada(await carregarTrava(admin), companyId, competencia);
    } catch (e) {
      // Falha fechada: sem conferir a trava, não grava.
      return { ok: false, duplicada: false, mensagem: e instanceof Error ? e.message : String(e) };
    }
  }
  if (competencia && fechada) {
    const { data: existente } = await admin
      .from("notas_distribuidas")
      .select("id")
      .eq("company_id", companyId)
      .eq("chave_acesso", nota.chaveAcesso)
      .maybeSingle();
    if (existente) return { ok: false, duplicada: true };
    await reterNotas(admin, [
      {
        company_id: companyId,
        tipo: "nota",
        chave_acesso: nota.chaveAcesso,
        competencia,
        origem,
        direcao: linha.direcao,
        numero: linha.numero,
        data_emissao: linha.data_emissao,
        valor_servico: linha.valor_servico,
        tomador_nome: linha.tomador_nome,
        prestador_nome: linha.prestador_nome,
        dados: linha,
      },
    ]);
    return { ok: true, retida: true };
  }

  const { error } = await admin.from("notas_distribuidas").insert(linha);
  if (error) return { ok: false, duplicada: error.code === "23505", mensagem: error.message };
  return { ok: true };
}

/** Nota recém-emitida pelo sistema → fechamento. Nunca lança erro. */
export async function registrarNotaEmitidaNoFechamento(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  admin: SupabaseClient<any, any, any>,
  companyId: string,
  documentoEmpresa: string,
  xmlNfse: string,
  chaveAcesso: string,
): Promise<{ ok: true; retida?: boolean } | { ok: false; duplicada: boolean; mensagem?: string }> {
  const nota = extrairNotaDeXml(xmlNfse);
  if (!nota) return { ok: false, duplicada: false, mensagem: "XML da NFS-e não reconhecido" };
  return salvarNotaNoFechamento(
    admin,
    companyId,
    documentoEmpresa,
    { ...nota, chaveAcesso: nota.chaveAcesso ?? chaveAcesso },
    "emitido_sistema",
  );
}
