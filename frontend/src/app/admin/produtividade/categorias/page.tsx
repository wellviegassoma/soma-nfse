import { requirePermissao } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { listarEquipe } from "@/lib/tarefas";
import { Card } from "@/components/ui/Card";
import { Alert } from "@/components/ui/Alert";
import { cn } from "@/lib/cn";
import { CLASSE_COR, CLASSE_ROTULO, diaBrasilia, duracao, somarDias, type Classe } from "@/lib/produtividade";
import { ClassificarBotoes, NovaExclusao, NovaRegra, RegraControles, RemoverExclusao } from "./Controles";

export const metadata = { title: "Categorias — Produtividade — Painel SOMA" };

function agoraMs() {
  return Date.now();
}

type RegraLinha = { id: string; tipo: "programa" | "dominio"; valor: string; classe: Exclude<Classe, "nao_classificado">; user_id: string | null };
type ExclusaoLinha = { id: string; tipo: "programa" | "dominio" | "titulo"; valor: string; ocultar: boolean; observacao: string | null };
type Uso = { programa: string | null; dominio: string | null; classe: Classe; segundos: number; pessoas: number };

const TIPO_ROTULO = { programa: "Programa", dominio: "Site", titulo: "Título contém" } as const;

/**
 * Produtividade → Categorias: o que conta como produtivo, improdutivo ou
 * neutro, a fila do que ainda não tem regra e a lista do que nunca é capturado.
 * A classe é aplicada na leitura: mudar uma regra reclassifica o histórico.
 */
export default async function CategoriasPage() {
  await requirePermissao("produtividade.ver");
  const supabase = await createClient();
  const hoje = diaBrasilia(agoraMs());
  const [regrasR, exclusoesR, usoR, equipe] = await Promise.all([
    supabase.from("produtividade_regras").select("id, tipo, valor, classe, user_id").order("valor").limit(5000),
    supabase.from("produtividade_exclusoes").select("id, tipo, valor, ocultar, observacao").order("tipo").order("valor").limit(5000),
    supabase.rpc("produtividade_uso", { p_inicio: somarDias(hoje, -13), p_fim: hoje }),
    listarEquipe(),
  ]);
  const erro = regrasR.error?.message ?? exclusoesR.error?.message ?? usoR.error?.message ?? null;
  if (erro) {
    return (
      <Alert>
        Não consegui ler as categorias ({erro}). Se for a primeira vez, falta aplicar a migration
        <code className="mx-1">20261227150000_fase_ed_produtividade_categorias_prints.sql</code>.
      </Alert>
    );
  }
  const regras = (regrasR.data ?? []) as RegraLinha[];
  const exclusoes = (exclusoesR.data ?? []) as ExclusaoLinha[];
  const nomes = new Map(equipe.map((e) => [e.id, e.nome]));
  const fila = ((usoR.data ?? []) as Uso[])
    .filter((u) => u.classe === "nao_classificado" && Number(u.segundos) >= 60)
    .sort((a, b) => Number(b.segundos) - Number(a.segundos))
    .slice(0, 50);
  const classes: Exclude<Classe, "nao_classificado">[] = ["produtivo", "improdutivo", "neutro"];

  return (
    <div className="flex flex-col gap-6">
      <div>
        <h1 className="text-xl font-semibold text-foreground">Categorias</h1>
        <p className="text-sm text-foreground/60">
          Print só acontece em uso improdutivo. O que não tem regra fica como não classificado e não gera print.
        </p>
      </div>

      <Card className="overflow-x-auto">
        <div className="border-b border-border px-4 py-3">
          <h2 className="text-sm font-semibold text-foreground/80">Não classificados — últimos 14 dias</h2>
          <p className="text-xs text-foreground/55">Do mais usado para o menos. Classificar aqui cria a regra para todos.</p>
        </div>
        {fila.length === 0 ? (
          <p className="px-4 py-6 text-sm text-foreground/50">Nada pendente.</p>
        ) : (
          <table className="w-full text-sm">
            <tbody>
              {fila.map((u) => {
                const tipo = u.dominio ? "dominio" : "programa";
                const valor = (u.dominio ?? u.programa ?? "") as string;
                return (
                  <tr key={`${tipo}:${valor}`} className="border-b border-border/60 last:border-0">
                    <td className="px-4 py-2.5">
                      <span className="font-medium text-foreground">{valor}</span>
                      <span className="ml-2 text-xs text-foreground/45">{TIPO_ROTULO[tipo]}</span>
                    </td>
                    <td className="px-4 py-2.5 text-right tabular-nums text-foreground/65">{duracao(Number(u.segundos))}</td>
                    <td className="px-4 py-2.5 text-right text-xs text-foreground/50">
                      {u.pessoas} {Number(u.pessoas) === 1 ? "pessoa" : "pessoas"}
                    </td>
                    <td className="px-4 py-2.5 text-right">{valor && <ClassificarBotoes tipo={tipo} valor={valor} />}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </Card>

      <Card className="flex flex-col gap-4 p-4">
        <div>
          <h2 className="text-sm font-semibold text-foreground/80">Regras</h2>
          <p className="text-xs text-foreground/55">
            Site vale também para os subdomínios; a regra mais específica ganha. Regra de uma pessoa ganha da regra geral.
          </p>
        </div>
        <NovaRegra equipe={equipe} />
        <div className="grid gap-4 lg:grid-cols-3">
          {classes.map((classe) => {
            const lista = regras.filter((r) => r.classe === classe);
            return (
              <div key={classe} className="rounded-lg border border-border">
                <div className={cn("border-b border-border px-3 py-2 text-sm font-semibold", CLASSE_COR[classe].texto)}>
                  {CLASSE_ROTULO[classe]} <span className="font-normal text-foreground/45">({lista.length})</span>
                </div>
                <ul className="max-h-[420px] divide-y divide-border/60 overflow-auto">
                  {lista.map((r) => (
                    <li key={r.id} className="flex items-center justify-between gap-2 px-3 py-1.5 text-sm">
                      <span className="min-w-0 truncate" title={r.valor}>
                        {r.valor}
                        <span className="ml-1.5 text-xs text-foreground/40">{TIPO_ROTULO[r.tipo]}</span>
                        {r.user_id && <span className="ml-1.5 text-xs text-brand">só {nomes.get(r.user_id) ?? "uma pessoa"}</span>}
                      </span>
                      <RegraControles id={r.id} tipo={r.tipo} valor={r.valor} classe={r.classe} userId={r.user_id} />
                    </li>
                  ))}
                  {lista.length === 0 && <li className="px-3 py-3 text-sm text-foreground/45">Nenhuma regra.</li>}
                </ul>
              </div>
            );
          })}
        </div>
      </Card>

      <Card className="flex flex-col gap-4 p-4">
        <div>
          <h2 className="text-sm font-semibold text-foreground/80">Nunca capturar</h2>
          <p className="text-xs text-foreground/55">
            Vale acima de qualquer classe. Com &ldquo;ocultar&rdquo;, o agente nem envia o nome do programa, o título ou o endereço: o tempo
            aparece só como &ldquo;(privado)&rdquo;. Janela anônima do Chrome não é detectável; a do Edge é.
          </p>
        </div>
        <NovaExclusao />
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b border-border text-left text-xs text-foreground/55">
              <th className="px-3 py-2 font-medium">Item</th>
              <th className="px-3 py-2 font-medium">Tipo</th>
              <th className="px-3 py-2 font-medium">Efeito</th>
              <th className="px-3 py-2 font-medium">Observação</th>
              <th className="px-3 py-2" />
            </tr>
          </thead>
          <tbody>
            {exclusoes.map((e) => (
              <tr key={e.id} className="border-b border-border/60 last:border-0">
                <td className="px-3 py-1.5 font-medium text-foreground">{e.valor}</td>
                <td className="px-3 py-1.5 text-foreground/65">{TIPO_ROTULO[e.tipo]}</td>
                <td className="px-3 py-1.5 text-foreground/65">{e.ocultar ? "Sem print e sem registro do nome" : "Sem print (uso registrado)"}</td>
                <td className="px-3 py-1.5 text-foreground/50">{e.observacao ?? ""}</td>
                <td className="px-3 py-1.5 text-right">
                  <RemoverExclusao id={e.id} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </Card>
    </div>
  );
}
