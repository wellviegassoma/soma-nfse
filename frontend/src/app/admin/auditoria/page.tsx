import Link from "next/link";
import { createClient } from "@/lib/supabase/server";
import { isSuperAdmin, requireSomaStaff } from "@/lib/auth";
import { Card } from "@/components/ui/Card";
import { Alert } from "@/components/ui/Alert";
import { cn } from "@/lib/cn";
import { carregarPainelAuditoria, type PainelAuditoria, type StatusPendencia } from "@/lib/auditoria";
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

export default async function AuditoriaPage({ searchParams }: { searchParams: Promise<{ status?: string }> }) {
  await requireSomaStaff();
  const { status: statusParam } = await searchParams;
  const status: StatusPendencia =
    statusParam === "aprovada" || statusParam === "recusada" ? statusParam : "pendente";

  const supabase = await createClient();
  let painel: PainelAuditoria;
  try {
    painel = await carregarPainelAuditoria(supabase, status);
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
            href={aba.status === "pendente" ? "/admin/auditoria" : `/admin/auditoria?status=${aba.status}`}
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

      {painel.pendencias.length < painel.contagem[status] ? (
        <Alert tone="warning">
          Mostrando {painel.pendencias.length} de {painel.contagem[status]}. Decida estas para ver as próximas.
        </Alert>
      ) : null}

      {painel.pendencias.length === 0 ? (
        <Card className="p-6 text-sm text-foreground/60">
          {status === "pendente" ? "Nenhuma nota esperando aprovação." : "Nada por aqui ainda."}
        </Card>
      ) : (
        <PendenciasLista pendencias={painel.pendencias} status={status} />
      )}
    </div>
  );
}
