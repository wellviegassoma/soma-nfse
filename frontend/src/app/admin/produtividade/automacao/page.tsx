import { requirePermissao } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { Card } from "@/components/ui/Card";
import { Alert } from "@/components/ui/Alert";
import { diaPorExtenso, duracao, type ResumoDia } from "@/lib/produtividade";
import { LIMITES, SINAL_ROTULO, SINAL_SUGESTAO, oportunidades, type Alternancia, type Atividade } from "@/lib/produtividade-gestao";
import { SeletorPeriodo, lerPeriodo } from "../Periodo";
import { AnaliseDrucker, lerParecer } from "../Drucker";

export const metadata = { title: "Automação — Produtividade — Painel SOMA" };

// Fora do componente (react-hooks/purity não aceita Date.now() no render).
function agoraMs() {
  return Date.now();
}

const taxa = (v: number | null, casas = 0) => (v == null ? "—" : v.toLocaleString("pt-BR", { maximumFractionDigits: casas }));

/**
 * Produtividade → Automação (docs/produtividade.md, seção 15): onde a equipe
 * gasta tempo em trabalho manual. Ranking por horas no mês, pesado pelos
 * sinais de digitação, cópia, cliques, repetição e vai e volta. Só sócios.
 */
export default async function AutomacaoPage(props: PageProps<"/admin/produtividade/automacao">) {
  await requirePermissao("produtividade.ver");
  const periodo = lerPeriodo(await props.searchParams, agoraMs());
  const { de, ate } = periodo;

  const supabase = await createClient();
  const [atividades, alternancias, resumo] = await Promise.all([
    supabase.rpc("produtividade_atividades", { p_inicio: de, p_fim: ate }),
    supabase.rpc("produtividade_alternancias", { p_inicio: de, p_fim: ate }),
    supabase.rpc("produtividade_resumo_dias", { p_inicio: de, p_fim: ate }),
  ]);
  const erro = atividades.error?.message ?? alternancias.error?.message ?? resumo.error?.message ?? null;

  const lista = (atividades.data ?? []) as Atividade[];
  const pares = (alternancias.data ?? []) as Alternancia[];
  const diasBase = new Set(((resumo.data ?? []) as ResumoDia[]).map((r) => r.dia)).size;
  const ranking = oportunidades(lista, pares, diasBase);
  const comSinal = ranking.filter((o) => o.sinais.length > 0);
  const semSinal = ranking.filter((o) => o.sinais.length === 0).slice(0, 10);
  const horasComSinal = comSinal.reduce((s, o) => s + o.horasMes, 0);

  const totalAtivo = lista.reduce((s, a) => s + Number(a.segundos), 0);
  const totalMedido = lista.reduce((s, a) => s + Number(a.medido_s), 0);
  const medidoPct = totalAtivo ? Math.round((totalMedido / totalAtivo) * 100) : 0;

  return (
    <div className="flex flex-col gap-6">
      <div>
        <h1 className="text-xl font-semibold text-foreground">Automação</h1>
        <p className="text-sm text-foreground/60">
          Onde a equipe gasta tempo em trabalho manual. Período: {diaPorExtenso(de)} a {diaPorExtenso(ate)}.
        </p>
      </div>

      <SeletorPeriodo base="/admin/produtividade/automacao" periodo={periodo} />

      <AnaliseDrucker parecer={await lerParecer(supabase)} secoes={["automacao"]} />

      {erro ? (
        <Alert>
          Não consegui ler os dados ({erro}). Se for a primeira vez, falta aplicar a migration
          <code className="mx-1">20261228010000_fase_eg_produtividade_gestao.sql</code>.
        </Alert>
      ) : (
        <>
          {medidoPct < 80 ? (
            <Alert>
              {totalAtivo === 0
                ? "Ainda não há uso registrado neste período."
                : `Só ${medidoPct}% do uso ativo deste período tem contagem de teclas, cliques e cópias. A contagem começa quando a máquina recebe o agente 0.5.0; até lá, os sinais de digitação, cliques e cópia ficam em branco.`}
            </Alert>
          ) : null}

          <Card className="overflow-x-auto">
            <div className="px-5 pt-5">
              <h2 className="text-sm font-semibold text-foreground">Candidatas a automação</h2>
              <p className="text-xs text-foreground/55">
                {comSinal.length === 0
                  ? "Nenhuma atividade com sinal de trabalho manual neste período."
                  : `${comSinal.length} ${comSinal.length === 1 ? "atividade soma" : "atividades somam"} cerca de ${Math.round(horasComSinal)} horas por mês da equipe. Ordenadas pelas horas, com peso maior para quem tem mais sinais.`}
              </p>
            </div>
            {comSinal.length > 0 ? (
              <table className="mt-3 w-full text-sm">
                <thead>
                  <tr className="border-b border-border text-left text-xs text-foreground/55">
                    <th className="px-5 py-3 font-medium">Atividade</th>
                    <th className="px-3 py-3 text-right font-medium">Horas por mês</th>
                    <th className="px-3 py-3 text-right font-medium">Pessoas</th>
                    <th className="px-3 py-3 text-right font-medium">Teclas por min</th>
                    <th className="px-3 py-3 text-right font-medium">Cliques por min</th>
                    <th className="px-3 py-3 text-right font-medium">Cópias por hora</th>
                    <th className="px-3 py-3 text-right font-medium">Telas por dia</th>
                    <th className="px-5 py-3 font-medium">Sinais e caminho</th>
                  </tr>
                </thead>
                <tbody>
                  {comSinal.map((o) => (
                    <tr key={o.rotulo} className="border-b border-border/60 align-top last:border-0">
                      <td className="max-w-56 truncate px-5 py-3 font-medium text-foreground" title={o.rotulo}>
                        {o.rotulo}
                      </td>
                      <td className="px-3 py-3 text-right font-medium tabular-nums">{Math.round(o.horasMes)} h</td>
                      <td className="px-3 py-3 text-right tabular-nums">{o.pessoas}</td>
                      <td className="px-3 py-3 text-right tabular-nums">{taxa(o.teclasMin)}</td>
                      <td className="px-3 py-3 text-right tabular-nums">{taxa(o.cliquesMin, 1)}</td>
                      <td className="px-3 py-3 text-right tabular-nums">{taxa(o.copiasHora)}</td>
                      <td className="px-3 py-3 text-right tabular-nums">{taxa(o.telasDia)}</td>
                      <td className="px-5 py-3">
                        <div className="flex flex-wrap gap-1.5">
                          {o.sinais.map((s) => (
                            <span key={s} className="rounded-full bg-brand/10 px-2 py-0.5 text-xs font-medium text-brand">
                              {s === "vai_e_volta" && o.parceiro ? `Vai e volta com ${o.parceiro}` : SINAL_ROTULO[s]}
                            </span>
                          ))}
                        </div>
                        <p className="mt-1.5 text-xs text-foreground/60">{SINAL_SUGESTAO[o.sinais[0]]}</p>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            ) : null}
            <div className="h-2" />
          </Card>

          <Card className="overflow-x-auto">
            <div className="px-5 pt-5">
              <h2 className="text-sm font-semibold text-foreground">Vai e volta entre programas</h2>
              <p className="text-xs text-foreground/55">
                A pessoa sai de um programa, passa pelo outro e volta, sem pausa. Muitas vezes por dia entre os mesmos dois costuma ser dado
                levado à mão de um lugar para o outro.
              </p>
            </div>
            {pares.length === 0 ? (
              <p className="px-5 py-4 text-sm text-foreground/60">Nenhum par com repetição suficiente no período.</p>
            ) : (
              <table className="mt-3 w-full text-sm">
                <thead>
                  <tr className="border-b border-border text-left text-xs text-foreground/55">
                    <th className="px-5 py-3 font-medium">Entre</th>
                    <th className="px-3 py-3 text-right font-medium">Vezes por dia, por pessoa</th>
                    <th className="px-3 py-3 text-right font-medium">Vezes no período</th>
                    <th className="px-3 py-3 text-right font-medium">Pessoas</th>
                    <th className="px-5 py-3 text-right font-medium">Tempo envolvido</th>
                  </tr>
                </thead>
                <tbody>
                  {pares.slice(0, 20).map((p) => (
                    <tr key={`${p.a}|${p.b}`} className="border-b border-border/60 last:border-0">
                      <td className="px-5 py-3 font-medium text-foreground">
                        {p.a} <span className="text-foreground/45">↔</span> {p.b}
                      </td>
                      <td className="px-3 py-3 text-right tabular-nums">{taxa(Number(p.dias_pessoa) ? Number(p.vezes) / Number(p.dias_pessoa) : null)}</td>
                      <td className="px-3 py-3 text-right tabular-nums">{Number(p.vezes)}</td>
                      <td className="px-3 py-3 text-right tabular-nums">{Number(p.pessoas)}</td>
                      <td className="px-5 py-3 text-right tabular-nums">{duracao(Number(p.segundos))}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </Card>

          {semSinal.length > 0 ? (
            <Card className="overflow-x-auto">
              <div className="px-5 pt-5">
                <h2 className="text-sm font-semibold text-foreground">Maiores consumidores de tempo sem sinal de trabalho manual</h2>
                <p className="text-xs text-foreground/55">Vale conhecer: muito tempo aqui pode pedir treinamento ou processo, não automação.</p>
              </div>
              <table className="mt-3 w-full text-sm">
                <thead>
                  <tr className="border-b border-border text-left text-xs text-foreground/55">
                    <th className="px-5 py-3 font-medium">Atividade</th>
                    <th className="px-3 py-3 text-right font-medium">Horas por mês</th>
                    <th className="px-3 py-3 text-right font-medium">Pessoas</th>
                    <th className="px-3 py-3 text-right font-medium">Teclas por min</th>
                    <th className="px-3 py-3 text-right font-medium">Cliques por min</th>
                    <th className="px-5 py-3 text-right font-medium">Cópias por hora</th>
                  </tr>
                </thead>
                <tbody>
                  {semSinal.map((o) => (
                    <tr key={o.rotulo} className="border-b border-border/60 last:border-0">
                      <td className="max-w-64 truncate px-5 py-3 font-medium text-foreground" title={o.rotulo}>
                        {o.rotulo}
                      </td>
                      <td className="px-3 py-3 text-right tabular-nums">{Math.round(o.horasMes)} h</td>
                      <td className="px-3 py-3 text-right tabular-nums">{o.pessoas}</td>
                      <td className="px-3 py-3 text-right tabular-nums">{taxa(o.teclasMin)}</td>
                      <td className="px-3 py-3 text-right tabular-nums">{taxa(o.cliquesMin, 1)}</td>
                      <td className="px-5 py-3 text-right tabular-nums">{taxa(o.copiasHora)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </Card>
          ) : null}
        </>
      )}

      <p className="text-xs text-foreground/45">
        Sinais: digitação pesada a partir de {LIMITES.teclasPorMin} teclas por minuto de uso; muitos cliques a partir de {LIMITES.cliquesPorMin} por
        minuto; muito copiar e colar a partir de {LIMITES.copiasPorHora} cópias por hora; muitas telas a partir de {LIMITES.telasPorDia} títulos de
        janela diferentes por pessoa por dia; vai e volta a partir de {LIMITES.vaiEVoltaPorDia} vezes por dia. Horas por mês projetadas para{" "}
        {LIMITES.diasUteisMes} dias úteis; entram atividades a partir de {LIMITES.horasMesMinimas} horas por mês. O agente conta quantidades: não
        registra o que é digitado nem o que é copiado, e nada é contado no que a lista de exclusão oculta. Os limites são um ponto de partida e
        podem ser ajustados depois de algumas semanas de dados.
      </p>
    </div>
  );
}
