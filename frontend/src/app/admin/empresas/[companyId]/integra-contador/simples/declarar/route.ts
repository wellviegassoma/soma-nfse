import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { requireSomaStaff, requireUser } from "@/lib/auth";
import { receitaComManual } from "@/lib/faturamento";
import { totalFolhaComEncargos } from "@/lib/folha";
import {
  incluirEstabelecimentosPedidos,
  incluirFolhaPedida,
  incluirReceitaCaixa,
  montarDeclaracaoPgdasD,
  removerPeriodoDesnecessario,
} from "@/lib/pgdas-declaracao";
import {
  COLUNAS_EMPRESA_SIMPLES,
  buscarExtrasConferencia,
  calcularSimplesEmpresa,
  carregarDadosSimplesLote,
  type EmpresaSimples,
} from "@/lib/simples-linha";
import { bloquearSeFilialFaturou, filiaisPorMatriz, somarDadosFiliais } from "@/lib/serena";

const COMPETENCIA_REGEX = /^\d{4}-\d{2}$/;

// Nunca aceita o payload de `dados` pronto vindo do navegador — só
// `competencia` e `indicadorTransmissao`. O payload de verdade é
// remontado aqui, a partir do que o sistema realmente tem no Supabase,
// pra um bug ou adulteração no cliente não conseguir injetar valores de
// receita diferentes do que foi calculado.
export async function POST(
  request: Request,
  props: { params: Promise<{ companyId: string }> },
) {
  await requireSomaStaff();
  const user = await requireUser();
  const { companyId } = await props.params;

  const corpo = await request.json().catch(() => null);
  const competencia = typeof corpo?.competencia === "string" ? corpo.competencia : null;
  const indicadorTransmissao = corpo?.indicadorTransmissao === true;
  // Decisão explícita do contador (checkbox na UI) — nunca detectado
  // sozinho a partir de um erro da Serpro dizendo que já existe
  // declaração pro período.
  const tipoDeclaracao: 1 | 2 = corpo?.retificadora === true ? 2 : 1;
  if (!competencia || !COMPETENCIA_REGEX.test(competencia)) {
    return NextResponse.json({ error: "Competência inválida." }, { status: 400 });
  }

  const supabase = await createClient();
  const { data: company } = await supabase
    .from("companies")
    .select(COLUNAS_EMPRESA_SIMPLES)
    .eq("id", companyId)
    .single<EmpresaSimples>();
  if (!company?.cnpj) {
    return NextResponse.json(
      { error: "Essa empresa não tem CNPJ cadastrado — o PGDAS-D só se aplica a CNPJ." },
      { status: 400 },
    );
  }

  // PGDAS-D é um só por raiz de CNPJ e lista todos os estabelecimentos
  // (MSG_ISN_018). Filiais cadastradas como empresa à parte (FVS 185/216)
  // entram aqui: receita/folha somadas como na Serena, notas de cada uma no
  // seu estabelecimento.
  const filiais = (await filiaisPorMatriz(supabase, [company])).get(companyId) ?? [];
  const dadosLote = await carregarDadosSimplesLote(supabase, [companyId, ...filiais.map((f) => f.id)]);
  const dadosEmpresa = somarDadosFiliais(
    dadosLote.get(companyId),
    filiais.map((f) => dadosLote.get(f.id)),
  );
  if (!dadosEmpresa) {
    return NextResponse.json({ error: "Não foi possível carregar os dados da empresa." }, { status: 500 });
  }

  // Travas de transmissão (simulação continua livre). Checadas aqui no
  // servidor, não só na tela — vale tanto pro lote da Central Simples
  // quanto pro card individual da aba Impostos.
  if (indicadorTransmissao) {
    // 1. Nunca transmite uma declaração ORIGINAL duas vezes pra mesma
    //    competência — protege contra clique duplo e contra repetição
    //    depois de um timeout em que a primeira chamada chegou a passar.
    //    Retificadora é decisão explícita e segue liberada.
    if (tipoDeclaracao === 1) {
      const { data: existente } = await supabase
        .from("integra_contador_pgdas_declaracoes")
        .select("id_declaracao")
        .eq("company_id", companyId)
        .eq("competencia", competencia)
        .not("id_declaracao", "is", null)
        .limit(1)
        .maybeSingle();
      // Marcada na Serena como transmitida por fora (portal) — mesma regra.
      const { data: fora } = await supabase
        .from("serena_fechamentos")
        .select("pgdas_fora_em, pgdas_fora_numero")
        .eq("company_id", companyId)
        .eq("competencia", competencia)
        .not("pgdas_fora_em", "is", null)
        .maybeSingle();
      if (fora?.pgdas_fora_em) {
        return NextResponse.json(
          {
            error: `O PGDAS-D de ${competencia} está marcado como transmitido por fora do sistema${fora.pgdas_fora_numero ? ` (${fora.pgdas_fora_numero})` : ""}. Para corrigir, transmita como retificadora ou desfaça a marcação na Serena.`,
            jaDeclarada: true,
          },
          { status: 409 },
        );
      }
      if (existente?.id_declaracao) {
        return NextResponse.json(
          {
            error: `Já existe declaração transmitida pra ${competencia} (${existente.id_declaracao}). Para corrigir, transmita como retificadora.`,
            jaDeclarada: true,
            idDeclaracao: existente.id_declaracao,
          },
          { status: 409 },
        );
      }
    }

    // 2. Conferência do fechamento (lib/simples-conferencia.ts): só
    //    transmite empresa OK ou em "Revisar" com aprovação válida.
    const extras = await buscarExtrasConferencia(supabase, competencia, [companyId]);
    // Mesmos dados (matriz + filiais) e mesma trava da Serena.
    const calculo = await calcularSimplesEmpresa(
      supabase,
      company,
      competencia,
      {
        prefeitura: extras.prefeitura.get(companyId) ?? null,
        aprovacao: extras.aprovacoes.get(companyId) ?? null,
      },
      dadosEmpresa,
    );
    bloquearSeFilialFaturou(calculo, filiais, dadosLote, competencia);
    if (!calculo.liberado) {
      const aprovacaoVencida =
        calculo.conferencia.status === "REVISAR" && extras.aprovacoes.has(companyId);
      const cabecalho =
        calculo.conferencia.status === "BLOQUEADO"
          ? "Conferência bloqueou a transmissão"
          : aprovacaoVencida
            ? "Os números mudaram depois da aprovação — confira e aprove de novo na Central Simples Nacional"
            : "Conferência pede revisão — aprove na Central Simples Nacional antes de transmitir";
      return NextResponse.json(
        {
          error: `${cabecalho}: ${calculo.conferencia.motivos.map((m) => m.texto).join(" ")}`,
          conferencia: calculo.conferencia,
        },
        { status: 409 },
      );
    }
  }

  const { receitaPorMes } = receitaComManual(dadosEmpresa.notasMensais, dadosEmpresa.receitaManualPorMes);
  const folhaPorMesMapa = new Map(dadosEmpresa.folhaMensal.map((f) => [f.competencia, totalFolhaComEncargos(f)]));

  const resultado = montarDeclaracaoPgdasD({
    cnpj: company.cnpj,
    competencia,
    indicadorTransmissao,
    tipoDeclaracao,
    notas: dadosLote.get(companyId)?.notasPorAtividade ?? [],
    filiais: filiais.map((f) => ({ cnpj: f.cnpj, notas: dadosLote.get(f.id)?.notasPorAtividade ?? [] })),
    receitaPorMes,
    folhaPorMes: (mes) => folhaPorMesMapa.get(mes),
    dataAbertura: company.data_abertura,
  });

  if (resultado.dados === null) {
    return NextResponse.json({ error: "Existem atividades não classificadas.", bloqueios: resultado.bloqueios }, { status: 400 });
  }

  // A Serpro recusa mês de receita/folha "desnecessário" (depende da data de
  // abertura da empresa). Se apontar um mês com valor ZERO, reenvia sem ele —
  // a recusa é só de validação (nada foi transmitido); mês com valor nunca é
  // descartado (ver removerPeriodoDesnecessario).
  let dadosEnviados = resultado.dados;
  let response: Response;
  let body: { detail?: string; resposta?: { dados?: string } } | null = null;
  for (let tentativa = 0; ; tentativa++) {
    try {
      response = await fetch(
        `${process.env.INTEGRA_CONTADOR_URL}/contribuintes/${company.cnpj}/simples/pgdas-d/declarar`,
        {
          method: "POST",
          headers: {
            "X-Internal-Token": process.env.INTEGRA_CONTADOR_INTERNAL_TOKEN ?? "",
            "Content-Type": "application/json",
          },
          body: JSON.stringify({ dados: dadosEnviados }),
          cache: "no-store",
          signal: AbortSignal.timeout(60_000),
        },
      );
    } catch {
      return NextResponse.json(
        { error: "Não foi possível falar com o Integra Contador agora. Tente novamente em instantes." },
        { status: 502 },
      );
    }

    body = await response.json().catch(() => null);
    if (response.ok || tentativa >= 12) break;
    const mensagem = String(body?.detail ?? "");
    const corrigido =
      removerPeriodoDesnecessario(dadosEnviados, mensagem) ??
      incluirReceitaCaixa(dadosEnviados, mensagem) ??
      incluirEstabelecimentosPedidos(dadosEnviados, mensagem) ??
      incluirFolhaPedida(dadosEnviados, mensagem, (mes) => folhaPorMesMapa.get(mes));
    if (!corrigido) break;
    dadosEnviados = corrigido;
  }

  if (!response.ok) {
    const detalhe = String(body?.detail ?? "");
    // E0022: a Receita só aceita a declaração depois das competências
    // anteriores em aberto (visto em 17/11/2026 — Ramos Martins, cliente
    // novo sem PGDAS-D de 05 a 09/2026 do escritório anterior).
    const pendentes = /MSG_E0022/.test(detalhe) ? detalhe.match(/\d{2}\/\d{4}/g) : null;
    if (pendentes?.length) {
      return NextResponse.json(
        {
          error: `A Receita só aceita ${competencia.split("-").reverse().join("/")} depois das declarações em aberto de ${pendentes.join(", ")}. Transmita essas competências primeiro, da mais antiga para a mais nova (aba Impostos da empresa), e depois esta.`,
          competenciasPendentes: pendentes,
        },
        { status: 409 },
      );
    }
    return NextResponse.json(
      { error: body?.detail ?? "A Serpro recusou a declaração." },
      { status: 502 },
    );
  }

  // `resposta.dados` vem como STRING JSON (mesmo padrão de
  // situacao-fiscal/route.ts) contendo uma lista com o objeto
  // DeclaracaoTransmitida — desembrulha aqui pra o cliente já receber
  // objeto pronto.
  const dadosParseados = body?.resposta?.dados ? JSON.parse(body.resposta.dados) : null;
  const declaracaoTransmitida = Array.isArray(dadosParseados) ? dadosParseados[0] : dadosParseados;

  // Melhor esforço: a transmissão pra Serpro já aconteceu de verdade nesse
  // ponto (só quando indicadorTransmissao=true — nunca registra simulação)
  // — uma falha ao gravar o histórico não pode fazer a resposta parecer
  // que a declaração em si falhou. Mesmo padrão de mit/declarar/route.ts.
  if (indicadorTransmissao && declaracaoTransmitida?.idDeclaracao) {
    const valoresDevidos = Array.isArray(declaracaoTransmitida.valoresDevidos)
      ? (declaracaoTransmitida.valoresDevidos as { valor: number }[])
      : [];
    const valorTotal = valoresDevidos.reduce((acc, v) => acc + Number(v.valor ?? 0), 0);
    // Com await: sem ele a função serverless pode ser encerrada logo
    // depois da resposta e o registro se perder — e é esse registro que
    // impede uma segunda transmissão original da mesma competência.
    const { error: erroHistorico } = await supabase.from("integra_contador_pgdas_declaracoes").insert({
      company_id: companyId,
      competencia,
      id_declaracao: declaracaoTransmitida.idDeclaracao,
      data_hora_transmissao: declaracaoTransmitida.dataHoraTransmissao ?? null,
      valor_total: valorTotal,
      dados_enviados: dadosEnviados,
      transmitted_by: user.id,
    });
    if (erroHistorico) console.error("Falha ao registrar histórico de declaração do PGDAS-D:", erroHistorico);
  }

  return NextResponse.json({ resultado: declaracaoTransmitida });
}
