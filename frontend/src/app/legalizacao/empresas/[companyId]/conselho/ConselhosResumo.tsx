import Link from "next/link";
import { Card } from "@/components/ui/Card";
import { createClient } from "@/lib/supabase/server";
import { PASSO_LABEL, rotuloConselho, type PassoOuFim } from "@/lib/conselho-classe-regras";

/** Bloco "Conselho de classe" na ficha da empresa (Legalização). */
export async function ConselhosResumo({ companyId }: { companyId: string }) {
  const db = await createClient();
  const [{ data: conselhos }, { data: ciclos }] = await Promise.all([
    db.from("empresa_conselhos").select("id, sigla, uf, nome_outro, inscricao, confirmado_em").eq("company_id", companyId).eq("ativo", true),
    db
      .from("legalizacao_ciclos")
      .select("id, periodo, passo, empresa_conselho_id")
      .eq("company_id", companyId)
      .eq("tipo", "CONSELHO")
      .order("periodo", { ascending: false })
      .limit(6),
  ]);
  const ultimoAno = ciclos?.[0]?.periodo as number | undefined;
  const doAno = (ciclos ?? []).filter((c) => c.periodo === ultimoAno);

  return (
    <Card className="p-5">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-sm font-semibold text-foreground/70">Conselho de classe</h2>
        <Link href={`/legalizacao/empresas/${companyId}/conselho`} className="text-xs font-medium text-brand hover:underline">
          Gerenciar e histórico →
        </Link>
      </div>
      {(conselhos ?? []).length === 0 ? (
        <p className="text-sm text-foreground/50">Nenhum conselho cadastrado.</p>
      ) : (
        <div className="flex flex-wrap gap-3">
          {(conselhos ?? []).map((c) => {
            const ciclo = doAno.find((x) => x.empresa_conselho_id === c.id);
            return (
              <div key={c.id} className="rounded-lg border border-border px-3 py-2 text-sm">
                <div className="font-semibold">
                  {rotuloConselho(c)}
                  {!c.confirmado_em && <span className="ml-2 text-xs font-normal text-warning">sugerido</span>}
                </div>
                <div className="text-xs text-foreground/60">
                  {c.inscricao ? `PJ ${c.inscricao}` : "sem nº"}
                  {ciclo && (
                    <>
                      {" · "}
                      <Link href={`/legalizacao/conselho?ano=${ciclo.periodo}&p=todos&item=${ciclo.id}`} className="text-brand hover:underline">
                        {ciclo.periodo}: {PASSO_LABEL[ciclo.passo as PassoOuFim]}
                      </Link>
                    </>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </Card>
  );
}
