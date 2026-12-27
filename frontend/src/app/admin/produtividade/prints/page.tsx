import Link from "next/link";
import { requirePermissao, requireUser } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { listarEquipe } from "@/lib/tarefas";
import { BUCKET_CAPTURAS } from "@/lib/produtividade-servidor";
import { Card } from "@/components/ui/Card";
import { Alert } from "@/components/ui/Alert";
import { uuidLike } from "@/lib/zod-helpers";
import { diaBrasilia, diaPorExtenso, diaValido, hora, instante, somarDias } from "@/lib/produtividade";

export const metadata = { title: "Prints — Produtividade — Painel SOMA" };

function agoraMs() {
  return Date.now();
}

type Captura = { id: string; user_id: string; momento: string; programa: string | null; dominio: string | null; titulo: string | null; caminho: string };

/**
 * Produtividade → Prints. Sem pessoa escolhida: quantos prints cada um teve no
 * dia (nenhuma imagem é aberta). Com pessoa: a galeria do dia — e cada print
 * mostrado fica registrado em produtividade_capturas_acessos (quem viu, de
 * quem, quando). As imagens saem do bucket privado por link de 5 minutos.
 */
export default async function PrintsPage(props: PageProps<"/admin/produtividade/prints">) {
  await requirePermissao("produtividade.ver");
  const user = await requireUser();
  const sp = await props.searchParams;
  const hoje = diaBrasilia(agoraMs());
  const dia = diaValido(sp.dia as string) ? (sp.dia as string) : hoje;
  const pessoa = uuidLike.safeParse(sp.pessoa).success ? (sp.pessoa as string) : null;

  const supabase = await createClient();
  let consulta = supabase
    .from("produtividade_capturas")
    .select("id, user_id, momento, programa, dominio, titulo, caminho")
    .gte("momento", new Date(instante(dia, 0)).toISOString())
    .lt("momento", new Date(instante(dia, 24)).toISOString())
    .order("momento")
    .limit(1000);
  if (pessoa) consulta = consulta.eq("user_id", pessoa);
  const [{ data, error }, equipe] = await Promise.all([consulta, listarEquipe()]);
  const capturas = (data ?? []) as Captura[];
  const nomes = new Map(equipe.map((e) => [e.id, e.nome]));

  const links = new Map<string, string>();
  if (pessoa && capturas.length) {
    // Bucket sem política: só a service role assina. A permissão já foi conferida acima.
    const { data: assinados } = await createAdminClient()
      .storage.from(BUCKET_CAPTURAS)
      .createSignedUrls(
        capturas.map((c) => c.caminho),
        300,
      );
    for (const a of assinados ?? []) if (a.path && a.signedUrl) links.set(a.path, a.signedUrl);
    await supabase.from("produtividade_capturas_acessos").upsert(
      capturas.map((c) => ({ captura_id: c.id, alvo_user_id: c.user_id, visto_por: user.id })),
      { onConflict: "captura_id,visto_por,dia", ignoreDuplicates: true },
    );
  }

  const porPessoa = new Map<string, number>();
  for (const c of capturas) porPessoa.set(c.user_id, (porPessoa.get(c.user_id) ?? 0) + 1);
  const base = (d: string, p: string | null) => `/admin/produtividade/prints?dia=${d}${p ? `&pessoa=${p}` : ""}`;

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold text-foreground">Prints{pessoa ? ` — ${nomes.get(pessoa) ?? ""}` : ""}</h1>
          <p className="text-sm capitalize text-foreground/60">{diaPorExtenso(dia)}</p>
        </div>
        <div className="flex items-center gap-2 text-sm">
          {pessoa && (
            <Link href={base(dia, null)} className="rounded-lg border border-border px-3 py-1.5 font-medium hover:bg-surface-muted">
              Todas as pessoas
            </Link>
          )}
          <Link href={base(somarDias(dia, -1), pessoa)} className="rounded-lg border border-border px-3 py-1.5 font-medium hover:bg-surface-muted">
            ← Dia anterior
          </Link>
          {dia < hoje && (
            <Link href={base(somarDias(dia, 1), pessoa)} className="rounded-lg border border-border px-3 py-1.5 font-medium hover:bg-surface-muted">
              Dia seguinte →
            </Link>
          )}
        </div>
      </div>

      {error ? (
        <Alert>
          Não consegui ler os prints ({error.message}). Se for a primeira vez, falta aplicar a migration
          <code className="mx-1">20261227150000_fase_ed_produtividade_categorias_prints.sql</code>.
        </Alert>
      ) : capturas.length === 0 ? (
        <Card className="p-6 text-sm text-foreground/60">Nenhum print neste dia.</Card>
      ) : !pessoa ? (
        <Card className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-border text-left text-xs text-foreground/55">
                <th className="px-4 py-3 font-medium">Pessoa</th>
                <th className="px-4 py-3 text-right font-medium">Prints no dia</th>
                <th className="px-4 py-3" />
              </tr>
            </thead>
            <tbody>
              {[...porPessoa.entries()]
                .sort((a, b) => b[1] - a[1])
                .map(([id, n]) => (
                  <tr key={id} className="border-b border-border/60 last:border-0">
                    <td className="px-4 py-3 font-medium text-foreground">{nomes.get(id) ?? id}</td>
                    <td className="px-4 py-3 text-right tabular-nums">{n}</td>
                    <td className="px-4 py-3 text-right">
                      <Link href={base(dia, id)} className="font-medium text-brand hover:underline">
                        Abrir →
                      </Link>
                    </td>
                  </tr>
                ))}
            </tbody>
          </table>
        </Card>
      ) : (
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
          {capturas.map((c) => {
            const link = links.get(c.caminho);
            return (
              <Card key={c.id} className="overflow-hidden">
                {link ? (
                  <a href={link} target="_blank" rel="noreferrer">
                    {/* eslint-disable-next-line @next/next/no-img-element -- link assinado de 5 min, fora do otimizador de imagens */}
                    <img src={link} alt={`Print das ${hora(c.momento)}`} loading="lazy" className="aspect-video w-full bg-surface-muted object-cover object-top" />
                  </a>
                ) : (
                  <div className="flex aspect-video items-center justify-center bg-surface-muted text-xs text-foreground/45">Imagem indisponível</div>
                )}
                <div className="px-3 py-2 text-sm">
                  <div className="flex items-baseline justify-between gap-2">
                    <span className="font-semibold tabular-nums text-foreground">{hora(c.momento)}</span>
                    <span className="truncate text-foreground/65">{c.dominio ?? c.programa ?? ""}</span>
                  </div>
                  <div className="truncate text-xs text-foreground/50" title={c.titulo ?? undefined}>
                    {c.titulo ?? ""}
                  </div>
                </div>
              </Card>
            );
          })}
        </div>
      )}

      <p className="text-xs text-foreground/45">
        Os prints ficam guardados por 30 dias. Abrir a galeria de uma pessoa registra quem viu e quando.
      </p>
    </div>
  );
}
