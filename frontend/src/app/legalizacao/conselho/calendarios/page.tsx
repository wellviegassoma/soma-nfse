import Link from "next/link";
import { Card } from "@/components/ui/Card";
import { createClient } from "@/lib/supabase/server";
import { temPermissao } from "@/lib/auth";
import { anoCampanhaPadrao, listarSiglasConselho, type Calendario } from "@/lib/conselho-classe";
import { dataBr, rotuloSigla } from "@/lib/conselho-classe-regras";
import { CalendarioForm } from "./CalendarioForm";

export const metadata = { title: "Calendários — Conselho de Classe" };

export default async function CalendariosPage() {
  const db = await createClient();
  const [{ data }, podeEditar, siglas] = await Promise.all([
    db.from("conselho_calendarios").select("*").order("ano", { ascending: false }).order("sigla"),
    temPermissao("legalizacao.editar"),
    listarSiglasConselho(),
  ]);
  const cal = (data ?? []) as Calendario[];
  const anos = [...new Set(cal.map((c) => c.ano))];
  const anoPadrao = anoCampanhaPadrao();

  return (
    <div className="flex flex-col gap-5">
      <div>
        <Link href="/legalizacao/conselho" className="text-sm text-foreground/60 hover:underline">
          ← Conselho de Classe
        </Link>
        <h1 className="mt-1 text-xl font-semibold text-foreground">Calendários dos conselhos</h1>
        <p className="text-sm text-foreground/60">
          Vencimento da anuidade PJ e, quando o conselho tiver, a janela do pedido de redução. As datas mudam todo ano: cadastre
          um por conselho, UF e ano.
        </p>
      </div>

      {podeEditar && (
        <Card className="p-5">
          <div className="mb-3 text-sm font-semibold">Novo calendário</div>
          <CalendarioForm anoPadrao={anoPadrao} siglas={siglas} />
        </Card>
      )}

      {anos.length === 0 && <Card className="p-8 text-center text-sm text-foreground/50">Nenhum calendário ainda.</Card>}
      {anos.map((ano) => (
        <Card key={ano} className="overflow-hidden">
          <div className="border-b border-border px-4 py-2 text-sm font-semibold">{ano}</div>
          <div className="divide-y divide-border">
            {cal
              .filter((c) => c.ano === ano)
              .map((c) => (
                <details key={c.id} className="group px-4 py-3">
                  <summary className="flex cursor-pointer flex-wrap items-center gap-x-6 gap-y-1 text-sm">
                    <span className="w-40 font-semibold">
                      {c.nome ?? rotuloSigla(c.sigla)} <span className="font-normal text-foreground/50">{rotuloSigla(c.sigla)}-{c.uf}</span>
                    </span>
                    <span>Vence {dataBr(c.vencimento)}</span>
                    <span className="text-foreground/60">
                      {c.reducao_inicio ? `Redução ${dataBr(c.reducao_inicio)} a ${dataBr(c.reducao_fim)}` : "Sem redução"}
                    </span>
                    {podeEditar && <span className="ml-auto text-xs text-brand group-open:hidden">Editar</span>}
                  </summary>
                  {podeEditar && (
                    <div className="mt-3">
                      <CalendarioForm anoPadrao={anoPadrao} atual={c} siglas={siglas} />
                    </div>
                  )}
                </details>
              ))}
          </div>
        </Card>
      ))}
    </div>
  );
}
