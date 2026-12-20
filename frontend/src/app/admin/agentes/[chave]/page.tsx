import Link from "next/link";
import { notFound } from "next/navigation";
import { requireSuperAdmin } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { carregarBoletins } from "@/lib/agentes/boletim";
import { estadoDosCrons, type EstadoCron } from "@/lib/agentes/heimdall";
import { formatarDataHora } from "@/lib/formatters";
import { Card } from "@/components/ui/Card";
import { cn } from "@/lib/cn";
import { Avatar, Indicador, Ponto, SeloCarreira, haQuanto } from "../ui";
import { AchadosLista, type AchadoTela } from "./AchadosLista";
import { RodarAgora } from "./RodarAgora";

export const metadata = { title: "Agente — Painel SOMA" };
export const maxDuration = 120;

function agoraMs() {
  return Date.now();
}

const CHAVE = /^[a-z_]{2,40}$/;

const SITUACAO_CRON: Record<EstadoCron["situacao"], { texto: string; classe: string }> = {
  OK: { texto: "OK", classe: "text-success" },
  RODANDO: { texto: "Rodando", classe: "text-brand" },
  AGUARDANDO: { texto: "Aguardando 1º sinal", classe: "text-foreground/45" },
  SEM_SINAL: { texto: "Sem sinal", classe: "text-danger font-semibold" },
  FALHOU: { texto: "Falhou", classe: "text-danger font-semibold" },
  TRAVOU: { texto: "Não terminou", classe: "text-warning font-semibold" },
};

export default async function AgentePage(props: PageProps<"/admin/agentes/[chave]">) {
  await requireSuperAdmin();
  const { chave } = await props.params;
  if (!CHAVE.test(chave)) notFound();
  const supabase = await createClient();

  const boletins = await carregarBoletins(supabase);
  const b = boletins.find((x) => x.agente.chave === chave);
  if (!b) notFound();

  const [{ data: abertosRaw }, { data: recentesRaw }, { data: execucoes }, crons] = await Promise.all([
    supabase
      .from("agente_achados")
      .select("id, categoria, gravidade, titulo, detalhe, evidencia, status, ocorrencias, primeira_vez, ultima_vez, resolvido_em, resolvido_por, feedback")
      .eq("agente", chave)
      .eq("status", "ABERTO")
      .order("ultima_vez", { ascending: false })
      .limit(200),
    supabase
      .from("agente_achados")
      .select("id, categoria, gravidade, titulo, detalhe, evidencia, status, ocorrencias, primeira_vez, ultima_vez, resolvido_em, resolvido_por, feedback")
      .eq("agente", chave)
      .neq("status", "ABERTO")
      .order("resolvido_em", { ascending: false, nullsFirst: false })
      .limit(30),
    supabase
      .from("agente_execucoes")
      .select("id, origem, iniciado_em, finalizado_em, status, universo, verificados, pulados, motivo_pulo, achados_novos, achados_resolvidos, custo_usd, erro")
      .eq("agente", chave)
      .order("iniciado_em", { ascending: false })
      .limit(30),
    chave === "heimdall" ? estadoDosCrons(supabase).catch(() => null) : Promise.resolve(null),
  ]);

  const ordemGravidade: Record<string, number> = { CRITICA: 0, ALTA: 1, MEDIA: 2, BAIXA: 3 };
  const paraTela = (lista: typeof abertosRaw): AchadoTela[] =>
    (lista ?? []).map((a) => ({
      ...(a as Omit<AchadoTela, "primeiraTxt" | "ultimaTxt">),
      primeiraTxt: formatarDataHora(a.primeira_vez as string),
      ultimaTxt: formatarDataHora(a.ultima_vez as string),
    }));
  const abertos = paraTela(abertosRaw).sort((x, y) => (ordemGravidade[x.gravidade] ?? 9) - (ordemGravidade[y.gravidade] ?? 9));
  const recentes = paraTela(recentesRaw);
  const agora = agoraMs();

  return (
    <div className="flex flex-col gap-6">
      <Link href="/admin/agentes" className="text-sm text-foreground/55 hover:text-foreground">
        ← Agentes
      </Link>

      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="flex items-start gap-4">
          <Avatar chave={b.agente.chave} nome={b.agente.nome} tamanho="lg" />
          <div>
            <div className="flex items-center gap-2">
              <Ponto cor={b.geral} />
              <h1 className="text-xl font-semibold text-foreground">{b.agente.nome}</h1>
              <SeloCarreira status={b.agente.status_carreira} />
            </div>
            <p className="mt-1 max-w-2xl text-sm text-foreground/60">{b.agente.missao}</p>
            <p className="mt-1 text-xs text-foreground/45">Último sinal {haQuanto(b.ultimoSinal, agora)}</p>
          </div>
        </div>
        {chave === "heimdall" && <RodarAgora chave={chave} />}
      </div>

      <Card className="grid gap-x-8 gap-y-2 p-4 sm:grid-cols-2 lg:grid-cols-4">
        <Indicador rotulo="Pontualidade" cor={b.pontualidade.cor} texto={b.pontualidade.texto} />
        <Indicador rotulo="Cobertura" cor={b.cobertura.cor} texto={b.cobertura.texto} />
        <Indicador rotulo="Precisão (30 dias)" cor={b.precisao.cor} texto={b.precisao.texto} />
        <Indicador rotulo="Custo do mês" cor={b.custo.cor} texto={b.custo.texto} />
      </Card>

      <section className="flex flex-col gap-2">
        <h2 className="text-sm font-semibold text-foreground">Achados abertos ({abertos.length})</h2>
        <Card>
          <AchadosLista achados={abertos} vazio="Nada aberto. 👍" />
        </Card>
      </section>

      {crons && (
        <section className="flex flex-col gap-2">
          <h2 className="text-sm font-semibold text-foreground">Prova de vida dos crons ({crons.length})</h2>
          <Card className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="text-left text-xs text-foreground/50">
                <tr className="border-b border-border">
                  <th className="px-4 py-2 font-medium">Rota</th>
                  <th className="px-4 py-2 font-medium">Agenda (UTC)</th>
                  <th className="px-4 py-2 font-medium">Situação</th>
                  <th className="px-4 py-2 font-medium">Último batimento</th>
                  <th className="px-4 py-2 font-medium">Duração</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {crons.map((c) => (
                  <tr key={c.rota}>
                    <td className="px-4 py-2 font-mono text-xs">{c.rota}</td>
                    <td className="px-4 py-2 font-mono text-xs text-foreground/60">{c.agenda}</td>
                    <td className={cn("px-4 py-2 text-xs", SITUACAO_CRON[c.situacao].classe)}>{SITUACAO_CRON[c.situacao].texto}</td>
                    <td className="px-4 py-2 text-xs text-foreground/60" title={c.ultimo?.erro ?? undefined}>
                      {c.ultimo ? `${haQuanto(c.ultimo.iniciado_em, agora)}${c.ultimo.http_status ? ` · HTTP ${c.ultimo.http_status}` : ""}` : "—"}
                    </td>
                    <td className="px-4 py-2 text-xs text-foreground/60">
                      {c.ultimo?.duracao_ms != null ? `${(c.ultimo.duracao_ms / 1000).toFixed(1)} s` : "—"}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </Card>
        </section>
      )}

      <section className="flex flex-col gap-2">
        <h2 className="text-sm font-semibold text-foreground">Execuções recentes</h2>
        <Card className="overflow-x-auto">
          {(execucoes ?? []).length === 0 ? (
            <p className="px-5 py-8 text-center text-sm text-foreground/50">Ainda não rodou.</p>
          ) : (
            <table className="w-full text-sm">
              <thead className="text-left text-xs text-foreground/50">
                <tr className="border-b border-border">
                  <th className="px-4 py-2 font-medium">Quando</th>
                  <th className="px-4 py-2 font-medium">Origem</th>
                  <th className="px-4 py-2 font-medium">Status</th>
                  <th className="px-4 py-2 font-medium">Cobertura</th>
                  <th className="px-4 py-2 font-medium">Novos / resolvidos</th>
                  <th className="px-4 py-2 font-medium">Custo</th>
                  <th className="px-4 py-2 font-medium">Observação</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {(execucoes ?? []).map((e) => (
                  <tr key={e.id as string}>
                    <td className="px-4 py-2 text-xs">{formatarDataHora(e.iniciado_em as string)}</td>
                    <td className="px-4 py-2 text-xs text-foreground/60">{e.origem as string}</td>
                    <td
                      className={cn(
                        "px-4 py-2 text-xs font-medium",
                        e.status === "OK" ? "text-success" : e.status === "RODANDO" ? "text-brand" : e.status === "COM_FALHAS" ? "text-warning" : "text-danger",
                      )}
                    >
                      {e.status as string}
                    </td>
                    <td className="px-4 py-2 text-xs text-foreground/60">
                      {e.universo != null ? `${e.verificados ?? 0}/${e.universo}` : "—"}
                    </td>
                    <td className="px-4 py-2 text-xs text-foreground/60">
                      {e.achados_novos as number} / {e.achados_resolvidos as number}
                    </td>
                    <td className="px-4 py-2 text-xs text-foreground/60">US$ {Number(e.custo_usd ?? 0).toFixed(2)}</td>
                    <td className="max-w-md truncate px-4 py-2 text-xs text-foreground/60" title={(e.erro ?? e.motivo_pulo ?? "") as string}>
                      {(e.erro ?? e.motivo_pulo ?? "") as string}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </Card>
      </section>

      <section className="flex flex-col gap-2">
        <h2 className="text-sm font-semibold text-foreground/60">Resolvidos e silenciados recentes</h2>
        <Card>
          <AchadosLista achados={recentes} vazio="Nenhum ainda." />
        </Card>
      </section>
    </div>
  );
}
