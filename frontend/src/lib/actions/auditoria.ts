"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requireSomaStaff, requireSuperAdmin, requireUser } from "@/lib/auth";
import { logAudit } from "@/lib/audit";
import { createAdminClient } from "@/lib/supabase/admin";
import { uuidLike } from "@/lib/zod-helpers";
import { situacaoNoSistema } from "@/lib/auditoria";
import { documentoEmpresa } from "@/lib/formatters";
import { corrigirDirecaoRetida } from "@/lib/notas-distribuidas";

// Auditoria — trava de competências e aprovação das notas retidas
// (ver lib/competencias-fechadas.ts e a migration fase_cu).

type Resultado = { ok: true; mensagem?: string } | { error: string };

const competenciaSchema = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, "Competência inválida (use AAAA-MM).");

const definirSchema = z.object({
  companyId: uuidLike.nullable(),
  fechadoAte: competenciaSchema.nullable(),
  observacao: z.string().trim().max(500).optional(),
});

/**
 * Define a data de fechamento. companyId nulo = global; com companyId =
 * exceção da empresa. fechadoAte nulo = remove (global: desliga a trava;
 * empresa: volta a seguir a global). Só Super Admin.
 */
export async function definirFechamentoAction(input: {
  companyId: string | null;
  fechadoAte: string | null;
  observacao?: string;
}): Promise<Resultado> {
  await requireSuperAdmin();
  const user = await requireUser();
  const parsed = definirSchema.safeParse(input);
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Dados inválidos." };
  const { companyId, fechadoAte, observacao } = parsed.data;

  const admin = createAdminClient();
  let busca = admin.from("competencias_fechadas").select("id, fechado_ate, observacao");
  busca = companyId ? busca.eq("company_id", companyId) : busca.is("company_id", null);
  const { data: atual, error: erroBusca } = await busca.maybeSingle();
  if (erroBusca) return { error: `Não foi possível ler a trava: ${erroBusca.message}` };

  if (!fechadoAte) {
    if (atual) {
      const { error } = await admin.from("competencias_fechadas").delete().eq("id", atual.id);
      if (error) return { error: `Não foi possível remover: ${error.message}` };
    }
  } else {
    const valores = {
      fechado_ate: fechadoAte,
      observacao: observacao || null,
      atualizado_em: new Date().toISOString(),
      atualizado_por: user.id,
    };
    const { error } = atual
      ? await admin.from("competencias_fechadas").update(valores).eq("id", atual.id)
      : await admin.from("competencias_fechadas").insert({ ...valores, company_id: companyId });
    if (error) return { error: `Não foi possível salvar: ${error.message}` };
  }

  await logAudit({
    companyId,
    action: "DEFINIR_FECHAMENTO",
    entity: "competencias_fechadas",
    entityId: atual?.id ?? null,
    oldValue: atual ? { fechado_ate: atual.fechado_ate, observacao: atual.observacao } : null,
    newValue: fechadoAte ? { fechado_ate: fechadoAte, observacao: observacao || null } : null,
  });
  revalidatePath("/admin/auditoria");
  return { ok: true };
}

const decisaoSchema = z.object({
  ids: z.array(uuidLike).min(1, "Selecione ao menos uma nota.").max(300),
  observacao: z.string().trim().max(1000).optional(),
});

type Pendente = {
  id: string;
  company_id: string;
  tipo: "nota" | "cancelamento";
  chave_acesso: string;
  competencia: string;
  valor_servico: unknown;
  motivo_cancelamento: string | null;
  dados: Record<string, unknown> | null;
};

async function carregarPendentes(ids: string[]): Promise<Pendente[]> {
  const { data, error } = await createAdminClient()
    .from("auditoria_notas_pendentes")
    .select("id, company_id, tipo, chave_acesso, competencia, valor_servico, motivo_cancelamento, dados")
    .in("id", ids)
    .eq("status", "pendente");
  if (error) throw new Error(error.message);
  return (data ?? []) as Pendente[];
}

/** Aprova: grava a nota (ou o cancelamento) e registra quem aprovou. */
export async function aprovarPendenciasAction(input: { ids: string[]; observacao?: string }): Promise<Resultado> {
  await requireSomaStaff();
  const user = await requireUser();
  const parsed = decisaoSchema.safeParse(input);
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Dados inválidos." };
  const { ids, observacao } = parsed.data;

  const admin = createAdminClient();
  let pendentes: Pendente[];
  try {
    pendentes = await carregarPendentes(ids);
  } catch (e) {
    return { error: `Não foi possível ler as pendências: ${e instanceof Error ? e.message : String(e)}` };
  }
  if (pendentes.length === 0) return { error: "Nenhuma pendência em aberto entre as selecionadas." };

  // Documento das empresas, para refazer pelo XML a direção de nota retida
  // como "indefinida" antes da leitura do CPF (mesma correção do painel).
  const idsEmpresa = [...new Set(pendentes.map((p) => p.company_id))];
  const { data: empresas, error: erroEmpresas } = await admin.from("companies").select("id, cnpj, cpf").in("id", idsEmpresa);
  if (erroEmpresas) return { error: `Não foi possível ler as empresas: ${erroEmpresas.message}` };
  const documentoPorEmpresa = new Map(
    ((empresas ?? []) as { id: string; cnpj: string | null; cpf: string | null }[]).map((e) => [e.id, documentoEmpresa(e)]),
  );

  let aprovadas = 0;
  const falhas: string[] = [];
  for (const p of pendentes) {
    if (p.tipo === "nota") {
      // A chave vem dos dados (nota sem chave fica retida como "NSU-…", que
      // não é chave de verdade e não vai para o faturamento).
      const linha = {
        ...corrigirDirecaoRetida(p.dados ?? {}, documentoPorEmpresa.get(p.company_id)),
        company_id: p.company_id,
      };
      const { error } = await admin
        .from("notas_distribuidas")
        .upsert(linha, { onConflict: "company_id,chave_acesso", ignoreDuplicates: true });
      if (error) {
        falhas.push(`${p.chave_acesso.slice(-10)}: ${error.message}`);
        continue;
      }
    } else {
      const { error } = await admin
        .from("notas_distribuidas")
        .update({ cancelada: true, motivo_cancelamento: p.motivo_cancelamento })
        .eq("company_id", p.company_id)
        .eq("chave_acesso", p.chave_acesso);
      if (error) {
        falhas.push(`${p.chave_acesso.slice(-10)}: ${error.message}`);
        continue;
      }
    }
    const { error: erroStatus } = await admin
      .from("auditoria_notas_pendentes")
      .update({
        status: "aprovada",
        decidido_em: new Date().toISOString(),
        decidido_por: user.id,
        observacao: observacao || null,
      })
      .eq("id", p.id)
      .eq("status", "pendente");
    if (erroStatus) {
      falhas.push(`${p.chave_acesso.slice(-10)}: ${erroStatus.message}`);
      continue;
    }
    aprovadas += 1;
    await logAudit({
      companyId: p.company_id,
      action: p.tipo === "nota" ? "AUDITORIA_APROVAR_NOTA" : "AUDITORIA_APROVAR_CANCELAMENTO",
      entity: "auditoria_notas_pendentes",
      entityId: p.id,
      newValue: { chave_acesso: p.chave_acesso, competencia: p.competencia, valor: p.valor_servico, observacao },
    });
  }

  revalidatePath("/admin/auditoria");
  revalidatePath("/admin", "layout");
  if (falhas.length) {
    return { error: `${aprovadas} aprovada(s); falharam ${falhas.length}: ${falhas.slice(0, 3).join(" | ")}` };
  }
  return { ok: true, mensagem: `${aprovadas} aprovada(s)/ciente(s) — as que ainda não estavam no sistema foram importadas.` };
}

/** Recusa: fica registrada com o motivo e a nota não entra. */
export async function recusarPendenciasAction(input: { ids: string[]; observacao?: string }): Promise<Resultado> {
  await requireSomaStaff();
  const user = await requireUser();
  const parsed = decisaoSchema
    .extend({ observacao: z.string().trim().min(5, "Informe o motivo da recusa (mínimo 5 caracteres).").max(1000) })
    .safeParse(input);
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Dados inválidos." };
  const { ids, observacao } = parsed.data;

  let pendentes: Pendente[];
  try {
    pendentes = await carregarPendentes(ids);
  } catch (e) {
    return { error: `Não foi possível ler as pendências: ${e instanceof Error ? e.message : String(e)}` };
  }
  if (pendentes.length === 0) return { error: "Nenhuma pendência em aberto entre as selecionadas." };

  // O que já está no faturamento (nota cancelada que entrou direto, ou mês
  // reaberto) não pode ser "recusado" — a recusa diria que não entrou.
  const noSistema = await situacaoNoSistema(
    createAdminClient(),
    pendentes.map((p) => ({ companyId: p.company_id, chave: p.chave_acesso })),
  );
  const jaNoSistema = pendentes.filter((p) => {
    const cancelada = noSistema.get(`${p.company_id}|${p.chave_acesso}`);
    return p.tipo === "nota" ? cancelada !== undefined : cancelada === true;
  });
  if (jaNoSistema.length > 0) {
    return {
      error: `${jaNoSistema.length} das selecionadas já estão no sistema (nota cancelada ou competência reaberta) e não podem ser recusadas — use "Ciente".`,
    };
  }

  const { error } = await createAdminClient()
    .from("auditoria_notas_pendentes")
    .update({
      status: "recusada",
      decidido_em: new Date().toISOString(),
      decidido_por: user.id,
      observacao,
    })
    .in(
      "id",
      pendentes.map((p) => p.id),
    )
    .eq("status", "pendente");
  if (error) return { error: `Não foi possível recusar: ${error.message}` };

  for (const p of pendentes) {
    await logAudit({
      companyId: p.company_id,
      action: p.tipo === "nota" ? "AUDITORIA_RECUSAR_NOTA" : "AUDITORIA_RECUSAR_CANCELAMENTO",
      entity: "auditoria_notas_pendentes",
      entityId: p.id,
      newValue: { chave_acesso: p.chave_acesso, competencia: p.competencia, valor: p.valor_servico, observacao },
    });
  }
  revalidatePath("/admin/auditoria");
  revalidatePath("/admin", "layout");
  return { ok: true, mensagem: `${pendentes.length} recusada(s).` };
}
