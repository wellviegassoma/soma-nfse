import Link from "next/link";
import { requirePermissao } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { Card } from "@/components/ui/Card";
import { Alert } from "@/components/ui/Alert";
import { cn } from "@/lib/cn";
import { CLASSE_COR, CLASSE_ROTULO, CONFIG_PADRAO, diaPorExtenso, duracao, type Classe, type ResumoDia } from "@/lib/produtividade";
import {
  LIMITES,
  gerarAlertas,
  indicadores,
  mediana,
  montarPessoas,
  pessoaVazia,
  rotuloAtividade,
  variacao,
  type Atividade,
  type GestaoDia,
  type Pessoa,
} from "@/lib/produtividade-gestao";
import { SeletorPeriodo, lerPeriodo } from "../Periodo";
import { AnaliseDrucker, lerParecer } from "../Drucker";

export const metadata = { title: "Gestão — Produtividade — Painel SOMA" };

// Fora do componente (react-hooks/purity não aceita Date.now() no render).
function agoraMs() {
  return Date.now();
}

function somar(pessoas: Pessoa[]): Pessoa {
  const t = pessoaVazia("equipe", "Equipe");
  for (const p of pessoas) {
    for (const k of Object.keys(t) as (keyof Pessoa)[]) {
      if (typeof t[k] === "number") (t[k] as number) += p[k] as number;
    }
  }
  return t;
}

function Variacao({ pct, bomSubir = true }: { pct: number | null; bomSubir?: boolean }) {
  if (pct == null) return <span className="text-xs text-foreground/45">sem período anterior para comparar</span>;
  const arred = Math.round(pct);
  if (arred === 0) return <span className="text-xs text-foreground/55">igual ao período anterior</span>;
  const bom = arred > 0 === bomSubir;
  return (
    <span className={cn("text-xs font-medium", bom ? "text-success" : "text-danger")}>
      {arred > 0 ? "▲" : "▼"} {Math.abs(arred)}% <span className="font-normal text-foreground/55">vs período anterior</span>
    </span>
  );
}

function Indicador({ titulo, valor, ajuda, children }: { titulo: string; valor: string; ajuda: string; children?: React.ReactNode }) {
  return (
    <Card className="flex flex-col gap-1 p-4">
      <span className="text-xs font-medium text-foreground/55">{titulo}</span>
      <span className="text-2xl font-semibold tabular-nums text-foreground">{valor}</span>
      {children}
      <span className="mt-1 text-xs text-foreground/45">{ajuda}</span>
    </Card>
  );
}

const pct = (v: number | null) => (v == null ? "—" : `${Math.round(v)}%`);

/**
 * Produtividade → Gestão (docs/produtividade.md, seção 15): a visão para
 * decidir. Quem precisa de atenção, como está a carga de cada pessoa, quanto
 * do tempo é concentrado e para onde vai o tempo do escritório. Só sócios.
 */
export default async function GestaoPage(props: PageProps<"/admin/produtividade/gestao">) {
  await requirePermissao("produtividade.ver");
  const periodo = lerPeriodo(await props.searchParams, agoraMs());
  const { de, ate, antesDe, antesAte } = periodo;

  const supabase = await createClient();
  const [resumo, gestao, resumoAntes, gestaoAntes, atividades, dispositivos, cfgBanco] = await Promise.all([
    supabase.rpc("produtividade_resumo_dias", { p_inicio: de, p_fim: ate }),
    supabase.rpc("produtividade_gestao_dias", { p_inicio: de, p_fim: ate }),
    supabase.rpc("produtividade_resumo_dias", { p_inicio: antesDe, p_fim: antesAte }),
    supabase.rpc("produtividade_gestao_dias", { p_inicio: antesDe, p_fim: antesAte }),
    supabase.rpc("produtividade_atividades", { p_inicio: de, p_fim: ate }),
    supabase.from("produtividade_dispositivos").select("user_id, ativo"),
    supabase.from("produtividade_configuracao").select("almoco_minutos").maybeSingle(),
  ]);
  const erro =
    resumo.error?.message ?? gestao.error?.message ?? resumoAntes.error?.message ?? gestaoAntes.error?.message ?? atividades.error?.message ?? null;
  const cfg = { almoco_minutos: (cfgBanco.data?.almoco_minutos as number | undefined) ?? CONFIG_PADRAO.almoco_minutos };

  const mapa = montarPessoas((resumo.data ?? []) as ResumoDia[], (gestao.data ?? []) as GestaoDia[], cfg);
  const anterior = montarPessoas((resumoAntes.data ?? []) as ResumoDia[], (gestaoAntes.data ?? []) as GestaoDia[], cfg);
  for (const d of dispositivos.data ?? []) {
    const id = d.user_id as string;
    if (d.ativo && !mapa.has(id)) mapa.set(id, pessoaVazia(id));
  }
  if (mapa.size) {
    const { data: perfis } = await supabase.from("profiles").select("id, full_name, email").in("id", [...mapa.keys()]);
    for (const p of perfis ?? []) {
      const pessoa = mapa.get(p.id as string);
      if (pessoa) pessoa.nome = (p.full_name || p.email || p.id) as string;
    }
  }
  const pessoas = [...mapa.values()].sort((a, b) => a.nome.localeCompare(b.nome));
  const alertas = gerarAlertas(pessoas, anterior);

  const equipe = somar(pessoas);
  const equipeAntes = somar([...anterior.values()]);
  const ie = indicadores(equipe);
  const ia = indicadores(equipeAntes);
  const medAtivoDia = mediana(pessoas.filter((p) => p.dias > 0).map((p) => indicadores(p).ativoDia ?? NaN));
  const naoClassificadoPct = equipe.ativo ? (equipe.naoClassificado / equipe.ativo) * 100 : 0;

  // Para onde vai o tempo: soma por programa/site (a mesma atividade pode vir em mais de uma classe).
  const porRotulo = new Map<string, { rotulo: string; classe: Classe; segundos: number; pessoas: number; maior: number }>();
  let totalAtividades = 0;
  for (const a of (atividades.data ?? []) as Atividade[]) {
    const rotulo = rotuloAtividade(a);
    const seg = Number(a.segundos);
    totalAtividades += seg;
    const atual = porRotulo.get(rotulo);
    if (!atual) porRotulo.set(rotulo, { rotulo, classe: a.classe, segundos: seg, pessoas: Number(a.pessoas), maior: seg });
    else {
      atual.segundos += seg;
      atual.pessoas = Math.max(atual.pessoas, Number(a.pessoas));
      if (seg > atual.maior) {
        atual.maior = seg;
        atual.classe = a.classe;
      }
    }
  }
  const sistemas = [...porRotulo.values()].sort((a, b) => b.segundos - a.segundos).slice(0, 12);
  const maiorSistema = sistemas[0]?.segundos ?? 0;
  const diasBase = Math.max(1, new Set(((resumo.data ?? []) as ResumoDia[]).map((r) => r.dia)).size);

  return (
    <div className="flex flex-col gap-6">
      <div>
        <h1 className="text-xl font-semibold text-foreground">Gestão</h1>
        <p className="text-sm text-foreground/60">
          Período: {diaPorExtenso(de)} a {diaPorExtenso(ate)}, comparado com os {periodo.dias} dias anteriores.
        </p>
      </div>

      <SeletorPeriodo base="/admin/produtividade/gestao" periodo={periodo} />

      <AnaliseDrucker parecer={await lerParecer(supabase)} secoes={["equipe", "pessoas"]} passos />

      {erro ? (
        <Alert>
          Não consegui ler os dados ({erro}). Se for a primeira vez, falta aplicar a migration
          <code className="mx-1">20261228010000_fase_eg_produtividade_gestao.sql</code>.
        </Alert>
      ) : pessoas.length === 0 ? (
        <Card className="p-6 text-sm text-foreground/60">
          Nenhuma máquina cadastrada ainda. Comece em{" "}
          <Link href="/admin/produtividade/dispositivos" className="font-medium text-brand hover:underline">
            Dispositivos
          </Link>
          .
        </Card>
      ) : (
        <>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <Indicador
              titulo="Uso ativo por pessoa, por dia"
              valor={ie.ativoDia == null ? "—" : duracao(ie.ativoDia)}
              ajuda="Tempo com teclado ou mouse no expediente, em média."
            >
              <Variacao pct={variacao(ie.ativoDia, ia.ativoDia)} />
            </Indicador>
            <Indicador titulo="Tempo produtivo" valor={pct(ie.produtivoPct)} ajuda="Parte do uso ativo em programas e sites marcados como produtivos.">
              <Variacao pct={variacao(ie.produtivoPct, ia.produtivoPct)} />
            </Indicador>
            <Indicador
              titulo="Concentração"
              valor={pct(ie.focoPct)}
              ajuda="Parte do uso ativo em trechos de 15 minutos ou mais no mesmo programa ou site."
            >
              <Variacao pct={variacao(ie.focoPct, ia.focoPct)} />
            </Indicador>
            <Indicador
              titulo="Fora do expediente"
              valor={duracao(equipe.fora)}
              ajuda="Uso ativo da equipe antes ou depois do horário e em fins de semana, somado."
            >
              <Variacao pct={variacao(equipe.fora, equipeAntes.fora)} bomSubir={false} />
            </Indicador>
          </div>

          <Card className="p-5">
            <h2 className="text-sm font-semibold text-foreground">Precisa da sua atenção</h2>
            {alertas.length === 0 ? (
              <p className="mt-2 text-sm text-foreground/60">Nenhuma exceção no período.</p>
            ) : (
              <ul className="mt-3 flex flex-col gap-2">
                {alertas.map((a, i) => (
                  <li key={i} className="flex items-start gap-3 text-sm">
                    <span className={cn("mt-1.5 h-2 w-2 shrink-0 rounded-full", a.gravidade === "alta" ? "bg-danger" : "bg-warning")} />
                    <span>
                      <Link href={`/admin/produtividade/${a.userId}?dia=${ate}`} className="font-medium text-foreground hover:text-brand">
                        {a.nome}
                      </Link>
                      <span className="text-foreground/70"> — {a.texto}</span>
                    </span>
                  </li>
                ))}
              </ul>
            )}
            {naoClassificadoPct >= LIMITES.naoClassificadoPct ? (
              <p className="mt-3 text-xs text-foreground/55">
                {Math.round(naoClassificadoPct)}% do uso ativo ainda não tem categoria, o que distorce o tempo produtivo.{" "}
                <Link href="/admin/produtividade/categorias" className="font-medium text-brand hover:underline">
                  Classificar agora
                </Link>
                .
              </p>
            ) : null}
          </Card>

          <Card className="overflow-x-auto">
            <div className="px-5 pt-5">
              <h2 className="text-sm font-semibold text-foreground">Carga e ritmo por pessoa</h2>
              <p className="text-xs text-foreground/55">
                A barra compara o uso ativo por dia com a mediana da equipe
                {medAtivoDia ? ` (${duracao(medAtivoDia)})` : ""}. A seta compara o tempo produtivo por dia com o período anterior da própria pessoa.
              </p>
            </div>
            <table className="mt-3 w-full text-sm">
              <thead>
                <tr className="border-b border-border text-left text-xs text-foreground/55">
                  <th className="px-5 py-3 font-medium">Pessoa</th>
                  <th className="px-3 py-3 text-right font-medium">Dias</th>
                  <th className="px-3 py-3 font-medium">Uso ativo por dia</th>
                  <th className="px-3 py-3 text-right font-medium">Produtivo</th>
                  <th className="px-3 py-3 text-right font-medium">Tendência</th>
                  <th className="px-3 py-3 text-right font-medium">Concentração</th>
                  <th className="px-3 py-3 text-right font-medium">Trocas por hora</th>
                  <th className="px-3 py-3 text-right font-medium">Almoço</th>
                  <th className="px-5 py-3 text-right font-medium">Fora do expediente</th>
                </tr>
              </thead>
              <tbody>
                {pessoas.map((p) => {
                  const i = indicadores(p);
                  const ant = anterior.get(p.userId);
                  const tendencia = ant && ant.dias > 0 ? variacao(i.produtivoDia, indicadores(ant).produtivoDia) : null;
                  const carga = medAtivoDia && i.ativoDia != null ? i.ativoDia / medAtivoDia : null;
                  return (
                    <tr key={p.userId} className="border-b border-border/60 last:border-0 hover:bg-surface-muted/50">
                      <td className="px-5 py-3">
                        <Link href={`/admin/produtividade/${p.userId}?dia=${ate}`} className="font-medium text-foreground hover:text-brand">
                          {p.nome}
                        </Link>
                      </td>
                      {p.diasQualquer === 0 ? (
                        <td colSpan={8} className="px-5 py-3 text-right text-foreground/45">
                          Sem registro no período
                        </td>
                      ) : (
                        <>
                          <td className="px-3 py-3 text-right tabular-nums">{p.dias}</td>
                          <td className="px-3 py-3">
                            <div className="flex items-center gap-2">
                              <span className="w-12 text-right tabular-nums">{i.ativoDia == null ? "—" : duracao(i.ativoDia)}</span>
                              <div className="relative h-2.5 w-28 rounded-full bg-surface-muted" title="A marca vertical é a mediana da equipe">
                                {carga != null ? (
                                  <div
                                    className={cn("h-full rounded-full", carga > 1.2 ? "bg-warning" : carga < 0.7 ? "bg-foreground/35" : "bg-brand")}
                                    style={{ width: `${Math.min(100, carga * 66.7)}%` }}
                                  />
                                ) : null}
                                <div className="absolute inset-y-[-2px] left-[66.7%] w-px bg-foreground/50" />
                              </div>
                            </div>
                          </td>
                          <td className="px-3 py-3 text-right tabular-nums text-success">{pct(i.produtivoPct)}</td>
                          <td className="px-3 py-3 text-right tabular-nums">
                            {tendencia == null ? (
                              <span className="text-foreground/40">—</span>
                            ) : (
                              <span className={cn(tendencia <= -LIMITES.quedaPct ? "font-medium text-danger" : tendencia >= 10 ? "text-success" : "text-foreground/65")}>
                                {tendencia > 0 ? "▲" : tendencia < 0 ? "▼" : ""} {Math.abs(Math.round(tendencia))}%
                              </span>
                            )}
                          </td>
                          <td className="px-3 py-3 text-right tabular-nums">{pct(i.focoPct)}</td>
                          <td className="px-3 py-3 text-right tabular-nums">{i.trocasHora == null ? "—" : Math.round(i.trocasHora)}</td>
                          <td className="px-3 py-3 text-right tabular-nums">
                            {i.almocoMedio == null ? <span className="text-foreground/40">—</span> : `${Math.round(i.almocoMedio)} min`}
                            {p.almocoSemPausa > 0 ? (
                              <span className="ml-1 text-xs text-warning" title="Dias em que trabalhou no horário de almoço">
                                · {p.almocoSemPausa} sem pausa
                              </span>
                            ) : null}
                          </td>
                          <td className={cn("px-5 py-3 text-right tabular-nums", (i.foraDia ?? 0) >= LIMITES.foraDiaS ? "font-medium text-warning" : "text-foreground/65")}>
                            {duracao(p.fora)}
                          </td>
                        </>
                      )}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </Card>

          <Card className="p-5">
            <div className="flex flex-wrap items-end justify-between gap-2">
              <div>
                <h2 className="text-sm font-semibold text-foreground">Para onde vai o tempo do escritório</h2>
                <p className="text-xs text-foreground/55">Uso ativo da equipe por programa ou site, com a projeção para um mês de {LIMITES.diasUteisMes} dias úteis.</p>
              </div>
              <Link href={`/admin/produtividade/automacao?de=${de}&ate=${ate}`} className="text-sm font-medium text-brand hover:underline">
                Ver oportunidades de automação
              </Link>
            </div>
            {sistemas.length === 0 ? (
              <p className="mt-3 text-sm text-foreground/60">Sem uso registrado no período.</p>
            ) : (
              <table className="mt-4 w-full text-sm">
                <tbody>
                  {sistemas.map((s) => (
                    <tr key={s.rotulo} className="border-b border-border/50 last:border-0">
                      <td className="w-56 max-w-56 truncate py-2 pr-3 font-medium text-foreground" title={s.rotulo}>
                        {s.rotulo}
                      </td>
                      <td className="py-2 pr-3">
                        <div className="h-2.5 rounded-full bg-surface-muted">
                          <div
                            className={cn("h-full rounded-full", CLASSE_COR[s.classe].barra)}
                            title={CLASSE_ROTULO[s.classe]}
                            style={{ width: `${maiorSistema ? Math.max(2, (s.segundos / maiorSistema) * 100) : 0}%` }}
                          />
                        </div>
                      </td>
                      <td className="w-20 py-2 pr-3 text-right tabular-nums">{duracao(s.segundos)}</td>
                      <td className="w-14 py-2 pr-3 text-right tabular-nums text-foreground/55">
                        {totalAtividades ? `${Math.round((s.segundos / totalAtividades) * 100)}%` : "—"}
                      </td>
                      <td className="w-24 py-2 pr-3 text-right tabular-nums text-foreground/70">
                        {Math.round((s.segundos / 3600 / diasBase) * LIMITES.diasUteisMes)} h/mês
                      </td>
                      <td className="w-24 py-2 text-right text-xs text-foreground/55">
                        {s.pessoas} {s.pessoas === 1 ? "pessoa" : "pessoas"}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </Card>
        </>
      )}

      <p className="text-xs text-foreground/45">
        Este painel mede o uso do computador, não a entrega nem a qualidade do trabalho: ligação, reunião e leitura em papel não aparecem
        como uso ativo. Os alertas são um convite para conversar, não uma conclusão. Com menos de {LIMITES.diasMinimos} dias de registro não
        há alerta de tendência, e a comparação com a equipe só aparece a partir de {LIMITES.pessoasParaMediana} pessoas com registro.
      </p>
    </div>
  );
}
