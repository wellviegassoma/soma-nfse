import Link from "next/link";
import { notFound } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { Card } from "@/components/ui/Card";
import { Button } from "@/components/ui/Button";
import { cn } from "@/lib/cn";
import { statusDocumento, tipoAplicavel } from "@/app/legalizacao/status";
import { STATUS_PILL_CLASSES, formatarEndereco, formatarDocumentoEmpresa } from "@/lib/formatters";
import { TAX_REGIME_LABELS, type Company } from "@/lib/types";
import {
  STATUS_LABELS,
  STATUS_TONES,
  TIPO_PROCESSO_LABELS,
  hojeSaoPaulo,
  statusEfetivoProcesso,
  type FaseParaStatus,
} from "@/app/legalizacao/processos/status";
import { ConsultarCnpjReceitaButton } from "./ConsultarCnpjReceitaButton";
import { ConselhosResumo } from "./conselho/ConselhosResumo";

export const metadata = { title: "Legalização — Empresa" };

export default async function LegalizacaoEmpresaPage(
  props: PageProps<"/legalizacao/empresas/[companyId]">,
) {
  const { companyId } = await props.params;
  const supabase = await createClient();

  const [{ data: company }, { data: tipos }, { data: documentos }, { data: excecoes }, { data: processos }] =
    await Promise.all([
      supabase
        .from("companies")
        .select(
          "id, legal_name, trade_name, codigo_cliente, person_type, cnpj, cpf, cnpj_tecnico, tax_regime, address_street, address_number, address_complement, address_neighborhood, address_zip, municipality_name, state",
        )
        .eq("id", companyId)
        .single(),
      supabase
        .from("legalizacao_tipos_documento")
        .select("id, nome, aplica_a_todas")
        .eq("ativo", true)
        .order("nome", { ascending: true }),
      supabase
        .from("legalizacao_documentos")
        .select("id, tipo_id, data_vencimento, nome_arquivo")
        .eq("company_id", companyId),
      supabase
        .from("legalizacao_tipos_empresas_excecao")
        .select("tipo_id, aplicavel")
        .eq("company_id", companyId),
      supabase
        .from("legalizacao_processos")
        .select(
          "id, tipo_processo, nome, prazo_final, data_conclusao, fases:legalizacao_processo_fases(data_conclusao, status_manual, prazo)",
        )
        .eq("company_id", companyId)
        .is("arquivado_em", null)
        .order("created_at", { ascending: false }),
    ]);

  if (!company) notFound();
  const empresa = company as Pick<
    Company,
    | "person_type"
    | "cnpj"
    | "cpf"
    | "cnpj_tecnico"
    | "tax_regime"
    | "address_street"
    | "address_number"
    | "address_complement"
    | "address_neighborhood"
    | "address_zip"
    | "municipality_name"
    | "state"
  >;

  const documentoPorTipo = new Map((documentos ?? []).map((d) => [d.tipo_id, d]));
  const excecaoPorTipo = new Map((excecoes ?? []).map((r) => [r.tipo_id, r.aplicavel]));
  const tiposAplicaveis = (tipos ?? []).filter((t) =>
    tipoAplicavel(t.aplica_a_todas, excecaoPorTipo.get(t.id)),
  );
  const tiposNaoAplicaveisNomes = (tipos ?? [])
    .filter((t) => !tipoAplicavel(t.aplica_a_todas, excecaoPorTipo.get(t.id)))
    .map((t) => t.nome);

  const hoje = hojeSaoPaulo();
  const processosComStatus = (processos ?? []).map((p) => ({
    id: p.id,
    tipo_processo: p.tipo_processo,
    nome: p.nome,
    status: statusEfetivoProcesso(p, (p.fases ?? []) as FaseParaStatus[], hoje),
  }));

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <Link href="/legalizacao" className="text-xs text-brand underline">
            ← Voltar
          </Link>
          <h1 className="mt-1 text-xl font-semibold text-foreground">
            {company.codigo_cliente && (
              <span className="mr-1.5 text-foreground/40">#{company.codigo_cliente}</span>
            )}
            {company.trade_name || company.legal_name}
          </h1>
          <p className="text-sm text-foreground/60">Consulta de documentos de legalização.</p>
        </div>
        <div className="flex items-center gap-2">
          <Link href={`/legalizacao/empresas/${companyId}/societario`}>
            <Button variant="primary">Societário</Button>
          </Link>
          <Link href={`/legalizacao/empresas/${companyId}/cofre-senhas`}>
            <Button variant="secondary">Cofre de senhas</Button>
          </Link>
          <Link href={`/legalizacao/empresas/${companyId}/gerenciar`}>
            <Button variant="secondary">Gerenciar documentos</Button>
          </Link>
        </div>
      </div>

      <Card className="flex flex-wrap gap-x-8 gap-y-3 p-5">
        <div>
          <div className="text-xs text-foreground/50">
            {empresa.person_type === "PF" ? "CPF" : "CNPJ"}
          </div>
          <div className="text-sm font-medium text-foreground">
            {formatarDocumentoEmpresa(empresa)?.valor ?? "Não cadastrado"}
          </div>
          {empresa.person_type !== "PF" && <ConsultarCnpjReceitaButton cnpj={empresa.cnpj} />}
        </div>
        {empresa.person_type !== "PF" && (
          <div>
            <div className="text-xs text-foreground/50">Regime tributário</div>
            <div className="text-sm font-medium text-foreground">
              {empresa.tax_regime ? TAX_REGIME_LABELS[empresa.tax_regime] : "Não cadastrado"}
            </div>
          </div>
        )}
        <div className="min-w-0 flex-1">
          <div className="text-xs text-foreground/50">Endereço</div>
          <div className="text-sm font-medium text-foreground">
            {formatarEndereco(empresa) ?? "Não cadastrado"}
          </div>
        </div>
      </Card>

      {empresa.person_type === "PJ" && <ConselhosResumo companyId={companyId} />}

      <Card className="p-5">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-sm font-semibold text-foreground/70">Processos de legalização</h2>
          <div className="flex flex-wrap gap-2">
            <Link href={`/legalizacao/processos/novo?companyId=${companyId}&tipo=ALTERACAO`}>
              <Button variant="secondary" size="md" className="h-8 px-3 text-xs">
                + Alteração contratual
              </Button>
            </Link>
            <Link href={`/legalizacao/processos/novo?companyId=${companyId}&tipo=ENCERRAMENTO`}>
              <Button variant="secondary" size="md" className="h-8 px-3 text-xs">
                + Encerrar empresa
              </Button>
            </Link>
          </div>
        </div>
        {processosComStatus.length === 0 ? (
          <p className="text-sm text-foreground/50">Nenhum processo em andamento pra essa empresa.</p>
        ) : (
          <div className="flex flex-col gap-2">
            {processosComStatus.map((p) => (
              <Link
                key={p.id}
                href={`/legalizacao/processos/${p.id}`}
                className="flex items-center justify-between gap-3 rounded-lg border border-border px-3 py-2 text-sm hover:bg-surface-muted"
              >
                <span className="font-medium text-foreground">
                  {TIPO_PROCESSO_LABELS[p.tipo_processo]}
                </span>
                <span className={cn("rounded-full px-2.5 py-0.5 text-xs font-medium", STATUS_PILL_CLASSES[STATUS_TONES[p.status]])}>
                  {STATUS_LABELS[p.status]}
                </span>
              </Link>
            ))}
          </div>
        )}
      </Card>

      <Card className="overflow-hidden">
        {tiposAplicaveis.length === 0 ? (
          <div className="p-6 text-center text-sm text-foreground/50">
            Nenhum tipo de documento aplicável a esta empresa.
          </div>
        ) : (
          <div className="divide-y divide-border">
            {tiposAplicaveis.map((tipo) => {
              const documento = documentoPorTipo.get(tipo.id);
              const status = statusDocumento(documento);
              return (
                <div
                  key={tipo.id}
                  className="flex flex-wrap items-center justify-between gap-3 px-5 py-4"
                >
                  <div className="min-w-0">
                    <div className="text-sm font-semibold text-foreground">{tipo.nome}</div>
                    {documento?.data_vencimento && (
                      <div className="text-xs text-foreground/50">
                        Vence em {documento.data_vencimento.split("-").reverse().join("/")}
                      </div>
                    )}
                  </div>
                  <div className="flex items-center gap-3">
                    <span
                      className={cn(
                        "rounded-full px-2.5 py-1 text-xs font-medium",
                        STATUS_PILL_CLASSES[status.tone],
                      )}
                    >
                      {status.label}
                    </span>
                    {documento?.nome_arquivo && (
                      <a
                        href={`/api/legalizacao/documentos/${documento.id}`}
                        className="inline-flex items-center gap-1.5 rounded-lg border border-border bg-surface px-3 py-1.5 text-xs font-medium text-foreground transition-colors hover:bg-surface-muted"
                      >
                        ↓ Baixar
                      </a>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </Card>

      {tiposNaoAplicaveisNomes.length > 0 && (
        <p className="text-xs text-foreground/40">
          Não aplicáveis a esta empresa: {tiposNaoAplicaveisNomes.join(", ")}
        </p>
      )}
    </div>
  );
}
