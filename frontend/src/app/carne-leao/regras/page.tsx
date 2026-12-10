import { createClient } from "@/lib/supabase/server";
import { temPermissao } from "@/lib/auth";
import { Card } from "@/components/ui/Card";
import { NOME_ANALISTA } from "@/lib/carne-leao/comum";
import { carregarContas } from "@/lib/carne-leao/processar";
import { clientesPf, nomesPerfis } from "@/lib/carne-leao/painel";
import { DesativarRegra } from "./DesativarRegra";

export const metadata = { title: "Carnê-Leão — Regras" };

export default async function RegrasPage() {
  const db = await createClient();
  const [{ data: regras }, contas, clientes, podeEditar] = await Promise.all([
    db.from("carne_leao_regras").select("id, company_id, contraparte_documento, nome_contem, valor, conta_id, descricao, usos, criada_por, created_at").eq("ativa", true).order("created_at", { ascending: false }),
    carregarContas(db),
    clientesPf(db),
    temPermissao("carne_leao.editar"),
  ]);
  const porConta = new Map(contas.map((c) => [c.id, c]));
  const porCliente = new Map(clientes.map((c) => [c.id, c.nome]));
  const nomes = await nomesPerfis(db, (regras ?? []).map((r) => r.criada_por as string | null));
  return (
    <div className="flex flex-col gap-4">
      <div>
        <h1 className="text-xl font-semibold">Regras aprendidas</h1>
        <p className="text-sm text-foreground/60">
          Cada vez que a equipe corrige um lançamento e marca &quot;virar regra&quot;, ela entra aqui. Regras são aplicadas antes do {NOME_ANALISTA}, sem custo, e confirmam o lançamento sozinhas.
        </p>
      </div>
      <Card className="divide-y divide-border">
        {(regras ?? []).map((r) => {
          const conta = porConta.get(r.conta_id as string);
          return (
            <div key={r.id as string} className="flex flex-wrap items-center gap-3 px-4 py-2.5 text-sm">
              <div className="min-w-0 flex-1">
                <div className="font-medium">{(r.descricao as string) || (r.nome_contem as string) || (r.contraparte_documento as string)}</div>
                <div className="text-xs text-foreground/55">
                  {r.contraparte_documento ? `documento ${r.contraparte_documento}` : `nome contém "${r.nome_contem}"`}
                  {r.valor != null ? ` · só R$ ${Number(r.valor).toFixed(2)}` : ""} · {r.company_id ? porCliente.get(r.company_id as string) ?? "cliente" : "todos os clientes"} · por{" "}
                  {r.criada_por ? (nomes.get(r.criada_por as string) ?? "—") : "—"}
                </div>
              </div>
              <span className="text-xs">→ {conta?.descricao ?? "conta removida"}</span>
              <span className="w-16 text-right text-xs text-foreground/50">{Number(r.usos)} uso(s)</span>
              {podeEditar && <DesativarRegra id={r.id as string} />}
            </div>
          );
        })}
        {!regras?.length && <div className="p-6 text-center text-sm text-foreground/60">Nenhuma regra ainda. Elas nascem das correções da equipe no mês do cliente.</div>}
      </Card>
    </div>
  );
}
