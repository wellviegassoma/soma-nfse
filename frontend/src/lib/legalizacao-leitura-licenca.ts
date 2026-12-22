// Leitura por IA do alvará / licença sanitária anexado no último passo da
// obrigação: devolve número, emissão e validade para preencher o formulário.
// Mesmo padrão de lib/carne-leao/leitura-core.ts (generateText + Output.object).
// Alvará costuma ser PDF escaneado ou foto, por isso IA e não extração de texto.

import { generateText, Output } from "ai";
import { anthropic } from "@ai-sdk/anthropic";
import { z } from "zod";

const MODELO = process.env.LEGALIZACAO_MODELO_LEITURA || "claude-sonnet-5-5";

const Resposta = z.object({
  eh_o_documento: z.boolean().describe("true se o arquivo é mesmo um alvará/licença emitido pelo órgão (não protocolo, boleto ou requerimento)"),
  numero: z.string().nullable().describe("Número do alvará/licença como está no documento; null se não houver"),
  emissao: z.string().nullable().describe("Data de emissão/expedição/concessão, AAAA-MM-DD; null se não estiver no documento"),
  validade: z.string().nullable().describe("Data de validade/vencimento, AAAA-MM-DD; null se for indeterminada/definitiva ou não constar"),
  validade_indeterminada: z.boolean().describe("true se o documento diz que a validade é indeterminada, definitiva ou permanente"),
  cnpj_cpf: z.string().nullable().describe("CNPJ ou CPF do titular, só dígitos"),
});

export type LeituraLicenca = {
  ehODocumento: boolean;
  numero: string | null;
  emissao: string | null;
  validade: string | null;
  validadeIndeterminada: boolean;
  documentoTitular: string | null;
};

const dataOk = (d: string | null) => {
  if (!d || !/^\d{4}-\d{2}-\d{2}$/.test(d)) return null;
  const t = Date.parse(`${d}T12:00:00Z`);
  if (Number.isNaN(t) || new Date(t).toISOString().slice(0, 10) !== d) return null;
  const ano = Number(d.slice(0, 4));
  return ano >= 1950 && ano <= 2100 ? d : null;
};

export async function lerLicenca(arq: { dados: Buffer; mediaType: string; nome: string }, tipo: "ALVARA" | "VIGILANCIA"): Promise<LeituraLicenca> {
  const oQue = tipo === "ALVARA" ? "Alvará de Funcionamento / Licença de Localização emitido por prefeitura" : "Licença Sanitária emitida pela Vigilância Sanitária";
  const r = await generateText({
    model: anthropic(MODELO),
    output: Output.object({ schema: Resposta }),
    instructions: `Você lê um documento brasileiro: ${oQue}. Devolva o número do documento, a data de emissão e a data de validade exatamente como constam. Regras:
- Datas em AAAA-MM-DD. Não invente: o que não estiver escrito fica null.
- Emissão é a data em que o órgão expediu/concedeu o documento (não a data de abertura da empresa, do protocolo nem da impressão/consulta, a não ser que seja a única data de expedição).
- Se houver mais de um número, prefira o número do alvará/licença (não o do processo, da inscrição municipal nem o CNPJ).
- Validade "indeterminada", "definitivo", "permanente" → validade null e validade_indeterminada true.`,
    messages: [
      {
        role: "user",
        content: [
          { type: "text", text: `Arquivo: ${arq.nome}` },
          arq.mediaType === "application/pdf"
            ? { type: "file" as const, mediaType: "application/pdf", data: arq.dados, filename: arq.nome }
            : { type: "file" as const, mediaType: arq.mediaType, data: arq.dados },
        ],
      },
    ],
    maxOutputTokens: 1000,
  });
  const o = r.output;
  const emissao = dataOk(o.emissao);
  const validade = dataOk(o.validade);
  return {
    ehODocumento: o.eh_o_documento,
    numero: o.numero?.trim().slice(0, 60) || null,
    emissao,
    validade: validade && emissao && validade < emissao ? null : validade,
    validadeIndeterminada: o.validade_indeterminada && !validade,
    documentoTitular: o.cnpj_cpf?.replace(/\D/g, "") || null,
  };
}
