import Link from "next/link";
import { Fragment } from "react";
import { createClient } from "@/lib/supabase/server";
import { Card } from "@/components/ui/Card";
import { Select } from "@/components/ui/Select";
import { Input } from "@/components/ui/Input";
import { Field } from "@/components/ui/Field";
import { Button } from "@/components/ui/Button";
import { formatarMoeda, formatarPercentual } from "@/lib/formatters";
import { cn } from "@/lib/cn";
import {
  carregarBasesReforma,
  CUSTOS_CREDITAVEIS_PADRAO,
  B2B_PADRAO,
  type BaseEmpresaReforma,
} from "@/lib/reforma-tributaria/dados";
import {
  melhorOpcaoPF,
  simularPessoaFisica,
  type OpcaoId,
  type OpcaoPessoaFisica,
} from "@/lib/reforma-tributaria/pessoa-fisica";
import {
  NOME_REGIME,
  melhorCenario,
  regimeAtualSimulado,
  percentualHospitalarDe,
  simularTodos,
} from "@/lib/reforma-tributaria/motor";
import { ALIQUOTAS_REFERENCIA, ANOS_SIMULACAO, FONTES_OFICIAIS, type AnoSimulacao } from "@/lib/reforma-tributaria/parametros";
import { hojeBrasilia } from "@/lib/competencia";
import {
  PRAZO_TROCA_REGIME,
  ROTULO_REUNIAO,
  analiseConcluida,
  entradaPessoaFisica,
  precisaAcao,
  temReuniao,
  type StatusAnalise,
  type StatusReuniao,
} from "@/lib/reforma-tributaria/analise";
import { StatusAnaliseSelect } from "./StatusAnaliseSelect";
import { EnviadoClienteBotao } from "./EnviadoClienteBotao";
import { ParecerBotao } from "./ParecerBotao";

export const metadata = { title: "Reforma Tributária — Painel SOMA" };

const SIGLA: Record<string, string> = {
  SIMPLES_NACIONAL: "Simples",
  LUCRO_PRESUMIDO: "Presumido",
  LUCRO_REAL: "Real",
  IMUNE_ISENTO: "Imune/Isento",
};

// Diferença mínima pra recomendar troca: abaixo disso não compensa o
// trabalho/risco de mudar de regime (1% da receita ou R$ 3 mil/ano).
function trocaCompensa(economia: number, receita: number) {
  return economia > Math.max(3_000, receita * 0.01);
}

type ResumoValor = { total: number; aliquotaEfetiva: number };

// CPF (livro caixa / carnê-leão): "hoje" e "no ano" são os tributos na pessoa
// física; a melhor opção compara continuar no CPF × abrir PJ pelo que fica
// no bolso (lib/reforma-tributaria/pessoa-fisica.ts).
function linhaPessoaFisica(b: BaseEmpresaReforma, ano: AnoSimulacao) {
  const entrada = entradaPessoaFisica(b.entradaSistema, b.analise);
  const semReceita = entrada.receitaAnual <= 0;
  const hoje = simularPessoaFisica(entrada, 2026);
  const noAno = simularPessoaFisica(entrada, ano);
  const pf = noAno[0];
  const resumo = (o: OpcaoPessoaFisica): ResumoValor => ({ total: o.tributos, aliquotaEfetiva: o.cargaPct });
  const melhor = semReceita ? null : melhorOpcaoPF(noAno);
  const economia = melhor && melhor.id !== "PF" ? melhor.liquidoEfetivo - pf.liquidoEfetivo : 0;
  const status: StatusAnalise = b.analise?.status ?? "PENDENTE";
  const mudancaPara = status === "COM_MUDANCA" ? (b.analise?.mudancaPara ?? null) : null;
  const destino = mudancaPara ? noAno.find((o) => o.id === mudancaPara) : null;
  return {
    b,
    receitaExibida: entrada.receitaAnual,
    semReceita,
    regimeAtual: null,
    atualHoje: semReceita ? null : resumo(hoje[0]),
    atualNoAno: semReceita ? null : resumo(pf),
    melhor: null,
    melhorPf: melhor?.id ?? null,
    economia,
    recomendarTroca: melhor != null && melhor.id !== "PF" && trocaCompensa(economia, entrada.receitaAnual),
    status,
    mudancaPara,
    ...reuniaoDaLinha(b, status),
    economiaMudanca: !semReceita && destino && destino.elegivel ? destino.liquidoEfetivo - pf.liquidoEfetivo : null,
  };
}

// Grupos da carteira, nesta ordem:
//   decidir   — ainda não se sabe se muda: reunião com o cliente para decidir (roxo, topo)
//   acao      — mudança decidida e ainda não feita: a marcar, agendada ou informado (laranja, prazo)
//   enviar    — análise salva, mas a imagem + texto ainda não foi enviada ao cliente
//   analisar  — ainda não analisado
//   concluido — enviado ao cliente e sem mudança / mudança feita
type Grupo = "decidir" | "acao" | "enviar" | "analisar" | "concluido";
const ORDEM_GRUPO: Grupo[] = ["decidir", "acao", "enviar", "analisar", "concluido"];

const TITULO_GRUPO: Record<Grupo, { titulo: string; cor: string }> = {
  decidir: { titulo: "Decidir com o cliente — reunião para definir se muda", cor: "bg-violet-700 text-white" },
  acao: { titulo: "Precisam de ação — prazo 31/12/2026", cor: "bg-orange-600 text-white" },
  enviar: { titulo: "Analisados — falta enviar a análise ao cliente", cor: "bg-sky-600 text-white" },
  analisar: { titulo: "Ainda não analisados", cor: "bg-surface-muted text-foreground/70" },
  concluido: { titulo: "Concluídos — análise enviada ao cliente", cor: "bg-success text-white" },
};

function grupoDaLinha(l: { status: StatusAnalise; reuniao: StatusReuniao | null; enviadoEm: string | null }): Grupo {
  if (l.status === "DECIDIR_REUNIAO") return "decidir";
  if (precisaAcao(l.status, l.reuniao)) return "acao";
  if (l.status === "PENDENTE") return "analisar";
  if (!l.enviadoEm) return "enviar";
  return "concluido";
}

// Dias corridos de hoje (Brasília) até a data "YYYY-MM-DD" (negativo = vencido).
function diasAte(data: string): number {
  const [a, m, d] = hojeBrasilia().split("-").map(Number);
  const [a2, m2, d2] = data.split("-").map(Number);
  return Math.round((Date.UTC(a2, m2 - 1, d2) - Date.UTC(a, m - 1, d)) / 86_400_000);
}

// Dentro de "precisam de ação": fazer a troca, depois marcar reunião, depois agendada.
function ordemAcao(r: StatusReuniao | null): number {
  return r === "INFORMADO" ? 0 : r === "AGENDADA" ? 2 : 1;
}

// % da receita com equiparação hospitalar (marcado na análise ou pelas notas).
function pctHospitalar(b: BaseEmpresaReforma): number {
  return b.pessoaFisica
    ? entradaPessoaFisica(b.entradaSistema, b.analise).percentualHospitalar
    : percentualHospitalarDe(b.entrada);
}

const FILTROS_ACAO: string[] = ["acao-troca", "acao-marcar", "acao-agendada"];
const FILTROS_DECIDIR: string[] = ["decidir", "decidir-marcar", "decidir-agendada"];

function reuniaoDaLinha(b: BaseEmpresaReforma, status: StatusAnalise) {
  return {
    reuniao: temReuniao(status) ? (b.analise?.reuniao ?? null) : null,
    reuniaoData: temReuniao(status) ? (b.analise?.reuniaoData ?? null) : null,
    enviadoEm: analiseConcluida(status) ? (b.analise?.comunicadoEnviadoEm ?? null) : null,
  };
}

// Código do cliente em ordem numérica ("2" antes de "10"); sem código no fim.
function compararCodigo(a: string | null, b: string | null) {
  if (!a && !b) return 0;
  if (!a) return 1;
  if (!b) return -1;
  return a.localeCompare(b, "pt-BR", { numeric: true });
}

function lerPercentual(v: string | string[] | undefined, padrao: number) {
  const n = typeof v === "string" ? Number(v.replace(",", ".")) : NaN;
  return Number.isFinite(n) && n >= 0 && n <= 100 ? n / 100 : padrao;
}

export default async function ReformaTributariaPage(props: PageProps<"/admin/reforma-tributaria">) {
  const sp = await props.searchParams;
  const anoParam = Number(sp.ano);
  const ano: AnoSimulacao = (ANOS_SIMULACAO as readonly number[]).includes(anoParam)
    ? (anoParam as AnoSimulacao)
    : 2027;
  const custos = lerPercentual(sp.custos, CUSTOS_CREDITAVEIS_PADRAO);
  const b2b = lerPercentual(sp.b2b, B2B_PADRAO);
  const filtro =
    sp.filtro === "troca" || sp.filtro === "sem-receita" || sp.filtro === "reunioes" || sp.filtro === "acoes" || sp.filtro === "enviar" || sp.filtro === "hospitalar" || sp.filtro === "grupos" || FILTROS_ACAO.includes(String(sp.filtro)) || FILTROS_DECIDIR.includes(String(sp.filtro))
      ? sp.filtro
      : "todas";

  const supabase = await createClient();
  const bases = await carregarBasesReforma(supabase, { custosCreditaveisPct: custos, percentualB2b: b2b });

  // Todas as empresas PJ ativas aparecem — inclusive as sem receita no sistema
  // (empresa nova, nota emitida fora do Sefin Nacional etc.), que ficam na
  // lista sem cálculo até a receita ser informada e salva no simulador.
  const linhas = bases
    .map((b) => {
      if (b.pessoaFisica) return linhaPessoaFisica(b, ano);
      const semReceita = b.entrada.receitaAnual + (b.entrada.receitaLivroCaixaAnual ?? 0) <= 0;
      const regimeAtual = regimeAtualSimulado(b.taxRegime);
      const hoje = simularTodos(b.entrada, 2026);
      const noAno = simularTodos(b.entrada, ano);
      const atualHoje = regimeAtual && !semReceita ? hoje.find((c) => c.regime === regimeAtual)! : null;
      const atualNoAno = regimeAtual && !semReceita ? noAno.find((c) => c.regime === regimeAtual)! : null;
      const melhor = semReceita ? null : melhorCenario(noAno);
      const economia = atualNoAno && melhor ? atualNoAno.cargaEfetiva - melhor.cargaEfetiva : 0;
      const recomendarTroca =
        atualNoAno != null && melhor != null && melhor.regime !== regimeAtual && trocaCompensa(economia, b.entrada.receitaAnual);
      const status: StatusAnalise = b.analise?.status ?? "PENDENTE";
      const mudancaPara = status === "COM_MUDANCA" ? (b.analise?.mudancaPara ?? null) : null;
      // Economia da mudança DECIDIDA (pode ser negativa se o contador escolheu
      // um regime que a simulação acha mais caro — ex.: híbrido por causa de cliente PJ).
      const destino = mudancaPara ? noAno.find((c) => c.regime === mudancaPara) : null;
      const economiaMudanca =
        atualNoAno && destino && destino.elegivel ? atualNoAno.cargaEfetiva - destino.cargaEfetiva : null;
      return {
        b,
        receitaExibida: b.entrada.receitaAnual + (b.entrada.receitaLivroCaixaAnual ?? 0),
        semReceita,
        regimeAtual,
        atualHoje: atualHoje as ResumoValor | null,
        atualNoAno: atualNoAno as ResumoValor | null,
        melhor,
        melhorPf: null as OpcaoId | null,
        economia,
        recomendarTroca,
        status,
        mudancaPara,
        ...reuniaoDaLinha(b, status),
        economiaMudanca,
      };
    });

  // Grupo de decisão: as empresas do grupo ficam juntas, na seção mais
  // urgente entre elas e na posição do menor código do grupo.
  type ChaveOrdem = { secao: number; acao: number; codigo: string | null };
  const chaveLinha = (l: (typeof linhas)[number]): ChaveOrdem => ({
    secao: ORDEM_GRUPO.indexOf(grupoDaLinha(l)),
    acao: ordemAcao(l.reuniao),
    codigo: l.b.codigoCliente,
  });
  const chavePorGrupo = new Map<string, ChaveOrdem>();
  for (const l of linhas) {
    if (!l.b.grupo) continue;
    const k = chaveLinha(l);
    const atual = chavePorGrupo.get(l.b.grupo.id);
    if (
      !atual ||
      k.secao < atual.secao ||
      (k.secao === atual.secao && (k.acao < atual.acao || (k.acao === atual.acao && compararCodigo(k.codigo, atual.codigo) < 0)))
    ) {
      chavePorGrupo.set(l.b.grupo.id, k);
    }
  }
  const chaveEfetiva = (l: (typeof linhas)[number]) => (l.b.grupo ? chavePorGrupo.get(l.b.grupo.id)! : chaveLinha(l));
  // Seção (cabeçalho) em que a linha aparece — a do grupo, se tiver.
  const secaoDaLinha = (l: (typeof linhas)[number]): Grupo => ORDEM_GRUPO[chaveEfetiva(l).secao];
  // Ordem: 1) decidir em reunião; 2) precisa de ação (fazer a troca, marcar,
  // agendada); 3) falta enviar; 4) não analisadas; 5) concluídas. Dentro de
  // cada seção, pelo código do cliente (grupo junto, no menor código).
  linhas.sort((x, y) => {
    const a = chaveEfetiva(x);
    const b = chaveEfetiva(y);
    return (
      a.secao - b.secao ||
      a.acao - b.acao ||
      compararCodigo(a.codigo, b.codigo) ||
      (x.b.grupo?.id ?? x.b.id).localeCompare(y.b.grupo?.id ?? y.b.id) ||
      compararCodigo(x.b.codigoCliente, y.b.codigoCliente) ||
      x.b.nome.localeCompare(y.b.nome, "pt-BR")
    );
  });

  // Conversa com o cliente: só para quem tem mudança decidida (null = a marcar).
  const comMudanca = linhas.filter((l) => l.status === "COM_MUDANCA");
  const contaReuniao = (r: StatusReuniao) => comMudanca.filter((l) => (l.reuniao ?? "A_MARCAR") === r).length;
  const reunioesEmAberto = comMudanca.filter((l) => l.reuniao !== "RESOLVIDO");
  const comAcao = linhas.filter((l) => precisaAcao(l.status, l.reuniao));
  const faltaEnviar = linhas.filter((l) => analiseConcluida(l.status) && !l.enviadoEm);
  // Reunião para decidir se muda (grupo roxo do topo).
  const aDecidir = linhas.filter((l) => l.status === "DECIDIR_REUNIAO");
  const decidirAgendada = aDecidir.filter((l) => l.reuniao === "AGENDADA");
  const decidirMarcar = aDecidir.filter((l) => l.reuniao !== "AGENDADA");
  const enviados = linhas.filter((l) => l.enviadoEm).length;
  const diasPrazo = diasAte(PRAZO_TROCA_REGIME);

  const visiveis =
    filtro === "troca"
      ? linhas.filter((l) => l.recomendarTroca)
      : filtro === "sem-receita"
        ? linhas.filter((l) => l.semReceita)
        : filtro === "reunioes"
          ? reunioesEmAberto
          : filtro === "acoes"
            ? comAcao
            : filtro === "acao-troca"
              ? comAcao.filter((l) => l.reuniao === "INFORMADO")
              : filtro === "acao-marcar"
                ? comAcao.filter((l) => (l.reuniao ?? "A_MARCAR") === "A_MARCAR")
                : filtro === "acao-agendada"
                  ? comAcao.filter((l) => l.reuniao === "AGENDADA")
            : filtro === "decidir"
              ? aDecidir
              : filtro === "decidir-marcar"
                ? decidirMarcar
                : filtro === "decidir-agendada"
                  ? decidirAgendada
            : filtro === "enviar"
              ? faltaEnviar
              : filtro === "grupos"
                ? linhas.filter((l) => l.b.grupo)
              : filtro === "hospitalar"
                ? linhas.filter((l) => pctHospitalar(l.b) > 0 || l.b.equiparacaoCadastro)
                : linhas;
  const comparaveis = linhas.filter((l) => l.atualHoje && l.atualNoAno);
  const totalHoje = comparaveis.reduce((a, l) => a + l.atualHoje!.total, 0);
  const totalAno = comparaveis.reduce((a, l) => a + l.atualNoAno!.total, 0);
  const comTroca = linhas.filter((l) => l.recomendarTroca);
  const economiaTotal = comTroca.reduce((a, l) => a + l.economia, 0);
  const semReceita = linhas.filter((l) => l.semReceita).length;
  const aliq = ALIQUOTAS_REFERENCIA[ano];

  return (
    <div className="flex flex-col gap-6">
      <div>
        <h1 className="text-xl font-semibold text-foreground">Reforma Tributária — simulador da carteira</h1>
        <p className="text-sm text-foreground/60">
          Imposto de hoje × imposto com CBS/IBS em cada ano da transição, por cliente, e se vale trocar de regime.
          Base: últimos 12 meses de notas e folha do sistema.
        </p>
      </div>

      {aDecidir.length > 0 && (
        <div className="flex flex-wrap items-center gap-x-6 gap-y-3 rounded-xl border-2 border-violet-700 bg-violet-50 px-5 py-4">
          <div className="flex items-baseline gap-3">
            <span className="text-4xl font-bold text-violet-700">{aDecidir.length}</span>
            <div>
              <div className="text-base font-bold text-violet-900">
                {aDecidir.length === 1 ? "cliente para decidir em reunião" : "clientes para decidir em reunião"}
              </div>
              <div className="text-sm text-violet-900/80">ainda não se sabe se muda — precisa conversar com o cliente</div>
            </div>
          </div>
          <div className="flex flex-wrap gap-2">
            {(
              [
                ["decidir-marcar", "Marcar reunião", decidirMarcar.length],
                ["decidir-agendada", "Reunião agendada", decidirAgendada.length],
              ] as const
            ).map(([f, rotulo, n]) => (
              <Link
                key={f}
                href={`/admin/reforma-tributaria?ano=${ano}&custos=${custos * 100}&b2b=${b2b * 100}&filtro=${f}`}
                className={cn(
                  "inline-flex items-center gap-2 rounded-full border-2 px-3 py-1.5 text-sm font-semibold",
                  filtro === f
                    ? "border-violet-700 bg-violet-700 text-white"
                    : "border-violet-600 bg-white text-violet-800 hover:bg-violet-100",
                )}
              >
                <span className="text-lg leading-none">{n}</span> {rotulo}
              </Link>
            ))}
          </div>
          {filtro !== "decidir" && (
            <Link
              href={`/admin/reforma-tributaria?ano=${ano}&custos=${custos * 100}&b2b=${b2b * 100}&filtro=decidir`}
              className="ml-auto inline-flex h-10 items-center rounded-lg bg-violet-700 px-4 text-sm font-semibold text-white hover:bg-violet-800"
            >
              Ver só esses clientes
            </Link>
          )}
          <p className="w-full text-xs text-violet-900/70">
            Depois da reunião, mude o status para &quot;sem mudança&quot; ou &quot;com mudança&quot; — aí ele sai daqui.
          </p>
        </div>
      )}

      {comAcao.length > 0 && (
        <div className="flex flex-wrap items-center gap-x-6 gap-y-3 rounded-xl border-2 border-orange-600 bg-orange-100 px-5 py-4">
          <div className="flex items-baseline gap-3">
            <span className="text-4xl font-bold text-orange-700">{comAcao.length}</span>
            <div>
              <div className="text-base font-bold text-orange-900">
                {comAcao.length === 1 ? "cliente precisa de ação sua" : "clientes precisam de ação sua"}
              </div>
              <div className="text-sm text-orange-900/80">mudança decidida, ainda não feita</div>
            </div>
          </div>
          <div className="rounded-lg bg-orange-600 px-4 py-2 text-white">
            <div className="text-xs font-semibold uppercase tracking-wide">Prazo para a troca valer em 2027</div>
            <div className="text-lg font-bold">
              31/12/2026 ·{" "}
              {diasPrazo > 0 ? `faltam ${diasPrazo} dias` : diasPrazo === 0 ? "é hoje" : `venceu há ${-diasPrazo} dias`}
            </div>
          </div>
          <div className="flex flex-wrap gap-2">
            {(
              [
                ["acao-troca", "Fazer a troca", contaReuniao("INFORMADO")],
                ["acao-marcar", "Marcar reunião", contaReuniao("A_MARCAR")],
                ["acao-agendada", "Reunião agendada", contaReuniao("AGENDADA")],
              ] as const
            ).map(([f, rotulo, n]) => (
              <Link
                key={f}
                href={`/admin/reforma-tributaria?ano=${ano}&custos=${custos * 100}&b2b=${b2b * 100}&filtro=${f}`}
                className={cn(
                  "inline-flex items-center gap-2 rounded-full border-2 px-3 py-1.5 text-sm font-semibold",
                  filtro === f
                    ? "border-orange-700 bg-orange-700 text-white"
                    : "border-orange-600 bg-white text-orange-800 hover:bg-orange-50",
                )}
              >
                <span className="text-lg leading-none">{n}</span> {rotulo}
              </Link>
            ))}
          </div>
          {filtro !== "acoes" && (
            <Link
              href={`/admin/reforma-tributaria?ano=${ano}&custos=${custos * 100}&b2b=${b2b * 100}&filtro=acoes`}
              className="ml-auto inline-flex h-10 items-center rounded-lg bg-orange-700 px-4 text-sm font-semibold text-white hover:bg-orange-800"
            >
              Ver só esses clientes
            </Link>
          )}
          <p className="w-full text-xs text-orange-900/70">
            Prazo da SOMA para deixar as trocas feitas. O prazo legal da opção pelo Simples e da saída do Simples é o
            último dia útil de janeiro (29/01/2027).
          </p>
        </div>
      )}

      <Card className="p-6">
        <form className="flex flex-wrap items-end gap-3">
          <div className="w-[140px]">
            <Field label="Ano simulado" htmlFor="ano">
              <Select id="ano" name="ano" defaultValue={String(ano)}>
                {ANOS_SIMULACAO.map((a) => (
                  <option key={a} value={a}>
                    {a}
                  </option>
                ))}
              </Select>
            </Field>
          </div>
          <div className="w-[200px]">
            <Field label="Compras com crédito (% receita)" htmlFor="custos">
              <Input id="custos" name="custos" type="number" min={0} max={100} step="0.5" defaultValue={custos * 100} />
            </Field>
          </div>
          <div className="w-[200px]">
            <Field label="Receita de clientes PJ (%)" htmlFor="b2b">
              <Input id="b2b" name="b2b" type="number" min={0} max={100} step="5" defaultValue={b2b * 100} />
            </Field>
          </div>
          <div className="w-[220px]">
            <Field label="Mostrar" htmlFor="filtro">
              <Select id="filtro" name="filtro" defaultValue={filtro}>
                <option value="todas">Todos os clientes</option>
                <option value="troca">Só com troca recomendada</option>
                <option value="sem-receita">Só sem receita no sistema</option>
                <option value="decidir">Só a decidir em reunião (roxo)</option>
                <option value="decidir-marcar">↳ Decidir — reunião a marcar</option>
                <option value="decidir-agendada">↳ Decidir — reunião agendada</option>
                <option value="acoes">Só com ação pendente (laranja)</option>
                <option value="acao-troca">↳ Cliente informado — fazer a troca</option>
                <option value="acao-marcar">↳ Reunião a marcar</option>
                <option value="acao-agendada">↳ Reunião agendada</option>
                <option value="enviar">Só falta enviar a análise ao cliente</option>
                <option value="reunioes">Só reuniões em aberto</option>
                <option value="hospitalar">Só com equiparação hospitalar</option>
                <option value="grupos">Só empresas em grupo de decisão</option>
              </Select>
            </Field>
          </div>
          <Button type="submit">Simular</Button>
        </form>
        <p className="mt-4 text-xs text-foreground/55">
          {ano} — CBS {formatarPercentual(aliq.cbs, 2)} + IBS {formatarPercentual(aliq.ibsUf + aliq.ibsMun, 2)}{" "}
          {aliq.oficial ? (
            <span className="font-medium text-success">(alíquota vigente na base oficial)</span>
          ) : (
            <span className="font-medium text-warning">
              (estimativa — a base oficial da Receita ainda não tem a alíquota de {ano}; depende de resolução do Senado)
            </span>
          )}
          . Os percentuais acima valem para todos os clientes nesta tela; ajuste cliente a cliente no simulador
          individual.
        </p>
      </Card>

      <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 xl:grid-cols-5">
        <Card className="p-4">
          <div className="text-xs text-foreground/50">Reuniões com cliente (com mudança)</div>
          <div className="mt-1 text-2xl font-semibold text-foreground">
            {reunioesEmAberto.length}
            <span className="ml-1 text-sm font-normal text-foreground/50">em aberto</span>
          </div>
          <div className="mt-1 flex flex-col text-xs">
            <span className="text-danger">{contaReuniao("A_MARCAR")} a marcar</span>
            <span className="text-brand">{contaReuniao("AGENDADA")} agendada(s)</span>
            <span className="text-yellow-800">{contaReuniao("INFORMADO")} cliente informado, falta fazer</span>
            <span className="text-success">{contaReuniao("RESOLVIDO")} resolvido(s)</span>
          </div>
          {reunioesEmAberto.length > 0 && filtro !== "reunioes" && (
            <Link
              href={`/admin/reforma-tributaria?ano=${ano}&custos=${custos * 100}&b2b=${b2b * 100}&filtro=reunioes`}
              className="mt-2 inline-block text-xs font-medium text-brand hover:underline"
            >
              Ver só as em aberto
            </Link>
          )}
        </Card>
        <Card className="p-4">
          <div className="text-xs text-foreground/50">Clientes na carteira</div>
          <div className="mt-1 text-2xl font-semibold text-foreground">{linhas.length}</div>
          <div className="mt-1 text-xs text-foreground/50">
            {semReceita} sem receita no sistema (aparecem na lista sem cálculo)
          </div>
          <div className="mt-1 text-xs">
            <span className="text-success">{linhas.filter((l) => l.status === "SEM_MUDANCA").length} sem mudança</span>
            {" · "}
            <span className="text-warning">{linhas.filter((l) => l.status === "COM_MUDANCA").length} com mudança</span>
            {" · "}
            <span className="font-semibold text-violet-700">{aDecidir.length} a decidir em reunião</span>
            {" · "}
            <span className="text-foreground/50">{linhas.filter((l) => l.status === "PENDENTE").length} a analisar</span>
          </div>
          <div className="mt-1 text-xs">
            <span className="font-semibold text-sky-700">{faltaEnviar.length} falta enviar ao cliente</span>
            {" · "}
            <span className="text-success">{enviados} já enviada(s)</span>
          </div>
        </Card>
        <Card className="p-4">
          <div className="text-xs text-foreground/50">Imposto/ano hoje (regime atual)</div>
          <div className="mt-1 text-2xl font-semibold text-foreground">{formatarMoeda(totalHoje)}</div>
        </Card>
        <Card className="p-4">
          <div className="text-xs text-foreground/50">Imposto/ano em {ano} (mesmo regime)</div>
          <div className="mt-1 text-2xl font-semibold text-foreground">{formatarMoeda(totalAno)}</div>
          <div className={cn("mt-1 text-xs", totalAno > totalHoje ? "text-danger" : "text-success")}>
            {totalHoje > 0 ? `${totalAno >= totalHoje ? "+" : ""}${formatarPercentual(totalAno / totalHoje - 1)}` : "—"}
          </div>
        </Card>
        <Card className="p-4">
          <div className="text-xs text-foreground/50">Troca de regime recomendada</div>
          <div className="mt-1 text-2xl font-semibold text-foreground">{comTroca.length}</div>
          <div className="mt-1 text-xs text-success">economia de {formatarMoeda(economiaTotal)}/ano</div>
        </Card>
      </div>

      <Card className="overflow-x-auto">
        <table className="w-full min-w-[1240px] text-sm">
          <thead>
            <tr className="border-b border-border text-left text-xs text-foreground/55">
              <th className="px-4 py-3 font-medium">Cliente</th>
              <th className="px-4 py-3 font-medium">Regime</th>
              <th className="px-4 py-3 text-right font-medium">Receita 12m</th>
              <th className="px-4 py-3 text-right font-medium">Hoje</th>
              <th className="px-4 py-3 text-right font-medium">{ano} (mesmo regime)</th>
              <th className="px-4 py-3 font-medium">Melhor opção em {ano}</th>
              <th className="px-4 py-3 text-right font-medium">Economia/ano</th>
              <th className="w-[230px] px-4 py-3 font-medium">Análise</th>
              <th className="px-4 py-3" />
            </tr>
          </thead>
          <tbody>
            {visiveis.map((l, i) => {
              const grupo = secaoDaLinha(l);
              const novoGrupo = i === 0 || secaoDaLinha(visiveis[i - 1]) !== grupo;
              const qtdGrupo = novoGrupo ? visiveis.filter((x) => secaoDaLinha(x) === grupo).length : 0;
              return (
              <Fragment key={l.b.id}>
              {novoGrupo && (
                <tr>
                  <td colSpan={9} className="px-0 pb-0 pt-4 first:pt-0">
                    <div className={cn("px-4 py-2 text-sm font-bold", TITULO_GRUPO[grupo].cor)}>
                      {TITULO_GRUPO[grupo].titulo} · {qtdGrupo}
                    </div>
                  </td>
                </tr>
              )}
              <tr
                className={cn(
                  "border-b border-border/60 last:border-0",
                  l.status === "SEM_MUDANCA" && "bg-success/15 shadow-[inset_4px_0_0_var(--success)]",
                  // Precisa de ação do escritório (reunião a marcar ou cliente informado,
                  // falta fazer a troca): laranja forte, barra grossa — tem prazo.
                  precisaAcao(l.status, l.reuniao) &&
                    "bg-orange-100 shadow-[inset_8px_0_0_var(--color-orange-600)]",
                  // Reunião para decidir se muda: roxo, barra grossa.
                  l.status === "DECIDIR_REUNIAO" && "bg-violet-50 shadow-[inset_8px_0_0_var(--color-violet-700)]",
                  // Mudança já feita com o cliente: sai do amarelo (nada pendente).
                  l.status === "COM_MUDANCA" &&
                    l.reuniao === "RESOLVIDO" &&
                    "bg-success/15 shadow-[inset_4px_0_0_var(--color-yellow-400)]",
                  // Analisado, mas a análise ainda não foi enviada ao cliente: azul.
                  grupo === "enviar" &&
                    !precisaAcao(l.status, l.reuniao) &&
                    "bg-sky-50 shadow-[inset_6px_0_0_var(--color-sky-600)]",
                  l.status === "PENDENTE" && "hover:bg-surface-muted/50",
                )}
              >
                <td className="px-4 py-3">
                  <div className="font-medium text-foreground">
                    {precisaAcao(l.status, l.reuniao) && (
                      <span className="mr-2 inline-flex rounded bg-orange-600 px-1.5 py-0.5 align-middle text-[11px] font-bold tracking-wide text-white">
                        {l.reuniao === "INFORMADO" ? "FAZER A TROCA" : l.reuniao === "AGENDADA" ? "REUNIÃO AGENDADA" : "MARCAR REUNIÃO"}
                      </span>
                    )}
                    {l.status === "DECIDIR_REUNIAO" && (
                      <span className="mr-2 inline-flex rounded bg-violet-700 px-1.5 py-0.5 align-middle text-[11px] font-bold tracking-wide text-white">
                        {l.reuniao === "AGENDADA" ? "DECIDIR: REUNIÃO AGENDADA" : "DECIDIR: MARCAR REUNIÃO"}
                      </span>
                    )}
                    {analiseConcluida(l.status) && !l.enviadoEm && (
                      <span className="mr-2 inline-flex rounded bg-sky-600 px-1.5 py-0.5 align-middle text-[11px] font-bold tracking-wide text-white">
                        ENVIAR AO CLIENTE
                      </span>
                    )}
                    {l.b.codigoCliente ? <span className="text-foreground/45">#{l.b.codigoCliente} </span> : null}
                    {l.b.nome}
                    {l.b.grupo && (
                      <span
                        title="Grupo de decisão — decidir junto com as outras empresas do grupo"
                        className="ml-2 inline-flex rounded bg-teal-100 px-1.5 py-0.5 align-middle text-[11px] font-semibold text-teal-800"
                      >
                        Grupo: {l.b.grupo.nome} ({l.b.grupo.membros.length})
                      </span>
                    )}
                    {pctHospitalar(l.b) > 0 ? (
                      <span
                        title="Equiparação hospitalar no Presumido (presunção 8% IRPJ / 12% CSLL)"
                        className="ml-2 inline-flex rounded bg-violet-100 px-1.5 py-0.5 align-middle text-[11px] font-semibold text-violet-800"
                      >
                        Equip. hosp. {(pctHospitalar(l.b) * 100).toLocaleString("pt-BR", { maximumFractionDigits: 1 })}%
                      </span>
                    ) : l.b.equiparacaoCadastro ? (
                      <span
                        title="Marcada com equiparação no cadastro, mas sem % informado — abra o simulador"
                        className="ml-2 inline-flex rounded border border-violet-300 px-1.5 py-0.5 align-middle text-[11px] font-semibold text-violet-700"
                      >
                        Equip. hosp. sem %
                      </span>
                    ) : null}
                  </div>
                  <div className="text-xs text-foreground/50">
                    {l.semReceita ? (
                      <span className="font-medium text-warning">
                        sem receita no sistema — informe no simulador e salve
                      </span>
                    ) : l.b.pessoaFisica && l.b.analise?.livroCaixa.tem
                      ? l.b.entradaSistema.receitaAnual > 0
                        ? "notas + recibos (carnê-leão)"
                        : "recibos (carnê-leão)"
                      : l.b.analise?.entrada
                        ? "dados da análise salva"
                      : l.b.receitaEstimada
                        ? `receita projetada de ${l.b.mesesReceita} mês(es)`
                        : "12 meses de receita"}
                    {l.b.pessoaFisica || l.b.folhaInformada || l.b.analise?.entrada ? "" : " · sem folha"}
                    {l.b.entrada.reducaoCbsIbs > 0 ? ` · redução CBS/IBS ${formatarPercentual(l.b.entrada.reducaoCbsIbs, 0)}` : ""}
                    {l.b.analise?.livroCaixa.tem && !l.b.pessoaFisica ? " · com livro caixa" : ""}
                  </div>
                </td>
                <td className="px-4 py-3 text-foreground/70">
                  {l.b.pessoaFisica ? "PF (carnê-leão)" : l.b.taxRegime ? SIGLA[l.b.taxRegime] : "—"}
                </td>
                <td className="px-4 py-3 text-right tabular-nums">
                  {formatarMoeda(l.receitaExibida)}
                  {!l.b.pessoaFisica && (l.b.entrada.receitaLivroCaixaAnual ?? 0) > 0 && (
                    <div className="text-xs text-foreground/50">
                      PJ + livro caixa {formatarMoeda(l.b.entrada.receitaLivroCaixaAnual ?? 0)}
                    </div>
                  )}
                </td>
                <td className="px-4 py-3 text-right tabular-nums">
                  <ValorCenario c={l.atualHoje} />
                </td>
                <td className="px-4 py-3 text-right tabular-nums">
                  <ValorCenario c={l.atualNoAno} base={l.atualHoje} />
                </td>
                <td className="px-4 py-3">
                  {l.status === "DECIDIR_REUNIAO" ? (
                    <div>
                      <span className="inline-flex rounded-full border border-violet-500 bg-violet-100 px-2.5 py-0.5 text-xs font-semibold text-violet-900">
                        A decidir com o cliente
                      </span>
                      <div className="mt-1 text-xs font-bold text-violet-700">
                        {l.reuniao === "AGENDADA" ? "Reunião agendada" : "Reunião a marcar"}
                      </div>
                      {(l.melhor || l.melhorPf) && (
                        <div className="mt-1 text-xs text-foreground/50">
                          simulação:{" "}
                          {l.melhorPf
                            ? l.melhorPf === "PF"
                              ? "continuar PF"
                              : `abrir PJ → ${NOME_REGIME[l.melhorPf]}`
                            : l.recomendarTroca && l.melhor
                              ? `trocar → ${NOME_REGIME[l.melhor.regime]}`
                              : "manter"}
                        </div>
                      )}
                    </div>
                  ) : l.status === "COM_MUDANCA" ? (
                    <div>
                      <span className="inline-flex rounded-full border border-yellow-500 bg-yellow-200 px-2.5 py-0.5 text-xs font-semibold text-yellow-900">
                        {l.mudancaPara
                          ? `${l.b.pessoaFisica ? "Abrir PJ → " : "Mudar → "}${NOME_REGIME[l.mudancaPara]}`
                          : "Mudança a definir"}
                      </span>
                      <div
                        className={cn(
                          "mt-1 text-xs font-medium",
                          (l.reuniao ?? "A_MARCAR") === "A_MARCAR" && "font-bold text-orange-700",
                          l.reuniao === "AGENDADA" && "font-bold text-orange-700",
                          l.reuniao === "INFORMADO" && "font-bold text-orange-700",
                          l.reuniao === "RESOLVIDO" && "text-success",
                        )}
                      >
                        {ROTULO_REUNIAO[l.reuniao ?? "A_MARCAR"]}
                      </div>
                      {(l.melhor || l.melhorPf) && (
                        <div className="mt-1 text-xs text-foreground/50">
                          simulação:{" "}
                          {l.melhorPf
                            ? l.melhorPf === "PF"
                              ? "continuar PF"
                              : `abrir PJ → ${NOME_REGIME[l.melhorPf]}`
                            : l.recomendarTroca && l.melhor
                              ? `trocar → ${NOME_REGIME[l.melhor.regime]}`
                              : "manter"}
                        </div>
                      )}
                    </div>
                  ) : l.melhorPf ? (
                    <span
                      className={cn(
                        "inline-flex rounded-full px-2.5 py-0.5 text-xs font-medium",
                        l.recomendarTroca ? "bg-success-soft text-success" : "bg-surface-muted text-foreground/60",
                      )}
                    >
                      {l.melhorPf === "PF" || !l.recomendarTroca ? "Continuar na PF" : `Abrir PJ → ${NOME_REGIME[l.melhorPf]}`}
                    </span>
                  ) : l.melhor && !l.regimeAtual ? (
                    // Sem regime de PJ para comparar (CPF, Lucro Real, imune ou não informado):
                    // mostra só a melhor opção de PJ simulada.
                    <span className="inline-flex rounded-full bg-brand-soft px-2.5 py-0.5 text-xs font-medium text-brand">
                      {l.b.pessoaFisica ? "Se abrir PJ → " : "Melhor → "}
                      {NOME_REGIME[l.melhor.regime]}
                    </span>
                  ) : l.melhor ? (
                    <span
                      className={cn(
                        "inline-flex rounded-full px-2.5 py-0.5 text-xs font-medium",
                        l.recomendarTroca ? "bg-success-soft text-success" : "bg-surface-muted text-foreground/60",
                      )}
                    >
                      {l.recomendarTroca ? "Trocar → " : "Manter · "}
                      {l.recomendarTroca ? NOME_REGIME[l.melhor.regime] : NOME_REGIME[l.regimeAtual!]}
                    </span>
                  ) : (
                    "—"
                  )}
                  {!l.regimeAtual && !l.b.pessoaFisica && (
                    <div className="mt-1 text-xs text-foreground/45">regime atual não simulado</div>
                  )}
                  {l.b.pessoaFisica && !l.semReceita && (
                    <div className="mt-1 text-xs text-foreground/45">pela sobra no bolso (IRPF + INSS + CBS/IBS)</div>
                  )}
                </td>
                <td className="px-4 py-3 text-right tabular-nums font-medium">
                  {l.economiaMudanca != null ? (
                    <span className={l.economiaMudanca >= 0 ? "text-success" : "text-danger"}>
                      {l.economiaMudanca >= 0 ? "" : "−"}
                      {formatarMoeda(Math.abs(l.economiaMudanca))}
                    </span>
                  ) : l.recomendarTroca && l.status !== "COM_MUDANCA" ? (
                    <span className="text-success">{formatarMoeda(l.economia)}</span>
                  ) : (
                    ""
                  )}
                </td>
                <td className="px-4 py-3">
                  {/* key: remonta com o que está salvo quando a lista recarrega */}
                  <StatusAnaliseSelect
                    key={`${l.status}-${l.mudancaPara ?? ""}-${l.reuniao ?? ""}`}
                    companyId={l.b.id}
                    status={l.status}
                    mudancaPara={l.mudancaPara}
                    reuniao={l.reuniao}
                    regimeAtual={l.regimeAtual}
                    sugestao={
                      l.melhorPf
                        ? l.melhorPf === "PF"
                          ? null
                          : l.melhorPf
                        : l.melhor && l.melhor.regime !== l.regimeAtual
                          ? l.melhor.regime
                          : null
                    }
                  />
                  {analiseConcluida(l.status) && (
                    <div className="mt-1.5">
                      <EnviadoClienteBotao companyId={l.b.id} enviadoEm={l.enviadoEm} />
                    </div>
                  )}
                </td>
                <td className="px-4 py-3 text-right">
                  <div className="flex flex-col items-end gap-1.5">
                    <Link
                      href={`/admin/reforma-tributaria/${l.b.id}?custos=${custos * 100}&b2b=${b2b * 100}`}
                      className="text-sm font-medium text-brand hover:underline"
                    >
                      Simular
                    </Link>
                    <ParecerBotao companyId={l.b.id} nome={l.b.nome} observacao={l.b.analise?.observacao ?? null} />
                  </div>
                </td>
              </tr>
              </Fragment>
              );
            })}
            {visiveis.length === 0 && (
              <tr>
                <td colSpan={9} className="px-4 py-8 text-center text-foreground/50">
                  Nenhum cliente nesse filtro.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </Card>

      <Card className="p-5 text-xs leading-relaxed text-foreground/60">
        <p>
          <strong className="text-foreground/80">Simulação para planejamento, não é apuração.</strong> A Portaria Cotec nº
          342/2026 diz que nem o código oficial tem efeito vinculante — confirme cada troca de regime com o contador
          responsável. Simplificações: receita dos últimos 12 meses repetida no ano simulado; créditos de CBS/IBS sobre
          compras à alíquota cheia; Lucro Real e Anexos I e II do Simples não simulados; INSS patronal fora do
          Simples com RAT 2% + Terceiros 5,8%.
        </p>
        <p className="mt-2">
          Parâmetros da base oficial da Calculadora RTC:{" "}
          {FONTES_OFICIAIS.map((f, i) => (
            <span key={f.url}>
              {i > 0 ? " · " : ""}
              <a href={f.url} target="_blank" rel="noreferrer" className="text-brand hover:underline">
                {f.rotulo}
              </a>
            </span>
          ))}
        </p>
      </Card>
    </div>
  );
}

function ValorCenario({ c, base }: { c: ResumoValor | null; base?: ResumoValor | null }) {
  if (!c) return <span className="text-foreground/40">—</span>;
  const variacao = base && base.total > 0 ? c.total / base.total - 1 : null;
  return (
    <div>
      <div>{formatarMoeda(c.total)}</div>
      <div className="text-xs text-foreground/50">
        {formatarPercentual(c.aliquotaEfetiva, 2)}
        {variacao != null && Math.abs(variacao) >= 0.0005 && (
          <span className={cn("ml-1", variacao > 0 ? "text-danger" : "text-success")}>
            ({variacao > 0 ? "+" : ""}
            {formatarPercentual(variacao)})
          </span>
        )}
      </div>
    </div>
  );
}
