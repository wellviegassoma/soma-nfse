import Link from "next/link";
import { Card } from "@/components/ui/Card";
import { requirePermissao } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { anoCampanhaPadrao, previaCampanha } from "@/lib/conselho-classe";
import { BotoesGerar } from "./BotoesGerar";

export const metadata = { title: "Gerar obrigações — Conselho de Classe" };
// Atualizar os dados da Receita roda a carteira na BrasilAPI.
export const maxDuration = 300;

export default async function GerarPage(props: PageProps<"/legalizacao/conselho/gerar">) {
  await requirePermissao("legalizacao.editar");
  const sp = await props.searchParams;
  const ano = Number(Array.isArray(sp.ano) ? sp.ano[0] : sp.ano) || anoCampanhaPadrao();
  const db = await createClient();
  const [previa, { data: leitura }] = await Promise.all([
    previaCampanha(ano),
    db.from("empresa_receita_cnpj").select("consultado_em").order("consultado_em", { ascending: true }).limit(1),
  ]);
  const maisAntiga = leitura?.[0]?.consultado_em as string | undefined;

  const grupos = {
    CONFIRMAR: previa.linhas.filter((l) => l.sugestao === "CONFIRMAR"),
    VERIFICAR: previa.linhas.filter((l) => l.sugestao === "VERIFICAR"),
    DISPENSAR: previa.linhas.filter((l) => l.sugestao === "DISPENSAR"),
  };

  return (
    <div className="flex flex-col gap-5">
      <div>
        <Link href={`/legalizacao/conselho?ano=${ano}`} className="text-sm text-foreground/60 hover:underline">
          ← Conselho de Classe {ano}
        </Link>
        <h1 className="mt-1 text-xl font-semibold text-foreground">Gerar obrigações de {ano}</h1>
        <p className="text-sm text-foreground/60">
          Cria uma linha para cada PJ ativa: uma por conselho, ou uma &quot;sem conselho&quot; para analisar e dispensar. Todas
          começam no passo 1 (Análise). Gerar de novo só acrescenta o que falta.
        </p>
      </div>

      <Card className="flex flex-wrap items-center justify-between gap-3 p-4 text-sm">
        <div>
          <div className="font-medium">Dados da Receita (CNAEs e sócios)</div>
          <div className="text-xs text-foreground/60">
            {maisAntiga
              ? `Leitura mais antiga: ${new Date(maisAntiga).toLocaleDateString("pt-BR")}`
              : "Nenhuma empresa lida ainda — atualize antes de gerar."}
            {previa.semReceita > 0 && ` · ${previa.semReceita} empresa(s) sem leitura`}
          </div>
        </div>
        <BotoesGerar ano={ano} total={previa.linhas.length} so="receita" />
      </Card>

      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <Resumo rotulo="A criar" valor={previa.linhas.length} />
        <Resumo rotulo="Sugestão: confirmar" valor={grupos.CONFIRMAR.length} />
        <Resumo rotulo="Verificar" valor={grupos.VERIFICAR.length} />
        <Resumo rotulo="Sugestão: dispensar" valor={grupos.DISPENSAR.length} />
      </div>

      <Card className="p-4 text-sm">
        <div className="mb-2 font-medium">Por conselho</div>
        <div className="flex flex-wrap gap-2">
          {Object.entries(previa.porConselho)
            .sort((a, b) => b[1] - a[1])
            .map(([k, n]) => (
              <span key={k} className="rounded-full border border-border px-3 py-1 text-xs">
                {k} {n}
              </span>
            ))}
        </div>
        {previa.calendariosFaltando.length > 0 && (
          <p className="mt-3 rounded-md bg-warning-soft px-3 py-2 text-xs text-warning">
            Sem calendário em {ano}: {previa.calendariosFaltando.join(", ")}. Dá para gerar assim e{" "}
            <Link href="/legalizacao/conselho/calendarios" className="underline">
              preencher depois
            </Link>
            .
          </p>
        )}
        {previa.jaGeradas > 0 && (
          <p className="mt-3 text-xs text-foreground/60">{previa.jaGeradas} obrigação(ões) de {ano} já existem e não serão tocadas.</p>
        )}
      </Card>

      {previa.linhas.length > 0 && (
        <>
          {previa.semReceita > 10 ? (
            <p className="rounded-md bg-warning-soft px-3 py-2 text-sm text-warning">
              {previa.semReceita} empresas ainda sem leitura da Receita: sem os CNAEs, elas entrariam como &quot;sem
              conselho&quot;. Clique em &quot;Atualizar dados da Receita&quot; (de novo, se parar no meio) antes de gerar.
            </p>
          ) : (
            <BotoesGerar ano={ano} total={previa.linhas.length} so="gerar" />
          )}
          {(["VERIFICAR", "CONFIRMAR", "DISPENSAR"] as const).map((g) =>
            grupos[g].length ? (
              <Card key={g} className="overflow-hidden">
                <div className="border-b border-border px-4 py-2 text-sm font-semibold">
                  {g === "CONFIRMAR" ? "Sugestão: confirmar" : g === "VERIFICAR" ? "Verificar na análise" : "Sugestão: dispensar"} ·{" "}
                  {grupos[g].length}
                </div>
                <div className="max-h-96 overflow-y-auto">
                  <table className="w-full text-xs">
                    <tbody className="divide-y divide-border">
                      {grupos[g].map((l, i) => (
                        <tr key={`${l.companyId}-${l.conselho}-${i}`}>
                          <td className="px-4 py-1.5">
                            {l.codigo && <span className="mr-1 text-foreground/40">#{l.codigo}</span>}
                            {l.empresa}
                          </td>
                          <td className="px-3 py-1.5 font-medium">{l.conselho ?? "—"}</td>
                          <td className="px-3 py-1.5 text-foreground/60">{l.alertas.join("; ")}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </Card>
            ) : null,
          )}
        </>
      )}
    </div>
  );
}

function Resumo({ rotulo, valor }: { rotulo: string; valor: number }) {
  return (
    <Card className="p-4">
      <div className="text-2xl font-semibold">{valor}</div>
      <div className="text-xs text-foreground/60">{rotulo}</div>
    </Card>
  );
}
