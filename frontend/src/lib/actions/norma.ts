"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { createAdminClient } from "@/lib/supabase/admin";
import { requireSuperAdmin, requireUser } from "@/lib/auth";
import { criarAcao, executarAcao } from "@/lib/agentes/acoes";

// "Aplicar dado da Receita" num achado da Norma (docs/norma.md, decisão 1).
// Ação de nível 1 pela trava única: registrada em acoes_pendentes, com quem
// aplicou, e cada empresa alterada vai para o audit_logs com o antes e o
// depois. Só os campos da lista abaixo — regime tributário nunca.

const CAMPOS: Record<string, string[]> = {
  DATA_ABERTURA: ["data_abertura"],
  CNAE: ["cnae"],
  ENDERECO: [
    "municipality_ibge_code",
    "municipality_name",
    "state",
    "address_zip",
    "address_street",
    "address_number",
    "address_complement",
    "address_neighborhood",
  ],
};

const DESCRICAO: Record<string, string> = {
  DATA_ABERTURA: "data de abertura",
  CNAE: "CNAE principal",
  ENDERECO: "endereço e município",
};

const aplicarSchema = z.object({
  tipo: z.enum(["DATA_ABERTURA", "CNAE", "ENDERECO"]),
  itens: z
    .array(z.object({ company_id: z.string().uuid(), valores: z.record(z.string(), z.union([z.string(), z.null()])) }))
    .min(1)
    .max(500),
});

export async function aplicarDadoReceita(achadoId: string): Promise<{ error?: string; ok?: string }> {
  await requireSuperAdmin();
  const user = await requireUser();
  if (!z.string().uuid().safeParse(achadoId).success) return { error: "Achado inválido." };

  const db = createAdminClient();
  const { data: achado } = await db
    .from("agente_achados")
    .select("id, agente, status, titulo, evidencia")
    .eq("id", achadoId)
    .maybeSingle();
  if (!achado || achado.agente !== "norma") return { error: "Achado não encontrado." };
  if (achado.status !== "ABERTO") return { error: "Esse achado já foi resolvido." };
  const p = aplicarSchema.safeParse((achado.evidencia as { aplicar?: unknown } | null)?.aplicar);
  if (!p.success) return { error: "Esse achado não tem dado da Receita para aplicar." };
  const { tipo, itens } = p.data;
  const permitidos = CAMPOS[tipo];

  const acao = await criarAcao(db, {
    agente: "norma",
    tipo: "CADASTRO_APLICAR_RECEITA",
    nivel: 1,
    descricao: `Aplicar ${DESCRICAO[tipo]} da Receita em ${itens.length} empresa(s) — ${achado.titulo}`.slice(0, 900),
    entidade: "agente_achado",
    entidadeId: achado.id as string,
    canal: "SISTEMA",
    pedidoPor: user.id,
    payload: { tipo, empresas: itens.map((i) => i.company_id) },
  });

  const exec = await executarAcao(db, acao, { por: user.id, via: "SISTEMA" }, async () => {
    let alteradas = 0;
    const falhas: string[] = [];
    for (const item of itens) {
      const novos = Object.fromEntries(Object.entries(item.valores).filter(([k]) => permitidos.includes(k)));
      if (!Object.keys(novos).length) continue;
      const { data: antes } = await db.from("companies").select(Object.keys(novos).join(", ")).eq("id", item.company_id).maybeSingle();
      const { error } = await db.from("companies").update(novos).eq("id", item.company_id);
      if (error) {
        falhas.push(`${item.company_id}: ${error.message}`);
        continue;
      }
      alteradas += 1;
      await db.from("audit_logs").insert({
        user_id: user.id,
        company_id: item.company_id,
        action: "NORMA_APLICAR_RECEITA",
        entity: "companies",
        entity_id: item.company_id,
        old_value: antes ?? null,
        new_value: novos,
        user_agent: "agente-norma",
      });
    }
    return {
      saida: { alteradas, falhas },
      registro: { executou: alteradas > 0, resultado: { alteradas, falhas: falhas.length }, erro: falhas.length ? falhas.slice(0, 5).join(" | ") : null },
    };
  });

  if (exec.estado !== "EXECUTADA" && exec.estado !== "FALHOU") return { error: "Essa correção já está sendo aplicada." };
  const { alteradas, falhas } = exec.saida;
  if (alteradas > 0) {
    await db
      .from("agente_achados")
      .update({
        status: "RESOLVIDO",
        resolvido_por: "PESSOA",
        resolvido_em: new Date().toISOString(),
        feedback: "PROCEDE",
        feedback_por: user.id,
        feedback_em: new Date().toISOString(),
        feedback_nota: `Aplicado o dado da Receita em ${alteradas} empresa(s).`,
      })
      .eq("id", achado.id);
  }
  revalidatePath("/admin/agentes");
  revalidatePath("/admin/agentes/norma");
  if (!alteradas) return { error: `Nada foi alterado. ${falhas.slice(0, 2).join(" | ")}` };
  return { ok: `Cadastro corrigido em ${alteradas} empresa(s)${falhas.length ? `; ${falhas.length} falha(s)` : ""}.` };
}
