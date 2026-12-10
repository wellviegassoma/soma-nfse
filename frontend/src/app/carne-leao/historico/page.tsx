import { createClient } from "@/lib/supabase/server";
import { temPermissao } from "@/lib/auth";
import { mesCorrenteBrasilia } from "@/lib/competencia";
import { gradeAno } from "@/lib/carne-leao/painel";
import { HistoricoView } from "./HistoricoView";

export const metadata = { title: "Carnê-Leão — Histórico" };

export default async function HistoricoPage(props: PageProps<"/carne-leao/historico">) {
  const sp = await props.searchParams;
  const anoAtual = Number(mesCorrenteBrasilia().slice(0, 4));
  const pedido = Number(typeof sp.ano === "string" ? sp.ano : NaN);
  const ano = pedido >= 2020 && pedido <= anoAtual ? pedido : anoAtual;
  const db = await createClient();
  const [grade, podeEditar] = await Promise.all([gradeAno(db, ano), temPermissao("carne_leao.editar")]);
  return <HistoricoView ano={ano} anoAtual={anoAtual} grade={grade} podeEditar={podeEditar} />;
}
