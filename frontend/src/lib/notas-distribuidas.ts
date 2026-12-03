import { documentosDoXml } from "@/lib/xml-nota";

function soDigitos(documento: string | null | undefined): string | null {
  const d = (documento ?? "").replace(/\D/g, "");
  return d.length >= 11 ? d : null;
}

/**
 * 'saida'    -> a empresa é a prestadora (emitiu a nota para um cliente)
 * 'entrada'  -> a empresa é a tomadora (recebeu a nota de um fornecedor)
 * 'indefinida' -> o documento da empresa não bateu com nenhum dos dois lados
 *
 * Compara o CNPJ inteiro, não só a raiz: matriz e filial cadastradas
 * separadas (FVS 183/184, Dela 266/293) recebem do ADN as notas uma da
 * outra, e pela raiz a filial contava o faturamento da matriz como seu
 * (ISS de cada inscrição saía errado). O relatório PDF do backend
 * (relatorio.py) segue por raiz de propósito — ele resume o grupo.
 */
export function classificarDirecao(
  prestadorCnpj: string | null | undefined,
  tomadorCnpj: string | null | undefined,
  cnpjEmpresa: string | null | undefined,
): "saida" | "entrada" | "indefinida" {
  const documentoEmpresa = soDigitos(cnpjEmpresa);
  if (!documentoEmpresa) return "indefinida";
  if (soDigitos(prestadorCnpj) === documentoEmpresa) return "saida";
  if (soDigitos(tomadorCnpj) === documentoEmpresa) return "entrada";
  return "indefinida";
}

/**
 * A nota é desta empresa? O documento dela tem que aparecer no XML em algum
 * papel (prestador, tomador, intermediário, destinatário). CNPJ vale pela
 * raiz: matriz e filial recebem do ADN as notas uma da outra e o relatório
 * do grupo usa isso. CPF vale inteiro. Sem XML não dá para conferir: aceita.
 *
 * Existe porque até 02/11/2026 o ADN ignorava o documento consultado e
 * devolvia as notas do TITULAR DO CERTIFICADO: o 310 (Amilcar, CPF) usa o
 * e-CNPJ da clínica 222 e recebeu 162 notas dela.
 */
export function notaEhDaEmpresa(xml: string | null | undefined, documentoEmpresa: string | null | undefined): boolean {
  const doc = soDigitos(documentoEmpresa);
  if (!xml || !doc) return true;
  if (doc.length === 14) return new RegExp(`>${doc.slice(0, 8)}[0-9]{6}<`).test(xml);
  return xml.includes(`>${doc}<`);
}

/**
 * Documentos de prestador/tomador de uma nota, completando pelo XML o que
 * o ADN deixou vazio (CPF — o motor só lê <CNPJ>).
 */
export function documentosDaNota(
  prestadorCnpj: string | null | undefined,
  tomadorCnpj: string | null | undefined,
  xml: string | null | undefined,
  documentoEmpresa?: string | null,
): { prestador: string | null; tomador: string | null; tomadorNoIntermediario: boolean } {
  const doXml = !xml || (prestadorCnpj && tomadorCnpj) ? null : documentosDoXml(xml);
  const prestador = prestadorCnpj || doXml?.prestador || null;
  let tomador = tomadorCnpj || doXml?.tomador || null;
  // Nota sem tomador em que a empresa aparece como intermediária
  // (infDPS > interm): na prática é quem contratou — o prestador pôs no
  // campo errado. Conta como nota tomada dela.
  const empresa = documentoEmpresa?.replace(/\D/g, "");
  // A nota fica marcada (tomador_no_intermediario) e vira alerta no Fechamento:
  // o prestador deveria corrigir.
  let tomadorNoIntermediario = false;
  if (!tomador && empresa && doXml?.intermediario === empresa && prestador !== empresa) {
    tomador = empresa;
    tomadorNoIntermediario = true;
  }
  return { prestador, tomador, tomadorNoIntermediario };
}

/**
 * Nota retida antes da correção do CPF: se ficou "indefinida", refaz a
 * direção pelo XML. Devolve os dados corrigidos (ou os mesmos).
 */
export function corrigirDirecaoRetida(
  dados: Record<string, unknown>,
  documentoEmpresa: string | null | undefined,
): Record<string, unknown> {
  if (dados.direcao !== "indefinida" || typeof dados.xml !== "string") return dados;
  const docs = documentosDaNota(
    dados.prestador_cnpj as string | null,
    dados.tomador_cnpj as string | null,
    dados.xml,
    documentoEmpresa,
  );
  const direcao = classificarDirecao(docs.prestador, docs.tomador, documentoEmpresa);
  if (direcao === "indefinida") return dados;
  return {
    ...dados,
    direcao,
    prestador_cnpj: docs.prestador,
    tomador_cnpj: docs.tomador,
    ...(docs.tomadorNoIntermediario ? { tomador_no_intermediario: true } : {}),
  };
}
