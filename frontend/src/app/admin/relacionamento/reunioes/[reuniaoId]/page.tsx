import { notFound } from "next/navigation";
import { requireRelacionamentoAccess, requireUser, temPermissao } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { listarEquipeRelacionamento } from "@/lib/relacionamento";
import { carregarReuniao, opcoesRevisao } from "@/lib/relacionamento-reunioes";
import { RevisaoReuniao } from "./RevisaoReuniao";

export const metadata = { title: "Revisar reunião — Painel SOMA" };

export default async function RevisaoReuniaoPage(props: PageProps<"/admin/relacionamento/reunioes/[reuniaoId]">) {
  await requireRelacionamentoAccess();
  const user = await requireUser();
  const { reuniaoId } = await props.params;
  if (!/^[0-9a-f-]{36}$/i.test(reuniaoId)) notFound();
  const reuniao = await carregarReuniao(reuniaoId);
  if (!reuniao) notFound();

  const supabase = await createClient();
  const [{ departamentos }, equipe, podeFicha, fichas] = await Promise.all([
    opcoesRevisao(),
    listarEquipeRelacionamento(),
    temPermissao("relacionamento.ficha"),
    reuniao.empresas.length
      ? supabase.from("rel_empresa_ficha").select("responsavel_id").in("company_id", reuniao.empresas.map((e) => e.id))
      : Promise.resolve({ data: [] as { responsavel_id: string | null }[] }),
  ]);
  const ehResponsavel = (fichas.data ?? []).some((f) => f.responsavel_id === user.id);

  return (
    <RevisaoReuniao
      reuniao={reuniao}
      podeRevisar={podeFicha || ehResponsavel}
      podeReprocessar={podeFicha}
      opcoes={{
        empresas: reuniao.empresas.map((e) => ({ id: e.id, nome: `${e.codigo ? `#${e.codigo} ` : ""}${e.nome}` })),
        departamentos,
        equipe,
      }}
    />
  );
}
