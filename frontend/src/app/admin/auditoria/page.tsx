import Link from "next/link";
import { createClient } from "@/lib/supabase/server";
import { isSuperAdmin, requireSomaStaff } from "@/lib/auth";
import { Card } from "@/components/ui/Card";
import { Alert } from "@/components/ui/Alert";
import { cn } from "@/lib/cn";
import {
  LADOS,
  carregarPainelAuditoria,
  type LadoPendencia,
  type PainelAuditoria,
  type StatusPendencia,
} from "@/lib/auditoria";
import { TravaCompetencias } from "./TravaCompetencias";
import { PendenciasLista } from "./PendenciasLista";
import { CorrigirDirecaoCpf } from "./CorrigirDirecaoCpf";

export const metadata = { title: "Auditoria — Painel SOMA" };
export const maxDuration = 120;

const ABAS: { status: StatusPendencia; rotulo: string }[] = [
  { status: "pendente", rotulo: "Pendentes" },
  { status: "aprovada", rotulo: "Aprovadas" },
  { status: "recusada", rotulo: "Recusadas" },
];

// Do ponto de vista do cliente: a equipe confundia "prestador"/"tomador".
const ABAS_LADO: Record<LadoPendencia, { rotulo: string; dica: string; ativa: string }> = {
  emitidas: {
    rotulo: "Emitidas pelo cliente",
    dica: "O cliente prestou o serviço: entram no faturamento e mudam o DAS dos meses fechados. Revise com calma.",
    ativa: "border-success bg-success-soft text-success",
  },
  tomadas: {
    rotulo: "Tomadas pelo cliente",
    dica: "O cliente contratou o serviço: não mudam o faturamento. Confira só retenções e Reinf do mês.",
    ativa: "border-brand bg-brand-soft text-brand",
  },
  conferir: {
    rotulo: "A conferir",
    dica: "O documento do cliente não aparece como prestador nem como tomador da nota. Não entram no faturamento.",
    ativa: "border-warning bg-warning-soft text-warning",
  },
};

function urlAuditoria(status: StatusPendencia, lado?: LadoPendencia): string {
  const q = new URLSearchParams();
  if (status !== "pendente") q.set("status", status);
  if (lado) q.set("lado", lado);
  const s = q.toString();
  return s ? `/admin/auditoria?${s}` : "/admin/auditoria";
}

export default async function AuditoriaPage({
  searchParams,
}: {
  searchParams: Promise<{ status?: string; lado?: string }>;
}) {
  await requireSomaStaff();
  const { status: statusParam, lado: ladoParam } = await searchParams;
  const status: StatusPendencia =
    statusParam === "aprovada" || statusParam === "recusada" ? statusParam : "pendente";
  const ladoPedido = LADOS.find((l) => l === ladoParam);

  const supabase = await createClient();
  let painel: PainelAuditoria;
  try {
    painel = await carregarPainelAuditoria(supabase, status, ladoPedido);
  } catch (e) {
    const mensagem = e instanceof Error ? e.message : String(e);
    return (
      <div className="flex flex-col gap-4">
        <h1 className="text-xl font-semibold text-foreground">Auditoria — notas em competência fechada</h1>
        <Alert>
          {mensagem.includes("schema cache")
            ? "As tabelas da Auditoria ainda não existem no banco: aplique a migration 20261202180000_fase_cu_auditoria_competencias_fechadas.sql."
            : mensagem}
        </Alert>
      </div>
    );
  }
  const [superAdmin, { data: empresas }] = await Promise.all([
    isSuperAdmin(),
    supabase
      .from("companies")
      .select("id, legal_name, trade_name, codigo_cliente")
      .eq("ativa", true)
      .order("legal_name"),
  ]);

  return (
    <div className="flex flex-col gap-6">
      <div>
        <h1 className="text-xl font-semibold text-foreground">Auditoria — notas em competência fechada</h1>
        <p className="max-w-3xl text-sm text-foreground/60">
          Competência fechada não muda sozinha: nota nova, cancelamento ou XML importado de um mês fechado fica retido
          aqui, com o impacto no faturamento, RBT12, Fator R e DAS dos meses já apurados. Só entra no sistema se
          alguém aprovar. Emissão, faturamento manual e equiparação hospitalar de mês fechado ficam bloqueados.
        </p>
      </div>

      <TravaCompetencias
        global={painel.trava.global}
        excecoes={painel.trava.excecoes}
        podeEditar={superAdmin}
        empresas={(empresas ?? []).map((e) => ({
          id: e.id as string,
          nome: `${e.codigo_cliente ? `${e.codigo_cliente} — ` : ""}${(e.trade_name as string | null) || (e.legal_name as string)}`,
        }))}
      />

      {superAdmin ? <CorrigirDirecaoCpf /> : null}

      {!painel.trava.global && painel.trava.excecoes.length === 0 ? (
        <Alert tone="warning">
          A trava está desligada: nenhuma competência está fechada, então as notas entram direto como antes.
        </Alert>
      ) : null}

      <div className="flex gap-1 border-b border-border">
        {ABAS.map((aba) => (
          <Link
            key={aba.status}
            href={urlAuditoria(aba.status)}
            className={cn(
              "border-b-2 px-3 py-2 text-sm font-medium",
              aba.status === status
                ? "border-brand text-brand"
                : "border-transparent text-foreground/55 hover:text-foreground",
            )}
          >
            {aba.rotulo} ({painel.contagem[aba.status]})
          </Link>
        ))}
      </div>

      {painel.carregadas > 0 ? (
        <div className="flex flex-col gap-2">
          <div className="flex flex-wrap gap-2">
            {LADOS.map((lado) => (
              <Link
                key={lado}
                href={urlAuditoria(status, lado)}
                className={cn(
                  "rounded-lg border px-3 py-2 text-sm font-medium",
                  lado === painel.lado
                    ? ABAS_LADO[lado].ativa
                    : "border-border text-foreground/60 hover:bg-surface-muted hover:text-foreground",
                )}
              >
                {ABAS_LADO[lado].rotulo} ({painel.contagemLado[lado]})
              </Link>
            ))}
          </div>
          <p className="text-xs text-foreground/60">{ABAS_LADO[painel.lado].dica}</p>
        </div>
      ) : null}

      {painel.carregadas < painel.contagem[status] ? (
        <Alert tone="warning">
          Mostrando {painel.carregadas} de {painel.contagem[status]}. Decida estas para ver as próximas.
        </Alert>
      ) : null}

      {painel.pendencias.length === 0 ? (
        <Card className="p-6 text-sm text-foreground/60">
          {painel.carregadas > 0
            ? "Nenhuma nota nesta aba."
            : status === "pendente"
              ? "Nenhuma nota esperando aprovação."
              : "Nada por aqui ainda."}
        </Card>
      ) : (
        <PendenciasLista key={painel.lado} pendencias={painel.pendencias} status={status} lado={painel.lado} />
      )}
    </div>
  );
}
