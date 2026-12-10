import Link from "next/link";
import { createClient } from "@/lib/supabase/server";
import { Card } from "@/components/ui/Card";
import { Alert } from "@/components/ui/Alert";
import { competenciaPadrao, formatarCompetencia, relatoriosDaEmpresa } from "@/lib/personalizacao/registro";
import { buscarMeses, nomesDosPerfis } from "@/lib/personalizacao/dados";

export const metadata = { title: "Personalização — Painel SOMA" };

export default async function PersonalizacaoPage(props: PageProps<"/admin/empresas/[companyId]/personalizacao">) {
  const { companyId } = await props.params;
  const relatorios = relatoriosDaEmpresa(companyId);

  if (relatorios.length === 0) {
    return (
      <Card className="p-8 text-center">
        <p className="text-sm font-medium text-foreground">Esta empresa não tem relatório personalizado.</p>
        <p className="mt-1 text-sm text-foreground/55">
          Relatórios sob medida são criados por cliente, conforme a demanda.
        </p>
      </Card>
    );
  }

  const supabase = await createClient();
  const base = `/admin/empresas/${companyId}/personalizacao`;
  const padrao = competenciaPadrao();

  const listas = await Promise.all(
    relatorios.map(async (r) => {
      try {
        return { r, meses: await buscarMeses(supabase, companyId, r.slug), erro: null as string | null };
      } catch (e) {
        return { r, meses: [], erro: (e as Error).message };
      }
    }),
  );
  const nomes = await nomesDosPerfis(
    supabase,
    listas.flatMap((l) => l.meses.map((m) => m.atualizado_por)),
  );

  return (
    <div className="flex flex-col gap-4">
      {listas.map(({ r, meses, erro }) => (
        <Card key={r.slug} className="p-5">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <h2 className="text-base font-semibold text-foreground">{r.titulo}</h2>
              <p className="mt-0.5 max-w-2xl text-sm text-foreground/60">{r.descricao}</p>
            </div>
            <Link
              href={`${base}/${r.slug}?competencia=${padrao}`}
              className="rounded-lg bg-brand px-4 py-2 text-sm font-medium text-brand-foreground hover:bg-brand-hover"
            >
              Abrir {formatarCompetencia(padrao)}
            </Link>
          </div>

          {erro ? (
            <div className="mt-4">
              <Alert tone="danger">Não foi possível ler os meses gravados: {erro}</Alert>
            </div>
          ) : meses.length === 0 ? (
            <p className="mt-4 text-sm text-foreground/55">Nenhum mês montado ainda.</p>
          ) : (
            <table className="mt-4 w-full text-sm">
              <thead>
                <tr className="border-b border-border text-left text-xs uppercase tracking-wide text-foreground/50">
                  <th className="py-2 font-medium">Competência</th>
                  <th className="py-2 font-medium">Situação</th>
                  <th className="py-2 font-medium">Última alteração</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {meses.map((m) => (
                  <tr key={m.id} className="border-b border-border/60 last:border-0">
                    <td className="py-2 font-medium">{formatarCompetencia(m.competencia)}</td>
                    <td className="py-2">
                      <span
                        className={
                          m.status === "PRONTO"
                            ? "rounded-full bg-emerald-100 px-2 py-0.5 text-xs font-medium text-emerald-800"
                            : "rounded-full bg-amber-100 px-2 py-0.5 text-xs font-medium text-amber-800"
                        }
                      >
                        {m.status === "PRONTO" ? "Pronto" : "Rascunho"}
                      </span>
                    </td>
                    <td className="py-2 text-foreground/60">
                      {new Date(m.atualizado_em).toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo" })}
                      {m.atualizado_por && nomes.get(m.atualizado_por) ? ` · ${nomes.get(m.atualizado_por)}` : ""}
                    </td>
                    <td className="py-2 text-right">
                      <Link href={`${base}/${r.slug}?competencia=${m.competencia}`} className="text-brand hover:underline">
                        Abrir
                      </Link>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </Card>
      ))}
    </div>
  );
}
