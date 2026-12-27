import Link from "next/link";
import { notFound } from "next/navigation";
import { requirePermissao } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { formatarDataHora } from "@/lib/formatters";
import { Card } from "@/components/ui/Card";
import { cn } from "@/lib/cn";
import { uuidLike } from "@/lib/zod-helpers";
import { diaBrasilia, instante, somarDias } from "@/lib/produtividade";
import {
  COLUNAS_INVENTARIO_LISTA,
  avaliarMaquina,
  corDaNota,
  ramGb,
  type InventarioMaquina,
  type Programa,
  type SaudeResumo,
} from "@/lib/produtividade-maquinas";

export const metadata = { title: "Máquina — Produtividade — Painel SOMA" };

function agoraMs() {
  return Date.now();
}

const DIAS = 14;
type Hora = { hora: string; cpu_media: number; cpu_pico: number; mem_media: number; mem_pico: number; disco_livre_pct: number | null };

/** Produtividade → Máquinas → uma máquina: ficha, nota com os motivos, uso por dia e programas instalados. */
export default async function MaquinaPage(props: PageProps<"/admin/produtividade/maquinas/[id]">) {
  await requirePermissao("produtividade.ver");
  const { id } = await props.params;
  if (!uuidLike.safeParse(id).success) notFound();
  const supabase = await createClient();
  const hoje = diaBrasilia(agoraMs());
  const inicio = somarDias(hoje, -(DIAS - 1));

  const [dispositivo, inventario, horasR] = await Promise.all([
    supabase.from("produtividade_dispositivos").select("id, user_id, apelido, nome_maquina, agente_versao").eq("id", id).maybeSingle(),
    supabase.from("produtividade_inventario").select(`${COLUNAS_INVENTARIO_LISTA}, programas`).eq("dispositivo_id", id).maybeSingle(),
    supabase
      .from("produtividade_saude_horaria")
      .select("hora, cpu_media, cpu_pico, mem_media, mem_pico, disco_livre_pct")
      .eq("dispositivo_id", id)
      .gte("hora", new Date(instante(inicio, 0)).toISOString())
      .order("hora")
      .limit(1000),
  ]);
  if (!dispositivo.data) notFound();
  const { data: perfil } = await supabase.from("profiles").select("full_name, email").eq("id", dispositivo.data.user_id).maybeSingle();
  const inv = (inventario.data ?? null) as unknown as InventarioMaquina | null;
  const horas = (horasR.data ?? []) as Hora[];

  // Mesmo resumo que a lista usa, calculado aqui a partir das horas.
  const resumo: SaudeResumo | null = horas.length
    ? {
        dispositivo_id: id,
        horas: horas.length,
        cpu_media: horas.reduce((s, h) => s + h.cpu_media, 0) / horas.length,
        mem_media: horas.reduce((s, h) => s + h.mem_media, 0) / horas.length,
        horas_mem_alta: horas.filter((h) => h.mem_media >= 85).length,
        horas_cpu_alta: horas.filter((h) => h.cpu_media >= 80).length,
        disco_livre_pct: horas[horas.length - 1].disco_livre_pct,
      }
    : null;
  const av = inv ? avaliarMaquina(inv, resumo) : null;

  const porDia = new Map<string, Hora[]>();
  for (const h of horas) {
    const dia = diaBrasilia(Date.parse(h.hora));
    porDia.set(dia, [...(porDia.get(dia) ?? []), h]);
  }
  const dias = [...porDia.entries()].map(([dia, hs]) => ({
    dia,
    horas: hs.length,
    mem: Math.round(hs.reduce((s, h) => s + h.mem_media, 0) / hs.length),
    memPico: Math.max(...hs.map((h) => h.mem_pico)),
    cpu: Math.round(hs.reduce((s, h) => s + h.cpu_media, 0) / hs.length),
    cpuPico: Math.max(...hs.map((h) => h.cpu_pico)),
  }));
  const programas = (inv?.programas ?? []) as Programa[];

  return (
    <div className="flex flex-col gap-6">
      <div>
        <Link href="/admin/produtividade/maquinas" className="text-sm text-foreground/55 hover:text-brand">
          ← Máquinas
        </Link>
        <h1 className="text-xl font-semibold text-foreground">{dispositivo.data.apelido as string}</h1>
        <p className="text-sm text-foreground/60">
          {(perfil?.full_name || perfil?.email || "") as string}
          {dispositivo.data.nome_maquina ? ` · ${dispositivo.data.nome_maquina}` : ""}
          {dispositivo.data.agente_versao ? ` · agente ${dispositivo.data.agente_versao}` : ""}
        </p>
      </div>

      {!inv || !av ? (
        <Card className="p-6 text-sm text-foreground/60">
          Ainda sem inventário. Ele chega no primeiro minuto depois que o agente 0.3.0 (ou mais novo) inicia nesta máquina.
        </Card>
      ) : (
        <>
          <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,2fr)]">
            <Card className="flex flex-col gap-3 p-4">
              <div className="flex items-baseline gap-3">
                <span className={cn("text-4xl font-semibold tabular-nums", corDaNota(av.nota))}>{av.nota}</span>
                <span className="text-sm text-foreground/55">de 100</span>
              </div>
              {av.achados.length === 0 ? (
                <p className="text-sm text-success">Nada a apontar.</p>
              ) : (
                <ul className="flex flex-col gap-1.5 text-sm">
                  {av.achados.map((a) => (
                    <li key={a.texto} className="flex justify-between gap-3">
                      <span className="text-foreground/80">{a.texto}</span>
                      <span className="shrink-0 tabular-nums text-foreground/45">−{a.peso}</span>
                    </li>
                  ))}
                </ul>
              )}
              {av.upgrades.length > 0 && (
                <div className="rounded-lg border border-brand/30 bg-brand/5 px-3 py-2 text-sm">
                  <div className="text-xs font-semibold text-brand">Upgrade sugerido</div>
                  {av.upgrades.map((u) => (
                    <div key={u} className="text-foreground/85">
                      {u}
                    </div>
                  ))}
                </div>
              )}
            </Card>

            <Card className="p-4">
              <dl className="grid gap-x-6 gap-y-2 text-sm sm:grid-cols-2">
                <Campo rotulo="Fabricante e modelo" valor={[inv.fabricante, inv.modelo].filter(Boolean).join(" ") || "—"} />
                <Campo rotulo="Número de série" valor={inv.numero_serie ?? "—"} />
                <Campo
                  rotulo="Processador"
                  valor={`${inv.cpu ?? "—"}${inv.cpu_nucleos ? ` · ${inv.cpu_nucleos} núcleos, ${inv.cpu_threads ?? "?"} threads` : ""}`}
                />
                <Campo
                  rotulo="Memória"
                  valor={`${ramGb(inv) ?? "?"} GB${inv.memorias.length ? ` (${inv.memorias.map((m) => `${m.gb} GB`).join(" + ")})` : ""}${
                    inv.ram_slots ? ` · ${inv.memorias.length} de ${inv.ram_slots} encaixes` : ""
                  }`}
                />
                <Campo
                  rotulo="Discos"
                  valor={
                    inv.discos.length
                      ? inv.discos
                          .map((d) => `${d.tipo === "?" ? "Disco" : d.tipo} ${d.gb} GB${d.sistema ? " (sistema)" : ""}${d.saude !== "ok" && d.saude !== "?" ? ` — ${d.saude}` : ""}`)
                          .join(" · ")
                      : "—"
                  }
                />
                <Campo rotulo="Unidades" valor={inv.volumes.map((v) => `${v.letra} ${v.livre_gb} GB livres de ${v.total_gb} GB`).join(" · ") || "—"} />
                <Campo rotulo="Windows" valor={`${inv.so_nome ?? "—"}${inv.so_versao ? ` (${inv.so_versao})` : ""}`} />
                <Campo rotulo="Windows instalado em" valor={inv.so_instalado_em ? formatarDataHora(inv.so_instalado_em) : "—"} />
                <Campo rotulo="Ligado desde" valor={inv.ultimo_boot ? formatarDataHora(inv.ultimo_boot) : "—"} />
                <Campo rotulo="Tempo para ligar" valor={inv.boot_ms != null ? `${Math.round(inv.boot_ms / 1000)} s` : "O Windows não deixou ler"} />
                <Campo
                  rotulo="Travamentos em 7 dias"
                  valor={`${inv.travamentos_app_7d ?? "?"} de programa · ${inv.travamentos_sistema_7d ?? "?"} desligamentos inesperados`}
                />
                <Campo rotulo="Inventário coletado em" valor={formatarDataHora(inv.coletado_em)} />
              </dl>
            </Card>
          </div>

          <Card className="overflow-x-auto">
            <div className="border-b border-border px-4 py-3 text-sm font-semibold text-foreground/80">Uso por dia — últimos {DIAS} dias</div>
            {dias.length === 0 ? (
              <p className="px-4 py-6 text-sm text-foreground/50">Sem medição ainda. O primeiro resumo chega na virada da próxima hora cheia.</p>
            ) : (
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b border-border text-left text-xs text-foreground/55">
                    <th className="px-4 py-2.5 font-medium">Dia</th>
                    <th className="px-4 py-2.5 text-right font-medium">Horas ligada</th>
                    <th className="px-4 py-2.5 font-medium">Memória (média · pico)</th>
                    <th className="px-4 py-2.5 font-medium">Processador (média · pico)</th>
                  </tr>
                </thead>
                <tbody>
                  {dias.map((d) => (
                    <tr key={d.dia} className="border-b border-border/60 last:border-0">
                      <td className="px-4 py-2 tabular-nums">{d.dia.split("-").reverse().join("/")}</td>
                      <td className="px-4 py-2 text-right tabular-nums">{d.horas}</td>
                      <td className="px-4 py-2">
                        <Medida media={d.mem} pico={d.memPico} limite={85} />
                      </td>
                      <td className="px-4 py-2">
                        <Medida media={d.cpu} pico={d.cpuPico} limite={80} />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </Card>

          <Card className="overflow-hidden">
            <div className="border-b border-border px-4 py-3 text-sm font-semibold text-foreground/80">
              Programas instalados <span className="font-normal text-foreground/45">({programas.length})</span>
            </div>
            <div className="max-h-[420px] overflow-auto">
              <table className="w-full text-sm">
                <tbody>
                  {programas.map((p) => (
                    <tr key={p.nome} className="border-b border-border/50 last:border-0">
                      <td className="px-4 py-1.5 text-foreground">{p.nome}</td>
                      <td className="px-4 py-1.5 tabular-nums text-foreground/55">{p.versao ?? ""}</td>
                      <td className="px-4 py-1.5 text-foreground/55">{p.fabricante ?? ""}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Card>
        </>
      )}
    </div>
  );
}

function Campo({ rotulo, valor }: { rotulo: string; valor: string }) {
  return (
    <div>
      <dt className="text-xs text-foreground/50">{rotulo}</dt>
      <dd className="text-foreground">{valor}</dd>
    </div>
  );
}

/** Barra da média, com o número ao lado; vermelha quando a média passa do limite. */
function Medida({ media, pico, limite }: { media: number; pico: number; limite: number }) {
  const alta = media >= limite;
  return (
    <div className="flex items-center gap-2">
      <div className="h-2 w-32 overflow-hidden rounded-full bg-surface-muted" title={`média ${media}% · pico ${pico}%`}>
        <div className={cn("h-full rounded-full", alta ? "bg-danger" : "bg-brand")} style={{ width: `${media}%` }} />
      </div>
      <span className={cn("tabular-nums", alta ? "font-medium text-danger" : "text-foreground/75")}>{media}%</span>
      <span className="text-xs tabular-nums text-foreground/45">pico {pico}%</span>
    </div>
  );
}
