import Link from "next/link";
import { requirePermissao, requireUser, temPermissao } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { listarResponsaveisLegalizacao } from "@/lib/actions/legalizacao-processos";
import { Card } from "@/components/ui/Card";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";
import { Select } from "@/components/ui/Select";
import {
  STATUS_LABELS,
  TIPO_PROCESSO_LABELS,
  TIPOS_SOCIETARIOS,
  andamento,
  hojeSaoPaulo,
  statusEfetivoProcesso,
  type FaseParaStatus,
  type StatusEfetivo,
} from "@/app/legalizacao/processos/status";
import { ProcessosQuadro, type CardProcesso, type Coluna } from "./ProcessosQuadro";
import { diasEntre } from "@/lib/legalizacao-licencas";
import { cn } from "@/lib/cn";
import { buscarTudoPaginado } from "@/lib/supabase/paginacao";

export const metadata = { title: "Processos — Legalização" };

const STATUS_ORDEM: StatusEfetivo[] = [
  "ATRASADA",
  "A_FAZER",
  "AGUARDANDO_DADOS",
  "A_CONFERIR",
  "PARALISADO",
  "CONCLUIDO",
];

export default async function ProcessosPage(
  props: PageProps<"/legalizacao/processos">,
) {
  await requirePermissao("legalizacao.ver");
  const podeEditar = await temPermissao("legalizacao.editar");
  const user = await requireUser();
  const searchParams = await props.searchParams;

  const q = typeof searchParams.q === "string" ? searchParams.q.trim() : "";
  const tipoParam = typeof searchParams.tipo === "string" ? searchParams.tipo : "";
  const tipo = (TIPOS_SOCIETARIOS as readonly string[]).includes(tipoParam) ? tipoParam : "";
  const responsavelId = typeof searchParams.responsavelId === "string" ? searchParams.responsavelId : "";
  const statusFiltro = typeof searchParams.status === "string" ? searchParams.status : "";
  const dataInicioDe = typeof searchParams.dataInicioDe === "string" ? searchParams.dataInicioDe : "";
  const dataInicioAte = typeof searchParams.dataInicioAte === "string" ? searchParams.dataInicioAte : "";
  // Padrão: cada um entra vendo só os próprios processos, por responsável.
  // "meus=0" (botão Todos) ou escolher alguém no filtro abre a visão geral.
  const ver = searchParams.ver === "tipo" ? "tipo" : "responsavel";
  const meus = searchParams.meus !== "0" && !responsavelId;

  const supabase = await createClient();

  let query = supabase
    .from("legalizacao_processos")
    .select(
      "id, tipo_processo, nome, data_inicio, prazo_final, data_conclusao, responsavel_id, parecer, parecer_em, parecer_por",
    )
    .in("tipo_processo", [...TIPOS_SOCIETARIOS])
    .is("arquivado_em", null)
    .order("created_at", { ascending: false });

  if (q) query = query.ilike("nome", `%${q.replace(/[,()]/g, " ").trim()}%`);
  if (tipo) query = query.eq("tipo_processo", tipo);
  if (meus) query = query.eq("responsavel_id", user.id);
  else if (responsavelId === "sem") query = query.is("responsavel_id", null);
  else if (responsavelId) query = query.eq("responsavel_id", responsavelId);
  if (dataInicioDe) query = query.gte("data_inicio", dataInicioDe);
  if (dataInicioAte) query = query.lte("data_inicio", dataInicioAte);

  const [{ data: processos, error }, responsaveis, { count: renovacoesEmAndamento }] = await Promise.all([
    query,
    listarResponsaveisLegalizacao(),
    supabase
      .from("legalizacao_processos")
      .select("id", { count: "exact", head: true })
      .eq("tipo_processo", "RENOVACAO")
      .is("data_conclusao", null)
      .is("arquivado_em", null),
  ]);
  if (error) throw error;

  const ids = (processos ?? []).map((p) => p.id);
  // Paginado (a API corta em 1000 linhas) e em blocos de processos (a
  // lista de ids vai na URL).
  const blocosIds: string[][] = [];
  for (let i = 0; i < ids.length; i += 100) blocosIds.push(ids.slice(i, i + 100));
  const todasFases = (
    await Promise.all(
      blocosIds.map((bloco) =>
        buscarTudoPaginado((from, to) =>
          supabase
            .from("legalizacao_processo_fases")
            .select(
              "id, processo_id, nome, ordem, prazo, status_manual, data_conclusao",
            )
            .in("processo_id", bloco)
            .order("ordem", { ascending: true })
            .order("id")
            .range(from, to),
        ),
      ),
    )
  )
    .flat()
    .sort((a, b) => a.ordem - b.ordem);

  const fasesPorProcesso = new Map<string, typeof todasFases>();
  for (const fase of todasFases ?? []) {
    const lista = fasesPorProcesso.get(fase.processo_id) ?? [];
    lista.push(fase);
    fasesPorProcesso.set(fase.processo_id, lista as never[]);
  }

  const hoje = hojeSaoPaulo();
  const linhas: CardProcesso[] = (processos ?? []).map((p) => {
    const fases = (fasesPorProcesso.get(p.id) ?? []) as unknown as (FaseParaStatus & {
      id: string;
      nome: string;
    })[];
    const status = statusEfetivoProcesso(p, fases, hoje);
    const posicaoAtual = fases.findIndex((f) => !f.data_conclusao);
    // "Parado há X dias": desde a última etapa concluída; sem nenhuma, desde o início.
    const ultimoMovimento = fases.reduce(
      (max, f) => (f.data_conclusao && f.data_conclusao > max ? f.data_conclusao : max),
      p.data_inicio,
    );
    return {
      id: p.id,
      tipo_processo: p.tipo_processo,
      nome: p.nome,
      responsavel_id: p.responsavel_id,
      prazo_final: p.prazo_final,
      data_conclusao: p.data_conclusao,
      status,
      andamento: andamento(fases),
      etapaAtual:
        posicaoAtual >= 0 ? { id: fases[posicaoAtual].id, nome: fases[posicaoAtual].nome, posicao: posicaoAtual + 1 } : null,
      totalEtapas: fases.length,
      diasParado: Math.max(0, diasEntre(ultimoMovimento, hoje)),
      parecer: p.parecer,
      parecer_em: p.parecer_em,
      parecer_por: p.parecer_por,
      parecerDesatualizado: Boolean(
        p.parecer_em &&
          new Date(p.parecer_em).toLocaleDateString("sv-SE", { timeZone: "America/Sao_Paulo" }) < ultimoMovimento,
      ),
    };
  });

  const contagemPorStatus = new Map<StatusEfetivo, number>();
  for (const linha of linhas) {
    contagemPorStatus.set(linha.status, (contagemPorStatus.get(linha.status) ?? 0) + 1);
  }

  // Quadros mostram o que está em andamento; concluídos só pelo card "Concluído".
  const linhasFiltradas = (
    statusFiltro ? linhas.filter((l) => l.status === statusFiltro) : linhas.filter((l) => l.status !== "CONCLUIDO")
  ).sort((a, b) =>
    statusFiltro === "CONCLUIDO"
      ? (b.data_conclusao ?? "").localeCompare(a.data_conclusao ?? "")
      : // Atrasados primeiro, depois os mais parados.
        Number(b.status === "ATRASADA") - Number(a.status === "ATRASADA") || b.diasParado - a.diasParado,
  );

  const nomeResp = new Map(responsaveis.map((r) => [r.id, r.full_name]));
  let colunas: Coluna[];
  if (ver === "tipo") {
    colunas = TIPOS_SOCIETARIOS.filter((t) => !tipo || t === tipo).map((t) => ({
      chave: t,
      titulo: t === "ENCERRAMENTO" ? "Distrato / encerramento" : TIPO_PROCESSO_LABELS[t],
      cards: linhasFiltradas.filter((l) => l.tipo_processo === t),
    }));
  } else {
    const porPessoa = new Map<string, CardProcesso[]>();
    for (const l of linhasFiltradas) {
      const k = l.responsavel_id ?? "";
      porPessoa.set(k, [...(porPessoa.get(k) ?? []), l]);
    }
    // Você primeiro, "Sem responsável" sempre (é a fila de distribuição), depois quem tem processo.
    const ids = [...porPessoa.keys()].filter((k) => k && k !== user.id);
    ids.sort((a, b) => (nomeResp.get(a) ?? "").localeCompare(nomeResp.get(b) ?? ""));
    colunas = [
      ...(nomeResp.has(user.id) || porPessoa.has(user.id)
        ? [{ chave: user.id, titulo: `Você — ${nomeResp.get(user.id) ?? ""}`, destaque: true, cards: porPessoa.get(user.id) ?? [] }]
        : []),
      // "Sem responsável" só aparece quando tem processo sem dono.
      ...(porPessoa.has("") ? [{ chave: "sem", titulo: "Sem responsável", cards: porPessoa.get("") ?? [] }] : []),
      ...ids.map((id) => ({ chave: id, titulo: nomeResp.get(id) ?? "Outra pessoa", cards: porPessoa.get(id) ?? [] })),
    ];
  }

  const query2 = (extra: Record<string, string>) => {
    const params = new URLSearchParams();
    if (q) params.set("q", q);
    if (tipo) params.set("tipo", tipo);
    if (responsavelId) params.set("responsavelId", responsavelId);
    if (ver !== "responsavel") params.set("ver", ver);
    if (!meus && !responsavelId) params.set("meus", "0");
    if (statusFiltro) params.set("status", statusFiltro);
    if (dataInicioDe) params.set("dataInicioDe", dataInicioDe);
    if (dataInicioAte) params.set("dataInicioAte", dataInicioAte);
    for (const [k, v] of Object.entries(extra)) {
      if (v) params.set(k, v);
      else params.delete(k);
    }
    const qs = params.toString();
    return qs ? `/legalizacao/processos?${qs}` : "/legalizacao/processos";
  };

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-xl font-semibold text-foreground">Processos</h1>
          <p className="text-sm text-foreground/60">
            Abertura, alteração contratual e encerramento de empresas — {linhas.filter((l) => l.status !== "CONCLUIDO").length} em andamento.
          </p>
          <Link href="/legalizacao/renovacoes" className="text-sm font-medium text-brand hover:underline">
            Renovações de alvará e licenças ({renovacoesEmAndamento ?? 0} em andamento) →
          </Link>
        </div>
        {podeEditar && (
          <Link href="/legalizacao/processos/novo">
            <Button>+ Novo processo</Button>
          </Link>
        )}
      </div>

      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
        {STATUS_ORDEM.map((status) => (
          <Link key={status} href={query2({ status: status === statusFiltro ? "" : status })} scroll={false}>
            <Card
              className={`p-4 transition-colors ${statusFiltro === status ? "border-brand ring-2 ring-brand/20" : "hover:bg-surface-muted"}`}
            >
              <div className="text-2xl font-semibold text-foreground">{contagemPorStatus.get(status) ?? 0}</div>
              <div className="text-xs text-foreground/50">{STATUS_LABELS[status]}</div>
            </Card>
          </Link>
        ))}
      </div>

      <form className="flex flex-wrap items-end gap-3">
        <div className="flex flex-col gap-1.5">
          <label className="text-xs font-medium text-foreground/60">Nome</label>
          <Input name="q" defaultValue={q} placeholder="Buscar por nome..." className="w-48" />
        </div>
        <div className="flex flex-col gap-1.5">
          <label className="text-xs font-medium text-foreground/60">Tipo</label>
          <Select name="tipo" defaultValue={tipo} className="w-48">
            <option value="">Todos</option>
            {TIPOS_SOCIETARIOS.map((value) => (
              <option key={value} value={value}>
                {TIPO_PROCESSO_LABELS[value]}
              </option>
            ))}
          </Select>
        </div>
        <div className="flex flex-col gap-1.5">
          <label className="text-xs font-medium text-foreground/60">Responsável</label>
          <Select name="responsavelId" defaultValue={responsavelId} className="w-48">
            <option value="">Todos</option>
            {responsaveis.map((r) => (
              <option key={r.id} value={r.id}>
                {r.full_name}
              </option>
            ))}
            <option value="sem">Sem responsável</option>
          </Select>
        </div>
        <div className="flex flex-col gap-1.5">
          <label className="text-xs font-medium text-foreground/60">Início de</label>
          <Input name="dataInicioDe" type="date" defaultValue={dataInicioDe} className="w-40" />
        </div>
        <div className="flex flex-col gap-1.5">
          <label className="text-xs font-medium text-foreground/60">Início até</label>
          <Input name="dataInicioAte" type="date" defaultValue={dataInicioAte} className="w-40" />
        </div>
        {statusFiltro && <input type="hidden" name="status" value={statusFiltro} />}
        {ver !== "responsavel" && <input type="hidden" name="ver" value={ver} />}
        {!meus && <input type="hidden" name="meus" value="0" />}
        <Button type="submit" variant="secondary">
          Filtrar
        </Button>
        {(q || tipo || responsavelId || dataInicioDe || dataInicioAte || statusFiltro) && (
          <Link
            href={`/legalizacao/processos?${new URLSearchParams({
              ...(ver !== "responsavel" ? { ver } : {}),
              ...(meus ? {} : { meus: "0" }),
            })}`}
          >
            <Button type="button" variant="ghost">
              Limpar
            </Button>
          </Link>
        )}
        <Link href="/legalizacao/processos/arquivados" className="ml-auto text-sm font-medium text-foreground/60 hover:underline">
          Arquivados
        </Link>
      </form>

      <div className="flex flex-wrap items-center gap-3">
        <div className="inline-flex rounded-lg border border-border bg-surface p-0.5 text-sm">
          {(
            [
              ["tipo", "Por tipo"],
              ["responsavel", "Por responsável"],
            ] as const
          ).map(([valor, rotulo]) => (
            <Link
              key={valor}
              href={query2({ ver: valor === "responsavel" ? "" : valor })}
              scroll={false}
              className={cn(
                "rounded-md px-3 py-1.5 font-medium",
                ver === valor ? "bg-brand text-brand-foreground" : "text-foreground/60 hover:bg-surface-muted",
              )}
            >
              {rotulo}
            </Link>
          ))}
        </div>
        <div className="inline-flex rounded-lg border border-border bg-surface p-0.5 text-sm">
          {(
            [
              [true, "Só os meus"],
              [false, "Todos"],
            ] as const
          ).map(([valor, rotulo]) => (
            <Link
              key={rotulo}
              href={query2({ meus: valor ? "" : "0", responsavelId: "" })}
              scroll={false}
              className={cn(
                "rounded-md px-3 py-1.5 font-medium",
                meus === valor && !(valor === false && responsavelId)
                  ? "bg-brand text-brand-foreground"
                  : "text-foreground/60 hover:bg-surface-muted",
              )}
            >
              {rotulo}
            </Link>
          ))}
        </div>
        <span className="text-xs text-foreground/50">
          {statusFiltro ? `Mostrando: ${STATUS_LABELS[statusFiltro as StatusEfetivo] ?? statusFiltro}` : "Em andamento (concluídos pelo card “Concluído”)"}
        </span>
      </div>

      <ProcessosQuadro
        colunas={colunas}
        mostrarTipo={ver === "responsavel"}
        podeEditar={podeEditar}
        responsaveis={responsaveis}
      />
    </div>
  );
}
