import Link from "next/link";
import { createClient } from "@/lib/supabase/server";
import { requireSomaStaff, temPermissao } from "@/lib/auth";
import { Card } from "@/components/ui/Card";
import { Input } from "@/components/ui/Input";
import { Field } from "@/components/ui/Field";
import { Button } from "@/components/ui/Button";
import { cn } from "@/lib/cn";
import { mesCorrenteBrasilia } from "@/lib/competencia";
import { buscarTudoPaginado } from "@/lib/supabase/paginacao";
import { carregarComprasDoMes, totaisCompras } from "@/lib/nfe-compras/dados";
import { ListaComprasNFe } from "@/components/nfe-compras/ListaComprasNFe";
import { BuscarComprasButton } from "@/components/nfe-compras/BuscarComprasButton";
import { AtualizarSozinho } from "@/components/nfe-compras/AtualizarSozinho";
import { InterruptorRotina } from "@/components/nfe-compras/InterruptorRotina";

export const metadata = { title: "Compras NF-e — Painel SOMA" };

const COMPETENCIA_REGEX = /^\d{4}-\d{2}$/;
const moeda = (v: number) => v.toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
const dataHora = (iso: string | null | undefined) =>
  iso
    ? new Date(iso).toLocaleString("pt-BR", {
        day: "2-digit",
        month: "2-digit",
        hour: "2-digit",
        minute: "2-digit",
        timeZone: "America/Sao_Paulo",
      })
    : "—";

type Aba = "compras" | "buscas" | "historico";

type EstadoBusca =
  | "OK"
  | "ERRO"
  | "SEM_CERTIFICADO"
  | "CERTIFICADO_VENCIDO"
  | "BLOQUEIO_SEFAZ"
  | "NA_FILA"
  | "EM_EXECUCAO";

const ROTULO_ESTADO: Record<EstadoBusca, string> = {
  OK: "Em dia",
  ERRO: "Erro",
  SEM_CERTIFICADO: "Sem certificado",
  CERTIFICADO_VENCIDO: "Certificado vencido",
  BLOQUEIO_SEFAZ: "SEFAZ pediu espera",
  NA_FILA: "Na fila (1ª consulta)",
  EM_EXECUCAO: "Consultando agora",
};
const COR_ESTADO: Record<EstadoBusca, string> = {
  OK: "bg-emerald-100 text-emerald-800 dark:bg-emerald-500/20 dark:text-emerald-200",
  ERRO: "bg-red-100 text-red-800 dark:bg-red-500/20 dark:text-red-200",
  SEM_CERTIFICADO: "bg-zinc-100 text-zinc-600 dark:bg-zinc-500/20 dark:text-zinc-300",
  CERTIFICADO_VENCIDO: "bg-orange-100 text-orange-800 dark:bg-orange-500/20 dark:text-orange-200",
  BLOQUEIO_SEFAZ: "bg-amber-100 text-amber-800 dark:bg-amber-500/20 dark:text-amber-200",
  NA_FILA: "bg-sky-100 text-sky-800 dark:bg-sky-500/20 dark:text-sky-200",
  EM_EXECUCAO: "bg-violet-100 text-violet-800 dark:bg-violet-500/20 dark:text-violet-200",
};

type EmpresaRow = {
  id: string;
  legal_name: string;
  codigo_cliente: string | null;
  cnpj: string | null;
  certificates: { expires_at: string } | { expires_at: string }[] | null;
};
type SyncRow = {
  company_id: string;
  ult_nsu: number;
  max_nsu: number | null;
  proxima_consulta_em: string;
  ultima_consulta_em: string | null;
  ultimo_status: EstadoBusca | null;
  ultima_mensagem: string | null;
  falhas_seguidas: number;
  em_execucao_desde: string | null;
};

// Fora do componente (react-hooks/purity não aceita Date.now() no render).
function instanteAtual(): number {
  return Date.now();
}

function estadoDaEmpresa(e: EmpresaRow, s: SyncRow | undefined, agora: number): EstadoBusca {
  const cert = Array.isArray(e.certificates) ? e.certificates[0] : e.certificates;
  if (s?.em_execucao_desde && agora - Date.parse(s.em_execucao_desde) < 10 * 60_000) return "EM_EXECUCAO";
  if (!cert) return "SEM_CERTIFICADO";
  if (Date.parse(cert.expires_at) < agora) return "CERTIFICADO_VENCIDO";
  if (!s?.ultimo_status) return "NA_FILA";
  if (s.ultimo_status === "SEM_CERTIFICADO" || s.ultimo_status === "CERTIFICADO_VENCIDO") return "NA_FILA";
  return s.ultimo_status;
}

export default async function CentralComprasNFePage(props: PageProps<"/admin/fechamento/nfe-compras">) {
  await requireSomaStaff();
  const sp = await props.searchParams;
  const aba: Aba = sp.aba === "buscas" || sp.aba === "historico" ? sp.aba : "compras";
  const competencia =
    typeof sp.competencia === "string" && COMPETENCIA_REGEX.test(sp.competencia) ? sp.competencia : mesCorrenteBrasilia();
  const filtroEstado = typeof sp.estado === "string" ? sp.estado : "";
  const busca = typeof sp.q === "string" ? sp.q.trim().toLowerCase() : "";

  const supabase = await createClient();
  const podeEditar = await temPermissao("fechamento.executar");
  const agora = instanteAtual();

  const linkAba = (a: Aba) => `/admin/fechamento/nfe-compras?aba=${a}${a === "compras" ? `&competencia=${competencia}` : ""}`;

  return (
    <div className="flex flex-col gap-6">
      <div>
        <h1 className="text-xl font-semibold text-foreground">Compras de mercadoria (NF-e)</h1>
        <p className="text-sm text-foreground/60">
          NF-e emitidas para os clientes (modelo 55), buscadas direto na SEFAZ com o certificado de cada empresa.
          Separadas das notas de serviço.{" "}
          <Link href="/admin/fechamento" className="underline">
            Voltar pro Fechamento
          </Link>
        </p>
      </div>

      <nav className="flex gap-1 border-b border-border">
        {(
          [
            ["compras", "Compras do mês"],
            ["buscas", "Buscas por empresa"],
            ["historico", "Histórico de consultas"],
          ] as [Aba, string][]
        ).map(([a, rotulo]) => (
          <Link
            key={a}
            href={linkAba(a)}
            className={cn(
              "-mb-px border-b-2 px-4 py-2 text-sm font-medium",
              aba === a ? "border-brand text-foreground" : "border-transparent text-foreground/55 hover:text-foreground",
            )}
          >
            {rotulo}
          </Link>
        ))}
      </nav>

      {aba === "compras" && (await AbaCompras({ competencia, podeEditar }))}
      {aba === "buscas" && (await AbaBuscas({ filtroEstado, busca, agora, podeEditar }))}
      {aba === "historico" && (await AbaHistorico())}
    </div>
  );

  async function AbaCompras({ competencia, podeEditar }: { competencia: string; podeEditar: boolean }) {
    const notas = await carregarComprasDoMes(supabase, competencia);
    const t = totaisCompras(notas);
    return (
      <>
        <Card className="p-5">
          <form className="flex flex-wrap items-end gap-3">
            <input type="hidden" name="aba" value="compras" />
            <div className="w-[160px]">
              <Field label="Mês da emissão" htmlFor="competencia">
                <Input id="competencia" name="competencia" type="month" defaultValue={competencia} />
              </Field>
            </div>
            <Button type="submit">Aplicar</Button>
          </form>
        </Card>

        <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
          <Card className="p-4">
            <div className="text-xs text-foreground/50">Compras no mês</div>
            <div className="mt-1 text-lg font-semibold">{t.quantidade}</div>
            <div className="text-xs text-foreground/50">{moeda(t.total)}</div>
          </Card>
          <Card className="border-violet-300 bg-violet-50 p-4 dark:border-violet-400/40 dark:bg-violet-500/10">
            <div className="text-xs font-medium text-violet-800 dark:text-violet-200">Ativo imobilizado</div>
            <div className="mt-1 text-lg font-semibold text-violet-900 dark:text-violet-100">
              {t.imobilizado.quantidade}
            </div>
            <div className="text-xs text-violet-800/80 dark:text-violet-200/80">{moeda(t.imobilizado.total)}</div>
          </Card>
          <Card className="border-amber-300 bg-amber-50 p-4 dark:border-amber-400/40 dark:bg-amber-500/10">
            <div className="text-xs font-medium text-amber-800 dark:text-amber-200">Verificar (valor alto)</div>
            <div className="mt-1 text-lg font-semibold text-amber-900 dark:text-amber-100">{t.verificar.quantidade}</div>
            <div className="text-xs text-amber-800/80 dark:text-amber-200/80">{moeda(t.verificar.total)}</div>
          </Card>
          <Card className="p-4">
            <div className="text-xs text-foreground/50">Aguardando XML completo</div>
            <div className="mt-1 text-lg font-semibold">{t.aguardandoXml}</div>
            <div className="text-xs text-foreground/50">ciência dada, itens chegam na próxima consulta</div>
          </Card>
        </div>

        <Card className="overflow-hidden">
          <div className="border-b border-border px-5 py-3 text-sm font-semibold text-foreground/70">
            Compras de mercadoria (NF-e) — {competencia.slice(5, 7)}/{competencia.slice(0, 4)}
          </div>
          <ListaComprasNFe notas={notas} mostrarEmpresa podeEditar={podeEditar} />
        </Card>
      </>
    );
  }

  async function AbaBuscas({
    filtroEstado,
    busca,
    agora,
    podeEditar,
  }: {
    filtroEstado: string;
    busca: string;
    agora: number;
    podeEditar: boolean;
  }) {
    const [{ data: config }, { data: empresas }, { data: estados }, pendentesXml] = await Promise.all([
      supabase.from("nfe_compras_config").select("rotina_ativa").eq("id", 1).maybeSingle(),
      supabase
        .from("companies")
        .select("id, legal_name, codigo_cliente, cnpj, certificates(expires_at)")
        .eq("ativa", true)
        .not("cnpj", "is", null)
        .order("legal_name")
        .limit(2000),
      supabase.from("nfe_sync_empresas").select("*").limit(2000),
      buscarTudoPaginado<{ company_id: string }>((from, to) =>
        supabase
          .from("nfe_compras")
          .select("company_id")
          .eq("completa", false)
          .eq("situacao", "AUTORIZADA")
          .order("id")
          .range(from, to),
      ),
    ]);
    const porEmpresa = new Map(((estados ?? []) as SyncRow[]).map((s) => [s.company_id, s]));
    const pendentes = new Map<string, number>();
    for (const p of pendentesXml) pendentes.set(p.company_id, (pendentes.get(p.company_id) ?? 0) + 1);

    const linhas = ((empresas ?? []) as EmpresaRow[]).map((e) => {
      const s = porEmpresa.get(e.id);
      return { e, s, estado: estadoDaEmpresa(e, s, agora), pendentes: pendentes.get(e.id) ?? 0 };
    });
    const contagem = new Map<EstadoBusca, number>();
    for (const l of linhas) contagem.set(l.estado, (contagem.get(l.estado) ?? 0) + 1);
    const ultimaRodada = linhas.reduce<string | null>(
      (m, l) => (l.s?.ultima_consulta_em && (!m || l.s.ultima_consulta_em > m) ? l.s.ultima_consulta_em : m),
      null,
    );

    const visiveis = linhas
      .filter((l) => !filtroEstado || l.estado === filtroEstado)
      .filter(
        (l) =>
          !busca ||
          l.e.legal_name.toLowerCase().includes(busca) ||
          (l.e.codigo_cliente ?? "").includes(busca) ||
          (l.e.cnpj ?? "").includes(busca.replace(/\D/g, "") || "§"),
      )
      // Problemas primeiro.
      .sort((a, b) => {
        const peso = (x: EstadoBusca) =>
          ["ERRO", "CERTIFICADO_VENCIDO", "BLOQUEIO_SEFAZ", "EM_EXECUCAO", "NA_FILA", "OK", "SEM_CERTIFICADO"].indexOf(x);
        return peso(a.estado) - peso(b.estado) || a.e.legal_name.localeCompare(b.e.legal_name);
      });

    const ordemCards: EstadoBusca[] = [
      "OK",
      "NA_FILA",
      "EM_EXECUCAO",
      "BLOQUEIO_SEFAZ",
      "ERRO",
      "CERTIFICADO_VENCIDO",
      "SEM_CERTIFICADO",
    ];

    return (
      <>
        <AtualizarSozinho segundos={30} />
        <InterruptorRotina ativa={!!config?.rotina_ativa} podeEditar={podeEditar} />
        <p className="text-xs text-foreground/55">
          A rotina roda a cada 5 minutos e consulta cada empresa a cada ~4 horas (a SEFAZ bloqueia por 1 hora quem
          consulta de novo sem nada novo). Última consulta feita: <strong>{dataHora(ultimaRodada)}</strong>. Esta tela
          se atualiza sozinha.
        </p>

        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4 lg:grid-cols-7">
          {ordemCards.map((st) => (
            <Link
              key={st}
              href={`/admin/fechamento/nfe-compras?aba=buscas${filtroEstado === st ? "" : `&estado=${st}`}`}
            >
              <Card
                className={cn(
                  "h-full p-3 transition-colors hover:bg-surface-muted",
                  filtroEstado === st && "ring-2 ring-brand",
                )}
              >
                <span className={cn("rounded-full px-2 py-0.5 text-[11px] font-semibold", COR_ESTADO[st])}>
                  {ROTULO_ESTADO[st]}
                </span>
                <div className="mt-2 text-lg font-semibold">{contagem.get(st) ?? 0}</div>
              </Card>
            </Link>
          ))}
        </div>

        <Card className="overflow-hidden">
          <form className="flex flex-wrap items-end gap-3 border-b border-border px-5 py-3">
            <input type="hidden" name="aba" value="buscas" />
            {filtroEstado && <input type="hidden" name="estado" value={filtroEstado} />}
            <div className="w-72">
              <Input name="q" placeholder="Buscar empresa, código ou CNPJ" defaultValue={busca} />
            </div>
            <Button type="submit" variant="secondary">
              Filtrar
            </Button>
            <span className="ml-auto text-xs text-foreground/50">{visiveis.length} empresa(s)</span>
          </form>
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-surface-muted/60 text-left text-xs text-foreground/55">
                <tr>
                  <th className="px-5 py-2 font-medium">Empresa</th>
                  <th className="px-3 py-2 font-medium">Situação</th>
                  <th className="px-3 py-2 font-medium">Última consulta</th>
                  <th className="px-3 py-2 font-medium">Próxima</th>
                  <th className="px-3 py-2 font-medium">Fila (NSU)</th>
                  <th className="px-3 py-2 font-medium">Sem XML</th>
                  <th className="px-3 py-2 font-medium">Mensagem</th>
                  <th className="px-5 py-2" />
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {visiveis.map(({ e, s, estado, pendentes }) => (
                  <tr key={e.id} className="align-top">
                    <td className="px-5 py-2.5">
                      <Link
                        href={`/admin/empresas/${e.id}/fechamento?competencia=${mesCorrenteBrasilia()}#compras-nfe`}
                        className="font-medium text-foreground hover:underline"
                      >
                        {e.codigo_cliente ? `${e.codigo_cliente} · ` : ""}
                        {e.legal_name}
                      </Link>
                    </td>
                    <td className="px-3 py-2.5">
                      <span className={cn("whitespace-nowrap rounded-full px-2 py-0.5 text-[11px] font-semibold", COR_ESTADO[estado])}>
                        {ROTULO_ESTADO[estado]}
                      </span>
                      {s && s.falhas_seguidas > 1 && (
                        <span className="ml-1 text-[11px] text-danger">{s.falhas_seguidas}× seguidas</span>
                      )}
                    </td>
                    <td className="whitespace-nowrap px-3 py-2.5 text-xs text-foreground/70">
                      {dataHora(s?.ultima_consulta_em)}
                    </td>
                    <td className="whitespace-nowrap px-3 py-2.5 text-xs text-foreground/70">
                      {estado === "SEM_CERTIFICADO" ? "—" : s ? dataHora(s.proxima_consulta_em) : "na próxima rodada"}
                    </td>
                    <td className="whitespace-nowrap px-3 py-2.5 text-xs text-foreground/60">
                      {s?.max_nsu ? `${s.ult_nsu} / ${s.max_nsu}` : "—"}
                    </td>
                    <td className="px-3 py-2.5 text-xs">{pendentes || "—"}</td>
                    <td className="max-w-[320px] px-3 py-2.5 text-xs text-foreground/60">
                      <span className="line-clamp-2" title={s?.ultima_mensagem ?? undefined}>
                        {s?.ultima_mensagem ?? ""}
                      </span>
                    </td>
                    <td className="px-5 py-2.5 text-right">
                      {podeEditar && estado !== "SEM_CERTIFICADO" && estado !== "CERTIFICADO_VENCIDO" && (
                        <BuscarComprasButton companyId={e.id} compacto />
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      </>
    );
  }

  async function AbaHistorico() {
    const { data: execucoes } = await supabase
      .from("nfe_sync_execucoes")
      .select(
        "id, origem, iniciado_em, concluido_em, ok, status, cstat, mensagem, nsu_inicial, nsu_final, max_nsu, documentos, notas_novas, completas_novas, canceladas, ciencias_enviadas, ciencias_erro, empresa:companies(legal_name, codigo_cliente)",
      )
      .order("iniciado_em", { ascending: false })
      .limit(300);
    type Exec = {
      id: string;
      origem: string;
      iniciado_em: string;
      concluido_em: string | null;
      ok: boolean | null;
      status: string | null;
      mensagem: string | null;
      documentos: number;
      notas_novas: number;
      completas_novas: number;
      canceladas: number;
      ciencias_enviadas: number;
      ciencias_erro: number;
      empresa: { legal_name: string; codigo_cliente: string | null } | null;
    };
    const lista = (execucoes ?? []) as unknown as Exec[];
    return (
      <Card className="overflow-hidden">
        <AtualizarSozinho segundos={30} />
        <div className="border-b border-border px-5 py-3 text-sm text-foreground/60">
          Últimas 300 consultas à SEFAZ (rotina e botão manual), da mais recente para a mais antiga.
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="bg-surface-muted/60 text-left text-xs text-foreground/55">
              <tr>
                <th className="px-5 py-2 font-medium">Quando</th>
                <th className="px-3 py-2 font-medium">Empresa</th>
                <th className="px-3 py-2 font-medium">Origem</th>
                <th className="px-3 py-2 font-medium">Resultado</th>
                <th className="px-3 py-2 text-right font-medium">Docs</th>
                <th className="px-3 py-2 text-right font-medium">Notas novas</th>
                <th className="px-3 py-2 text-right font-medium">XML completo</th>
                <th className="px-3 py-2 text-right font-medium">Ciências</th>
                <th className="px-5 py-2 font-medium">Mensagem</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {lista.map((x) => {
                const st = (x.concluido_em ? (x.status ?? (x.ok ? "OK" : "ERRO")) : "EM_EXECUCAO") as EstadoBusca;
                return (
                  <tr key={x.id}>
                    <td className="whitespace-nowrap px-5 py-2 text-xs text-foreground/70">{dataHora(x.iniciado_em)}</td>
                    <td className="px-3 py-2">
                      {x.empresa?.codigo_cliente ? `${x.empresa.codigo_cliente} · ` : ""}
                      {x.empresa?.legal_name}
                    </td>
                    <td className="px-3 py-2 text-xs text-foreground/60">{x.origem === "MANUAL" ? "botão" : "rotina"}</td>
                    <td className="px-3 py-2">
                      <span className={cn("whitespace-nowrap rounded-full px-2 py-0.5 text-[11px] font-semibold", COR_ESTADO[st] ?? "")}>
                        {ROTULO_ESTADO[st] ?? st}
                      </span>
                    </td>
                    <td className="px-3 py-2 text-right">{x.documentos || "—"}</td>
                    <td className="px-3 py-2 text-right">{x.notas_novas || "—"}</td>
                    <td className="px-3 py-2 text-right">{x.completas_novas || "—"}</td>
                    <td className="px-3 py-2 text-right">
                      {x.ciencias_enviadas || "—"}
                      {x.ciencias_erro ? <span className="ml-1 text-danger">({x.ciencias_erro} erro)</span> : null}
                    </td>
                    <td className="max-w-[360px] px-5 py-2 text-xs text-foreground/60">
                      <span className="line-clamp-2" title={x.mensagem ?? undefined}>
                        {x.mensagem}
                      </span>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          {lista.length === 0 && (
            <div className="p-6 text-center text-sm text-foreground/50">Nenhuma consulta ainda.</div>
          )}
        </div>
      </Card>
    );
  }
}
