import Link from "next/link";
import { ChevronLeft, ChevronRight, Download, Search } from "lucide-react";
import { createClient } from "@/lib/supabase/server";
import {
  POR_PAGINA,
  buscarPaginaHistorico,
  duracaoLegivel,
  filtrosParaQuery,
  lerFiltros,
  nomeEmpresa,
  type LinhaHistorico,
} from "@/lib/atendimento/historico";
import type { StatusTicket } from "@/lib/atendimento/types";

export const metadata = { title: "Atendimento — Histórico de chamados" };

const ROTULO_STATUS: Record<StatusTicket, string> = { FILA: "Na fila", ABERTO: "Em atendimento", FECHADO: "Fechado" };

function dataHora(iso: string | null) {
  if (!iso) return "—";
  return new Date(iso).toLocaleString("pt-BR", {
    timeZone: "America/Sao_Paulo",
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

export default async function HistoricoPage(props: PageProps<"/atendimento/historico">) {
  const filtros = lerFiltros(await props.searchParams);
  const supabase = await createClient();

  const [{ linhas, total }, { data: departamentos }, { data: atendentes }, { data: conexoes }] = await Promise.all([
    buscarPaginaHistorico(supabase, filtros),
    supabase.from("atendimento_departamentos").select("id, nome").order("nome"),
    // Só quem já atendeu algum chamado — a lista de perfis inteira traria
    // clientes e gente de outros setores.
    supabase.from("atendimento_tickets").select("atendente:profiles(id, full_name)").not("atendente_id", "is", null).limit(1000),
    supabase.from("atendimento_conexoes").select("id, nome").order("nome"),
  ]);

  const atendentesUnicos = new Map<string, string>();
  for (const t of (atendentes ?? []) as unknown as { atendente: { id: string; full_name: string | null } | null }[]) {
    if (t.atendente) atendentesUnicos.set(t.atendente.id, t.atendente.full_name || "Atendente");
  }

  const totalPaginas = Math.max(1, Math.ceil(total / POR_PAGINA));
  const pagina = Math.min(filtros.pagina, totalPaginas);
  const inicio = total === 0 ? 0 : (pagina - 1) * POR_PAGINA + 1;
  const fim = Math.min(pagina * POR_PAGINA, total);
  const linkPagina = (n: number) => `/atendimento/historico${filtrosParaQuery(filtros, { pagina: String(n) })}`;

  return (
    <div className="h-full overflow-y-auto">
      <div className="mx-auto max-w-[1232px] px-4 pb-10 pt-10">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <h1 className="text-[24px] font-semibold text-at-text-strong">Histórico de chamados</h1>
          <a
            href={`/atendimento/historico/exportar${filtrosParaQuery(filtros)}`}
            className="flex h-10 items-center gap-2 rounded-full border border-at-border-input bg-white px-4 text-[16px] font-semibold text-at-text hover:bg-at-page-bg"
          >
            <Download size={16} /> Exportar planilha
          </a>
        </div>

        {/* GET simples: os filtros ficam na URL, então dá pra compartilhar o link e a exportação usa os mesmos. */}
        <form method="get" className="mt-6 grid gap-3 rounded-[16px] border border-at-border bg-white p-4 md:grid-cols-4">
          <label className="relative md:col-span-2">
            <span className="sr-only">Buscar</span>
            <Search size={16} className="absolute left-4 top-1/2 -translate-y-1/2 text-at-text-muted" />
            <input
              name="q"
              defaultValue={filtros.q ?? ""}
              placeholder="Protocolo, nome, número ou empresa"
              className="h-10 w-full rounded-full border border-at-border-input pl-10 pr-4 outline-none focus:ring-2 focus:ring-at-primary/20"
            />
          </label>
          <Campo rotulo="Aberto de">
            <input type="date" name="de" defaultValue={filtros.de ?? ""} className={CLASSE_CAMPO} />
          </Campo>
          <Campo rotulo="até">
            <input type="date" name="ate" defaultValue={filtros.ate ?? ""} className={CLASSE_CAMPO} />
          </Campo>
          <Campo rotulo="Status">
            <select name="status" defaultValue={filtros.status ?? ""} className={CLASSE_CAMPO}>
              <option value="">Todos</option>
              {(Object.keys(ROTULO_STATUS) as StatusTicket[]).map((s) => (
                <option key={s} value={s}>
                  {ROTULO_STATUS[s]}
                </option>
              ))}
            </select>
          </Campo>
          <Campo rotulo="Departamento">
            <select name="departamento" defaultValue={filtros.departamento ?? ""} className={CLASSE_CAMPO}>
              <option value="">Todos</option>
              {(departamentos ?? []).map((d) => (
                <option key={d.id} value={d.id}>
                  {d.nome}
                </option>
              ))}
            </select>
          </Campo>
          <Campo rotulo="Atendente">
            <select name="atendente" defaultValue={filtros.atendente ?? ""} className={CLASSE_CAMPO}>
              <option value="">Todos</option>
              {[...atendentesUnicos].sort((a, b) => a[1].localeCompare(b[1], "pt-BR")).map(([id, nome]) => (
                <option key={id} value={id}>
                  {nome}
                </option>
              ))}
            </select>
          </Campo>
          <Campo rotulo="Conexão">
            <select name="conexao" defaultValue={filtros.conexao ?? ""} className={CLASSE_CAMPO}>
              <option value="">Todas</option>
              {(conexoes ?? []).map((c) => (
                <option key={c.id} value={c.id}>
                  {c.nome}
                </option>
              ))}
            </select>
          </Campo>
          <div className="flex items-end gap-2 md:col-span-4 md:justify-end">
            <Link
              href="/atendimento/historico"
              className="flex h-10 items-center rounded-full border border-at-border-input bg-white px-4 font-semibold text-at-text"
            >
              Limpar
            </Link>
            <button type="submit" className="h-10 rounded-full bg-at-primary px-6 font-semibold text-at-primary-fg">
              Filtrar
            </button>
          </div>
        </form>

        <div className="mt-4 overflow-x-auto rounded-[16px] border border-at-border bg-white">
          <table className="w-full min-w-[1100px] text-left">
            <thead>
              <tr className="h-10 whitespace-nowrap border-b border-at-border text-[14px] font-medium text-at-text-th">
                <th className="px-4">Protocolo</th>
                <th className="px-4">Contato</th>
                <th className="px-4">Empresa</th>
                <th className="px-4">Departamento</th>
                <th className="px-4">Atendente</th>
                <th className="px-4">Status</th>
                <th className="px-4">Aberto em</th>
                <th className="px-4">Fechado em</th>
                <th className="px-4">Duração</th>
                <th className="px-4">Assunto</th>
              </tr>
            </thead>
            <tbody>
              {linhas.length === 0 ? (
                <tr>
                  <td colSpan={10} className="px-4 py-10 text-center text-at-text-muted">
                    Nenhum chamado encontrado com esses filtros.
                  </td>
                </tr>
              ) : (
                linhas.map((l) => <Linha key={l.id} linha={l} />)
              )}
            </tbody>
          </table>
        </div>

        <div className="mt-4 flex flex-wrap items-center justify-between gap-3 text-[14px] text-at-text-muted">
          <span>
            Mostrando {inicio}–{fim} de {total} resultados
          </span>
          <div className="flex items-center gap-2">
            <span>
              Página {pagina} de {totalPaginas}
            </span>
            <BotaoPagina href={pagina > 1 ? linkPagina(pagina - 1) : null} rotulo="Página anterior">
              <ChevronLeft size={16} />
            </BotaoPagina>
            <BotaoPagina href={pagina < totalPaginas ? linkPagina(pagina + 1) : null} rotulo="Próxima página">
              <ChevronRight size={16} />
            </BotaoPagina>
          </div>
        </div>
      </div>
    </div>
  );
}

const CLASSE_CAMPO =
  "h-10 w-full rounded-full border border-at-border-input bg-white px-4 outline-none focus:ring-2 focus:ring-at-primary/20";

function Campo({ rotulo, children }: { rotulo: string; children: React.ReactNode }) {
  return (
    <label className="flex flex-col gap-1">
      <span className="text-[14px] font-medium text-at-text">{rotulo}</span>
      {children}
    </label>
  );
}

function BotaoPagina({ href, rotulo, children }: { href: string | null; rotulo: string; children: React.ReactNode }) {
  const classe = "flex h-8 w-8 items-center justify-center rounded-full border border-at-border bg-white";
  if (!href) {
    return (
      <span aria-label={rotulo} className={`${classe} opacity-40`}>
        {children}
      </span>
    );
  }
  return (
    <Link href={href} aria-label={rotulo} className={`${classe} text-at-text hover:bg-at-page-bg`}>
      {children}
    </Link>
  );
}

// Clique abre a conversa na tela do chamado de sempre: fechado já aparece só
// leitura (TicketChat), com mensagens, notas internas e transferências.
function Linha({ linha }: { linha: LinhaHistorico }) {
  const href = `/atendimento/${linha.id}?aba=todas`;
  const contato = linha.contato?.nome || linha.contato?.telefone || "—";
  return (
    <tr className="h-[49px] border-b border-at-border text-[14px] last:border-b-0 hover:bg-at-page-bg">
      <td className="whitespace-nowrap px-4 font-medium">
        <Link href={href} className="text-at-primary hover:underline">
          {linha.protocolo}
        </Link>
      </td>
      <td className="max-w-[220px] truncate px-4" title={contato}>
        <Link href={href}>{contato}</Link>
      </td>
      <td className="max-w-[200px] truncate px-4" title={nomeEmpresa(linha)}>
        {nomeEmpresa(linha) || "—"}
      </td>
      <td className="whitespace-nowrap px-4">{linha.departamento?.nome ?? "—"}</td>
      <td className="whitespace-nowrap px-4">{linha.atendente?.full_name ?? "—"}</td>
      <td className="whitespace-nowrap px-4">
        <span className="inline-flex h-6 items-center gap-1.5 rounded-full border border-at-border px-2 text-[12px] font-medium text-at-text-muted">
          <span
            className={`h-2 w-2 rounded-[2px] ${linha.status === "FECHADO" ? "bg-at-text-muted" : linha.status === "FILA" ? "bg-at-status-bad" : "bg-at-status-ok"}`}
          />
          {ROTULO_STATUS[linha.status]}
        </span>
      </td>
      <td className="whitespace-nowrap px-4">{dataHora(linha.aberto_em)}</td>
      <td className="whitespace-nowrap px-4">{dataHora(linha.fechado_em)}</td>
      <td className="whitespace-nowrap px-4">{duracaoLegivel(linha.aberto_em, linha.fechado_em)}</td>
      <td className="max-w-[180px] truncate px-4" title={linha.resumo ?? undefined}>
        {linha.assunto?.nome ?? "—"}
      </td>
    </tr>
  );
}
