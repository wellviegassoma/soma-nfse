import Link from "next/link";
import { Radio, User } from "lucide-react";
import { createClient } from "@/lib/supabase/server";
import { buscarTudoPaginado } from "@/lib/supabase/paginacao";
import { AgoraAtualizador } from "@/components/atendimento/AgoraAtualizador";
import { formatarDataLista } from "@/components/atendimento/formatos";

export const metadata = { title: "Atendimento — Agora" };

// Painel Agora (docs/atendimento-supervisao.md, seção 1), no layout do
// Digisac (docs/atendimento-visual.md, seção 6): abas Em atendimento / Filas
// de atendimento / Resumo. Atualiza sozinho (AgoraAtualizador).

const ONLINE_MS = 5 * 60_000;
const SEM_ATENDENTE = "sem-atendente";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type Chamado = {
  id: string;
  protocolo: string;
  status: "FILA" | "ABERTO";
  departamento_id: string;
  atendente_id: string | null;
  aberto_em: string;
  ultima_mensagem_em: string | null;
  ultima_mensagem_preview: string | null;
  nao_lida: boolean;
  contato: { nome: string | null; telefone: string; conexao_id: string } | null;
};

type Aba = "atendimento" | "filas" | "resumo";

// Server Component renderiza a cada pedido (e a cada refresh do
// AgoraAtualizador): o "agora" é o instante da consulta, de propósito.
function instanteDaConsulta() {
  return Date.now();
}

function espera(iso: string, agora: number) {
  const m = Math.max(0, Math.round((agora - new Date(iso).getTime()) / 60000));
  if (m < 60) return `${m} min`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h} h ${m % 60} min`;
  return `${Math.floor(h / 24)} d ${h % 24} h`;
}

export default async function AgoraPage(props: PageProps<"/atendimento/agora">) {
  const sp = await props.searchParams;
  const texto = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v)?.trim() || null;
  const abaParam = texto(sp.aba);
  const aba: Aba = abaParam === "filas" || abaParam === "resumo" ? abaParam : "atendimento";
  const departamento = texto(sp.departamento);
  const conexao = texto(sp.conexao);

  const supabase = await createClient();
  const [chamadosBrutos, { data: departamentos }, { data: conexoes }, { data: presencas }] = await Promise.all([
    buscarTudoPaginado<Chamado>((from, to) => {
      let q = supabase
        .from("atendimento_tickets")
        .select(
          "id, protocolo, status, departamento_id, atendente_id, aberto_em, ultima_mensagem_em, ultima_mensagem_preview, nao_lida, contato:atendimento_contatos!inner(nome, telefone, conexao_id)",
        )
        .in("status", ["FILA", "ABERTO"]);
      if (departamento && UUID.test(departamento)) q = q.eq("departamento_id", departamento);
      if (conexao && UUID.test(conexao)) q = q.eq("contato.conexao_id", conexao);
      return q.order("aberto_em", { ascending: true }).order("id").range(from, to) as unknown as PromiseLike<{
        data: Chamado[] | null;
        error: { message: string } | null;
      }>;
    }),
    supabase.from("atendimento_departamentos").select("id, nome").order("nome"),
    supabase.from("atendimento_conexoes").select("id, nome").order("nome"),
    supabase.from("atendimento_presenca").select("user_id, ultimo_sinal"),
  ]);

  const agora = instanteDaConsulta();
  const online = new Set(
    (presencas ?? []).filter((p) => agora - new Date(p.ultimo_sinal).getTime() < ONLINE_MS).map((p) => p.user_id as string),
  );

  // Atendentes que aparecem: quem tem chamado aberto + quem está online agora.
  const idsAtendentes = new Set<string>([...online]);
  for (const c of chamadosBrutos) if (c.status === "ABERTO" && c.atendente_id) idsAtendentes.add(c.atendente_id);
  const { data: perfis } =
    idsAtendentes.size > 0
      ? await supabase.from("profiles").select("id, full_name").in("id", [...idsAtendentes])
      : { data: [] as { id: string; full_name: string | null }[] };
  const nomes = new Map((perfis ?? []).map((p) => [p.id as string, (p.full_name as string | null) || "Atendente"]));
  const nomeDepartamento = new Map((departamentos ?? []).map((d) => [d.id as string, d.nome as string]));

  const abertosPorAtendente = new Map<string, Chamado[]>();
  for (const id of idsAtendentes) abertosPorAtendente.set(id, []);
  for (const c of chamadosBrutos) {
    if (c.status === "ABERTO" && c.atendente_id) abertosPorAtendente.get(c.atendente_id)?.push(c);
  }
  // Aberto sem atendente_id: começou por mensagem mandada direto do celular
  // vinculado (ver whatsapp-connector). Sem este cartão sumiriam do painel.
  const semAtendente = chamadosBrutos.filter((c) => c.status === "ABERTO" && !c.atendente_id);
  if (semAtendente.length > 0) abertosPorAtendente.set(SEM_ATENDENTE, semAtendente);
  for (const lista of abertosPorAtendente.values()) {
    lista.sort((a, b) => (b.ultima_mensagem_em ?? b.aberto_em).localeCompare(a.ultima_mensagem_em ?? a.aberto_em));
  }
  // Online primeiro, depois quem tem mais chamados, depois nome.
  const atendentes = [...abertosPorAtendente.entries()].sort(
    ([a, la], [b, lb]) =>
      Number(a === SEM_ATENDENTE) - Number(b === SEM_ATENDENTE) ||
      Number(online.has(b)) - Number(online.has(a)) ||
      lb.length - la.length ||
      (nomes.get(a) ?? "").localeCompare(nomes.get(b) ?? "", "pt-BR"),
  );

  const filaPorDepartamento = new Map<string, Chamado[]>();
  for (const c of chamadosBrutos) {
    if (c.status !== "FILA") continue;
    const lista = filaPorDepartamento.get(c.departamento_id) ?? [];
    lista.push(c); // já vem por aberto_em crescente: quem espera há mais tempo primeiro
    filaPorDepartamento.set(c.departamento_id, lista);
  }

  const resumo = (departamentos ?? [])
    .map((d) => {
      const doDep = chamadosBrutos.filter((c) => c.departamento_id === d.id);
      const fila = doDep.filter((c) => c.status === "FILA");
      return {
        id: d.id as string,
        nome: d.nome as string,
        emAtendimento: doDep.filter((c) => c.status === "ABERTO").length,
        naFila: fila.length,
        maiorEspera: fila[0]?.aberto_em ?? null,
        naoLidas: doDep.filter((c) => c.nao_lida).length,
      };
    })
    .filter((r) => r.emAtendimento + r.naFila > 0);

  const linkAba = (nova: Aba) => {
    const p = new URLSearchParams();
    if (nova !== "atendimento") p.set("aba", nova);
    if (departamento) p.set("departamento", departamento);
    if (conexao) p.set("conexao", conexao);
    const s = p.toString();
    return `/atendimento/agora${s ? `?${s}` : ""}`;
  };
  const totalFila = chamadosBrutos.filter((c) => c.status === "FILA").length;
  const totalAbertos = chamadosBrutos.length - totalFila;

  return (
    <div className="h-full overflow-y-auto">
      <AgoraAtualizador />
      <div className="mx-auto max-w-[1232px] px-4 pb-10 pt-10">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <h1 className="flex items-center gap-2 text-[24px] font-semibold text-at-text-strong">
            <Radio size={22} /> Agora
          </h1>
          <form method="get" className="flex flex-wrap items-end gap-3">
            {aba !== "atendimento" && <input type="hidden" name="aba" value={aba} />}
            <select name="departamento" defaultValue={departamento ?? ""} className={CLASSE_CAMPO} aria-label="Departamento">
              <option value="">Todos os departamentos</option>
              {(departamentos ?? []).map((d) => (
                <option key={d.id} value={d.id}>
                  {d.nome}
                </option>
              ))}
            </select>
            <select name="conexao" defaultValue={conexao ?? ""} className={CLASSE_CAMPO} aria-label="Conexão">
              <option value="">Todas as conexões</option>
              {(conexoes ?? []).map((c) => (
                <option key={c.id} value={c.id}>
                  {c.nome}
                </option>
              ))}
            </select>
            <button type="submit" className="h-10 rounded-full bg-at-primary px-6 font-semibold text-at-primary-fg">
              Filtrar
            </button>
          </form>
        </div>

        <nav className="mt-6 flex border-b border-at-border">
          <Aba href={linkAba("atendimento")} ativa={aba === "atendimento"} rotulo="Em atendimento" contador={totalAbertos} />
          <Aba href={linkAba("filas")} ativa={aba === "filas"} rotulo="Filas de atendimento" contador={totalFila} />
          <Aba href={linkAba("resumo")} ativa={aba === "resumo"} rotulo="Resumo" />
        </nav>

        {aba === "atendimento" && (
          <div className="mt-6 grid gap-4 md:grid-cols-2 xl:grid-cols-3">
            {atendentes.length === 0 && <Vazio texto="Ninguém online e nenhum chamado em atendimento." />}
            {atendentes.map(([id, lista]) => (
              <Cartao
                key={id}
                titulo={id === SEM_ATENDENTE ? "Sem atendente (respondidos pelo celular)" : (nomes.get(id) ?? "Atendente")}
                status={id === SEM_ATENDENTE ? undefined : online.has(id) ? "Online" : "Ausente"}
                rodape={`Total de chamados abertos: ${lista.length}`}
              >
                {lista.length === 0 ? (
                  <p className="px-4 py-6 text-center text-at-text-muted">Nenhum chamado aberto para este atendente.</p>
                ) : (
                  lista.map((c) => (
                    <ItemChamado key={c.id} chamado={c} detalhe={formatarDataLista(c.ultima_mensagem_em ?? c.aberto_em)} />
                  ))
                )}
              </Cartao>
            ))}
          </div>
        )}

        {aba === "filas" && (
          <div className="mt-6 grid gap-4 md:grid-cols-2 xl:grid-cols-3">
            {filaPorDepartamento.size === 0 && <Vazio texto="Nenhum chamado esperando na fila." />}
            {[...filaPorDepartamento.entries()]
              .sort(([, a], [, b]) => b.length - a.length)
              .map(([depId, lista]) => (
                <Cartao
                  key={depId}
                  titulo={nomeDepartamento.get(depId) ?? "Departamento"}
                  rodape={`Na fila: ${lista.length} · maior espera ${espera(lista[0].aberto_em, agora)}`}
                >
                  {lista.map((c, i) => (
                    <ItemChamado key={c.id} chamado={c} posicao={i + 1} detalhe={`espera ${espera(c.aberto_em, agora)}`} />
                  ))}
                </Cartao>
              ))}
          </div>
        )}

        {aba === "resumo" && (
          <div className="mt-6 overflow-x-auto rounded-[16px] border border-at-border bg-white">
            <table className="w-full min-w-[700px] text-left text-[14px]">
              <thead>
                <tr className="h-10 whitespace-nowrap border-b border-at-border font-medium text-at-text-th">
                  <th className="px-6">Departamento</th>
                  <th className="px-4 text-right">Em atendimento</th>
                  <th className="px-4 text-right">Na fila</th>
                  <th className="px-4 text-right">Maior espera na fila</th>
                  <th className="px-6 text-right">Não lidas</th>
                </tr>
              </thead>
              <tbody>
                {resumo.length === 0 ? (
                  <tr>
                    <td colSpan={5} className="px-6 py-8 text-center text-at-text-muted">
                      Nenhum chamado aberto agora.
                    </td>
                  </tr>
                ) : (
                  resumo.map((r) => (
                    <tr key={r.id} className="h-[49px] whitespace-nowrap border-b border-at-border last:border-b-0">
                      <td className="px-6 font-medium">{r.nome}</td>
                      <td className="px-4 text-right tabular-nums">{r.emAtendimento}</td>
                      <td className="px-4 text-right tabular-nums">{r.naFila}</td>
                      <td className="px-4 text-right tabular-nums">{r.maiorEspera ? espera(r.maiorEspera, agora) : "—"}</td>
                      <td className="px-6 text-right tabular-nums">{r.naoLidas}</td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}

const CLASSE_CAMPO =
  "h-10 rounded-full border border-at-border-input bg-white px-4 outline-none focus:ring-2 focus:ring-at-primary/20";

function Aba({ href, ativa, rotulo, contador }: { href: string; ativa: boolean; rotulo: string; contador?: number }) {
  return (
    <Link
      href={href}
      className={`flex h-10 min-w-[125px] items-center justify-center gap-2 px-4 text-[14px] font-semibold ${ativa ? "border-b-2 border-at-accent text-at-text" : "text-at-text-muted"}`}
    >
      {rotulo}
      {contador != null && (
        <span className="flex h-6 min-w-6 items-center justify-center rounded-full bg-at-border px-1.5 text-[12px] font-semibold text-at-text">
          {contador}
        </span>
      )}
    </Link>
  );
}

function Cartao({
  titulo,
  status,
  rodape,
  children,
}: {
  titulo: string;
  status?: "Online" | "Ausente";
  rodape: string;
  children: React.ReactNode;
}) {
  return (
    <section className="flex h-[420px] flex-col overflow-hidden rounded-[16px] border border-at-border bg-white">
      <header className="flex items-center gap-2 border-b border-at-border px-4 py-3">
        <User size={16} className="text-at-text-muted" />
        <span className="min-w-0 flex-1 truncate font-semibold text-at-text-strong">{titulo}</span>
        {status && (
          <span className="flex items-center gap-1.5 text-[12px] font-medium text-at-text-muted">
            <span className={`h-2 w-2 rounded-full ${status === "Online" ? "bg-at-online" : "bg-at-checkbox-border"}`} />
            {status}
          </span>
        )}
      </header>
      <div className="min-h-0 flex-1 overflow-y-auto">{children}</div>
      <footer className="border-t border-at-border px-4 py-2.5 text-[13px] text-at-text-muted">{rodape}</footer>
    </section>
  );
}

function ItemChamado({ chamado, detalhe, posicao }: { chamado: Chamado; detalhe: string; posicao?: number }) {
  const nome = chamado.contato?.nome || chamado.contato?.telefone || "Sem nome";
  return (
    <Link
      href={`/atendimento/${chamado.id}?aba=todas`}
      className="flex items-start gap-3 border-b border-at-border px-4 py-2.5 last:border-b-0 hover:bg-at-page-bg"
    >
      <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-at-avatar-fallback text-[13px] font-semibold text-white">
        {nome.slice(0, 1).toUpperCase()}
      </span>
      <span className="min-w-0 flex-1">
        <span className="flex items-center gap-2">
          <span className={`min-w-0 flex-1 truncate ${chamado.nao_lida ? "font-semibold text-at-text-strong" : "text-at-text"}`}>
            {nome}
          </span>
          <span className="shrink-0 text-[12px] text-at-text-muted">
            {posicao != null && `#${posicao} · `}
            {detalhe}
          </span>
        </span>
        <span className="flex items-center gap-2">
          <span className="min-w-0 flex-1 truncate text-[13px] text-at-text-muted">
            {chamado.ultima_mensagem_preview ?? "—"}
          </span>
          {chamado.nao_lida && <span className="h-2 w-2 shrink-0 rounded-full bg-at-badge-count" aria-label="Não lida" />}
        </span>
      </span>
    </Link>
  );
}

function Vazio({ texto }: { texto: string }) {
  return <p className="col-span-full py-10 text-center text-at-text-muted">{texto}</p>;
}
