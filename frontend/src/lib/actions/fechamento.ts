"use server";

import { revalidatePath } from "next/cache";
import { requireSomaStaff, requireUser } from "@/lib/auth";
import { chaveDescricao } from "@/lib/equiparacao";
import { createAdminClient } from "@/lib/supabase/admin";
import { logAudit } from "@/lib/audit";
import {
  syncOneCompany,
  MESES_ANTERIORES_HISTORICO,
  type ResultadoSincronizacao,
} from "@/lib/sync-notas";
import { salvarNotaNoFechamento } from "@/lib/notas-fechamento";
import { competenciaDaNota, competenciaEstaFechada, mensagemCompetenciaFechada } from "@/lib/competencias-fechadas";
import { extrairNotaDeXml, type NotaExtraidaXml } from "@/lib/xml-nota";
import { gerarZipDaEmpresa } from "@/lib/fechamento-export";
import { buscarTudoPaginado } from "@/lib/supabase/paginacao";
import { put, del, get } from "@vercel/blob";
import JSZip from "jszip";
import type { SupabaseClient } from "@supabase/supabase-js";

async function salvarNotaImportada(
  admin: SupabaseClient,
  companyId: string,
  cnpjEmpresa: string,
  nota: NotaExtraidaXml & { chaveAcesso: string },
): Promise<{ ok: true; retida?: boolean } | { ok: false; duplicada: boolean }> {
  return salvarNotaNoFechamento(admin, companyId, cnpjEmpresa, nota, "importado_manual");
}

// A página de fechamento de uma empresa (`maxDuration = 300`) só faz UMA
// sincronização por clique, sem risco de travar outras empresas — bem
// diferente do lote de "Buscar todas agora" (ver TIMEOUT_LOTE_MS padrão
// em sync-notas.ts). Uma janela maior aqui é o que permite uma empresa
// com backlog grande (ex.: META, com uns 1000-5000 documentos represados)
// finalmente completar uma varredura inteira e salvar o checkpoint — sem
// isso ela nunca teria uma primeira sincronização bem-sucedida da qual
// partir.
const TIMEOUT_BUSCA_INDIVIDUAL_MS = 240_000;

export type BuscarAgoraState = { resultado?: ResultadoSincronizacao; error?: string } | undefined;

export async function buscarAgora(
  _prevState: BuscarAgoraState,
  formData: FormData,
): Promise<BuscarAgoraState> {
  await requireSomaStaff();
  const companyId = formData.get("companyId");
  if (typeof companyId !== "string") return { error: "Empresa inválida." };
  const competenciaRaw = formData.get("competencia");
  const competencia = typeof competenciaRaw === "string" ? competenciaRaw : undefined;
  const forcarDesdeZero = formData.get("forcarDesdeZero") === "true";

  const admin = createAdminClient();
  const { data: company } = await admin
    .from("companies")
    .select(
      "id, cnpj, cpf, nfse_ambiente, ultimo_nsu_distribuicao, certificates(encrypted_file, encrypted_password, expires_at)",
    )
    .eq("id", companyId)
    .single();
  if (!company) return { error: "Empresa não encontrada." };

  const resultado = await syncOneCompany(
    admin,
    company,
    competencia,
    undefined,
    forcarDesdeZero,
    TIMEOUT_BUSCA_INDIVIDUAL_MS,
  );
  revalidatePath(`/admin/empresas/${companyId}/fechamento`);
  return { resultado };
}

export async function buscarHistoricoAgora(
  _prevState: BuscarAgoraState,
  formData: FormData,
): Promise<BuscarAgoraState> {
  await requireSomaStaff();
  const companyId = formData.get("companyId");
  if (typeof companyId !== "string") return { error: "Empresa inválida." };

  const admin = createAdminClient();
  const { data: company } = await admin
    .from("companies")
    .select(
      "id, cnpj, cpf, nfse_ambiente, ultimo_nsu_distribuicao, certificates(encrypted_file, encrypted_password, expires_at)",
    )
    .eq("id", companyId)
    .single();
  if (!company) return { error: "Empresa não encontrada." };

  const resultado = await syncOneCompany(
    admin,
    company,
    undefined,
    MESES_ANTERIORES_HISTORICO,
    undefined,
    TIMEOUT_BUSCA_INDIVIDUAL_MS,
  );
  revalidatePath(`/admin/empresas/${companyId}/fechamento`);
  return { resultado };
}

export type ImportarFechamentoState =
  | {
      error?: string;
      resultado?: {
        importados: number;
        ignorados: number;
        erros: { arquivo: string; motivo: string }[];
      };
    }
  | undefined;

export async function importarFechamentoXml(
  _prevState: ImportarFechamentoState,
  formData: FormData,
): Promise<ImportarFechamentoState> {
  await requireSomaStaff();
  const companyId = formData.get("companyId");
  if (typeof companyId !== "string") return { error: "Empresa inválida." };

  const admin = createAdminClient();
  const { data: company } = await admin
    .from("companies")
    .select("cnpj")
    .eq("id", companyId)
    .single();
  if (!company) return { error: "Empresa não encontrada." };

  const arquivos = formData.getAll("files").filter((f): f is File => f instanceof File && f.size > 0);
  if (arquivos.length === 0) {
    return { error: "Selecione um ou mais arquivos XML." };
  }

  const erros: { arquivo: string; motivo: string }[] = [];
  const vistosNesseLote = new Set<string>();
  let importados = 0;
  let ignorados = 0;

  for (const arquivo of arquivos) {
    let texto: string;
    try {
      texto = await arquivo.text();
    } catch {
      erros.push({ arquivo: arquivo.name, motivo: "Não foi possível ler o arquivo." });
      continue;
    }

    const nota = extrairNotaDeXml(texto);
    if (!nota) {
      erros.push({
        arquivo: arquivo.name,
        motivo: "Não consegui reconhecer esse arquivo como uma NFS-e/DPS válida.",
      });
      continue;
    }

    // Sem chave de acesso não dá pra deduplicar com segurança contra o
    // que já existe (sincronizado ou importado antes) — melhor pedir
    // pra conferir manualmente do que arriscar duplicar no relatório.
    if (!nota.chaveAcesso) {
      erros.push({
        arquivo: arquivo.name,
        motivo: "XML sem chave de acesso identificável — não importado.",
      });
      continue;
    }

    if (vistosNesseLote.has(nota.chaveAcesso)) {
      ignorados += 1;
      continue;
    }
    vistosNesseLote.add(nota.chaveAcesso);

    const resultado = await salvarNotaImportada(admin, companyId, company.cnpj, {
      ...nota,
      chaveAcesso: nota.chaveAcesso,
    });

    if (!resultado.ok) {
      if (resultado.duplicada) {
        ignorados += 1;
      } else {
        erros.push({ arquivo: arquivo.name, motivo: "Não foi possível salvar essa nota." });
      }
      continue;
    }
    if (resultado.retida) {
      erros.push({ arquivo: arquivo.name, motivo: "Competência fechada — a nota foi para a Auditoria e só entra no faturamento se for aprovada." });
      continue;
    }
    importados += 1;
  }

  revalidatePath(`/admin/empresas/${companyId}/fechamento`);
  return { resultado: { importados, ignorados, erros } };
}

export type ImportarFechamentoGlobalState =
  | {
      error?: string;
      resultado?: {
        importados: number;
        ignorados: number;
        erros: { arquivo: string; motivo: string }[];
      };
    }
  | undefined;

export async function importarFechamentoXmlGlobal(
  _prevState: ImportarFechamentoGlobalState,
  formData: FormData,
): Promise<ImportarFechamentoGlobalState> {
  await requireSomaStaff();

  const arquivos = formData.getAll("files").filter((f): f is File => f instanceof File && f.size > 0);
  if (arquivos.length === 0) {
    return { error: "Selecione um ou mais arquivos XML." };
  }

  const admin = createAdminClient();
  const { data: companies } = await admin.from("companies").select("id, cnpj").not("cnpj", "is", null);
  const porCnpj = new Map<string, { id: string; cnpj: string }>();
  for (const c of companies ?? []) {
    if (c.cnpj) porCnpj.set(c.cnpj, { id: c.id, cnpj: c.cnpj });
  }

  const erros: { arquivo: string; motivo: string }[] = [];
  const vistosNesseLote = new Set<string>(); // `${companyId}:${chaveAcesso}`
  let importados = 0;
  let ignorados = 0;

  for (const arquivo of arquivos) {
    let texto: string;
    try {
      texto = await arquivo.text();
    } catch {
      erros.push({ arquivo: arquivo.name, motivo: "Não foi possível ler o arquivo." });
      continue;
    }

    const nota = extrairNotaDeXml(texto);
    if (!nota) {
      erros.push({
        arquivo: arquivo.name,
        motivo: "Não consegui reconhecer esse arquivo como uma NFS-e/DPS válida.",
      });
      continue;
    }
    if (!nota.chaveAcesso) {
      erros.push({
        arquivo: arquivo.name,
        motivo: "XML sem chave de acesso identificável — não importado.",
      });
      continue;
    }

    const empresasEnvolvidas = [nota.prestadorCnpj, nota.tomadorCnpj]
      .filter((cnpj): cnpj is string => !!cnpj)
      .map((cnpj) => porCnpj.get(cnpj))
      .filter((c): c is { id: string; cnpj: string } => !!c);

    if (empresasEnvolvidas.length === 0) {
      erros.push({
        arquivo: arquivo.name,
        motivo: "Nem o prestador nem o tomador têm CNPJ cadastrado no painel.",
      });
      continue;
    }

    let algumErro = false;
    for (const empresa of empresasEnvolvidas) {
      const chaveLote = `${empresa.id}:${nota.chaveAcesso}`;
      if (vistosNesseLote.has(chaveLote)) {
        ignorados += 1;
        continue;
      }
      vistosNesseLote.add(chaveLote);

      const resultado = await salvarNotaImportada(admin, empresa.id, empresa.cnpj, {
        ...nota,
        chaveAcesso: nota.chaveAcesso,
      });

      if (!resultado.ok) {
        if (resultado.duplicada) {
          ignorados += 1;
        } else {
          algumErro = true;
        }
        continue;
      }
      if (resultado.retida) {
        erros.push({ arquivo: arquivo.name, motivo: "Competência fechada — a nota foi para a Auditoria e só entra no faturamento se for aprovada." });
        continue;
      }
      importados += 1;
    }

    if (algumErro) {
      erros.push({ arquivo: arquivo.name, motivo: "Não foi possível salvar essa nota." });
    }
  }

  revalidatePath("/admin/fechamento");
  return { resultado: { importados, ignorados, erros } };
}

// --- Exportação em ZIP (por lotes) -----------------------------------------
//
// "Baixar tudo (ZIP)" gerava tudo (XML + PDF de cada nota + relatório por
// empresa) numa chamada HTTP só — com milhares de notas num mês, estourava
// o tempo limite da função serverless (504). Passa a rodar uma empresa por
// vez a partir do navegador (mesmo padrão da sincronização), guardando o
// ZIP de cada empresa no Blob até juntar tudo no ZIP final.

export type EmpresaExportacao = { id: string; nome: string };

export async function iniciarExportacaoFechamento(
  competencia: string,
): Promise<{ exportacaoId: string; empresas: EmpresaExportacao[] } | { error: string }> {
  await requireSomaStaff();
  if (!/^\d{4}-\d{2}$/.test(competencia)) return { error: "Competência inválida." };

  const admin = createAdminClient();

  // Só as empresas que de fato têm nota nessa competência — evita
  // desperdiçar uma chamada por empresa sem nada pra exportar. Paginado
  // (`buscarTudoPaginado`) porque `notas_distribuidas` já cruzou o limite
  // padrão de 1000 linhas por requisição do PostgREST — sem isso, um mês
  // com muita nota perde empresa da exportação silenciosamente (mesmo
  // problema já visto antes na Visão geral, ver `lib/supabase/paginacao.ts`).
  const notas = await buscarTudoPaginado<{ company_id: string }>((from, to) =>
    admin
      .from("notas_distribuidas")
      .select("company_id")
      .gte("competencia", `${competencia}-01`)
      .lt("competencia", primeiroDiaMesSeguinteLocal(competencia))
      .order("id").range(from, to),
  );

  const idsComNota = [...new Set(notas.map((n) => n.company_id))];
  if (idsComNota.length === 0) {
    return { error: "Nenhuma nota encontrada nessa competência." };
  }

  const { data: companies } = await admin
    .from("companies")
    .select("id, legal_name, trade_name, codigo_cliente")
    .in("id", idsComNota);

  const empresas: EmpresaExportacao[] = (companies ?? []).map((c) => ({
    id: c.id,
    nome: c.codigo_cliente ? `#${c.codigo_cliente} ${c.trade_name || c.legal_name}` : c.trade_name || c.legal_name,
  }));

  const { data: exportacao, error } = await admin
    .from("exportacoes_fechamento")
    .insert({ competencia, progresso_total: empresas.length })
    .select("id")
    .single();
  if (error || !exportacao) return { error: "Não foi possível iniciar a exportação." };

  return { exportacaoId: exportacao.id, empresas };
}

export async function processarEmpresaExportacao(
  exportacaoId: string,
  companyId: string,
  competencia: string,
): Promise<{ ok: true } | { error: string }> {
  await requireSomaStaff();
  const admin = createAdminClient();

  const { data: company } = await admin
    .from("companies")
    .select("id, cnpj, cpf, legal_name, trade_name")
    .eq("id", companyId)
    .single();
  if (!company) return { error: "Empresa não encontrada." };

  // Retry curto — visto em produção que uma pequena fração das empresas
  // falha numa passada só (provável instabilidade pontual na consulta ao
  // banco ou na geração do PDF), derrubando a empresa da exportação
  // silenciosamente. Poucas tentativas já resolve a maioria dos casos.
  const MAX_TENTATIVAS = 3;
  let ultimoErro: string = "Falha ao gerar o ZIP da empresa.";
  for (let tentativa = 1; tentativa <= MAX_TENTATIVAS; tentativa++) {
    try {
      const zipBytes = await gerarZipDaEmpresa(admin, company, competencia);
      if (zipBytes) {
        await put(`fechamento-export/${exportacaoId}/${companyId}.zip`, Buffer.from(zipBytes), {
          access: "private",
          addRandomSuffix: false,
        });
      }
      ultimoErro = "";
      break;
    } catch (e) {
      ultimoErro = e instanceof Error ? e.message : "Falha ao gerar o ZIP da empresa.";
      if (tentativa < MAX_TENTATIVAS) {
        await new Promise((resolve) => setTimeout(resolve, 1000 * tentativa));
      }
    }
  }
  if (ultimoErro) return { error: ultimoErro };

  const { data: atual } = await admin
    .from("exportacoes_fechamento")
    .select("progresso_atual")
    .eq("id", exportacaoId)
    .single();
  await admin
    .from("exportacoes_fechamento")
    .update({ progresso_atual: (atual?.progresso_atual ?? 0) + 1 })
    .eq("id", exportacaoId);

  return { ok: true };
}

export async function finalizarExportacaoFechamento(
  exportacaoId: string,
  competencia: string,
  empresaIds: string[],
): Promise<{ ok: true; empresasFaltando: string[] } | { error: string }> {
  await requireSomaStaff();
  const admin = createAdminClient();

  const zipFinal = new JSZip();
  const pathnamesParaApagar: string[] = [];
  const empresasFaltando: string[] = [];

  for (const companyId of empresaIds) {
    const pathname = `fechamento-export/${exportacaoId}/${companyId}.zip`;
    try {
      const blob = await get(pathname, { access: "private" });
      if (!blob || blob.statusCode !== 200) {
        empresasFaltando.push(companyId);
        continue;
      }
      const chunks: Uint8Array[] = [];
      const reader = blob.stream.getReader();
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        chunks.push(value);
      }
      const bytes = Buffer.concat(chunks);
      const subZip = await JSZip.loadAsync(bytes);
      for (const [caminho, arquivo] of Object.entries(subZip.files)) {
        if (arquivo.dir) continue;
        zipFinal.file(caminho, await arquivo.async("uint8array"));
      }
      pathnamesParaApagar.push(pathname);
    } catch {
      // Falha lendo/juntando o ZIP dessa empresa — reportada, não some em
      // silêncio (empresa sem nota nenhuma nunca chega a ter um ZIP
      // gerado pra começo de conversa, então não aparece aqui).
      empresasFaltando.push(companyId);
    }
  }

  const finalBytes = await zipFinal.generateAsync({ type: "uint8array" });
  const finalPathname = `fechamento-export/${exportacaoId}/fechamento-${competencia}.zip`;
  await put(finalPathname, Buffer.from(finalBytes), { access: "private", addRandomSuffix: false });

  await admin
    .from("exportacoes_fechamento")
    .update({ status: "pronto", blob_pathname: finalPathname })
    .eq("id", exportacaoId);

  await Promise.all(pathnamesParaApagar.map((p) => del(p).catch(() => {})));

  return { ok: true, empresasFaltando };
}

// Marcação por nota, não por serviço cadastrado — a mesma prestação
// pode ser equiparação hospitalar numa nota e não noutra, mesmo do
// mesmo serviço (ver calcularLucroPresumido em lib/calculo-impostos.ts
// pra como isso entra no cálculo de IRPJ/CSLL). Só existe em
// notas_distribuidas — ver comentário na migration.
export async function marcarEquiparacaoHospitalar(
  notaId: string,
  companyId: string,
  valor: boolean,
): Promise<{ error?: string }> {
  await requireSomaStaff();
  const admin = createAdminClient();

  // Trava de competências (Auditoria): equiparação muda o IRPJ/CSLL do mês.
  const { data: atual } = await admin
    .from("notas_distribuidas")
    .select("competencia, data_emissao")
    .eq("id", notaId)
    .eq("company_id", companyId)
    .maybeSingle();
  const competenciaNota = competenciaDaNota(atual?.competencia, atual?.data_emissao);
  if (!atual) return { error: "Nota não encontrada." };
  try {
    if (competenciaNota && (await competenciaEstaFechada(admin, companyId, competenciaNota))) {
      return { error: mensagemCompetenciaFechada(competenciaNota) };
    }
  } catch {
    return { error: "Não foi possível conferir as competências fechadas. Tente de novo em instantes." };
  }

  const { error } = await admin
    .from("notas_distribuidas")
    .update({ equiparacao_hospitalar: valor })
    .eq("id", notaId)
    .eq("company_id", companyId);

  if (error) return { error: "Não foi possível salvar a classificação." };

  // O Newton aprende: essa descrição, nessa empresa, passa a ter essa decisão.
  const { data: nota } = await admin.from("notas_distribuidas").select("descricao_servico").eq("id", notaId).maybeSingle();
  const chave = chaveDescricao((nota?.descricao_servico as string | null) ?? "");
  if (chave) {
    const user = await requireUser().catch(() => null);
    await admin.from("newton_equiparacao_decisoes").upsert(
      { company_id: companyId, chave, hospitalar: valor, exemplo: ((nota?.descricao_servico as string | null) ?? "").slice(0, 200), decidido_por: user?.id ?? null, decidido_em: new Date().toISOString() },
      { onConflict: "company_id,chave" },
    );
  }

  revalidatePath(`/admin/empresas/${companyId}/fechamento`);
  revalidatePath(`/admin/empresas/${companyId}/impostos`);
  return {};
}

// Cópia local — evita importar de fechamento-export.ts só por causa dessa
// função de uma linha (o restante do módulo é "server-only" por lidar com
// XML/PDF, não faz sentido puxar isso aqui só pela data).
function primeiroDiaMesSeguinteLocal(competencia: string): string {
  const ano = Number(competencia.slice(0, 4));
  const mes = Number(competencia.slice(5, 7));
  const proximoMes = mes === 12 ? 1 : mes + 1;
  const proximoAno = mes === 12 ? ano + 1 : ano;
  return `${proximoAno}-${String(proximoMes).padStart(2, "0")}-01`;
}

/**
 * Tira o alerta de "tomador no campo intermediário" de uma nota (o prestador
 * não vai corrigir, ou já foi tratado de outro jeito). Fica no histórico.
 */
export async function dispensarAlertaIntermediario(notaId: string): Promise<{ ok: true } | { error: string }> {
  await requireSomaStaff();
  const user = await requireUser();
  if (typeof notaId !== "string" || !/^[0-9a-f-]{36}$/i.test(notaId)) return { error: "Nota inválida." };
  const admin = createAdminClient();
  const { data, error } = await admin
    .from("notas_distribuidas")
    .update({ alerta_intermediario_dispensado_em: new Date().toISOString(), alerta_intermediario_dispensado_por: user.id })
    .eq("id", notaId)
    .eq("tomador_no_intermediario", true)
    .select("company_id, numero, chave_acesso")
    .maybeSingle();
  if (error) return { error: `Não foi possível tirar o alerta: ${error.message}` };
  if (!data) return { error: "Nota não encontrada." };
  await logAudit({
    companyId: data.company_id,
    action: "DISPENSAR_ALERTA_TOMADOR_INTERMEDIARIO",
    entity: "notas_distribuidas",
    entityId: notaId,
    newValue: { numero: data.numero, chave_acesso: data.chave_acesso },
  });
  revalidatePath("/admin/fechamento");
  return { ok: true };
}
