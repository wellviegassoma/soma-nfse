import Link from "next/link";
import { notFound } from "next/navigation";
import { requirePermissao } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { buscarTudoPaginado } from "@/lib/supabase/paginacao";
import { Card } from "@/components/ui/Card";
import { cn } from "@/lib/cn";
import { uuidLike } from "@/lib/zod-helpers";
import {
  CLASSE_COR,
  CLASSE_ROTULO,
  classificar,
  deduzirAlmoco,
  diaBrasilia,
  diaPorExtenso,
  diaValido,
  duracao,
  hora,
  instante,
  juntarVizinhos,
  maisUsados,
  rotuloUso,
  somarDias,
  type BlocoUso,
  type Classe,
  type Regra,
} from "@/lib/produtividade";

export const metadata = { title: "Produtividade — Painel SOMA" };

function agoraMs() {
  return Date.now();
}

/**
 * Produtividade → Pessoa: o dia de uma pessoa em blocos (linha do tempo),
 * almoço deduzido, programas e sites mais usados e a lista detalhada.
 */
export default async function ProdutividadePessoaPage(props: PageProps<"/admin/produtividade/[userId]">) {
  await requirePermissao("produtividade.ver");
  const { userId } = await props.params;
  if (!uuidLike.safeParse(userId).success) notFound();
  const sp = await props.searchParams;
  const hoje = diaBrasilia(agoraMs());
  const dia = diaValido(sp.dia as string) ? (sp.dia as string) : hoje;

  const supabase = await createClient();
  const inicioDia = new Date(instante(dia, 0)).toISOString();
  const fimDia = new Date(instante(dia, 24)).toISOString();
  const [perfil, cfg, regrasR, capturasR, blocos] = await Promise.all([
    supabase.from("profiles").select("full_name, email").eq("id", userId).maybeSingle(),
    supabase.from("produtividade_configuracao").select("expediente_inicio, expediente_fim, almoco_minutos").maybeSingle(),
    // Regras gerais + exceções desta pessoa. Sem a migration fase_ed vem erro e tudo fica "não classificado".
    supabase.from("produtividade_regras").select("tipo, valor, classe, user_id").or(`user_id.is.null,user_id.eq.${userId}`).limit(5000),
    supabase
      .from("produtividade_capturas")
      .select("id", { count: "exact", head: true })
      .eq("user_id", userId)
      .gte("momento", inicioDia)
      .lt("momento", fimDia),
    buscarTudoPaginado<BlocoUso>((from, to) =>
      supabase
        .from("produtividade_blocos")
        .select("inicio, fim, tipo, programa, titulo, dominio")
        .eq("user_id", userId)
        .gte("inicio", inicioDia)
        .lt("inicio", fimDia)
        .order("inicio")
        .order("id")
        .range(from, to),
    ),
  ]);
  if (!perfil.data) notFound();
  const nome = (perfil.data.full_name || perfil.data.email || userId) as string;
  const expIni = Number(String(cfg.data?.expediente_inicio ?? "08:00").slice(0, 2));
  const expFim = Number(String(cfg.data?.expediente_fim ?? "18:00").slice(0, 2));
  const almoco = deduzirAlmoco(blocos, dia, cfg.data?.almoco_minutos ?? 60);
  const regras = (regrasR.data ?? []) as Regra[];
  const classeDe = (b: Pick<BlocoUso, "programa" | "dominio">): Classe => classificar(regras, userId, b.programa, b.dominio);
  const prints = capturasR.count ?? 0;

  const seg = (b: BlocoUso) => (Date.parse(b.fim) - Date.parse(b.inicio)) / 1000;
  const noExpediente = (b: BlocoUso) => Date.parse(b.inicio) >= instante(dia, expIni) && Date.parse(b.inicio) < instante(dia, expFim);
  const ativos = blocos.filter((b) => b.tipo === "ativo");
  const ativoExp = ativos.filter(noExpediente).reduce((s, b) => s + seg(b), 0);
  const ociosoExp = blocos.filter((b) => b.tipo === "ocioso" && noExpediente(b)).reduce((s, b) => s + seg(b), 0);
  const ativoFora = ativos.filter((b) => !noExpediente(b)).reduce((s, b) => s + seg(b), 0);
  const porClasse: Record<Classe, number> = { produtivo: 0, improdutivo: 0, neutro: 0, nao_classificado: 0 };
  for (const b of ativos) if (noExpediente(b)) porClasse[classeDe(b)] += seg(b);
  const primeiro = ativos.length ? ativos[0].inicio : null;
  const ultimo = ativos.length ? ativos.reduce((m, b) => (b.fim > m ? b.fim : m), ativos[0].fim) : null;

  // Régua: do começo ao fim do expediente, alargada se houve uso fora dele.
  const horaDe = (iso: string) => Math.floor((Date.parse(iso) - instante(dia, 0)) / 3_600_000);
  const reguaIni = Math.max(0, Math.min(expIni - 1, primeiro ? horaDe(primeiro) : 24));
  const reguaFim = Math.min(24, Math.max(expFim + 1, ultimo ? horaDe(ultimo) + 1 : 0));
  const t0 = instante(dia, reguaIni);
  const larguraMs = instante(dia, reguaFim) - t0;
  const pct = (ms: number) => `${Math.max(0, Math.min(100, ((ms - t0) / larguraMs) * 100))}%`;
  const horas = Array.from({ length: reguaFim - reguaIni + 1 }, (_, i) => reguaIni + i);

  const juntos = juntarVizinhos(blocos);
  const top = maisUsados(blocos)
    .slice(0, 12)
    .map((t) => ({ ...t, classe: classeDe(t.site ? { programa: null, dominio: t.rotulo } : { programa: t.rotulo, dominio: null }) }));
  const topTotal = ativos.reduce((s, b) => s + seg(b), 0);

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold text-foreground">{nome}</h1>
          <p className="text-sm capitalize text-foreground/60">{diaPorExtenso(dia)}</p>
        </div>
        <div className="flex items-center gap-2 text-sm">
          <Link href={`?dia=${somarDias(dia, -1)}`} className="rounded-lg border border-border px-3 py-1.5 font-medium hover:bg-surface-muted">
            ← Dia anterior
          </Link>
          {prints > 0 && (
            <Link
              href={`/admin/produtividade/prints?dia=${dia}&pessoa=${userId}`}
              className="rounded-lg border border-danger/40 px-3 py-1.5 font-medium text-danger hover:bg-danger-soft"
            >
              {prints} {prints === 1 ? "print" : "prints"}
            </Link>
          )}
          {dia < hoje && (
            <Link href={`?dia=${somarDias(dia, 1)}`} className="rounded-lg border border-border px-3 py-1.5 font-medium hover:bg-surface-muted">
              Dia seguinte →
            </Link>
          )}
        </div>
      </div>

      {blocos.length === 0 ? (
        <Card className="p-6 text-sm text-foreground/60">Sem registro neste dia.</Card>
      ) : (
        <>
          <div className="flex flex-wrap gap-3">
            <Numero rotulo="Ativo no expediente" valor={duracao(ativoExp)} />
            <Numero rotulo="Produtivo" valor={duracao(porClasse.produtivo)} />
            <Numero rotulo="Improdutivo" valor={duracao(porClasse.improdutivo)} destaque={porClasse.improdutivo >= 600} />
            <Numero rotulo="Não classificado" valor={duracao(porClasse.nao_classificado)} />
            <Numero rotulo="Ocioso no expediente" valor={duracao(ociosoExp)} />
            <Numero rotulo="Ativo fora do expediente" valor={duracao(ativoFora)} destaque={ativoFora >= 600} />
            <Numero rotulo="Primeiro uso" valor={hora(primeiro)} />
            <Numero rotulo="Último uso" valor={hora(ultimo)} />
            <Numero
              rotulo="Almoço (deduzido)"
              valor={
                almoco.situacao === "pausa"
                  ? `${hora(almoco.inicio)}–${hora(almoco.fim)} · ${duracao(almoco.minutos * 60)}`
                  : almoco.situacao === "sem_pausa"
                    ? "Sem pausa de 30 min"
                    : "—"
              }
              destaque={almoco.situacao === "sem_pausa" || (almoco.situacao === "pausa" && almoco.longo)}
              nota={
                almoco.situacao === "pausa" && almoco.longo
                  ? "Acima do previsto"
                  : almoco.situacao === "sem_pausa"
                    ? "Usou a máquina das 11h às 15h sem parar"
                    : undefined
              }
            />
          </div>

          <Card className="p-4">
            <div className="mb-2 flex items-center gap-4 text-xs text-foreground/55">
              <span className="font-semibold text-foreground/70">Linha do tempo</span>
              {(["produtivo", "neutro", "nao_classificado", "improdutivo"] as Classe[]).map((c) => (
                <span key={c} className="flex items-center gap-1.5">
                  <span className={cn("h-2.5 w-2.5 rounded-sm", CLASSE_COR[c].barra)} /> {CLASSE_ROTULO[c]}
                </span>
              ))}
              <span className="flex items-center gap-1.5">
                <span className="h-2.5 w-2.5 rounded-sm bg-foreground/10" /> Ocioso
              </span>
              <span className="flex items-center gap-1.5">
                <span className="h-2.5 w-2.5 rounded-sm border border-border" /> Sem registro (desligado ou suspenso)
              </span>
            </div>
            <div className="relative h-10 overflow-hidden rounded-lg border border-border bg-surface-muted/40">
              {/* Expediente ao fundo */}
              <div
                className="absolute inset-y-0 bg-brand/5"
                style={{ left: pct(instante(dia, expIni)), width: `calc(${pct(instante(dia, expFim))} - ${pct(instante(dia, expIni))})` }}
              />
              {juntos.map((b) => {
                const ini = Date.parse(b.inicio);
                const fim = Date.parse(b.fim);
                return (
                  <div
                    key={b.inicio}
                    title={`${hora(ini)}–${hora(fim)} · ${b.tipo === "ocioso" ? "Ocioso" : `${rotuloUso(b)}${b.titulo ? ` — ${b.titulo}` : ""}`}`}
                    className={cn("absolute inset-y-0", b.tipo === "ativo" ? CLASSE_COR[classeDe(b)].barra : "bg-foreground/10")}
                    style={{ left: pct(ini), width: `${((fim - ini) / larguraMs) * 100}%` }}
                  />
                );
              })}
            </div>
            <div className="relative mt-1 h-4 text-[10px] text-foreground/45">
              {horas.map((h) => (
                <span key={h} className="absolute -translate-x-1/2 tabular-nums" style={{ left: pct(instante(dia, h)) }}>
                  {h}h
                </span>
              ))}
            </div>
          </Card>

          <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,2fr)]">
            <Card className="p-4">
              <h2 className="mb-3 text-sm font-semibold text-foreground/70">Mais usados (tempo ativo)</h2>
              <div className="flex flex-col gap-2">
                {top.map((t) => (
                  <div key={t.rotulo} className="text-sm">
                    <div className="flex items-baseline justify-between gap-3">
                      <span className="truncate text-foreground" title={t.rotulo}>
                        {t.rotulo}
                        {t.site && <span className="ml-1.5 text-xs text-foreground/40">site</span>}
                        <span className={cn("ml-1.5 text-xs", CLASSE_COR[t.classe].texto)}>{CLASSE_ROTULO[t.classe]}</span>
                      </span>
                      <span className="shrink-0 tabular-nums text-foreground/65">{duracao(t.segundos)}</span>
                    </div>
                    <div className="mt-1 h-1.5 rounded-full bg-surface-muted">
                      <div className={cn("h-full rounded-full", CLASSE_COR[t.classe].barra)} style={{ width: `${topTotal ? (t.segundos / topTotal) * 100 : 0}%` }} />
                    </div>
                  </div>
                ))}
              </div>
            </Card>

            <Card className="max-h-[640px] overflow-auto">
              <table className="w-full text-sm">
                <thead className="sticky top-0 bg-surface">
                  <tr className="border-b border-border text-left text-xs text-foreground/55">
                    <th className="px-4 py-2.5 font-medium">Horário</th>
                    <th className="px-4 py-2.5 text-right font-medium">Duração</th>
                    <th className="px-4 py-2.5 font-medium">Programa / site</th>
                    <th className="px-4 py-2.5 font-medium">Janela</th>
                  </tr>
                </thead>
                <tbody>
                  {juntos.map((b) => (
                    <tr key={b.inicio} className={cn("border-b border-border/50 last:border-0", b.tipo === "ocioso" && "text-foreground/40")}>
                      <td className="whitespace-nowrap px-4 py-1.5 tabular-nums">
                        {hora(b.inicio)}–{hora(b.fim)}
                      </td>
                      <td className="whitespace-nowrap px-4 py-1.5 text-right tabular-nums">{duracao(seg(b))}</td>
                      <td className="max-w-[200px] truncate px-4 py-1.5">{b.tipo === "ocioso" ? "Ocioso" : rotuloUso(b)}</td>
                      <td className="max-w-[420px] truncate px-4 py-1.5 text-foreground/65" title={b.titulo ?? undefined}>
                        {b.titulo ?? ""}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </Card>
          </div>
        </>
      )}
    </div>
  );
}

function Numero({ rotulo, valor, destaque, nota }: { rotulo: string; valor: string; destaque?: boolean; nota?: string }) {
  return (
    <Card className={cn("px-4 py-3", destaque && "border-warning/50 bg-warning-soft")}>
      <div className="text-xs text-foreground/55">{rotulo}</div>
      <div className="text-lg font-semibold tabular-nums text-foreground">{valor}</div>
      {nota && <div className="text-xs text-foreground/60">{nota}</div>}
    </Card>
  );
}
