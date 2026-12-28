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
import { ModelosMeta } from "./ModelosMeta";
import { ResponsavelAgente } from "./ResponsavelAgente";
import { AGENTES_DISTRIBUIDOS } from "@/lib/agentes/distribuir";
import { listarEquipe } from "@/lib/tarefas";
import { situacaoModelos, type SituacaoModelo } from "@/lib/whatsapp-assistente/modelos";

export const metadata = { title: "Agente — Painel SOMA" };
export const maxDuration = 300;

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

  // Agente da fábrica do Alfred: também roda pelo botão.
  const { data: fabrica } = await supabase.from("agentes").select("configuravel, dono_id").eq("chave", chave).maybeSingle();
  const equipe = AGENTES_DISTRIBUIDOS.includes(chave) ? await listarEquipe() : null;
  const [{ data: abertosRaw }, { data: recentesRaw }, { data: execucoes }, crons, { data: acoes }] = await Promise.all([
    supabase
      .from("agente_achados")
      .select("id, categoria, gravidade, titulo, detalhe, evidencia, status, ocorrencias, primeira_vez, ultima_vez, resolvido_em, resolvido_por, feedback")
      .eq("agente", chave)
      .eq("status", "ABERTO")
      .order("ultima_vez", { ascending: false })
      .limit(1000),
    supabase
      .from("agente_achados")
      .select("id, categoria, gravidade, titulo, detalhe, evidencia, status, ocorrencias, primeira_vez, ultima_vez, resolvido_em, resolvido_por, feedback")
      .eq("agente", chave)
      .neq("status", "ABERTO")
      .order("resolvido_em", { ascending: false, nullsFirst: false })
      .limit(30),
    supabase
      .from("agente_execucoes")
      .select("id, origem, iniciado_em, finalizado_em, status, universo, verificados, pulados, motivo_pulo, achados_novos, achados_resolvidos, custo_usd, erro, resumo, pessoa:profiles!agente_execucoes_pedido_por_fkey(full_name)")
      .eq("agente", chave)
      .order("iniciado_em", { ascending: false })
      .limit(30),
    chave === "heimdall" ? estadoDosCrons(supabase).catch(() => null) : Promise.resolve(null),
    supabase
      .from("acoes_pendentes")
      .select("id, tipo, nivel, descricao, entidade, entidade_id, status, criado_em, expira_em, aprovado_via, aprovado_em, erro, resultado, pessoa:profiles!acoes_pendentes_pedido_por_fkey(full_name)")
      .eq("agente", chave)
      .order("criado_em", { ascending: false })
      .limit(30),
  ]);

  let modelos: SituacaoModelo[] = [];
  let erroModelos: string | null = null;
  if (chave === "alfred") {
    try {
      modelos = await situacaoModelos();
    } catch (e) {
      erroModelos = e instanceof Error ? e.message : String(e);
    }
  }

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
        {(chave === "heimdall" || chave === "sherlock" || chave === "norma" || chave === "rui" || chave === "drucker" || fabrica?.configuravel) && <RodarAgora chave={chave} />}
      </div>

      <Card className="grid gap-x-8 gap-y-2 p-4 sm:grid-cols-2 lg:grid-cols-4">
        <Indicador rotulo="Pontualidade" cor={b.pontualidade.cor} texto={b.pontualidade.texto} />
        <Indicador rotulo="Cobertura" cor={b.cobertura.cor} texto={b.cobertura.texto} />
        <Indicador rotulo="Precisão (30 dias)" cor={b.precisao.cor} texto={b.precisao.texto} />
        <Indicador rotulo="Custo do mês" cor={b.custo.cor} texto={b.custo.texto} />
      </Card>

      {chave === "alfred" && (
        <section className="flex flex-col gap-2">
          <h2 className="text-sm font-semibold text-foreground">Mensagens que o Alfred começa no WhatsApp</h2>
          <Card>
            <ModelosMeta modelos={modelos} erro={erroModelos} />
          </Card>
        </section>
      )}

      {equipe && <ResponsavelAgente chave={chave} atual={(fabrica?.dono_id as string | null) ?? null} equipe={equipe} />}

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

      {(acoes ?? []).length > 0 && (
        <section className="flex flex-col gap-2">
          <h2 className="text-sm font-semibold text-foreground">Ações pela trava ({(acoes ?? []).length})</h2>
          <Card className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="text-left text-xs text-foreground/50">
                <tr className="border-b border-border">
                  <th className="px-4 py-2 font-medium">Quando</th>
                  <th className="px-4 py-2 font-medium">Ação</th>
                  <th className="px-4 py-2 font-medium">Nível</th>
                  <th className="px-4 py-2 font-medium">Pedido por</th>
                  <th className="px-4 py-2 font-medium">Situação</th>
                  <th className="px-4 py-2 font-medium">Detalhe</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {(acoes ?? []).map((a) => {
                  const st = situacaoAcao(a.status as string, a.expira_em as string | null, agora);
                  return (
                    <tr key={a.id as string}>
                      <td className="px-4 py-2 text-xs">{formatarDataHora(a.criado_em as string)}</td>
                      <td className="px-4 py-2 text-xs">
                        {a.entidade === "pedido_nota" && a.entidade_id ? (
                          <Link href={`/admin/pedidos-nota/${a.entidade_id}`} className="text-brand hover:underline">
                            {a.descricao as string}
                          </Link>
                        ) : (
                          (a.descricao as string)
                        )}
                      </td>
                      <td className="px-4 py-2 text-xs text-foreground/60">{a.nivel as number}</td>
                      <td className="px-4 py-2 text-xs text-foreground/60">{nomePessoa(a.pessoa) ?? "—"}</td>
                      <td className={cn("px-4 py-2 text-xs font-medium", st.classe)}>
                        {st.texto}
                        {a.aprovado_via === "WHATSAPP_PALAVRA" ? " · pelo WhatsApp" : a.aprovado_via === "SISTEMA" ? " · pelo sistema" : ""}
                      </td>
                      <td className="max-w-sm truncate px-4 py-2 text-xs text-foreground/60" title={(a.erro as string | null) ?? undefined}>
                        {(a.erro as string | null) ?? (a.resultado ? JSON.stringify(a.resultado) : "")}
                      </td>
                    </tr>
                  );
                })}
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
                    <td className="px-4 py-2 text-xs text-foreground/60">
                      {e.origem as string}
                      {nomePessoa(e.pessoa) ? ` · ${nomePessoa(e.pessoa)}` : ""}
                    </td>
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
                    <td className="max-w-md truncate px-4 py-2 text-xs text-foreground/60" title={observacao(e)}>
                      {observacao(e)}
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

type Pessoa = { full_name: string | null } | { full_name: string | null }[] | null;

function nomePessoa(p: unknown): string | null {
  const x = Array.isArray(p) ? (p as Pessoa[])[0] : (p as Pessoa);
  return (x && !Array.isArray(x) ? x.full_name : null) ?? null;
}

/** Erro, checagem pulada ou, num atendimento do WhatsApp, o que foi feito. */
function observacao(e: { erro?: unknown; motivo_pulo?: unknown; resumo?: unknown }): string {
  if (e.erro) return String(e.erro);
  if (e.motivo_pulo) return String(e.motivo_pulo);
  const r = (e.resumo ?? {}) as { tipo?: string; ferramentas?: string[]; emitidas?: number; resultado?: string; texto?: string };
  if (r.tipo === "revisao_codigo") return `Revisão de código: ${r.texto ?? ""}`;
  if (r.tipo === "emitir") return `"emitir" · ${r.emitidas ?? 0} nota(s) emitida(s)`;
  if (r.tipo === "conversa") return r.ferramentas?.length ? `Consultou: ${[...new Set(r.ferramentas)].join(", ")}` : "Conversa sem consulta";
  if (r.tipo === "nova_conversa") return "Conversa nova";
  if (r.tipo === "audio_falhou") return "Áudio não transcrito";
  return "";
}

const SITUACAO_ACAO: Record<string, { texto: string; classe: string }> = {
  PENDENTE: { texto: "Aguardando aprovação", classe: "text-warning" },
  EXECUTANDO: { texto: "Executando", classe: "text-brand" },
  EXECUTADA: { texto: "Executada", classe: "text-success" },
  FALHOU: { texto: "Não executou", classe: "text-danger" },
  RECUSADA: { texto: "Recusada", classe: "text-foreground/50" },
  CANCELADA: { texto: "Cancelada", classe: "text-foreground/50" },
  VENCIDA: { texto: "Venceu sem aprovação", classe: "text-foreground/50" },
};

function situacaoAcao(status: string, expiraEm: string | null, agora: number) {
  if (status === "PENDENTE" && expiraEm && Date.parse(expiraEm) < agora) return SITUACAO_ACAO.VENCIDA;
  return SITUACAO_ACAO[status] ?? { texto: status, classe: "" };
}
