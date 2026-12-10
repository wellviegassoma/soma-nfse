import "server-only";
import { get } from "@vercel/blob";
import type { SupabaseClient } from "@supabase/supabase-js";
import { buscarTudoPaginado } from "@/lib/supabase/paginacao";
import { proximaCompetencia } from "@/lib/competencia";
import { somarMeses } from "@/lib/tarefas-comum";
import {
  CONFIRMADAS,
  LIMITE_PESSOAL,
  NOME_ANALISTA,
  acharDuplicado,
  acharRegra,
  chaveNome,
  codigoPagamento,
  competenciaDaData,
  decidirSituacao,
  montarCsvPagamentos,
  r2,
  rotuloMes,
  soDigitos,
  type Alerta,
  type Conta,
  type LinhaPagamento,
  type Regra,
  type Situacao,
} from "@/lib/carne-leao/comum";
import {
  MODELO_LEITURA,
  MODELO_REVISAO,
  conferirMes,
  lerDocumento,
  type ContextoCliente,
  type Documento,
  type LinhaConferencia,
} from "@/lib/carne-leao/leitura-core";

// Processamento do Carnê-Leão (docs/carne-leao.md). Recebe o client do
// Supabase de quem chama: o do usuário (telas) ou o admin (cron).

type Db = SupabaseClient;

// ------------------------------------------------------------------ base

export async function carregarContas(db: Db): Promise<Conta[]> {
  const { data, error } = await db.from("carne_leao_contas").select("id, chave, descricao, lista, codigo_ecac, oficial, ordem, dica, ativa").order("ordem");
  if (error) throw new Error(error.message);
  return (data ?? []) as Conta[];
}

export async function carregarRegras(db: Db, companyId: string): Promise<Regra[]> {
  const { data, error } = await db
    .from("carne_leao_regras")
    .select("id, company_id, contraparte_documento, nome_contem, valor, conta_id")
    .eq("ativa", true)
    .or(`company_id.is.null,company_id.eq.${companyId}`);
  if (error) throw new Error(error.message);
  return (data ?? []) as Regra[];
}

export async function garantirCompetencia(db: Db, companyId: string, competencia: string, origem: "SISTEMA" | "HISTORICO" = "SISTEMA"): Promise<string> {
  const { data: atual } = await db.from("carne_leao_competencias").select("id").eq("company_id", companyId).eq("competencia", competencia).maybeSingle();
  if (atual) return atual.id as string;
  const { data, error } = await db
    .from("carne_leao_competencias")
    .upsert({ company_id: companyId, competencia, origem }, { onConflict: "company_id,competencia", ignoreDuplicates: false })
    .select("id")
    .single();
  if (error) throw new Error(error.message);
  return data.id as string;
}

export async function tocarCompetencia(db: Db, competenciaId: string) {
  await db.from("carne_leao_competencias").update({ alterado_em: new Date().toISOString() }).eq("id", competenciaId);
}

export async function registrarEvento(db: Db, competenciaId: string, userId: string | null, tipo: string, descricao: string, dados?: unknown) {
  await db.from("carne_leao_eventos").insert({ competencia_id: competenciaId, user_id: userId, tipo, descricao, dados: dados ?? null });
}

function ultimoDia(competencia: string): string {
  const prox = proximaCompetencia(competencia);
  const d = new Date(`${prox}-01T12:00:00Z`);
  d.setUTCDate(0);
  return d.toISOString().slice(0, 10);
}

// ------------------------------------------------------------------ contexto

async function contextoCliente(db: Db, companyId: string, competencia: string, contas: Conta[]): Promise<ContextoCliente> {
  const { data: c } = await db.from("companies").select("legal_name, trade_name, cpf, cnpj_tecnico").eq("id", companyId).single();
  const porId = new Map(contas.map((x) => [x.id, x]));
  // Decisões da equipe neste cliente (últimas 40): viram exemplos no prompt.
  const { data: decisoes } = await db
    .from("carne_leao_lancamentos")
    .select("contraparte_nome, descricao, valor, conta_id, competencia:carne_leao_competencias!inner(company_id)")
    .eq("competencia.company_id", companyId)
    .eq("situacao", "CONFIRMADO_EQUIPE")
    .order("updated_at", { ascending: false })
    .limit(40);
  const vistos = new Set<string>();
  const exemplos: string[] = [];
  for (const d of (decisoes ?? []) as { contraparte_nome: string | null; descricao: string; valor: number; conta_id: string | null }[]) {
    const conta = d.conta_id ? porId.get(d.conta_id) : null;
    const k = `${chaveNome(d.contraparte_nome ?? d.descricao)}|${conta?.chave}`;
    if (!conta || vistos.has(k)) continue;
    vistos.add(k);
    exemplos.push(`${d.contraparte_nome ?? d.descricao} (R$ ${Number(d.valor).toFixed(2)}) → ${conta.chave}`);
    if (exemplos.length >= 15) break;
  }
  return {
    nome: (c?.trade_name || c?.legal_name || "Cliente") as string,
    cpf: (c?.cpf as string | null) ?? null,
    cpfFinal: c?.cpf ? String(c.cpf).slice(-4) : null,
    cnpjTecnico: (c?.cnpj_tecnico as string | null) ?? null,
    empresasDoCliente: [],
    competencia,
    exemplos,
  };
}

// ------------------------------------------------------------------ documento

async function baixar(pathname: string): Promise<{ buf: Buffer; contentType: string | null }> {
  const r = await get(pathname, { access: "private" });
  if (!r || r.statusCode !== 200) throw new Error("Arquivo não encontrado no Blob.");
  return { buf: Buffer.from(await new Response(r.stream).arrayBuffer()), contentType: r.blob.contentType ?? null };
}

type NotaDistribuida = {
  id: string;
  numero: string | null;
  data_emissao: string | null;
  prestador_cnpj: string | null;
  prestador_nome: string | null;
  tomador_cnpj: string | null;
  tomador_nome: string | null;
  descricao_servico: string | null;
  valor_servico: number | null;
  valor_issqn: number | null;
  valor_ret_irrf: number | null;
  valor_ret_cp: number | null;
};

function textoDaNota(n: NotaDistribuida): string {
  return [
    `NFS-e RECEBIDA pelo cliente (ele é o TOMADOR — é uma despesa dele), puxada da busca de notas da Receita.`,
    `Número: ${n.numero ?? "?"} · emitida em ${n.data_emissao?.slice(0, 10) ?? "?"}`,
    `Prestador (quem recebeu o pagamento): ${n.prestador_nome ?? "?"} · documento ${n.prestador_cnpj ?? "?"}`,
    `Tomador: ${n.tomador_nome ?? "?"} · documento ${n.tomador_cnpj ?? "?"}`,
    `Serviço: ${n.descricao_servico ?? "(sem descrição)"}`,
    `Valor do serviço: R$ ${Number(n.valor_servico ?? 0).toFixed(2)}`,
    n.valor_ret_irrf ? `IRRF retido: R$ ${Number(n.valor_ret_irrf).toFixed(2)}` : null,
    n.valor_ret_cp ? `INSS retido: R$ ${Number(n.valor_ret_cp).toFixed(2)}` : null,
    `Use a data de emissão como data do pagamento e diga isso na justificativa.`,
  ]
    .filter(Boolean)
    .join("\n");
}

async function documentoDoArquivo(db: Db, a: { blob_pathname: string | null; nota_distribuida_id: string | null; nome_arquivo: string; mime: string | null }): Promise<Documento> {
  if (a.nota_distribuida_id) {
    const { data, error } = await db.from("notas_distribuidas").select("id, numero, data_emissao, prestador_cnpj, prestador_nome, tomador_cnpj, tomador_nome, descricao_servico, valor_servico, valor_issqn, valor_ret_irrf, valor_ret_cp").eq("id", a.nota_distribuida_id).single();
    if (error) throw new Error(error.message);
    return { tipo: "texto", texto: textoDaNota(data as NotaDistribuida), nome: a.nome_arquivo };
  }
  if (!a.blob_pathname) throw new Error("Arquivo sem conteúdo.");
  const { buf, contentType } = await baixar(a.blob_pathname);
  const mime = (a.mime || contentType || "").toLowerCase();
  if (mime.includes("pdf") || /\.pdf$/i.test(a.nome_arquivo)) return { tipo: "pdf", dados: buf, nome: a.nome_arquivo };
  if (mime.startsWith("image/")) return { tipo: "imagem", dados: buf, mediaType: mime, nome: a.nome_arquivo };
  throw new Error("Formato não suportado (use PDF, JPG, PNG ou WEBP).");
}

// ------------------------------------------------------------------ leitura

type LancExistente = {
  id: string;
  data: string;
  valor: number;
  contraparte_documento: string | null;
  contraparte_nome: string | null;
  situacao: string;
  arquivo_id: string | null;
};

export type ResultadoLeitura = { lancamentos: number; confirmados: number; pendentes: number; custoUsd: number | null; observacao: string | null };

export async function lerArquivo(db: Db, arquivoId: string, opcoes: { revisao?: boolean; userId?: string | null } = {}): Promise<ResultadoLeitura> {
  const { data: arq, error } = await db
    .from("carne_leao_arquivos")
    .select("id, competencia_id, blob_pathname, nota_distribuida_id, nome_arquivo, mime, status, competencia:carne_leao_competencias!inner(company_id, competencia)")
    .eq("id", arquivoId)
    .single();
  if (error || !arq) throw new Error(error?.message ?? "Arquivo não encontrado.");
  const comp = (Array.isArray(arq.competencia) ? arq.competencia[0] : arq.competencia) as { company_id: string; competencia: string };
  const modelo = opcoes.revisao ? MODELO_REVISAO : MODELO_LEITURA;

  await db.from("carne_leao_arquivos").update({ status: "LENDO", erro: null }).eq("id", arquivoId);
  try {
    const contas = await carregarContas(db);
    const porChave = new Map(contas.map((c) => [c.chave, c]));
    const [doc, ctx, regras] = await Promise.all([
      documentoDoArquivo(db, arq),
      contextoCliente(db, comp.company_id, comp.competencia, contas),
      carregarRegras(db, comp.company_id),
    ]);
    const { leitura, custoUsd } = await lerDocumento(doc, contas, ctx, modelo);

    // Releitura: some com o que a IA tinha lançado deste arquivo (o que a
    // equipe confirmou/editou fica).
    await db.from("carne_leao_lancamentos").delete().eq("arquivo_id", arquivoId).in("situacao", ["PENDENTE", "CONFIRMADO_IA", "CONFIRMADO_REGRA", "DESCARTADO"]);
    const { data: existentesRaw } = await db
      .from("carne_leao_lancamentos")
      .select("id, data, valor, contraparte_documento, contraparte_nome, situacao, arquivo_id")
      .eq("competencia_id", arq.competencia_id);
    const existentes = (existentesRaw ?? []) as LancExistente[];
    const daEquipeNoArquivo = existentes.filter((e) => e.arquivo_id === arquivoId);

    let confirmados = 0;
    let pendentes = 0;
    const novos: Record<string, unknown>[] = [];
    const usosRegra = new Map<string, number>();
    const avisos: string[] = [];
    for (const l of leitura.lancamentos) {
      if (l.valor == null || !(l.valor > 0)) {
        avisos.push(`Sem valor: ${l.descricao}`);
        continue;
      }
      const valor = r2(l.valor);
      const dataOk = l.data && /^\d{4}-\d{2}-\d{2}$/.test(l.data) ? l.data : null;
      const data = dataOk ?? ultimoDia(comp.competencia);
      const alertas: Alerta[] = [];
      if (!dataOk) alertas.push({ codigo: "SEM_DATA", mensagem: "Documento sem data de pagamento legível: usei o último dia do mês." });
      if (dataOk && competenciaDaData(dataOk) !== comp.competencia)
        alertas.push({ codigo: "DATA_FORA_COMPETENCIA", mensagem: `Pago em ${rotuloMes(competenciaDaData(dataOk))}: no livro-caixa entra no mês do pagamento.` });
      if (leitura.ilegivel) alertas.push({ codigo: "ILEGIVEL", mensagem: "Documento difícil de ler: confira valor e data." });

      const contraparte_documento = soDigitos(l.contraparte_documento);
      // Se a equipe já lançou este pagamento a partir do mesmo arquivo, não repete.
      if (acharDuplicado({ data, valor, contraparte_documento, contraparte_nome: l.contraparte_nome }, daEquipeNoArquivo)) continue;
      const dup = acharDuplicado({ data, valor, contraparte_documento, contraparte_nome: l.contraparte_nome }, existentes);
      if (dup) alertas.push({ codigo: "DUPLICIDADE", mensagem: "Parece o mesmo pagamento de outro lançamento do mês (ex.: boleto e comprovante)." });

      let conta = porChave.get(l.conta_chave) ?? null;
      const regra = acharRegra(regras, comp.company_id, { contraparte_documento, contraparte_nome: l.contraparte_nome, descricao: l.descricao, valor });
      if (regra) {
        conta = contas.find((c) => c.id === regra.conta_id) ?? conta;
        usosRegra.set(regra.id, (usosRegra.get(regra.id) ?? 0) + 1);
      }
      if (!conta) {
        conta = porChave.get("duvida_p10") ?? null;
        alertas.push({ codigo: "CONTA_DUVIDA", mensagem: `A IA indicou uma conta que não existe no plano (${l.conta_chave}).` });
      } else if (conta.chave.startsWith("duvida") && !regra) {
        alertas.push({ codigo: "CONTA_DUVIDA", mensagem: "Nenhuma conta do plano serviu: escolha a conta." });
      }
      // Acima do limite, despesa pessoal (suspeita ou certeza de "fora do livro") passa pela equipe.
      if (valor > LIMITE_PESSOAL && !regra && (l.possivel_pessoal || conta?.lista === "FORA"))
        alertas.push({
          codigo: "PESSOAL_ACIMA_LIMITE",
          mensagem: conta?.lista === "FORA" ? `Tirado do livro como pessoal, acima de R$ ${LIMITE_PESSOAL}: confirme.` : `Pode ser despesa pessoal (acima de R$ ${LIMITE_PESSOAL}).`,
        });

      const situacao = decidirSituacao({ regra: !!regra, confianca: l.confianca, alertas });
      if (situacao === "PENDENTE") pendentes++;
      else confirmados++;
      const linha = {
        competencia_id: arq.competencia_id,
        arquivo_id: arquivoId,
        data,
        valor,
        multa: l.multa && l.multa > 0 ? r2(l.multa) : null,
        juros: l.juros && l.juros > 0 ? r2(l.juros) : null,
        descricao: l.descricao.slice(0, 300),
        contraparte_nome: l.contraparte_nome,
        contraparte_documento,
        em_nome_de: l.em_nome_de,
        conta_id: conta?.id ?? null,
        origem: regra ? "REGRA" : "IA",
        confianca: l.confianca,
        justificativa: regra ? `Regra da equipe. ${l.justificativa}` : l.justificativa,
        alertas,
        situacao,
        sugestao: situacao === "PENDENTE" && conta ? { conta_chave: conta.chave, motivo: l.justificativa } : null,
        regra_id: regra?.id ?? null,
        cbs_credito: l.cbs_destacado != null && l.cbs_destacado >= 0 ? r2(l.cbs_destacado) : null,
        ibs_credito: l.ibs_destacado != null && l.ibs_destacado >= 0 ? r2(l.ibs_destacado) : null,
      };
      novos.push(linha);
      existentes.push({ id: `novo-${novos.length}`, data, valor, contraparte_documento, contraparte_nome: l.contraparte_nome, situacao, arquivo_id: arquivoId });
    }
    if (novos.length) {
      const { error: e2 } = await db.from("carne_leao_lancamentos").insert(novos);
      if (e2) throw new Error(e2.message);
    }
    for (const [id, n] of usosRegra) {
      const { data: r } = await db.from("carne_leao_regras").select("usos").eq("id", id).single();
      await db.from("carne_leao_regras").update({ usos: Number(r?.usos ?? 0) + n }).eq("id", id);
    }
    // Nota recebida da busca: o crédito de CBS/IBS vem do XML (mais confiável que a IA).
    if (arq.nota_distribuida_id && novos.length) {
      await db.from("carne_leao_lancamentos").update({ cbs_credito: null, ibs_credito: null }).eq("arquivo_id", arquivoId).neq("situacao", "CONFIRMADO_EQUIPE");
      await preencherCreditosDeNotas(db, arq.competencia_id);
    }
    const observacao = [leitura.observacao, ...avisos].filter(Boolean).join(" · ") || null;
    await db
      .from("carne_leao_arquivos")
      .update({
        status: leitura.eh_documento_financeiro || novos.length ? "LIDO" : "IGNORADO",
        tipo_documento: leitura.tipo_documento,
        observacao_ia: observacao,
        ia_modelo: modelo,
        ia_custo_usd: custoUsd,
        ia_resposta: leitura,
        lido_em: new Date().toISOString(),
      })
      .eq("id", arquivoId);
    await tocarCompetencia(db, arq.competencia_id);
    await registrarEvento(db, arq.competencia_id, opcoes.userId ?? null, "LEITURA", `${arq.nome_arquivo}: ${novos.length} lançamento(s), ${pendentes} para a equipe`, { modelo, custoUsd });
    return { lancamentos: novos.length, confirmados, pendentes, custoUsd, observacao };
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    await db.from("carne_leao_arquivos").update({ status: "ERRO", erro: msg.slice(0, 500) }).eq("id", arquivoId);
    throw e;
  }
}

// ------------------------------------------------------------------ notas

/** Rendimento só para exibição: notas emitidas (dps + distribuídas de saída, sem repetir). */
export async function notasEmitidasDoMes(db: Db, competencia: string, companyIds: string[]): Promise<Map<string, { qtd: number; valor: number }>> {
  const mapa = new Map<string, { qtd: number; valor: number }>();
  if (!companyIds.length) return mapa;
  const inicio = `${competencia}-01`;
  const fim = `${proximaCompetencia(competencia)}-01`;
  const soma = (id: string, v: number) => {
    const a = mapa.get(id) ?? { qtd: 0, valor: 0 };
    mapa.set(id, { qtd: a.qtd + 1, valor: r2(a.valor + v) });
  };
  type DpsRow = { company_id: string; valor: number; status: string; nfse: { status: string; access_key: string | null } | { status: string; access_key: string | null }[] | null };
  const dps = await buscarTudoPaginado<DpsRow>((from, to) =>
    db.from("dps").select("company_id, valor, status, nfse(status, access_key)").in("company_id", companyIds).gte("data_competencia", inicio).lt("data_competencia", fim).order("id").range(from, to),
  );
  const chaves = new Set<string>();
  for (const n of dps) {
    if (n.status !== "ACCEPTED") continue;
    const arr = Array.isArray(n.nfse) ? n.nfse : n.nfse ? [n.nfse] : [];
    if (arr[0]?.access_key) chaves.add(arr[0].access_key);
    if (arr.some((x) => x.status === "CANCELADA")) continue;
    soma(n.company_id, Number(n.valor));
  }
  const dist = await buscarTudoPaginado<{ company_id: string; chave_acesso: string | null; valor_servico: number | null }>((from, to) =>
    db
      .from("notas_distribuidas")
      .select("company_id, chave_acesso, valor_servico")
      .in("company_id", companyIds)
      .eq("direcao", "saida")
      .eq("cancelada", false)
      .gte("competencia", inicio)
      .lt("competencia", fim)
      .order("id")
      .range(from, to),
  );
  for (const n of dist) {
    if (n.chave_acesso && chaves.has(n.chave_acesso)) continue;
    soma(n.company_id, Number(n.valor_servico ?? 0));
  }
  return mapa;
}

/** Notas que o cliente RECEBEU (tomador) entram como documentos do mês, e são lidas. */
export async function puxarNotasRecebidas(db: Db, companyId: string, competencia: string, userId: string | null): Promise<{ novas: number; ids: string[] }> {
  const inicio = `${competencia}-01`;
  const fim = `${proximaCompetencia(competencia)}-01`;
  const { data: notas, error } = await db
    .from("notas_distribuidas")
    .select("id, numero, prestador_nome, valor_servico")
    .eq("company_id", companyId)
    .eq("direcao", "entrada")
    .eq("cancelada", false)
    .gte("competencia", inicio)
    .lt("competencia", fim);
  if (error) throw new Error(error.message);
  const competenciaId = await garantirCompetencia(db, companyId, competencia);
  await db.from("carne_leao_competencias").update({ notas_puxadas_em: new Date().toISOString() }).eq("id", competenciaId);
  if (!notas?.length) return { novas: 0, ids: [] };
  const { data: ja } = await db.from("carne_leao_arquivos").select("nota_distribuida_id").eq("competencia_id", competenciaId).not("nota_distribuida_id", "is", null);
  const jaSet = new Set((ja ?? []).map((x) => x.nota_distribuida_id as string));
  const novas = notas.filter((n) => !jaSet.has(n.id as string));
  if (!novas.length) return { novas: 0, ids: [] };
  const { data: criados, error: e2 } = await db
    .from("carne_leao_arquivos")
    .insert(
      novas.map((n) => ({
        competencia_id: competenciaId,
        origem: "BUSCA_NOTAS",
        nota_distribuida_id: n.id,
        nome_arquivo: `NFS-e ${n.numero ?? ""} · ${n.prestador_nome ?? "prestador"}`.slice(0, 200),
        mime: "text/plain",
        uploaded_by: userId,
      })),
    )
    .select("id");
  if (e2) throw new Error(e2.message);
  await registrarEvento(db, competenciaId, userId, "NOTAS", `${novas.length} nota(s) recebida(s) puxada(s) da busca de notas`);
  return { novas: novas.length, ids: (criados ?? []).map((c) => c.id as string) };
}

// ------------------------------------------------------------------ conferência do mês

type LancMes = {
  id: string;
  data: string;
  valor: number;
  descricao: string;
  contraparte_nome: string | null;
  contraparte_documento: string | null;
  conta_id: string | null;
  situacao: Situacao;
  alertas: Alerta[];
  justificativa: string | null;
  sugestao: unknown;
};

export async function conferirCompetencia(db: Db, competenciaId: string, opcoes: { revisao?: boolean; userId?: string | null } = {}) {
  const { data: comp, error } = await db
    .from("carne_leao_competencias")
    .select("id, company_id, competencia, company:companies!inner(legal_name, trade_name)")
    .eq("id", competenciaId)
    .single();
  if (error || !comp) throw new Error(error?.message ?? "Mês não encontrado.");
  const empresa = (Array.isArray(comp.company) ? comp.company[0] : comp.company) as { legal_name: string; trade_name: string | null };
  await preencherCreditosDeNotas(db, competenciaId);
  const contas = await carregarContas(db);
  const porId = new Map(contas.map((c) => [c.id, c]));
  const porChave = new Map(contas.map((c) => [c.chave, c]));

  const { data: lancRaw } = await db
    .from("carne_leao_lancamentos")
    .select("id, data, valor, descricao, contraparte_nome, contraparte_documento, conta_id, situacao, alertas, justificativa, sugestao")
    .eq("competencia_id", competenciaId)
    .neq("situacao", "DESCARTADO")
    .order("data");
  const lancamentos = (lancRaw ?? []) as LancMes[];

  // Histórico: 6 meses anteriores, agrupado por contraparte.
  const meses = Array.from({ length: 6 }, (_, i) => somarMeses(comp.competencia, -(i + 1)));
  const { data: hist } = await db
    .from("carne_leao_lancamentos")
    .select("valor, contraparte_nome, contraparte_documento, descricao, conta_id, situacao, codigo_ecac_historico, competencia:carne_leao_competencias!inner(company_id, competencia)")
    .eq("competencia.company_id", comp.company_id)
    .in("competencia.competencia", meses)
    .in("situacao", CONFIRMADAS);
  const grupos = new Map<string, { nome: string; conta: string; meses: Set<string>; total: number; n: number }>();
  for (const h of (hist ?? []) as { valor: number; contraparte_nome: string | null; contraparte_documento: string | null; descricao: string; conta_id: string | null; codigo_ecac_historico: string | null; competencia: { competencia: string } | { competencia: string }[] }[]) {
    const c = Array.isArray(h.competencia) ? h.competencia[0] : h.competencia;
    const nome = h.contraparte_nome || h.descricao;
    const k = h.contraparte_documento || chaveNome(nome).slice(0, 30);
    const g = grupos.get(k) ?? { nome, conta: (h.conta_id && porId.get(h.conta_id)?.chave) || h.codigo_ecac_historico || "?", meses: new Set(), total: 0, n: 0 };
    g.meses.add(c.competencia);
    g.total += Number(h.valor);
    g.n++;
    grupos.set(k, g);
  }
  const mesesComDado = new Set([...grupos.values()].flatMap((g) => [...g.meses]));
  const historico = [...grupos.values()]
    .sort((a, b) => b.meses.size - a.meses.size || b.total - a.total)
    .slice(0, 40)
    .map((g) => `${g.nome} [${g.conta}]: em ${g.meses.size} de ${mesesComDado.size} meses (${[...g.meses].sort().map((m) => rotuloMes(m)).join(", ")}), média R$ ${(g.total / g.n).toFixed(2)}`)
    .join("\n");

  const [notas, { data: arqErro }] = await Promise.all([
    notasEmitidasDoMes(db, comp.competencia, [comp.company_id]),
    db.from("carne_leao_arquivos").select("nome_arquivo, erro").eq("competencia_id", competenciaId).eq("status", "ERRO"),
  ]);

  const linhas: LinhaConferencia[] = lancamentos.map((l) => ({
    id: l.id,
    data: l.data,
    valor: Number(l.valor),
    contraparte: l.contraparte_nome ?? "",
    descricao: l.descricao,
    conta: (l.conta_id && porId.get(l.conta_id)?.chave) || "?",
    situacao: l.situacao,
    alertas: (l.alertas ?? []).map((a) => a.codigo),
    justificativa: l.justificativa,
  }));
  const modelo = opcoes.revisao ? MODELO_REVISAO : MODELO_LEITURA;
  const { conferencia, custoUsd } = await conferirMes(
    {
      cliente: empresa.trade_name || empresa.legal_name,
      competencia: comp.competencia,
      lancamentos: linhas,
      historico,
      notasEmitidas: notas.get(comp.company_id) ?? { qtd: 0, valor: 0 },
      arquivosComProblema: (arqErro ?? []).map((a) => `${a.nome_arquivo}: ${a.erro ?? "erro"}`),
    },
    contas,
    modelo,
  );

  // Aplica com trava: nunca mexe no que a equipe, uma regra ou o histórico decidiram.
  const mexiveis = new Set<Situacao>(["PENDENTE", "CONFIRMADO_IA"]);
  const porLanc = new Map(lancamentos.map((l) => [l.id, l]));
  let aplicados = 0;
  for (const a of conferencia.ajustes) {
    const l = porLanc.get(a.lancamento_id);
    if (!l || !mexiveis.has(l.situacao)) continue;
    const alertas = (l.alertas ?? []) as Alerta[];
    const temPessoal = alertas.some((x) => x.codigo === "PESSOAL_ACIMA_LIMITE");
    const conta = a.conta_chave ? porChave.get(a.conta_chave) : null;
    let campos: Record<string, unknown> | null = null;
    if (a.acao === "DESCARTAR_DUPLICADO") {
      campos = { situacao: "DESCARTADO", justificativa: `${NOME_ANALISTA}: duplicado — ${a.motivo}` };
    } else if (a.acao === "MANDAR_PARA_EQUIPE") {
      campos = {
        situacao: "PENDENTE",
        alertas: [...alertas.filter((x) => x.codigo !== "ASLAN"), { codigo: "ASLAN", mensagem: a.motivo }],
        sugestao: { conta_chave: conta?.chave ?? (l.conta_id && porId.get(l.conta_id)?.chave) ?? null, motivo: a.motivo },
      };
    } else if (a.acao === "CONFIRMAR" || a.acao === "TROCAR_CONTA") {
      if (a.acao === "TROCAR_CONTA" && !conta) continue;
      const contaFinal = conta ?? (l.conta_id ? porId.get(l.conta_id) : null);
      if (!contaFinal || contaFinal.chave.startsWith("duvida")) continue;
      const bloqueia = temPessoal || alertas.some((x) => x.codigo === "DUPLICIDADE") || (contaFinal.lista === "FORA" && Number(l.valor) > LIMITE_PESSOAL);
      campos = {
        conta_id: contaFinal.id,
        justificativa: `${NOME_ANALISTA}: ${a.motivo}`,
        ...(l.situacao === "PENDENTE" && !bloqueia
          ? { situacao: "CONFIRMADO_IA", sugestao: null, alertas: alertas.filter((x) => ["DATA_FORA_COMPETENCIA"].includes(x.codigo)) }
          : l.situacao === "PENDENTE"
            ? { sugestao: { conta_chave: contaFinal.chave, motivo: a.motivo } }
            : {}),
      };
      // Data de outro mês continua pendente: só a equipe move.
      if ((campos as { situacao?: string }).situacao === "CONFIRMADO_IA" && alertas.some((x) => x.codigo === "DATA_FORA_COMPETENCIA")) {
        campos = { ...campos, situacao: "PENDENTE", sugestao: { conta_chave: contaFinal.chave, motivo: a.motivo } };
      }
    }
    if (!campos) continue;
    const { error: e } = await db.from("carne_leao_lancamentos").update(campos).eq("id", l.id);
    if (!e) aplicados++;
  }

  const resumo = { resumo: conferencia.resumo, faltando: conferencia.faltando, ajustes: aplicados };
  await db
    .from("carne_leao_competencias")
    .update({ aslan_conferido_em: new Date().toISOString(), aslan_modelo: modelo, aslan_custo_usd: custoUsd, aslan_resumo: resumo })
    .eq("id", competenciaId);
  await registrarEvento(db, competenciaId, opcoes.userId ?? null, "ASLAN", `Conferência${opcoes.revisao ? " (Opus)" : ""}: ${aplicados} ajuste(s), ${conferencia.faltando.length} recorrente(s) faltando`, { custoUsd, modelo });
  return { ...resumo, custoUsd };
}


// ------------------------------------------------------------------ CSV

export type ExportacaoMes = {
  competenciaId: string;
  companyId: string;
  competencia: string;
  linhas: LinhaPagamento[];
  total: number;
  problemas: string[];
};

/** Linhas do CSV de um mês. `problemas` não vazio = não pode exportar. */
export async function linhasExportacao(db: Db, competenciaId: string): Promise<ExportacaoMes> {
  const { data: comp, error } = await db.from("carne_leao_competencias").select("id, company_id, competencia").eq("id", competenciaId).single();
  if (error || !comp) throw new Error(error?.message ?? "Mês não encontrado.");
  const [contas, { data: lancs }, { data: depara }] = await Promise.all([
    carregarContas(db),
    db.from("carne_leao_lancamentos").select("data, valor, multa, juros, descricao, contraparte_nome, conta_id, situacao").eq("competencia_id", competenciaId),
    db.from("carne_leao_depara").select("conta_id, codigo_ecac").eq("company_id", comp.company_id),
  ]);
  const porId = new Map(contas.map((c) => [c.id, c]));
  const dp = new Map((depara ?? []).map((d) => [d.conta_id as string, d.codigo_ecac as string | null]));
  const problemas: string[] = [];
  const linhas: LinhaPagamento[] = [];
  const pend = (lancs ?? []).filter((l) => l.situacao === "PENDENTE").length;
  if (pend) problemas.push(`${pend} lançamento(s) ainda precisam da equipe.`);
  const faltaCriar = new Set<string>();
  for (const l of lancs ?? []) {
    if (!CONFIRMADAS.includes(l.situacao as Situacao) || l.situacao === "HISTORICO") continue;
    const conta = l.conta_id ? porId.get(l.conta_id as string) : null;
    if (!conta) {
      problemas.push(`Lançamento sem conta: ${l.descricao}`);
      continue;
    }
    if (conta.lista === "FORA") continue;
    const temDepara = dp.has(conta.id);
    const codigo = codigoPagamento(conta, temDepara ? dp.get(conta.id) : undefined);
    if (!codigo || (temDepara && dp.get(conta.id) == null)) {
      faltaCriar.add(conta.descricao);
      continue;
    }
    linhas.push({
      data: l.data as string,
      codigo,
      valor: Number(l.valor),
      historico: [l.descricao, l.contraparte_nome].filter(Boolean).join(" - "),
      multa: l.multa ? Number(l.multa) : null,
      juros: l.juros ? Number(l.juros) : null,
    });
  }
  for (const c of faltaCriar) problemas.push(`A conta "${c}" não existe no eCAC deste cliente: crie e informe o código no de-para.`);
  return {
    competenciaId,
    companyId: comp.company_id as string,
    competencia: comp.competencia as string,
    linhas,
    total: r2(linhas.reduce((s, l) => s + l.valor + (l.multa ?? 0) + (l.juros ?? 0), 0)),
    problemas,
  };
}

export function csvDe(exp: ExportacaoMes[]): string {
  return montarCsvPagamentos(exp.flatMap((e) => e.linhas));
}

// ------------------------------------------------------------------ histórico

export async function importarHistorico(
  db: Db,
  companyId: string,
  linhas: LinhaPagamento[],
  opcoes: { userId: string | null; arquivo: string },
): Promise<{ meses: string[]; inseridos: number; repetidos: number; semConta: number }> {
  const contas = await carregarContas(db);
  const { data: depara } = await db.from("carne_leao_depara").select("conta_id, codigo_ecac").eq("company_id", companyId);
  // Código do eCAC → conta SOMA: primeiro o de-para do cliente, depois o padrão.
  const porCodigo = new Map<string, Conta>();
  for (const c of contas) if (c.codigo_ecac && c.lista !== "FORA") porCodigo.set(`${c.lista}.${c.codigo_ecac}`, c);
  for (const d of depara ?? []) {
    const c = contas.find((x) => x.id === d.conta_id);
    if (c && d.codigo_ecac) porCodigo.set(`${c.lista}.${d.codigo_ecac}`, c);
  }
  const porMes = new Map<string, LinhaPagamento[]>();
  for (const l of linhas) {
    const m = competenciaDaData(l.data);
    porMes.set(m, [...(porMes.get(m) ?? []), l]);
  }
  let inseridos = 0;
  let repetidos = 0;
  let semConta = 0;
  for (const [mes, doMes] of porMes) {
    const competenciaId = await garantirCompetencia(db, companyId, mes, "HISTORICO");
    const { data: ja } = await db.from("carne_leao_lancamentos").select("data, valor, codigo_ecac_historico, conta_id").eq("competencia_id", competenciaId).eq("situacao", "HISTORICO");
    const chave = (d: string, v: number, c: string) => `${d}|${v.toFixed(2)}|${c}`;
    const existentes = new Set(
      (ja ?? []).map((x) => {
        const conta = x.conta_id ? contas.find((c) => c.id === x.conta_id) : null;
        const codigo = (x.codigo_ecac_historico as string | null) ?? (conta ? `${conta.lista}.${conta.codigo_ecac}` : "");
        return chave(x.data as string, Number(x.valor), codigo);
      }),
    );
    const novos = [];
    for (const l of doMes) {
      if (existentes.has(chave(l.data, l.valor, l.codigo))) {
        repetidos++;
        continue;
      }
      existentes.add(chave(l.data, l.valor, l.codigo));
      const conta = porCodigo.get(l.codigo) ?? null;
      if (!conta) semConta++;
      novos.push({
        competencia_id: competenciaId,
        data: l.data,
        valor: l.valor,
        multa: l.multa,
        juros: l.juros,
        descricao: (l.historico || "Lançamento do eCAC").slice(0, 300),
        conta_id: conta?.id ?? null,
        codigo_ecac_historico: l.codigo,
        origem: "HISTORICO",
        situacao: "HISTORICO",
        confirmado_por: opcoes.userId,
        confirmado_em: new Date().toISOString(),
      });
    }
    if (novos.length) {
      const { error } = await db.from("carne_leao_lancamentos").insert(novos);
      if (error) throw new Error(error.message);
      inseridos += novos.length;
    }
    // O que veio do eCAC já está lá: o mês conta como lançado.
    await db
      .from("carne_leao_competencias")
      .update({ lancado_em: new Date().toISOString(), lancado_por: opcoes.userId })
      .eq("id", competenciaId)
      .is("lancado_em", null);
    await registrarEvento(db, competenciaId, opcoes.userId, "HISTORICO", `${novos.length} lançamento(s) do histórico (${opcoes.arquivo})`);
  }
  return { meses: [...porMes.keys()].sort(), inseridos, repetidos, semConta };
}

// ------------------------------------------------------------------ CBS/IBS do XML

/** CBS e IBS destacados no XML de uma NFS-e nacional (grupo IBSCBS); null se não houver. */
export function creditoDoXml(xml: string | null): { cbs: number; ibs: number } | null {
  if (!xml || !/<IBSCBS>/.test(xml)) return null;
  const num = (tag: string) => {
    const m = xml.match(new RegExp(`<${tag}>([\\d.]+)</${tag}>`));
    return m ? Number(m[1]) : null;
  };
  const cbs = num("vCBS");
  const ibsTot = num("vIBSTot") ?? (num("vIBSUF") ?? 0) + (num("vIBSMun") ?? 0);
  if (cbs == null) return null;
  return { cbs: r2(cbs), ibs: r2(ibsTot ?? 0) };
}

/** Preenche cbs_credito/ibs_credito dos lançamentos vindos de notas recebidas (rateado pelo valor). */
export async function preencherCreditosDeNotas(db: Db, competenciaId: string): Promise<number> {
  const { data: arqs } = await db.from("carne_leao_arquivos").select("id, nota_distribuida_id").eq("competencia_id", competenciaId).not("nota_distribuida_id", "is", null);
  let n = 0;
  for (const a of arqs ?? []) {
    const { data: ls } = await db.from("carne_leao_lancamentos").select("id, valor, cbs_credito").eq("arquivo_id", a.id).neq("situacao", "DESCARTADO");
    if (!ls?.length || ls.every((l) => l.cbs_credito != null)) continue;
    const { data: nota } = await db.from("notas_distribuidas").select("xml").eq("id", a.nota_distribuida_id).single();
    const c = creditoDoXml((nota?.xml as string | null) ?? null) ?? { cbs: 0, ibs: 0 };
    const total = ls.reduce((s, l) => s + Number(l.valor), 0) || 1;
    for (const l of ls) {
      const p = Number(l.valor) / total;
      await db.from("carne_leao_lancamentos").update({ cbs_credito: r2(c.cbs * p), ibs_credito: r2(c.ibs * p) }).eq("id", l.id);
      n++;
    }
  }
  return n;
}
