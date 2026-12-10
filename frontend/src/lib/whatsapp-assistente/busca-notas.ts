import "server-only";
import { createAdminClient } from "@/lib/supabase/admin";
import { syncAllCompanies, syncOneCompany, type ResultadoSincronizacao } from "@/lib/sync-notas";
import { enviarTexto } from "./meta";

// Busca de notas pedida pelo Assistente no WhatsApp (docs/assistente-whatsapp.md).
// A mesma busca dos botões "Buscar agora" / "Buscar todas agora" do Fechamento
// (syncOneCompany / syncAllCompanies, incremental, competência escolhida).
//
// Roda em segundo plano, em lotes que se encadeiam (o mesmo padrão do cron
// sync-notas): cada chamada responde 202 na hora, processa um lote no after()
// e chama a próxima. O estado vai no corpo da chamada — não precisa de tabela.
// A cada lote manda o andamento no WhatsApp de quem pediu, e no fim o resumo.
//
// Rota: app/api/cron/assistente-busca-notas (protegida por CRON_SECRET; a
// pasta /api/cron/ já é liberada no middleware).

const TAMANHO_LOTE = 20;
const TIMEOUT_EMPRESA_UNICA_MS = 240_000;
const MAX_ERROS_LISTADOS = 15;

type Acumulado = {
  processadas: number;
  sucessos: number;
  erros: number;
  pulados: number;
  notas: number;
  novas: number;
  retidas: number;
  divergentes: number;
  errosDetalhe: { nome: string; erro: string }[];
};

export type TrabalhoBusca = {
  competencia: string; // "YYYY-MM"
  telefone: string;
  conversaId: string;
  companyId?: string | null;
  offset: number;
  iniciadoEm: string;
  acumulado: Acumulado;
};

export function acumuladoVazio(): Acumulado {
  return { processadas: 0, sucessos: 0, erros: 0, pulados: 0, notas: 0, novas: 0, retidas: 0, divergentes: 0, errosDetalhe: [] };
}

/** Dispara (ou continua) a busca. Espera só o 202, não o processamento. */
export async function dispararBusca(base: string, t: TrabalhoBusca): Promise<boolean> {
  try {
    const r = await fetch(`${base}/api/cron/assistente-busca-notas`, {
      method: "POST",
      headers: { authorization: `Bearer ${process.env.CRON_SECRET ?? ""}`, "content-type": "application/json" },
      body: JSON.stringify(t),
      signal: AbortSignal.timeout(20_000),
    });
    return r.status === 202;
  } catch {
    return false;
  }
}

export const rotuloCompetencia = (c: string) => `${c.slice(5, 7)}/${c.slice(0, 4)}`;
const rotulo = (c: string) => `${c.slice(5, 7)}/${c.slice(0, 4)}`;
export const num = (n: number) => n.toLocaleString("pt-BR");

function somar(a: Acumulado, resultados: ResultadoSincronizacao[], nomes: Map<string, string>) {
  for (const r of resultados) {
    a.processadas += 1;
    if (r.status === "sucesso") {
      a.sucessos += 1;
      a.notas += r.notas ?? 0;
      a.novas += r.notasNovas ?? 0;
      a.retidas += r.notasRetidas ?? 0;
      a.divergentes += r.notasDivergentes?.length ?? 0;
    } else if (r.status === "pulado") {
      a.pulados += 1;
    } else {
      a.erros += 1;
      if (a.errosDetalhe.length < MAX_ERROS_LISTADOS) {
        a.errosDetalhe.push({ nome: nomes.get(r.companyId) ?? r.companyId, erro: (r.erro ?? "erro").slice(0, 140) });
      }
    }
  }
}

async function nomesDe(admin: ReturnType<typeof createAdminClient>, ids: string[]) {
  if (!ids.length) return new Map<string, string>();
  const { data } = await admin.from("companies").select("id, codigo_cliente, trade_name, legal_name").in("id", ids);
  return new Map(
    (data ?? []).map((c) => [
      c.id as string,
      `${c.codigo_cliente ? `#${c.codigo_cliente} ` : ""}${(c.trade_name as string | null) || (c.legal_name as string)}`,
    ]),
  );
}

function resumoFinal(t: TrabalhoBusca, total: number, site: string) {
  const a = t.acumulado;
  const minutos = Math.max(1, Math.round((Date.now() - Date.parse(t.iniciadoEm)) / 60_000));
  const linhas = [
    `✅ *Busca de notas ${rotulo(t.competencia)} concluída* (${minutos} min)`,
    `• Empresas: ${num(total)} (${num(a.sucessos)} ok${a.pulados ? `, ${num(a.pulados)} sem CNPJ/CPF ou certificado` : ""}${a.erros ? `, ${num(a.erros)} com erro` : ""})`,
    `• Notas lidas: ${num(a.notas)} — *${num(a.novas)} novas*`,
  ];
  if (a.retidas) linhas.push(`• ${num(a.retidas)} retida(s) na Auditoria (competência fechada)`);
  if (a.divergentes) linhas.push(`• ${num(a.divergentes)} com competência diferente da emissão (ver Fechamento)`);
  if (a.errosDetalhe.length) {
    linhas.push("", "*Erros:*", ...a.errosDetalhe.map((e) => `• ${e.nome}: ${e.erro}`));
    if (a.erros > a.errosDetalhe.length) linhas.push(`… e mais ${a.erros - a.errosDetalhe.length}.`);
  }
  linhas.push("", `Fechamento: ${site}/admin/fechamento?competencia=${t.competencia}`);
  return linhas.join("\n");
}

async function gravarNaConversa(admin: ReturnType<typeof createAdminClient>, conversaId: string, texto: string) {
  await admin
    .from("chat_ia_mensagens")
    .insert({ conversa_id: conversaId, role: "assistant", content: texto, tool_calls: { canal: "whatsapp", buscaNotas: true } })
    .then(
      () => undefined,
      () => undefined,
    );
}

export async function processarBusca(t: TrabalhoBusca, base: string) {
  const admin = createAdminClient();
  const site = process.env.WHATSAPP_ASSISTENTE_SITE_URL || "https://nfse.somaintegrada.com.br";

  // Uma empresa só: uma chamada, janela maior (igual ao botão da empresa).
  if (t.companyId) {
    const { data: company } = await admin
      .from("companies")
      .select("id, cnpj, cpf, nfse_ambiente, ultimo_nsu_distribuicao, certificates(encrypted_file, encrypted_password, expires_at)")
      .eq("id", t.companyId)
      .single();
    if (!company) {
      await enviarTexto(t.telefone, "Não achei a empresa para a busca de notas.");
      return;
    }
    const r = await syncOneCompany(admin, company, t.competencia, undefined, false, TIMEOUT_EMPRESA_UNICA_MS);
    somar(t.acumulado, [r], await nomesDe(admin, [t.companyId]));
    const texto = resumoFinal(t, 1, site);
    await enviarTexto(t.telefone, texto);
    await gravarNaConversa(admin, t.conversaId, texto);
    return;
  }

  const lote = await syncAllCompanies(admin, t.competencia, undefined, { offset: t.offset, limite: TAMANHO_LOTE });
  const comErro = lote.resultados.filter((r) => r.status === "erro").map((r) => r.companyId);
  somar(t.acumulado, lote.resultados, await nomesDe(admin, comErro));

  if (lote.temMais && lote.proximoOffset != null) {
    const a = t.acumulado;
    await enviarTexto(
      t.telefone,
      `🔎 Busca ${rotulo(t.competencia)}: ${num(a.processadas)} de ${num(lote.totalEmpresas)} empresas · ${num(a.notas)} notas (${num(a.novas)} novas)${a.erros ? ` · ${num(a.erros)} com erro` : ""}`,
    ).catch(() => undefined);
    const seguiu = await dispararBusca(base, { ...t, offset: lote.proximoOffset });
    if (!seguiu) {
      await enviarTexto(
        t.telefone,
        `⚠️ A busca parou em ${num(t.acumulado.processadas)} de ${num(lote.totalEmpresas)} empresas (não consegui seguir para o próximo lote). Peça de novo para continuar.`,
      ).catch(() => undefined);
    }
    return;
  }

  const texto = resumoFinal(t, lote.totalEmpresas, site);
  await enviarTexto(t.telefone, texto);
  await gravarNaConversa(admin, t.conversaId, texto);
}

