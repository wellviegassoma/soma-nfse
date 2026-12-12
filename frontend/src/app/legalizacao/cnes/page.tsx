import Link from "next/link";
import { Card } from "@/components/ui/Card";
import { Input } from "@/components/ui/Input";
import { Button } from "@/components/ui/Button";
import { cn } from "@/lib/cn";
import { STATUS_PILL_CLASSES, formatarCpfCnpj } from "@/lib/formatters";
import { temPermissao } from "@/lib/auth";
import { textoDias } from "@/lib/legalizacao-licencas";
import { urlFichaCnes } from "@/lib/cnes-datasus";
import {
  FILTROS_CNES,
  SITUACAO_CNES,
  carregarPainelCnes,
  lerParametrosCnes,
  type FiltroCnes,
  type ParametrosCnes,
  type SituacaoCnes,
} from "@/lib/cnes-painel";
import { RenovarButton } from "../licencas/RenovarButton";
import { ConsultarCnesButton, ConsultarTodosCnesButton } from "./ConsultarCnesButton";
import { NaoSeAplicaButton } from "./NaoSeAplicaButton";

export const metadata = { title: "CNES — Legalização" };
// "Consultar todas agora" roda a carteira inteira no DataSUS.
export const maxDuration = 300;

function url(p: ParametrosCnes, mudar: Partial<ParametrosCnes>): string {
  const final = { ...p, ...mudar };
  const qs = new URLSearchParams();
  if (final.f !== "com_cnes") qs.set("f", final.f);
  if (final.q) qs.set("q", final.q);
  const s = qs.toString();
  return s ? `/legalizacao/cnes?${s}` : "/legalizacao/cnes";
}

const dataBr = (d: string | null) => (d ? d.split("-").reverse().join("/") : "—");
const dataHoraBr = (d: string | null) =>
  d ? new Date(d).toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo", dateStyle: "short", timeStyle: "short" }) : "—";

const CARDS: { situacao: SituacaoCnes; filtro: FiltroCnes; classe: string }[] = [
  { situacao: "VENCIDO", filtro: "vencidos", classe: "bg-danger-soft" },
  { situacao: "VENCENDO", filtro: "vencendo", classe: "bg-warning-soft" },
  { situacao: "EM_DIA", filtro: "em_dia", classe: "bg-success-soft" },
  { situacao: "DESATIVADO", filtro: "desativados", classe: "" },
  { situacao: "SEM_CNES", filtro: "sem_cnes", classe: "" },
];

export default async function CnesPage(props: PageProps<"/legalizacao/cnes">) {
  const p = lerParametrosCnes(await props.searchParams);
  const [painel, podeEditar] = await Promise.all([carregarPainelCnes(p), temPermissao("legalizacao.editar")]);

  if (!painel) {
    return (
      <Card className="p-6 text-sm text-foreground/60">
        O tipo de documento &quot;CNES&quot; não existe ou está inativo em{" "}
        <Link href="/legalizacao/tipos" className="underline">
          Tipos de documento
        </Link>
        .
      </Card>
    );
  }

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold text-foreground">CNES</h1>
          <p className="text-sm text-foreground/60">
            Consultado no DataSUS todo dia às 7h. Vence 6 meses depois da última atualização do cadastro.
          </p>
          <p className="mt-1 text-xs text-foreground/50">
            Última consulta: {dataHoraBr(painel.ultimaConsulta)}
            {painel.dataCarga && ` · base do DataSUS de ${dataBr(painel.dataCarga)}`}
          </p>
        </div>
        <ConsultarTodosCnesButton />
      </div>

      <div className="grid grid-cols-2 gap-3 sm:grid-cols-5">
        {CARDS.map((c) => (
          <Link key={c.situacao} href={url(p, { f: c.filtro })}>
            <Card className={cn("p-4 transition-shadow hover:shadow-md", c.classe, p.f === c.filtro && "ring-2 ring-brand/40")}>
              <div className="text-2xl font-semibold text-foreground">{painel.contagem[c.situacao]}</div>
              <div className="text-xs text-foreground/60">{SITUACAO_CNES[c.situacao].label}</div>
            </Card>
          </Link>
        ))}
      </div>

      <Card className="overflow-hidden">
        <div className="flex flex-wrap gap-1 border-b border-border px-4 pt-3">
          {FILTROS_CNES.map(([f, label]) => (
            <Link
              key={f}
              href={url(p, { f })}
              className={cn(
                "rounded-t-lg px-3 py-2 text-xs font-medium",
                p.f === f ? "bg-foreground text-background" : "text-foreground/60 hover:bg-surface-muted",
              )}
            >
              {label}
            </Link>
          ))}
        </div>

        <form className="flex gap-2 border-b border-border p-4">
          {p.f !== "com_cnes" && <input type="hidden" name="f" value={p.f} />}
          <Input name="q" defaultValue={p.q} placeholder="Cliente, código, CNPJ/CPF ou número do CNES…" />
          <Button type="submit" variant="secondary">
            Buscar
          </Button>
        </form>

        {painel.linhas.length === 0 ? (
          <div className="p-10 text-center text-sm text-foreground/50">Nenhuma empresa neste filtro.</div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[56rem] text-sm">
              <thead className="border-b border-border text-left text-xs text-foreground/50">
                <tr>
                  <th className="px-4 py-2.5 font-medium">Cliente</th>
                  <th className="px-3 py-2.5 font-medium">CNES</th>
                  <th className="px-3 py-2.5 font-medium">Última atualização</th>
                  <th className="px-3 py-2.5 font-medium">Vencimento</th>
                  <th className="px-3 py-2.5 font-medium">Dias</th>
                  <th className="px-3 py-2.5 font-medium">Situação</th>
                  <th className="px-4 py-2.5" />
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {painel.linhas.map((l) => (
                  <tr key={l.companyId} className="align-top hover:bg-surface-muted/50">
                    <td className="px-4 py-2.5">
                      <div className="font-medium text-foreground">
                        {l.codigoCliente && <span className="mr-1 text-foreground/40">#{l.codigoCliente}</span>}
                        {l.empresa}
                      </div>
                      <div className="text-xs text-foreground/50">{formatarCpfCnpj(l.documento) ?? "—"}</div>
                    </td>
                    <td className="px-3 py-2.5">
                      {l.estabelecimentos.length === 0 ? (
                        <span className="text-xs text-foreground/40">—</span>
                      ) : (
                        l.estabelecimentos.map((e) => (
                          <div key={e.id} className="text-xs">
                            <a
                              href={urlFichaCnes(e.id)}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="font-medium text-brand hover:underline"
                            >
                              {e.cnes} ↗
                            </a>
                            {l.estabelecimentos.length > 1 && (
                              <span className="ml-1 text-foreground/50">atualizado {dataBr(e.ultima_atualizacao)}</span>
                            )}
                            {e.desativado && (
                              <span className="ml-1 text-danger">
                                desativado{e.motivo_desativacao ? ` (${e.motivo_desativacao.toLowerCase()})` : ""}
                              </span>
                            )}
                          </div>
                        ))
                      )}
                    </td>
                    <td className="px-3 py-2.5 text-foreground/80">{dataBr(l.ultimaAtualizacao)}</td>
                    <td className="px-3 py-2.5 text-foreground/80">{dataBr(l.vencimento)}</td>
                    <td
                      className={cn(
                        "px-3 py-2.5 text-xs font-medium",
                        l.situacao === "VENCIDO" ? "text-danger" : l.situacao === "VENCENDO" ? "text-warning" : "text-foreground/60",
                      )}
                    >
                      {l.situacao === "VENCIDO" || l.situacao === "VENCENDO" || l.situacao === "EM_DIA" ? textoDias(l.dias) : "—"}
                    </td>
                    <td className="px-3 py-2.5">
                      <span
                        className={cn(
                          "rounded-full px-2.5 py-0.5 text-xs font-medium",
                          STATUS_PILL_CLASSES[SITUACAO_CNES[l.situacao].tone],
                        )}
                      >
                        {SITUACAO_CNES[l.situacao].label}
                      </span>
                      {l.falha && (
                        <div className="mt-1 max-w-48 text-[11px] text-warning">Última consulta falhou: {l.falha}</div>
                      )}
                    </td>
                    <td className="px-4 py-2.5 text-right">
                      <div className="flex items-start justify-end gap-3">
                        {l.renovacaoId ? (
                          <Link
                            href={`/legalizacao/processos/${l.renovacaoId}`}
                            className="text-xs font-medium text-brand hover:underline"
                          >
                            Ver renovação
                          </Link>
                        ) : (
                          podeEditar &&
                          (l.situacao === "VENCIDO" || l.situacao === "VENCENDO") && (
                            <RenovarButton companyId={l.companyId} tipoId={painel.tipoId} />
                          )
                        )}
                        <ConsultarCnesButton companyId={l.companyId} />
                        {l.situacao === "SEM_CNES" && <NaoSeAplicaButton companyId={l.companyId} tipoId={painel.tipoId} />}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </div>
  );
}
