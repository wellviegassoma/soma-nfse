import Link from "next/link";
import { notFound } from "next/navigation";
import { Card } from "@/components/ui/Card";
import { createClient } from "@/lib/supabase/server";
import { formatarDocumentoEmpresa } from "@/lib/formatters";
import { PASSO_LABEL, REDUCAO_SITUACAO_LABEL, dataBr, formatarCnae, rotuloConselho, sugerirConselhos, type PassoOuFim } from "@/lib/conselho-classe-regras";
import { ConselhoEmpresaForm, InativarConselhoButton } from "./ConselhoEmpresaForm";
import { listarSiglasConselho } from "@/lib/conselho-classe";

export const metadata = { title: "Conselho de Classe — Empresa" };

export default async function ConselhoEmpresaPage(props: PageProps<"/legalizacao/empresas/[companyId]/conselho">) {
  const { companyId } = await props.params;
  const db = await createClient();
  const [{ data: empresa }, { data: conselhos }, { data: cofre }, { data: ciclos }, { data: receita }, siglas] = await Promise.all([
    db.from("companies").select("id, legal_name, codigo_cliente, person_type, cnpj, cpf, cnpj_tecnico, state").eq("id", companyId).maybeSingle(),
    db.from("empresa_conselhos").select("*").eq("company_id", companyId).order("ativo", { ascending: false }).order("sigla"),
    db.from("senhas_cofre").select("id, servico, usuario").eq("company_id", companyId).order("servico"),
    db
      .from("legalizacao_ciclos")
      .select("id, periodo, passo, empresa_conselho_id, reducao_situacao, boleto_valor, pago_em, dispensa_motivo, certificado_nome_arquivo, boleto_nome_arquivo")
      .eq("company_id", companyId)
      .eq("tipo", "CONSELHO")
      .order("periodo", { ascending: false }),
    db.from("empresa_receita_cnpj").select("cnae_principal, cnaes_secundarios, qsa, consultado_em").eq("company_id", companyId).maybeSingle(),
    listarSiglasConselho(),
  ]);
  if (!empresa) notFound();

  const cnaes = receita
    ? [receita.cnae_principal, ...((receita.cnaes_secundarios as { codigo: string }[]) ?? []).map((s) => s.codigo)].filter((c): c is string => !!c)
    : [];
  const sug = sugerirConselhos(cnaes);
  const nomeCons = new Map((conselhos ?? []).map((c) => [c.id as string, rotuloConselho(c)]));

  return (
    <div className="flex flex-col gap-5">
      <div>
        <Link href={`/legalizacao/empresas/${companyId}`} className="text-sm text-foreground/60 hover:underline">
          ← {empresa.legal_name}
        </Link>
        <h1 className="mt-1 text-xl font-semibold text-foreground">Conselho de classe</h1>
        <p className="text-sm text-foreground/60">
          {empresa.codigo_cliente && `#${empresa.codigo_cliente} · `}
          {formatarDocumentoEmpresa(empresa)}
        </p>
      </div>

      {receita && (
        <Card className="p-4 text-xs text-foreground/70">
          <span className="font-semibold text-foreground">Pelo CNAE (Receita, {dataBr(receita.consultado_em as string)}):</span>{" "}
          {sug.conselhos.length
            ? sug.conselhos.map((s) => `${s.sigla} (${s.cnaes.join(", ")})`).join(" · ")
            : "nenhum CNAE que exija conselho"}
          {sug.ambiguos.length > 0 && <> · a verificar: {sug.ambiguos.join("; ")}</>}
          <div className="mt-1 text-foreground/50">
            CNAEs: {cnaes.map(formatarCnae).join(", ") || "—"} · {(receita.qsa as unknown[]).length} sócio(s) na Receita
          </div>
        </Card>
      )}

      <Card className="overflow-hidden">
        <div className="border-b border-border px-4 py-3 text-sm font-semibold">Conselhos da empresa</div>
        {(conselhos ?? []).length === 0 && <div className="px-4 py-6 text-sm text-foreground/50">Nenhum conselho cadastrado.</div>}
        <div className="divide-y divide-border">
          {(conselhos ?? []).map((c) => (
            <details key={c.id} className="group px-4 py-3">
              <summary className="flex cursor-pointer flex-wrap items-center gap-x-5 gap-y-1 text-sm">
                <span className={c.ativo ? "font-semibold" : "font-semibold text-foreground/40 line-through"}>{rotuloConselho(c)}</span>
                <span className="text-foreground/60">{c.inscricao ? `PJ ${c.inscricao}` : "sem nº de inscrição"}</span>
                {c.rt_nome && <span className="text-foreground/60">RT: {c.rt_nome}{c.rt_registro ? ` (${c.rt_registro})` : ""}</span>}
                {!c.confirmado_em && c.ativo && <span className="rounded-full bg-warning-soft px-2 py-0.5 text-xs text-warning">sugerido pelo CNAE</span>}
                {!c.senha_cofre_id && c.ativo && <span className="text-xs text-warning">sem acesso do cofre</span>}
                {!c.ativo && <span className="text-xs text-foreground/50">inativo: {c.motivo_inativo}</span>}
                <span className="ml-auto text-xs text-brand group-open:hidden">Editar</span>
              </summary>
              <div className="mt-3 flex flex-col gap-3">
                <ConselhoEmpresaForm companyId={companyId} cofre={cofre ?? []} atual={c} siglas={siglas} />
                {c.ativo && <InativarConselhoButton id={c.id} companyId={companyId} />}
              </div>
            </details>
          ))}
        </div>
        <div className="border-t border-border px-4 py-4">
          <div className="mb-2 text-xs font-semibold text-foreground/70">Adicionar conselho</div>
          <ConselhoEmpresaForm companyId={companyId} cofre={cofre ?? []} ufPadrao={empresa.state ?? "RJ"} siglas={siglas} />
          {(cofre ?? []).length === 0 && (
            <p className="mt-2 text-xs text-foreground/50">
              Para ligar o acesso ao portal, cadastre primeiro no{" "}
              <Link href={`/legalizacao/empresas/${companyId}/cofre-senhas`} className="underline">
                cofre de senhas
              </Link>
              .
            </p>
          )}
        </div>
      </Card>

      <Card className="overflow-hidden">
        <div className="border-b border-border px-4 py-3 text-sm font-semibold">Histórico por ano</div>
        {(ciclos ?? []).length === 0 ? (
          <div className="px-4 py-6 text-sm text-foreground/50">Nenhuma obrigação gerada ainda.</div>
        ) : (
          <table className="w-full text-sm">
            <thead className="border-b border-border text-left text-xs text-foreground/50">
              <tr>
                <th className="px-4 py-2 font-medium">Ano</th>
                <th className="px-3 py-2 font-medium">Conselho</th>
                <th className="px-3 py-2 font-medium">Situação</th>
                <th className="px-3 py-2 font-medium">Redução</th>
                <th className="px-3 py-2 font-medium">Valor</th>
                <th className="px-3 py-2 font-medium">Arquivos</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {(ciclos ?? []).map((c) => (
                <tr key={c.id}>
                  <td className="px-4 py-2 font-semibold">
                    <Link href={`/legalizacao/conselho?ano=${c.periodo}&p=todos&item=${c.id}`} className="hover:underline">
                      {c.periodo}
                    </Link>
                  </td>
                  <td className="px-3 py-2">{c.empresa_conselho_id ? nomeCons.get(c.empresa_conselho_id) : "Sem conselho"}</td>
                  <td className="px-3 py-2">
                    {PASSO_LABEL[c.passo as PassoOuFim]}
                    {c.dispensa_motivo && <span className="text-xs text-foreground/50"> · {c.dispensa_motivo}</span>}
                  </td>
                  <td className="px-3 py-2 text-xs">{c.reducao_situacao ? REDUCAO_SITUACAO_LABEL[c.reducao_situacao] : "—"}</td>
                  <td className="px-3 py-2 text-xs">
                    {c.boleto_valor != null ? `R$ ${Number(c.boleto_valor).toLocaleString("pt-BR", { minimumFractionDigits: 2 })}` : "—"}
                    {c.pago_em && <span className="text-foreground/50"> · pago {dataBr(c.pago_em)}</span>}
                  </td>
                  <td className="px-3 py-2 text-xs">
                    {c.boleto_nome_arquivo && (
                      <a className="mr-2 text-brand hover:underline" href={`/api/legalizacao/conselho/${c.id}/boleto`} target="_blank">
                        boleto
                      </a>
                    )}
                    {c.certificado_nome_arquivo && (
                      <a className="text-brand hover:underline" href={`/api/legalizacao/conselho/${c.id}/certificado`} target="_blank">
                        certificado
                      </a>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Card>
    </div>
  );
}
