import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { decryptSecret, fromBytea } from "@/lib/certificate";
import { classeDaNota, classificarItem, type ClasseItem } from "./classificar";

// Busca das NF-e de compra (modelo 55) na Distribuição DF-e da SEFAZ.
//
// Diferente da busca das NFS-e, o controle fica todo no banco e visível na
// Central de compras NF-e:
//   - nfe_sync_empresas: onde parou cada empresa (NSU), quando pode consultar
//     de novo, último resultado e a trava contra execução dupla;
//   - nfe_sync_execucoes: uma linha por consulta, com o que veio e o que deu
//     errado — é o histórico que a equipe olha em vez de "esperar e torcer".
//
// Regras da SEFAZ respeitadas aqui:
//   - quando a fila da empresa chega ao fim (ultNSU == maxNSU), nova consulta
//     só depois de 1 h (senão cStat 656, "consumo indevido", e bloqueio);
//   - documentos ficam disponíveis ~90 dias: a rotina passa várias vezes por dia.
//
// Ciência da operação (decisão de 14/12/2026): dada em todas as notas que só
// chegaram como resumo, para a SEFAZ liberar o XML completo (com itens), que
// chega numa consulta seguinte.

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Db = SupabaseClient<any, any, any>;

const HORA = 3600_000;
/** Fila em dia: volta a consultar depois disto (pega o XML completo das ciências e notas novas). */
const INTERVALO_EM_DIA_MS = 4 * HORA;
/** Depois de dar ciência, volta mais cedo para buscar o XML completo. */
const INTERVALO_APOS_CIENCIA_MS = 61 * 60_000;
/** cStat 656 = bloqueio por consumo indevido: espera 1 h + folga. */
const INTERVALO_BLOQUEIO_MS = 65 * 60_000;
const TRAVA_EXPIRA_MS = 10 * 60_000;
const MAX_CHAMADAS_POR_EXECUCAO = 10; // até 500 documentos
const MAX_CIENCIAS_POR_EXECUCAO = 100;
const MAX_TENTATIVAS_CIENCIA = 3;
const TIMEOUT_BACKEND_MS = 150_000;

export type OrigemSync = "ROTINA" | "MANUAL";
export type StatusSync = "OK" | "ERRO" | "SEM_CERTIFICADO" | "CERTIFICADO_VENCIDO" | "BLOQUEIO_SEFAZ";

export type ResultadoSyncNFe = {
  companyId: string;
  status: StatusSync | "AGUARDANDO" | "EM_EXECUCAO";
  mensagem: string;
  notasNovas?: number;
  completasNovas?: number;
  ciencias?: number;
  proximaConsultaEm?: string;
};

type Certificado = { encrypted_file: string; encrypted_password: string; expires_at: string };
type EmpresaNFe = {
  id: string;
  cnpj: string | null;
  state: string | null;
  legal_name: string;
  certificates: Certificado | Certificado[] | null;
};

type DocBackend = {
  nsu: number;
  schema: string;
  tipo: "resumo" | "completa" | "evento" | "resumo_evento" | "outro" | "erro";
  chave: string | null;
  numero: string | null;
  serie: string | null;
  data_emissao: string | null;
  emitente_cnpj: string | null;
  emitente_nome: string | null;
  emitente_uf: string | null;
  destinatario_doc: string | null;
  natureza_operacao: string | null;
  tipo_operacao: string | null;
  valor_produtos: number | null;
  valor_frete: number | null;
  valor_desconto: number | null;
  valor_icms: number | null;
  valor_icms_st: number | null;
  valor_ipi: number | null;
  valor_total: number | null;
  situacao: string | null;
  protocolo: string | null;
  itens: {
    numero: number;
    codigo: string | null;
    descricao: string | null;
    ncm: string | null;
    cfop: string | null;
    unidade: string | null;
    quantidade: number | null;
    valor_unitario: number | null;
    valor_total: number | null;
    cst: string | null;
    valor_icms: number | null;
    valor_icms_st: number | null;
    valor_ipi: number | null;
  }[];
  tipo_evento: string | null;
  erro: string | null;
  xml: string;
};

type RespDistribuicao = {
  cstat: string;
  motivo: string;
  ult_nsu: number;
  max_nsu: number;
  chamadas: number;
  documentos: DocBackend[];
  chegou_ao_fim: boolean;
  consumo_indevido: boolean;
};

const soDigitos = (s: string | null | undefined) => (s ?? "").replace(/\D/g, "");
const emMs = (ms: number) => new Date(Date.now() + ms).toISOString();

export const SELECT_EMPRESA_NFE = "id, cnpj, state, legal_name, certificates(encrypted_file, encrypted_password, expires_at)";

function certificadoDa(e: EmpresaNFe): Certificado | null {
  return (Array.isArray(e.certificates) ? e.certificates[0] : e.certificates) ?? null;
}

async function chamarBackend<T>(rota: string, corpo: unknown): Promise<T> {
  const resp = await fetch(`${process.env.NFSE_ENGINE_URL}${rota}`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-Internal-Token": process.env.NFSE_ENGINE_INTERNAL_TOKEN ?? "",
    },
    body: JSON.stringify(corpo),
    cache: "no-store",
    signal: AbortSignal.timeout(TIMEOUT_BACKEND_MS),
  });
  if (!resp.ok) {
    const detalhe = await resp.text().catch(() => "");
    let msg = detalhe;
    try {
      msg = (JSON.parse(detalhe) as { detail?: string }).detail ?? detalhe;
    } catch {
      /* texto puro */
    }
    throw new Error(`Backend HTTP ${resp.status}: ${String(msg).slice(0, 400)}`);
  }
  return (await resp.json()) as T;
}

const situacaoDe = (s: string | null): "AUTORIZADA" | "CANCELADA" | "DENEGADA" =>
  s === "3" ? "CANCELADA" : s === "2" ? "DENEGADA" : "AUTORIZADA";

const competenciaDe = (dataEmissao: string | null) =>
  dataEmissao && /^\d{4}-\d{2}/.test(dataEmissao) ? `${dataEmissao.slice(0, 7)}-01` : null;

/** Grava os documentos recebidos. Devolve contadores. */
async function gravarDocumentos(admin: Db, companyId: string, cnpj: string, docs: DocBackend[]) {
  let notasNovas = 0;
  let completasNovas = 0;
  let canceladas = 0;

  // Ordem do NSU: resumo antes da nota completa e dos eventos dela.
  for (const d of [...docs].sort((a, b) => a.nsu - b.nsu)) {
    if (!d.chave || d.chave.length !== 44) continue;

    if (d.tipo === "resumo") {
      const { data, error } = await admin
        .from("nfe_compras")
        .upsert(
          {
            company_id: companyId,
            chave: d.chave,
            numero: d.numero,
            serie: d.serie,
            data_emissao: d.data_emissao,
            competencia: competenciaDe(d.data_emissao),
            emitente_cnpj: d.emitente_cnpj,
            emitente_nome: d.emitente_nome,
            tipo_operacao: d.tipo_operacao,
            valor_total: d.valor_total,
            situacao: situacaoDe(d.situacao),
            protocolo: d.protocolo,
            xml_resumo: d.xml,
            nsu_resumo: d.nsu,
          },
          { onConflict: "company_id,chave", ignoreDuplicates: true },
        )
        .select("id");
      if (error) throw new Error(`Gravar resumo ${d.chave}: ${error.message}`);
      notasNovas += data?.length ?? 0;
      continue;
    }

    if (d.tipo === "completa") {
      // Só o que foi emitido PARA a empresa (a distribuição também entrega
      // documentos em que ela é transportadora ou autorizada no XML).
      if (soDigitos(d.destinatario_doc) !== cnpj) continue;

      const itens = d.itens.map((i) => {
        const c = classificarItem(i);
        return { ...i, classe_auto: c.classe, motivo_classe: c.motivo };
      });
      const { data: existente } = await admin
        .from("nfe_compras")
        .select("id, completa, ciencia_estado")
        .eq("company_id", companyId)
        .eq("chave", d.chave)
        .maybeSingle();
      if (existente?.completa) continue;

      const linha = {
        company_id: companyId,
        chave: d.chave,
        numero: d.numero,
        serie: d.serie,
        data_emissao: d.data_emissao,
        competencia: competenciaDe(d.data_emissao),
        emitente_cnpj: d.emitente_cnpj,
        emitente_nome: d.emitente_nome,
        emitente_uf: d.emitente_uf,
        natureza_operacao: d.natureza_operacao,
        tipo_operacao: d.tipo_operacao,
        valor_produtos: d.valor_produtos,
        valor_frete: d.valor_frete,
        valor_desconto: d.valor_desconto,
        valor_icms: d.valor_icms,
        valor_icms_st: d.valor_icms_st,
        valor_ipi: d.valor_ipi,
        valor_total: d.valor_total,
        protocolo: d.protocolo,
        completa: true,
        xml: d.xml,
        nsu_completa: d.nsu,
        classe: classeDaNota(itens.map((i) => i.classe_auto as ClasseItem)),
        ...(existente?.ciencia_estado === "PENDENTE" || !existente ? { ciencia_estado: "NAO_SE_APLICA" } : {}),
        atualizado_em: new Date().toISOString(),
      };
      const { data: nota, error } = await admin
        .from("nfe_compras")
        .upsert(linha, { onConflict: "company_id,chave" })
        .select("id")
        .single();
      if (error || !nota) throw new Error(`Gravar NF-e ${d.chave}: ${error?.message}`);
      if (!existente) notasNovas++;
      completasNovas++;

      await admin.from("nfe_compras_itens").delete().eq("nota_id", nota.id);
      if (itens.length) {
        const { error: eItens } = await admin.from("nfe_compras_itens").insert(
          itens.map((i) => ({
            nota_id: nota.id,
            company_id: companyId,
            numero: i.numero,
            codigo: i.codigo,
            descricao: i.descricao,
            ncm: i.ncm,
            cfop: i.cfop,
            unidade: i.unidade,
            quantidade: i.quantidade,
            valor_unitario: i.valor_unitario,
            valor_total: i.valor_total,
            cst: i.cst,
            valor_icms: i.valor_icms,
            valor_icms_st: i.valor_icms_st,
            valor_ipi: i.valor_ipi,
            classe_auto: i.classe_auto,
            motivo_classe: i.motivo_classe,
          })),
        );
        if (eItens) throw new Error(`Gravar itens ${d.chave}: ${eItens.message}`);
      }
      continue;
    }

    if (d.tipo === "evento" || d.tipo === "resumo_evento") {
      if (d.tipo_evento === "110111") {
        const { data } = await admin
          .from("nfe_compras")
          .update({ situacao: "CANCELADA", atualizado_em: new Date().toISOString() })
          .eq("company_id", companyId)
          .eq("chave", d.chave)
          .neq("situacao", "CANCELADA")
          .select("id");
        canceladas += data?.length ?? 0;
      } else if (d.tipo_evento === "210210") {
        await admin
          .from("nfe_compras")
          .update({ ciencia_estado: "ENVIADA" })
          .eq("company_id", companyId)
          .eq("chave", d.chave)
          .in("ciencia_estado", ["PENDENTE", "ERRO"]);
      }
    }
  }
  return { notasNovas, completasNovas, canceladas };
}

/** Dá ciência nas notas que só têm resumo. */
async function darCiencias(admin: Db, companyId: string, cnpj: string, pfxBase64: string, senha: string) {
  const { data: pendentes } = await admin
    .from("nfe_compras")
    .select("id, chave, ciencia_tentativas")
    .eq("company_id", companyId)
    .eq("completa", false)
    .eq("situacao", "AUTORIZADA")
    .in("ciencia_estado", ["PENDENTE", "ERRO"])
    .lt("ciencia_tentativas", MAX_TENTATIVAS_CIENCIA)
    .order("data_emissao", { ascending: false })
    .limit(MAX_CIENCIAS_POR_EXECUCAO);
  if (!pendentes?.length) return { enviadas: 0, erros: 0 };

  // Falha da ciência não derruba a consulta: as notas ficam com o erro (e a
  // rotina tenta de novo até MAX_TENTATIVAS_CIENCIA), o NSU avança normalmente.
  let resultados: { chave: string; cstat: string; motivo: string | null; ok: boolean }[] = [];
  let falhaGeral: string | null = null;
  try {
    ({ resultados } = await chamarBackend<{ resultados: typeof resultados }>("/nfe/ciencia", {
      certificado: { pfx_base64: pfxBase64, senha },
      cnpj,
      chaves: pendentes.map((p) => p.chave),
    }));
  } catch (e) {
    falhaGeral = (e instanceof Error ? e.message : String(e)).slice(0, 300);
  }

  let enviadas = 0;
  let erros = 0;
  const agora = new Date().toISOString();
  for (const p of pendentes) {
    const r = resultados.find((x) => x.chave === p.chave);
    if (r?.ok) {
      enviadas++;
      await admin
        .from("nfe_compras")
        .update({ ciencia_estado: "ENVIADA", ciencia_em: agora, ciencia_erro: null })
        .eq("id", p.id);
    } else {
      erros++;
      await admin
        .from("nfe_compras")
        .update({
          ciencia_estado: "ERRO",
          ciencia_erro: falhaGeral ?? (r ? `${r.cstat}: ${r.motivo ?? ""}` : "sem resposta da SEFAZ para esta chave"),
          ciencia_tentativas: (p.ciencia_tentativas ?? 0) + 1,
        })
        .eq("id", p.id);
    }
  }
  return { enviadas, erros };
}

/**
 * Consulta uma empresa. Rotina e botão manual usam a mesma função; o botão
 * respeita a janela da SEFAZ (não consulta antes de `proxima_consulta_em`).
 */
export async function sincronizarEmpresaNFe(
  admin: Db,
  empresa: EmpresaNFe,
  origem: OrigemSync,
  disparadoPor?: string | null,
): Promise<ResultadoSyncNFe> {
  const companyId = empresa.id;
  const cnpj = soDigitos(empresa.cnpj);
  const agora = Date.now();

  const { data: estado } = await admin.from("nfe_sync_empresas").select("*").eq("company_id", companyId).maybeSingle();

  if (estado?.em_execucao_desde && agora - Date.parse(estado.em_execucao_desde) < TRAVA_EXPIRA_MS) {
    return { companyId, status: "EM_EXECUCAO", mensagem: "Já há uma consulta desta empresa em andamento." };
  }
  if (estado && Date.parse(estado.proxima_consulta_em) > agora) {
    return {
      companyId,
      status: "AGUARDANDO",
      mensagem: "A SEFAZ só libera nova consulta desta empresa mais tarde.",
      proximaConsultaEm: estado.proxima_consulta_em,
    };
  }

  const salvarEstado = (campos: Record<string, unknown>) =>
    admin
      .from("nfe_sync_empresas")
      .upsert({ company_id: companyId, ...campos, atualizado_em: new Date().toISOString() }, { onConflict: "company_id" });

  const cert = certificadoDa(empresa);
  if (cnpj.length !== 14 || !cert || Date.parse(cert.expires_at) < agora) {
    const status: StatusSync = cnpj.length === 14 && cert ? "CERTIFICADO_VENCIDO" : "SEM_CERTIFICADO";
    const mensagem =
      cnpj.length !== 14 ? "Empresa sem CNPJ." : cert ? "Certificado A1 vencido." : "Sem certificado A1 cadastrado.";
    await salvarEstado({
      ultimo_status: status,
      ultima_mensagem: mensagem,
      ultima_consulta_em: new Date().toISOString(),
      proxima_consulta_em: emMs(24 * HORA),
    });
    return { companyId, status, mensagem };
  }

  const ultNsu = Number(estado?.ult_nsu ?? 0);
  await salvarEstado({ em_execucao_desde: new Date().toISOString() });
  const { data: execucao } = await admin
    .from("nfe_sync_execucoes")
    .insert({ company_id: companyId, origem, disparado_por: disparadoPor ?? null, nsu_inicial: ultNsu })
    .select("id")
    .single();
  const fecharExecucao = (campos: Record<string, unknown>) =>
    execucao
      ? admin.from("nfe_sync_execucoes").update({ ...campos, concluido_em: new Date().toISOString() }).eq("id", execucao.id)
      : Promise.resolve();

  try {
    const pfxBase64 = decryptSecret(fromBytea(cert.encrypted_file)).toString("base64");
    const senha = decryptSecret(fromBytea(cert.encrypted_password)).toString("utf8");

    const r = await chamarBackend<RespDistribuicao>("/nfe/distribuicao", {
      certificado: { pfx_base64: pfxBase64, senha },
      cnpj,
      uf: empresa.state || "RJ",
      ult_nsu: ultNsu,
      max_chamadas: MAX_CHAMADAS_POR_EXECUCAO,
    });

    const contagem = await gravarDocumentos(admin, companyId, cnpj, r.documentos);
    const ciencias = r.consumo_indevido
      ? { enviadas: 0, erros: 0 }
      : await darCiencias(admin, companyId, cnpj, pfxBase64, senha);

    const status: StatusSync = r.consumo_indevido ? "BLOQUEIO_SEFAZ" : "OK";
    const proxima = r.consumo_indevido
      ? emMs(INTERVALO_BLOQUEIO_MS)
      : !r.chegou_ao_fim
        ? emMs(60_000) // ainda há fila: próxima rodada continua
        : ciencias.enviadas > 0
          ? emMs(INTERVALO_APOS_CIENCIA_MS)
          : emMs(INTERVALO_EM_DIA_MS);
    const mensagem = r.consumo_indevido
      ? `SEFAZ pediu para aguardar 1 hora: ${r.motivo || "consumo indevido"}`
      : `${r.motivo}${r.chegou_ao_fim ? "" : " · ainda há documentos na fila"}${
          ciencias.erros ? ` · ciência falhou em ${ciencias.erros} nota(s)` : ""
        }`;

    await salvarEstado({
      ult_nsu: r.ult_nsu,
      // No bloqueio (656) a SEFAZ devolve maxNSU zerado: mantém o último conhecido.
      max_nsu: r.consumo_indevido && !r.max_nsu ? (estado?.max_nsu ?? null) : r.max_nsu,
      proxima_consulta_em: proxima,
      ultima_consulta_em: new Date().toISOString(),
      ultimo_status: status,
      ultimo_cstat: r.cstat,
      ultima_mensagem: mensagem,
      falhas_seguidas: 0,
      em_execucao_desde: null,
    });
    await fecharExecucao({
      ok: true,
      status,
      cstat: r.cstat,
      mensagem,
      nsu_final: r.ult_nsu,
      max_nsu: r.max_nsu,
      chamadas: r.chamadas,
      documentos: r.documentos.length,
      notas_novas: contagem.notasNovas,
      completas_novas: contagem.completasNovas,
      canceladas: contagem.canceladas,
      ciencias_enviadas: ciencias.enviadas,
      ciencias_erro: ciencias.erros,
    });
    return {
      companyId,
      status,
      mensagem,
      notasNovas: contagem.notasNovas,
      completasNovas: contagem.completasNovas,
      ciencias: ciencias.enviadas,
      proximaConsultaEm: proxima,
    };
  } catch (e) {
    const bruta = e instanceof Error ? e.message : String(e);
    // 593/472: o certificado cadastrado é de outra empresa/pessoa — não adianta
    // insistir; só volta a tentar no dia seguinte (ou quando trocarem o certificado).
    const certificadoDeOutro = /cStat (593|472)\b/.test(bruta);
    const mensagem = certificadoDeOutro
      ? `O certificado cadastrado é de outro ${/472/.test(bruta) ? "CPF" : "CNPJ"}, não desta empresa (SEFAZ: ${bruta.replace(/^.*Rejeicao:\s*/i, "")})`
      : bruta;
    const falhas = Number(estado?.falhas_seguidas ?? 0) + 1;
    await salvarEstado({
      ultimo_status: "ERRO",
      ultima_mensagem: mensagem.slice(0, 1000),
      ultima_consulta_em: new Date().toISOString(),
      falhas_seguidas: falhas,
      proxima_consulta_em: emMs(certificadoDeOutro ? 24 * HORA : Math.min(6 * HORA, falhas * 30 * 60_000)),
      em_execucao_desde: null,
    });
    await fecharExecucao({ ok: false, status: "ERRO", mensagem: mensagem.slice(0, 1000) });
    return { companyId, status: "ERRO", mensagem };
  }
}

/** Empresas que entram na busca: ativas, PJ, com CNPJ. */
export async function empresasDaBuscaNFe(admin: Db): Promise<EmpresaNFe[]> {
  const { data, error } = await admin
    .from("companies")
    .select(SELECT_EMPRESA_NFE)
    .eq("ativa", true)
    .not("cnpj", "is", null)
    .order("legal_name")
    .limit(2000);
  if (error) throw new Error(error.message);
  return (data ?? []) as EmpresaNFe[];
}

/** Uma rodada da rotina: consulta as empresas cuja vez chegou, até o tempo acabar. */
export async function rotinaAtiva(admin: Db): Promise<boolean> {
  const { data } = await admin.from("nfe_compras_config").select("rotina_ativa").eq("id", 1).maybeSingle();
  return !!data?.rotina_ativa;
}

export async function rodadaNFe(admin: Db, orcamentoMs: number) {
  const inicio = Date.now();
  if (!(await rotinaAtiva(admin))) return { daVez: 0, processadas: 0, resultados: [] as ResultadoSyncNFe[], desligada: true };
  const [empresas, { data: estados }] = await Promise.all([
    empresasDaBuscaNFe(admin),
    admin.from("nfe_sync_empresas").select("company_id, proxima_consulta_em, em_execucao_desde"),
  ]);
  const porEmpresa = new Map((estados ?? []).map((e) => [e.company_id as string, e]));
  const agora = Date.now();
  const daVez = empresas
    .filter((e) => {
      const s = porEmpresa.get(e.id);
      if (!s) return true;
      if (s.em_execucao_desde && agora - Date.parse(s.em_execucao_desde) < TRAVA_EXPIRA_MS) return false;
      return Date.parse(s.proxima_consulta_em) <= agora;
    })
    .sort((a, b) => {
      const pa = porEmpresa.get(a.id)?.proxima_consulta_em ?? "";
      const pb = porEmpresa.get(b.id)?.proxima_consulta_em ?? "";
      return pa.localeCompare(pb);
    });

  const resultados: ResultadoSyncNFe[] = [];
  for (const e of daVez) {
    // Uma consulta longa leva até ~TIMEOUT_BACKEND_MS: não começa outra sem folga.
    if (Date.now() - inicio > orcamentoMs - TIMEOUT_BACKEND_MS * 0.6) break;
    resultados.push(await sincronizarEmpresaNFe(admin, e, "ROTINA"));
  }
  return { daVez: daVez.length, processadas: resultados.length, resultados };
}
