import Link from "next/link";
import { createClient } from "@/lib/supabase/server";
import { temPermissao } from "@/lib/auth";
import { Card } from "@/components/ui/Card";
import { OCUPACOES } from "@/lib/carne-leao/comum";
import { clientesPf, nomesPerfis } from "@/lib/carne-leao/painel";
import { ParticipaToggle } from "./ParticipaToggle";

export const metadata = { title: "Carnê-Leão — Clientes" };

export default async function ClientesCarneLeaoPage() {
  const db = await createClient();
  const [clientes, podeEditar, { data: depara }] = await Promise.all([
    clientesPf(db),
    temPermissao("carne_leao.editar"),
    db.from("carne_leao_depara").select("company_id, codigo_ecac"),
  ]);
  const perfis = await nomesPerfis(db, clientes.map((c) => c.responsavelId));
  const dp = new Map<string, { total: number; faltam: number }>();
  for (const d of depara ?? []) {
    const a = dp.get(d.company_id as string) ?? { total: 0, faltam: 0 };
    dp.set(d.company_id as string, { total: a.total + 1, faltam: a.faltam + (d.codigo_ecac ? 0 : 1) });
  }
  return (
    <div className="flex flex-col gap-4">
      <div>
        <h1 className="text-xl font-semibold">Clientes do Carnê-Leão</h1>
        <p className="text-sm text-foreground/60">
          Todo cliente pessoa física ativo entra aqui sozinho. Desmarque quem não faz Carnê-Leão. Em cada cliente: ocupação, responsável e o de-para do plano de contas no eCAC.
        </p>
      </div>
      <Card className="divide-y divide-border">
        {clientes.map((c) => {
          const d = dp.get(c.id);
          return (
            <div key={c.id} className="flex flex-wrap items-center gap-3 px-4 py-2.5 text-sm">
              <ParticipaToggle companyId={c.id} participa={c.participa} disabled={!podeEditar} cliente={c} />
              <Link href={`/carne-leao/clientes/${c.id}`} className={`min-w-0 flex-1 truncate font-medium hover:text-brand ${c.participa ? "" : "text-foreground/45 line-through"}`}>
                {c.nome}
                {c.documento && <span className="ml-2 text-xs font-normal tabular-nums text-foreground/50">{c.documento}</span>}
              </Link>
              <span className="w-36 text-xs text-foreground/60">{OCUPACOES.find((o) => o.codigo === c.codigoOcupacao)?.rotulo ?? (c.codigoOcupacao ? `ocupação ${c.codigoOcupacao}` : "ocupação —")}</span>
              <span className="w-28 text-xs text-foreground/60">{c.responsavelId ? (perfis.get(c.responsavelId) ?? "—") : "sem responsável"}</span>
              <span className="w-44 text-xs text-foreground/60">
                {!d ? "plano SOMA padrão" : d.faltam ? <span className="text-amber-700">de-para: {d.faltam} conta(s) a criar</span> : `de-para próprio (${d.total})`}
              </span>
            </div>
          );
        })}
        {!clientes.length && <div className="p-6 text-center text-sm text-foreground/60">Nenhum cliente pessoa física ativo.</div>}
      </Card>
    </div>
  );
}
