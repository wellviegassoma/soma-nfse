import { createClient } from "@/lib/supabase/server";
import { isSomaStaff, temPermissao } from "@/lib/auth";
import { mesAnteriorBrasilia } from "@/lib/competencia";
import { validaCompetencia } from "@/lib/carne-leao/comum";
import { montarPainel } from "@/lib/carne-leao/painel";
import { PainelCarneLeao } from "./PainelCarneLeao";

export const metadata = { title: "Carnê-Leão — Painel" };

export default async function PainelCarneLeaoPage(props: PageProps<"/carne-leao">) {
  const sp = await props.searchParams;
  const pedida = typeof sp.competencia === "string" ? sp.competencia : null;
  const competencia = validaCompetencia(pedida) ? pedida : mesAnteriorBrasilia();
  const db = await createClient();
  const [painel, podeEditar, staff] = await Promise.all([montarPainel(db, competencia), temPermissao("carne_leao.editar"), isSomaStaff()]);
  return <PainelCarneLeao painel={painel} podeEditar={podeEditar} podeBuscarNotas={staff} />;
}
