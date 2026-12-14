import Link from "next/link";
import { notFound } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { carregarBasesReforma, CUSTOS_CREDITAVEIS_PADRAO, B2B_PADRAO } from "@/lib/reforma-tributaria/dados";
import { NOMES_CCLASSTRIB } from "@/lib/ibscbs-correlacao";
import { TAX_REGIME_LABELS } from "@/lib/types";
import { competenciasRbt12 } from "@/lib/faturamento";
import { mesCorrenteBrasilia } from "@/lib/competencia";
import { entradaPessoaFisica, entradaPessoaFisicaNotas } from "@/lib/reforma-tributaria/analise";
import { montarComunicado, textoComunicado } from "@/lib/reforma-tributaria/comunicado";
import { SimuladorEmpresa } from "./SimuladorEmpresa";
import { SimuladorPessoaFisica } from "./SimuladorPessoaFisica";
import { FaturamentoMensal } from "./FaturamentoMensal";
import { GrupoDecisao } from "./GrupoDecisao";
import { resumoMembro, totalGrupo } from "@/lib/reforma-tributaria/grupo";

export const metadata = { title: "Simulador da Reforma — Painel SOMA" };

function lerPercentual(v: string | string[] | undefined, padrao: number) {
  const n = typeof v === "string" ? Number(v.replace(",", ".")) : NaN;
  return Number.isFinite(n) && n >= 0 && n <= 100 ? n / 100 : padrao;
}

export default async function SimuladorEmpresaPage(props: PageProps<"/admin/reforma-tributaria/[companyId]">) {
  const { companyId } = await props.params;
  const sp = await props.searchParams;
  const supabase = await createClient();
  const [base] = await carregarBasesReforma(supabase, {
    companyId,
    custosCreditaveisPct: lerPercentual(sp.custos, CUSTOS_CREDITAVEIS_PADRAO),
    percentualB2b: lerPercentual(sp.b2b, B2B_PADRAO),
  });
  if (!base) notFound();
  // Grupo de decisão: carrega os outros membros para o quadro em conjunto.
  const opcoesBase = {
    custosCreditaveisPct: lerPercentual(sp.custos, CUSTOS_CREDITAVEIS_PADRAO),
    percentualB2b: lerPercentual(sp.b2b, B2B_PADRAO),
  };
  const outros = base.grupo
    ? (
        await Promise.all(
          base.grupo.membros
            .filter((id) => id !== base.id)
            .map((id) => carregarBasesReforma(supabase, { companyId: id, ...opcoesBase })),
        )
      ).flat()
    : [];
  const ANO_GRUPO = 2027;
  const membrosGrupo = [base, ...outros]
    .map((b) => resumoMembro(b, ANO_GRUPO))
    .sort((a, b) => (a.codigo ?? "").localeCompare(b.codigo ?? "", "pt-BR", { numeric: true }));
  // Lista leve de clientes para a busca do grupo (nome ou código).
  const [{ data: listaClientes }, { data: membrosOutros }] = await Promise.all([
    supabase.from("companies").select("id, codigo_cliente, trade_name, legal_name").eq("ativa", true),
    supabase.from("reforma_grupo_membros").select("company_id, grupo:reforma_grupos(nome)"),
  ]);
  // Quem já está em algum grupo de decisão (para marcar em cinza na busca).
  const grupoDe = new Map<string, string>();
  for (const m of (membrosOutros ?? []) as { company_id: string; grupo: { nome: string } | { nome: string }[] | null }[]) {
    grupoDe.set(m.company_id, (Array.isArray(m.grupo) ? m.grupo[0]?.nome : m.grupo?.nome) ?? "outro grupo");
  }
  const clientesBusca = (listaClientes ?? [])
    .filter((c) => c.id !== base.id && !base.grupo?.membros.includes(c.id as string))
    .map((c) => ({
      id: c.id as string,
      codigo: (c.codigo_cliente as string | null) ?? null,
      nome: ((c.trade_name as string | null) || (c.legal_name as string)) ?? "",
      razao: (c.legal_name as string) ?? "",
      grupo: grupoDe.get(c.id as string) ?? null,
    }));
  const linkExtra = `?custos=${opcoesBase.custosCreditaveisPct * 100}&b2b=${opcoesBase.percentualB2b * 100}`;
  const comunicado = montarComunicado(base);
  const textoCliente = comunicado ? textoComunicado(comunicado) : null;

  return (
    <div className="flex flex-col gap-6">
      <div>
        <Link href="/admin/reforma-tributaria" className="text-sm text-brand hover:underline">
          ← Carteira
        </Link>
        <h1 className="mt-2 text-xl font-semibold text-foreground">
          {base.codigoCliente ? <span className="text-foreground/45">#{base.codigoCliente} </span> : null}
          {base.nome}
        </h1>
        <p className="text-sm text-foreground/60">
          {base.pessoaFisica
            ? "Pessoa física (livro caixa / carnê-leão) — continuar no CPF × abrir PJ, pelo que fica no bolso"
            : `Regime cadastrado: ${base.taxRegime ? TAX_REGIME_LABELS[base.taxRegime] : "não informado"}`}
          {base.cClassTrib
            ? ` · serviço principal ${base.cClassTrib} — ${NOMES_CCLASSTRIB[base.cClassTrib] ?? "classificação sem nome"}`
            : " · serviços sem cClassTrib cadastrado"}
          {base.receitaEstimada && base.mesesReceita > 0 ? ` · receita projetada de ${base.mesesReceita} mês(es)` : ""}
          {base.entradaSistema.receitaAnual <= 0 ? " · sem receita no sistema — informe abaixo" : ""}
        </p>
        {!base.pessoaFisica && (
          <p className="text-xs text-foreground/50">
            Anexo do Simples:{" "}
            {base.entradaSistema.anexoIV
              ? "Anexo IV pela atividade dos serviços cadastrados (INSS patronal fora do DAS)"
              : base.origemAnexo === "cadastro"
              ? "Fator R conforme o cadastro da empresa"
              : base.origemAnexo === "servicos"
                ? "pela atividade dos serviços cadastrados"
                : "sem atividade do Simples nos serviços — assumido sujeito ao Fator R (conservador); ajuste abaixo se não for"}
          </p>
        )}
      </div>
      <GrupoDecisao
        companyId={base.id}
        ano={ANO_GRUPO}
        nomeGrupo={base.grupo?.nome ?? null}
        membros={membrosGrupo}
        total={membrosGrupo.length > 1 ? totalGrupo(membrosGrupo) : null}
        linkExtra={linkExtra}
        clientes={clientesBusca}
      />
      <FaturamentoMensal
        companyId={base.id}
        meses={base.receitaMensal}
        receitaSimulada={base.pessoaFisica ? entradaPessoaFisica(base.entradaSistema, base.analise).receitaAnual : base.entrada.receitaAnual}
        estimada={base.receitaEstimada}
      />
      {base.pessoaFisica ? (
        <SimuladorPessoaFisica
          companyId={base.id}
          inicial={entradaPessoaFisicaNotas(base.entradaSistema, base.analise)}
          sistema={entradaPessoaFisicaNotas(base.entradaSistema, null)}
          mesesRecibos={[...competenciasRbt12(mesCorrenteBrasilia())].reverse()}
          analise={base.analise}
          textoCliente={textoCliente}
        />
      ) : (
        <SimuladorEmpresa
          companyId={base.id}
          taxRegime={base.taxRegime}
          inicial={base.entrada}
          sistema={base.entradaSistema}
          analise={base.analise}
          textoCliente={textoCliente}
          mesesLivroCaixa={[...competenciasRbt12(mesCorrenteBrasilia())].reverse()}
          folhaInformada={base.folhaInformada}
          equiparacaoCadastro={base.equiparacaoCadastro}
          naturezaSemEquiparacao={base.naturezaSemEquiparacao}
        />
      )}
    </div>
  );
}
