import Link from "next/link";
import { requirePermissao } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { buscarTudoPaginado } from "@/lib/supabase/paginacao";
import { Card } from "@/components/ui/Card";
import { Alert } from "@/components/ui/Alert";
import { cn } from "@/lib/cn";
import {
  COLUNAS_CONFIG,
  CONFIG_PADRAO,
  deduzirAlmoco,
  diaBrasilia,
  diaPorExtenso,
  diaValido,
  duracao,
  hora,
  instante,
  noExpediente,
  somarDias,
  type BlocoUso,
  type ConfigProdutividade,
} from "@/lib/produtividade";

export const metadata = { title: "Jornada — Produtividade — Painel SOMA" };

function agoraMs() {
  return Date.now();
}

type BlocoComPessoa = BlocoUso & { user_id: string };

/**
 * Produtividade → Jornada: um dia da equipe inteira — primeiro e último uso,
 * almoço deduzido (maior pausa entre 11h e 15h), almoço longo, quem trabalhou
 * no almoço e quanto tempo de uso houve fora do expediente.
 */
export default async function JornadaPage(props: PageProps<"/admin/produtividade/jornada">) {
  await requirePermissao("produtividade.ver");
  const sp = await props.searchParams;
  const hoje = diaBrasilia(agoraMs());
  const dia = diaValido(sp.dia as string) ? (sp.dia as string) : hoje;

  const supabase = await createClient();
  let erro: string | null = null;
  let blocos: BlocoComPessoa[] = [];
  try {
    blocos = await buscarTudoPaginado<BlocoComPessoa>((from, to) =>
      supabase
        .from("produtividade_blocos")
        .select("user_id, inicio, fim, tipo, programa, titulo, dominio")
        .gte("inicio", new Date(instante(dia, 0)).toISOString())
        .lt("inicio", new Date(instante(dia, 24)).toISOString())
        .order("inicio")
        .order("id")
        .range(from, to),
    );
  } catch (e) {
    erro = e instanceof Error ? e.message : String(e);
  }
  const { data: cfgBanco } = await supabase.from("produtividade_configuracao").select(COLUNAS_CONFIG).maybeSingle();
  const cfg: ConfigProdutividade = { ...CONFIG_PADRAO, ...((cfgBanco ?? {}) as Partial<ConfigProdutividade>) };

  const porPessoa = new Map<string, BlocoComPessoa[]>();
  for (const b of blocos) {
    const lista = porPessoa.get(b.user_id) ?? [];
    lista.push(b);
    porPessoa.set(b.user_id, lista);
  }
  const { data: perfis } = porPessoa.size
    ? await supabase.from("profiles").select("id, full_name, email").in("id", [...porPessoa.keys()])
    : { data: [] };
  const nomes = new Map((perfis ?? []).map((p) => [p.id as string, (p.full_name || p.email || p.id) as string]));

  const linhas = [...porPessoa.entries()]
    .map(([userId, lista]) => {
      const ativos = lista.filter((b) => b.tipo === "ativo");
      const seg = (b: BlocoUso) => (Date.parse(b.fim) - Date.parse(b.inicio)) / 1000;
      const fora = ativos.filter((b) => !noExpediente(cfg, Date.parse(b.inicio)));
      const expIni = instante(dia, 0) + Number(cfg.expediente_inicio.slice(0, 2)) * 3_600_000 + Number(cfg.expediente_inicio.slice(3, 5)) * 60_000;
      return {
        userId,
        nome: nomes.get(userId) ?? userId,
        primeiro: ativos.length ? ativos[0].inicio : null,
        ultimo: ativos.length ? ativos.reduce((m, b) => (b.fim > m ? b.fim : m), ativos[0].fim) : null,
        almoco: deduzirAlmoco(lista, dia, cfg.almoco_minutos),
        antes: fora.filter((b) => Date.parse(b.inicio) < expIni).reduce((s, b) => s + seg(b), 0),
        depois: fora.filter((b) => Date.parse(b.inicio) >= expIni).reduce((s, b) => s + seg(b), 0),
      };
    })
    .sort((a, b) => a.nome.localeCompare(b.nome));

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold text-foreground">Jornada</h1>
          <p className="text-sm capitalize text-foreground/60">
            {diaPorExtenso(dia)} · expediente das {cfg.expediente_inicio.slice(0, 5)} às {cfg.expediente_fim.slice(0, 5)} · almoço previsto de{" "}
            {cfg.almoco_minutos} min
          </p>
        </div>
        <div className="flex items-center gap-2 text-sm">
          <Link href={`?dia=${somarDias(dia, -1)}`} className="rounded-lg border border-border px-3 py-1.5 font-medium hover:bg-surface-muted">
            ← Dia anterior
          </Link>
          {dia < hoje && (
            <Link href={`?dia=${somarDias(dia, 1)}`} className="rounded-lg border border-border px-3 py-1.5 font-medium hover:bg-surface-muted">
              Dia seguinte →
            </Link>
          )}
        </div>
      </div>

      {erro ? (
        <Alert>Não consegui ler os dados ({erro}).</Alert>
      ) : linhas.length === 0 ? (
        <Card className="p-6 text-sm text-foreground/60">Sem registro neste dia.</Card>
      ) : (
        <Card className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-border text-left text-xs text-foreground/55">
                <th className="px-4 py-3 font-medium">Pessoa</th>
                <th className="px-4 py-3 text-right font-medium">Primeiro uso</th>
                <th className="px-4 py-3 text-right font-medium">Último uso</th>
                <th className="px-4 py-3 font-medium">Almoço (deduzido)</th>
                <th className="px-4 py-3 text-right font-medium">Antes do expediente</th>
                <th className="px-4 py-3 text-right font-medium">Depois do expediente</th>
              </tr>
            </thead>
            <tbody>
              {linhas.map((l) => (
                <tr key={l.userId} className="border-b border-border/60 last:border-0 hover:bg-surface-muted/50">
                  <td className="px-4 py-3">
                    <Link href={`/admin/produtividade/${l.userId}?dia=${dia}`} className="font-medium text-foreground hover:text-brand">
                      {l.nome}
                    </Link>
                  </td>
                  <td className="px-4 py-3 text-right tabular-nums">{hora(l.primeiro)}</td>
                  <td className="px-4 py-3 text-right tabular-nums">{hora(l.ultimo)}</td>
                  <td className="px-4 py-3">
                    {l.almoco.situacao === "pausa" ? (
                      <span className={cn("tabular-nums", l.almoco.longo && "font-medium text-warning")}>
                        {hora(l.almoco.inicio)}–{hora(l.almoco.fim)} · {duracao(l.almoco.minutos * 60)}
                        {l.almoco.longo && " · acima do previsto"}
                      </span>
                    ) : l.almoco.situacao === "sem_pausa" ? (
                      <span className="font-medium text-warning">Trabalhou no almoço (sem pausa de 30 min)</span>
                    ) : (
                      <span className="text-foreground/40">—</span>
                    )}
                  </td>
                  <td className={cn("px-4 py-3 text-right tabular-nums", l.antes >= 600 ? "font-medium text-warning" : "text-foreground/65")}>
                    {duracao(l.antes)}
                  </td>
                  <td className={cn("px-4 py-3 text-right tabular-nums", l.depois >= 600 ? "font-medium text-warning" : "text-foreground/65")}>
                    {duracao(l.depois)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      )}

      <p className="text-xs text-foreground/45">
        O almoço é deduzido: maior intervalo sem teclado e mouse entre 11h e 15h. Ligação longa ou reunião presencial nesse horário dão o mesmo
        sinal. Estes registros também mostram trabalho no intervalo e fora do horário.
      </p>
    </div>
  );
}
