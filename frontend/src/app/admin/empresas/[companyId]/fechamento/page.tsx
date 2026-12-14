import { createClient } from "@/lib/supabase/server";
import { Card } from "@/components/ui/Card";
import { Input } from "@/components/ui/Input";
import { Field } from "@/components/ui/Field";
import { Button } from "@/components/ui/Button";
import { Alert } from "@/components/ui/Alert";
import { mesAnteriorBrasilia } from "@/lib/competencia";
import { formatarDataHora, formatarData, formatarCpfCnpj } from "@/lib/formatters";
import { BuscarAgoraButton } from "./BuscarAgoraButton";
import { BuscarHistoricoButton } from "./BuscarHistoricoButton";
import { EquiparacaoHospitalarToggle } from "./EquiparacaoHospitalarToggle";
import { buscarTudoPaginado } from "@/lib/supabase/paginacao";
import { carregarComprasDoMes, totaisCompras } from "@/lib/nfe-compras/dados";
import { ListaComprasNFe } from "@/components/nfe-compras/ListaComprasNFe";
import { BuscarComprasButton } from "@/components/nfe-compras/BuscarComprasButton";
import { temPermissao } from "@/lib/auth";

export const metadata = { title: "Fechamento — Painel SOMA" };
export const maxDuration = 300;

const RE_DOC_TOMADOR = /<(toma)>[\s\S]*?<(CNPJ|CPF)>(\d+)<\/\2>/;
const RE_DOC_PRESTADOR = /<(emit|prest)>[\s\S]*?<(CNPJ|CPF)>(\d+)<\/\2>/;

function formatMoney(value: number) {
  return value.toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
}

function formatCompetencia(competencia: string) {
  const [ano, mes] = competencia.split("-");
  return `${mes}/${ano}`;
}

const COMPETENCIA_REGEX = /^\d{4}-\d{2}$/;

function primeiroDiaMesSeguinte(competencia: string): string {
  const ano = Number(competencia.slice(0, 4));
  const mes = Number(competencia.slice(5, 7));
  const proximoMes = mes === 12 ? 1 : mes + 1;
  const proximoAno = mes === 12 ? ano + 1 : ano;
  return `${proximoAno}-${String(proximoMes).padStart(2, "0")}-01`;
}

type NotaRow = {
  id: string;
  numero: string | null;
  direcao: "saida" | "entrada" | "indefinida";
  cancelada: boolean;
  valor_servico: number | null;
  prestador_nome: string | null;
  prestador_cnpj: string | null;
  tomador_nome: string | null;
  tomador_cnpj: string | null;
  descricao_servico: string | null;
  equiparacao_hospitalar: boolean;
  motivo_cancelamento: string | null;
  data_emissao: string | null;
};

// Fora do componente (react-hooks/purity não aceita Date.now() no render).
function certificadoValido(certificates: unknown): boolean {
  const cert = (Array.isArray(certificates) ? certificates[0] : certificates) as { expires_at: string } | null;
  return !!cert && new Date(cert.expires_at).getTime() >= Date.now();
}

export default async function AdminFechamentoPage(
  props: PageProps<"/admin/empresas/[companyId]/fechamento">,
) {
  const { companyId } = await props.params;
  const searchParams = await props.searchParams;
  const competenciaParam =
    typeof searchParams.competencia === "string" ? searchParams.competencia : undefined;
  const competencia =
    competenciaParam && COMPETENCIA_REGEX.test(competenciaParam)
      ? competenciaParam
      : mesAnteriorBrasilia();

  const mostrarCanceladas = searchParams.canceladas === "1";

  const supabase = await createClient();

  const [{ data: company }, { data: notas }] = await Promise.all([
    supabase
      .from("companies")
      .select(
        "cnpj, tax_regime, equiparacao_hospitalar, ultima_sincronizacao_em, ultima_sincronizacao_status, ultima_sincronizacao_erro, certificates(expires_at)",
      )
      .eq("id", companyId)
      .single(),
    // Paginado: a API corta qualquer resposta em 1000 linhas.
    buscarTudoPaginado<NotaRow>((from, to) =>
      supabase
        .from("notas_distribuidas")
        .select(
          "id, numero, direcao, cancelada, valor_servico, prestador_nome, prestador_cnpj, tomador_nome, tomador_cnpj, descricao_servico, equiparacao_hospitalar, motivo_cancelamento, data_emissao",
        )
        .eq("company_id", companyId)
        .gte("competencia", `${competencia}-01`)
        .lt("competencia", primeiroDiaMesSeguinte(competencia))
        .order("id")
        .range(from, to),
    ).then((data) => ({ data })),
  ]);

  const linhas = (notas ?? []) as NotaRow[];

  // Compras de mercadoria (NF-e): tabelas próprias, nunca somadas às NFS-e.
  const [compras, { data: syncNFe }, podeEditarCompras] = await Promise.all([
    carregarComprasDoMes(supabase, competencia, companyId).catch(() => []),
    supabase
      .from("nfe_sync_empresas")
      .select("ultima_consulta_em, ultimo_status, ultima_mensagem")
      .eq("company_id", companyId)
      .maybeSingle(),
    temPermissao("fechamento.executar"),
  ]);
  const totCompras = totaisCompras(compras);

  // Tomador/prestador pessoa física: a sincronização só grava CNPJ, o CPF
  // fica só no XML — lê dele pras notas sem documento.
  const semDoc = linhas.filter((n) => (n.direcao === "entrada" ? !n.prestador_cnpj : !n.tomador_cnpj));
  for (let i = 0; i < semDoc.length; i += 100) {
    const lote = semDoc.slice(i, i + 100);
    const { data: xmls } = await supabase
      .from("notas_distribuidas")
      .select("id, xml")
      .in(
        "id",
        lote.map((n) => n.id),
      );
    const porId = new Map((xmls ?? []).map((x) => [x.id as string, (x.xml as string | null) ?? ""]));
    for (const n of lote) {
      const m = porId.get(n.id)?.match(n.direcao === "entrada" ? RE_DOC_PRESTADOR : RE_DOC_TOMADOR);
      if (!m) continue;
      if (n.direcao === "entrada") n.prestador_cnpj = m[3];
      else n.tomador_cnpj = m[3];
    }
  }
  const saidaAtivas = linhas.filter((n) => n.direcao === "saida" && !n.cancelada);
  const saidaCanceladas = linhas.filter((n) => n.direcao === "saida" && n.cancelada);
  const entradaAtivas = linhas.filter((n) => n.direcao === "entrada" && !n.cancelada);
  const entradaCanceladas = linhas.filter((n) => n.direcao === "entrada" && n.cancelada);
  const indefinidas = linhas.filter((n) => n.direcao === "indefinida");

  const buscaPorProcuracao = !!company && !certificadoValido(company.certificates);
  const somar = (arr: NotaRow[]) => arr.reduce((acc, n) => acc + (n.valor_servico ?? 0), 0);

  return (
    <div className="flex flex-col gap-6">
      {company?.ultima_sincronizacao_status === "erro" && (
        <Alert tone="warning">
          Última sincronização falhou ({company.ultima_sincronizacao_em
            ? formatarDataHora(company.ultima_sincronizacao_em)
            : "-"}
          ): {company.ultima_sincronizacao_erro || "erro desconhecido"}. Os dados abaixo podem
          estar desatualizados.
        </Alert>
      )}
      {company?.ultima_sincronizacao_status === "sucesso" && (
        <p className="text-xs text-foreground/50">
          Última sincronização: {formatarDataHora(company.ultima_sincronizacao_em!)}
          {buscaPorProcuracao && " · pela procuração da SOMA"}
        </p>
      )}
      {buscaPorProcuracao && (
        <p className="text-xs text-foreground/60">
          Empresa sem certificado digital válido — a busca de notas usa o certificado da SOMA como
          procuradora (procuração eletrônica no ADN).
        </p>
      )}

      <Card className="p-6">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <form className="flex flex-wrap items-end gap-3">
            <div className="w-[160px]">
              <Field label="Competência" htmlFor="competencia">
                <Input id="competencia" name="competencia" type="month" defaultValue={competencia} />
              </Field>
            </div>
            <Button type="submit">Aplicar</Button>
            {company?.cnpj && (
              <a
                href={`/admin/empresas/${companyId}/fechamento/relatorio?competencia=${competencia}`}
              >
                <Button type="button" variant="secondary">
                  Baixar relatório PDF
                </Button>
              </a>
            )}
            <a href={`/admin/empresas/${companyId}/fechamento/planilha?competencia=${competencia}`}>
              <Button type="button" variant="secondary">
                Baixar planilha das notas
              </Button>
            </a>
          </form>
          <div className="flex items-center gap-3">
            <a href={`/admin/empresas/${companyId}/fechamento/importar`}>
              <Button type="button" variant="secondary">
                Importar XML
              </Button>
            </a>
            <BuscarAgoraButton companyId={companyId} competencia={competencia} />
          </div>
        </div>
        <div className="mt-4 flex justify-end border-t border-border pt-4">
          <BuscarHistoricoButton companyId={companyId} />
        </div>
      </Card>

      <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">
        <Card className="p-4">
          <div className="text-xs text-foreground/50">Saída (emitidas)</div>
          <div className="mt-1 text-lg font-semibold text-foreground">{saidaAtivas.length}</div>
          <div className="text-xs text-foreground/50">{formatMoney(somar(saidaAtivas))}</div>
        </Card>
        <Card className="p-4">
          <div className="text-xs text-foreground/50">Entrada (recebidas)</div>
          <div className="mt-1 text-lg font-semibold text-foreground">{entradaAtivas.length}</div>
          <div className="text-xs text-foreground/50">{formatMoney(somar(entradaAtivas))}</div>
        </Card>
        <a
          href={`/admin/empresas/${companyId}/fechamento?competencia=${competencia}${mostrarCanceladas ? "" : "&canceladas=1"}`}
          aria-label={mostrarCanceladas ? "Ocultar notas canceladas" : "Ver notas canceladas"}
        >
          <Card className={`h-full p-4 transition-colors hover:bg-surface-muted ${mostrarCanceladas ? "ring-2 ring-brand" : ""}`}>
            <div className="text-xs text-foreground/50">Canceladas</div>
            <div className="mt-1 text-lg font-semibold text-foreground">
              {saidaCanceladas.length + entradaCanceladas.length}
            </div>
            <div className="text-xs text-brand">{mostrarCanceladas ? "ocultar" : "ver notas"}</div>
          </Card>
        </a>
        <Card className="p-4">
          <div className="text-xs text-foreground/50">Não classificadas</div>
          <div className="mt-1 text-lg font-semibold text-foreground">{indefinidas.length}</div>
        </Card>
      </div>

      {mostrarCanceladas && (
        <Card className="overflow-hidden">
          <div className="border-b border-border px-5 py-3 text-sm font-semibold text-foreground/70">
            Notas canceladas — {formatCompetencia(competencia)}{" "}
            <span className="font-normal text-foreground/50">
              (não entram no faturamento nem no cálculo do imposto)
            </span>
          </div>
          {saidaCanceladas.length + entradaCanceladas.length === 0 ? (
            <div className="p-6 text-center text-sm text-foreground/50">Nenhuma nota cancelada nesta competência.</div>
          ) : (
            <div className="divide-y divide-border">
              {[...saidaCanceladas, ...entradaCanceladas].map((n) => (
                <div key={n.id} className="flex flex-col gap-1 px-5 py-3 text-sm">
                  <div className="flex items-center justify-between gap-4">
                    <span className="w-16 shrink-0 text-foreground/50">{n.numero || "—"}</span>
                    <span className="shrink-0 rounded bg-surface-muted px-1.5 py-0.5 text-[10px] font-medium text-foreground/60">
                      {n.direcao === "saida" ? "saída" : "entrada"}
                    </span>
                    <span className="min-w-0 flex-1 truncate">
                      {(n.direcao === "saida" ? n.tomador_nome : n.prestador_nome) || "—"}
                    </span>
                    <span className="shrink-0 font-medium line-through decoration-foreground/40">
                      {formatMoney(n.valor_servico ?? 0)}
                    </span>
                    <a
                      href={`/admin/empresas/${companyId}/fechamento/notas/${n.id}/pdf`}
                      target="_blank"
                      className="shrink-0 text-xs font-medium text-brand hover:underline"
                    >
                      PDF
                    </a>
                  </div>
                  <p className="pl-16 text-xs text-foreground/50">
                    {n.data_emissao ? `Emitida em ${formatarDataHora(n.data_emissao)} · ` : ""}
                    Motivo: {n.motivo_cancelamento || "não informado"}
                  </p>
                </div>
              ))}
            </div>
          )}
        </Card>
      )}

      <Card className="overflow-hidden">
        <div className="border-b border-border px-5 py-3 text-sm font-semibold text-foreground/70">
          Notas de saída · serviços prestados (NFS-e) — {formatCompetencia(competencia)}
        </div>
        {saidaAtivas.length === 0 ? (
          <div className="p-6 text-center text-sm text-foreground/50">Nenhuma nota ativa.</div>
        ) : (
          <div className="divide-y divide-border">
            {saidaAtivas.map((n) => (
              <div key={n.id} className="flex flex-col gap-1 px-5 py-3 text-sm">
                <div className="flex items-center justify-between gap-4">
                  <span className="w-16 shrink-0 text-foreground/50">{n.numero || "—"}</span>
                  <span className="w-20 shrink-0 text-xs text-foreground/60">{formatarData(n.data_emissao) ?? "—"}</span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate">{n.tomador_nome || "—"}</span>
                    {n.tomador_cnpj && (
                      <span className="block text-xs text-foreground/50">{formatarCpfCnpj(n.tomador_cnpj)}</span>
                    )}
                  </span>
                  <span className="shrink-0 font-medium">{formatMoney(n.valor_servico ?? 0)}</span>
                  {company?.tax_regime === "LUCRO_PRESUMIDO" && company?.equiparacao_hospitalar && (
                    <EquiparacaoHospitalarToggle
                      notaId={n.id}
                      companyId={companyId}
                      marcado={n.equiparacao_hospitalar}
                    />
                  )}
                  <a
                    href={`/admin/empresas/${companyId}/fechamento/notas/${n.id}/pdf`}
                    target="_blank"
                    className="shrink-0 text-xs font-medium text-brand hover:underline"
                  >
                    PDF
                  </a>
                </div>
                {company?.tax_regime === "LUCRO_PRESUMIDO" && company?.equiparacao_hospitalar && n.descricao_servico && (
                  <p className="pl-40 text-xs text-foreground/50">{n.descricao_servico}</p>
                )}
              </div>
            ))}
          </div>
        )}
      </Card>

      <Card className="overflow-hidden">
        <div className="border-b border-border px-5 py-3 text-sm font-semibold text-foreground/70">
          Notas de entrada · serviços tomados (NFS-e) — {formatCompetencia(competencia)}
        </div>
        {entradaAtivas.length === 0 ? (
          <div className="p-6 text-center text-sm text-foreground/50">Nenhuma nota ativa.</div>
        ) : (
          <div className="divide-y divide-border">
            {entradaAtivas.map((n) => (
              <div key={n.id} className="flex items-center justify-between gap-4 px-5 py-3 text-sm">
                <span className="w-16 shrink-0 text-foreground/50">{n.numero || "—"}</span>
                <span className="w-20 shrink-0 text-xs text-foreground/60">{formatarData(n.data_emissao) ?? "—"}</span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate">{n.prestador_nome || "—"}</span>
                  {n.prestador_cnpj && (
                    <span className="block text-xs text-foreground/50">{formatarCpfCnpj(n.prestador_cnpj)}</span>
                  )}
                </span>
                <span className="shrink-0 font-medium">{formatMoney(n.valor_servico ?? 0)}</span>
                <a
                  href={`/admin/empresas/${companyId}/fechamento/notas/${n.id}/pdf`}
                  target="_blank"
                  className="shrink-0 text-xs font-medium text-brand hover:underline"
                >
                  PDF
                </a>
              </div>
            ))}
          </div>
        )}
      </Card>

      <section id="compras-nfe" className="overflow-hidden rounded-xl border-2 border-violet-300 bg-surface dark:border-violet-400/40">
        <div className="flex flex-wrap items-start justify-between gap-4 bg-violet-50 px-5 py-4 dark:bg-violet-500/10">
          <div>
            <h2 className="text-sm font-semibold text-violet-900 dark:text-violet-100">
              Compras de mercadoria (NF-e) — {formatCompetencia(competencia)}
            </h2>
            <p className="mt-0.5 text-xs text-violet-900/70 dark:text-violet-100/70">
              Notas de produto emitidas para a empresa, direto da SEFAZ. Não entram no faturamento nem nas notas de serviço.
              {syncNFe?.ultima_consulta_em
                ? ` Última busca: ${formatarDataHora(syncNFe.ultima_consulta_em)}${syncNFe.ultimo_status && syncNFe.ultimo_status !== "OK" ? ` (${syncNFe.ultima_mensagem ?? syncNFe.ultimo_status})` : ""}.`
                : " Ainda não buscada."}
            </p>
            <div className="mt-3 flex flex-wrap gap-x-6 gap-y-1 text-xs">
              <span>
                <strong>{totCompras.quantidade}</strong> compra(s) · {formatMoney(totCompras.total)}
              </span>
              <span className="font-semibold text-violet-800 dark:text-violet-200">
                Imobilizado: {totCompras.imobilizado.quantidade} · {formatMoney(totCompras.imobilizado.total)}
              </span>
              {totCompras.verificar.quantidade > 0 && (
                <span className="font-semibold text-amber-700 dark:text-amber-300">
                  Verificar: {totCompras.verificar.quantidade} · {formatMoney(totCompras.verificar.total)}
                </span>
              )}
              {totCompras.aguardandoXml > 0 && (
                <span className="text-foreground/60">{totCompras.aguardandoXml} aguardando XML completo</span>
              )}
            </div>
          </div>
          <div className="flex flex-col items-end gap-2">
            {podeEditarCompras && <BuscarComprasButton companyId={companyId} />}
            <a href="/admin/fechamento/nfe-compras?aba=buscas" className="text-xs text-brand hover:underline">
              Situação das buscas
            </a>
          </div>
        </div>
        {compras.length === 0 ? (
          <div className="p-6 text-center text-sm text-foreground/50">Nenhuma compra NF-e nesta competência.</div>
        ) : (
          <ListaComprasNFe notas={compras} podeEditar={podeEditarCompras} />
        )}
      </section>
    </div>
  );
}
