import Link from "next/link";
import { AlertTriangle, ArrowDown, ArrowDownLeft, ArrowUp, ArrowUpRight, ChevronRight, Clock, Handshake, Megaphone, MessageCircle, Search } from "lucide-react";
import { requireRelacionamentoAccess, requireUser } from "@/lib/auth";
import { cn } from "@/lib/cn";
import { listarCarteira, type LinhaCarteira } from "@/lib/relacionamento";
import { hojeIso, listarCombinados, type Combinado } from "@/lib/relacionamento-combinados";
import { contarParaRevisar } from "@/lib/relacionamento-reunioes";
import { FiltroCarteira } from "./_componentes/FiltroCarteira";
import { CLASSE_INFO, CLASSE_RESUMO } from "./_componentes/classe";

export const metadata = { title: "Relacionamento — Painel SOMA" };

const CLASSE_COR: Record<string, string> = { A: "text-success", B: "text-brand", C: "text-warning" };

const ORDENS = {
  codigo: "Código",
  nome: "Nome",
  reuniao: "Última reunião",
  combinados: "Combinados",
  classe: "Classe",
} as const;
type Ordem = keyof typeof ORDENS;

function dias(iso: string) {
  return Math.max(0, Math.floor((Date.now() - new Date(iso).getTime()) / 86_400_000));
}

function dataBr(iso: string) {
  const [, m, d] = iso.slice(0, 10).split("-");
  return `${d}/${m}`;
}

function numCodigo(c: LinhaCarteira) {
  const n = c.codigo ? Number.parseInt(c.codigo.replace(/\D/g, ""), 10) : Number.NaN;
  return Number.isNaN(n) ? Number.MAX_SAFE_INTEGER : n;
}

/** Ordena a carteira. `desc` inverte; vazios (sem código, sem reunião…) sempre no fim. */
function ordenar(lista: LinhaCarteira[], ordem: Ordem, desc: boolean): LinhaCarteira[] {
  const s = desc ? -1 : 1;
  const peso = (c: LinhaCarteira) => c.combinados.atrasados * 1000 + c.combinados.nos + c.combinados.cliente;
  return [...lista].sort((a, b) => {
    switch (ordem) {
      case "nome":
        return s * a.nome.localeCompare(b.nome);
      case "reuniao":
        if (!a.ultimaReuniao || !b.ultimaReuniao) return a.ultimaReuniao ? -1 : b.ultimaReuniao ? 1 : numCodigo(a) - numCodigo(b);
        return s * a.ultimaReuniao.localeCompare(b.ultimaReuniao) || numCodigo(a) - numCodigo(b);
      case "combinados":
        return s * (peso(a) - peso(b)) || numCodigo(a) - numCodigo(b);
      case "classe":
        if (!a.classe || !b.classe) return a.classe ? -1 : b.classe ? 1 : numCodigo(a) - numCodigo(b);
        return s * a.classe.localeCompare(b.classe) || numCodigo(a) - numCodigo(b);
      default:
        return s * (numCodigo(a) - numCodigo(b)) || a.nome.localeCompare(b.nome);
    }
  });
}

/** Direção natural de cada ordem ao clicar a primeira vez. */
const DESC_PADRAO: Record<Ordem, boolean> = { codigo: false, nome: false, reuniao: true, combinados: true, classe: false };

function PainelCombinados({ meus, todos, verTodos }: { meus: Combinado[]; todos: Combinado[]; verTodos: boolean }) {
  const base = (verTodos ? todos : meus).filter((c) => c.situacao === "ABERTO");
  const hoje = hojeIso();
  const semana = new Date(new Date(`${hoje}T12:00:00`).getTime() + 7 * 86_400_000).toISOString().slice(0, 10);
  const atrasados = base.filter((c) => c.atrasado);
  const estaSemana = base.filter((c) => !c.atrasado && c.prazo && c.prazo <= semana);
  const nos = base.filter((c) => c.lado === "NOS");
  const paraCobrar = base.filter((c) => c.lado === "CLIENTE" && c.acompanhamento !== "ACOMPANHAR");
  const proximos = [...atrasados, ...estaSemana].slice(0, 6);
  const link = (q: string) => `/admin/relacionamento/combinados${q}`;

  const cartoes = [
    { rotulo: "Atrasados", valor: atrasados.length, icone: AlertTriangle, cor: "text-danger", fundo: "bg-danger-soft", destaque: atrasados.length > 0 },
    { rotulo: "Vencem em 7 dias", valor: estaSemana.length, icone: Clock, cor: "text-warning", fundo: "bg-warning-soft", destaque: false },
    { rotulo: "Nós prometemos", valor: nos.length, icone: ArrowUpRight, cor: "text-brand", fundo: "bg-brand-soft", destaque: false },
    { rotulo: "Para cobrar do cliente", valor: paraCobrar.length, icone: Megaphone, cor: "text-warning", fundo: "bg-warning-soft", destaque: false },
  ];

  return (
    <section className="rounded-xl border-2 border-brand/30 bg-surface p-5 shadow-sm">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="flex items-center gap-2 text-base font-semibold text-foreground">
            <Handshake className="h-5 w-5 text-brand" />
            {verTodos ? "Combinados do escritório" : "Seus combinados"}
          </h2>
          <p className="text-xs text-foreground/55">O que prometemos aos clientes e o que eles ficaram de fazer. É daqui que sai o trabalho da semana.</p>
        </div>
        <Link
          href={link("")}
          className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-brand px-4 text-sm font-medium text-brand-foreground hover:bg-brand-hover"
        >
          Abrir a central <ChevronRight className="h-4 w-4" />
        </Link>
      </div>

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {cartoes.map((k) => {
          const Icone = k.icone;
          return (
            <Link
              key={k.rotulo}
              href={link("")}
              className={cn(
                "flex items-center gap-3 rounded-lg border p-3 transition-colors hover:bg-surface-muted/60",
                k.destaque ? "border-danger/40 bg-danger-soft/30" : "border-border",
              )}
            >
              <span className={cn("flex h-9 w-9 shrink-0 items-center justify-center rounded-lg", k.fundo)}>
                <Icone className={cn("h-4 w-4", k.cor)} />
              </span>
              <div>
                <p className={cn("text-2xl font-semibold leading-none", k.valor > 0 && k.destaque ? "text-danger" : "text-foreground")}>{k.valor}</p>
                <p className="mt-1 text-xs text-foreground/55">{k.rotulo}</p>
              </div>
            </Link>
          );
        })}
      </div>

      {proximos.length > 0 ? (
        <ul className="mt-4 divide-y divide-border rounded-lg border border-border">
          {proximos.map((c) => (
            <li key={c.id}>
              <Link href={`/admin/relacionamento/${c.companyId}`} className="flex items-center gap-3 px-3 py-2.5 hover:bg-surface-muted/60">
                {c.lado === "NOS" ? (
                  <ArrowUpRight className="h-4 w-4 shrink-0 text-brand" aria-label="Nós prometemos" />
                ) : (
                  <ArrowDownLeft className="h-4 w-4 shrink-0 text-warning" aria-label="Cliente ficou de fazer" />
                )}
                <span className="w-14 shrink-0 font-mono text-xs text-foreground/50">{c.codigo ? `#${c.codigo}` : ""}</span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm font-medium text-foreground">{c.texto}</span>
                  <span className="block truncate text-xs text-foreground/50">
                    {c.empresa}
                    {verTodos && c.responsavelNome ? ` · ${c.responsavelNome.split(" ")[0]}` : ""}
                  </span>
                </span>
                <span className={cn("shrink-0 text-xs", c.atrasado ? "font-medium text-danger" : "text-warning")}>
                  {c.atrasado && c.prazo ? `venceu ${dataBr(c.prazo)}` : c.prazo ? `até ${dataBr(c.prazo)}` : ""}
                </span>
              </Link>
            </li>
          ))}
        </ul>
      ) : (
        <p className="mt-4 rounded-lg bg-success-soft px-3 py-2 text-sm text-success">
          Nada atrasado nem vencendo nos próximos 7 dias{verTodos ? " no escritório" : " com você"}.
        </p>
      )}
    </section>
  );
}

function Cabeca({
  href,
  ativa,
  desc,
  rotulo,
  children,
  className,
}: {
  href: string;
  ativa: boolean;
  desc: boolean;
  rotulo: string;
  children: React.ReactNode;
  className?: string;
}) {
  const Seta = desc ? ArrowDown : ArrowUp;
  return (
    <Link
      href={href}
      scroll={false}
      className={cn("inline-flex items-center gap-1 hover:text-foreground", ativa && "font-semibold text-brand", className)}
      title={`Ordenar por ${rotulo.toLowerCase()}`}
    >
      {children}
      {ativa && <Seta className="h-3 w-3" />}
    </Link>
  );
}

// Carteira do Relacionamento (docs/relacionamento.md): o cliente é a empresa cadastrada.
export default async function RelacionamentoCarteiraPage(props: PageProps<"/admin/relacionamento">) {
  await requireRelacionamentoAccess();
  const user = await requireUser();
  const sp = await props.searchParams;
  const busca = typeof sp.q === "string" ? sp.q.trim() : "";
  const meus = sp.meus === "1";
  const ordem: Ordem = typeof sp.ordem === "string" && sp.ordem in ORDENS ? (sp.ordem as Ordem) : "codigo";
  const desc = sp.dir === "desc" ? true : sp.dir === "asc" ? false : DESC_PADRAO[ordem];
  const [carteira, paraRevisar, combinados] = await Promise.all([listarCarteira(busca), contarParaRevisar(), listarCombinados()]);
  const linhas = ordenar(meus ? carteira.filter((c) => c.responsavelId === user.id) : carteira, ordem, desc);
  const meusCombinados = combinados.filter((c) => c.responsavelId === user.id);
  const grade = "grid-cols-[minmax(0,1fr)_150px_20px] md:grid-cols-[64px_minmax(0,1fr)_220px_56px_130px_130px_20px]";

  function hrefOrdem(o: Ordem) {
    const p = new URLSearchParams();
    if (busca) p.set("q", busca);
    if (meus) p.set("meus", "1");
    if (o !== "codigo") p.set("ordem", o);
    const novoDesc = o === ordem ? !desc : DESC_PADRAO[o];
    if (novoDesc !== DESC_PADRAO[o]) p.set("dir", novoDesc ? "desc" : "asc");
    return `/admin/relacionamento${p.size ? `?${p}` : ""}`;
  }

  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold text-foreground">Relacionamento</h1>
          <p className="text-sm text-foreground/60">Suas empresas, o que combinamos com cada uma e com quem falar.</p>
        </div>
        <Link
          href="/admin/relacionamento/reunioes"
          className="inline-flex h-10 items-center gap-2 rounded-lg border border-border bg-surface px-4 text-sm font-medium text-foreground hover:bg-surface-muted"
        >
          <MessageCircle className="h-4 w-4" />
          Reuniões
          {paraRevisar > 0 && <span className="rounded-full bg-warning px-1.5 text-[11px] font-semibold text-white">{paraRevisar}</span>}
        </Link>
      </div>

      <PainelCombinados meus={meusCombinados} todos={combinados} verTodos={!meus && meusCombinados.length === 0} />

      <FiltroCarteira busca={busca} meus={meus} ordem={ordem} desc={desc} />

      {linhas.length === 0 ? (
        <div className="flex flex-col items-center gap-2 rounded-xl border border-dashed border-border bg-surface p-10 text-center">
          <Search className="h-6 w-6 text-foreground/30" />
          <p className="font-medium text-foreground">{busca ? "Nenhuma empresa com essa busca" : "Busque uma empresa para começar"}</p>
          <p className="max-w-md text-sm text-foreground/55">
            Toda empresa cadastrada tem a sua página de relacionamento. Aqui aparecem as que já têm pessoas, ficha ou reuniões; as reuniões do
            Gemini entram sozinhas.
          </p>
        </div>
      ) : (
        <div className="overflow-hidden rounded-xl border border-border bg-surface shadow-sm">
          <div className={cn("grid gap-4 border-b border-border bg-surface-muted px-5 py-2.5 text-xs font-medium text-foreground/50", grade)}>
            <Cabeca href={hrefOrdem("codigo")} ativa={ordem === "codigo"} desc={desc} rotulo={ORDENS.codigo} className="hidden md:inline-flex">
              Código
            </Cabeca>
            <Cabeca href={hrefOrdem("nome")} ativa={ordem === "nome"} desc={desc} rotulo={ORDENS.nome}>Empresa</Cabeca>
            <Cabeca href={hrefOrdem("combinados")} ativa={ordem === "combinados"} desc={desc} rotulo={ORDENS.combinados}>Combinados</Cabeca>
            <span className="hidden md:block">
              <Cabeca href={hrefOrdem("classe")} ativa={ordem === "classe"} desc={desc} rotulo={ORDENS.classe}>
                <span className="cursor-help" title={CLASSE_RESUMO}>
                  Classe
                </span>
              </Cabeca>
            </span>
            <span className="hidden md:block">
              <Cabeca href={hrefOrdem("reuniao")} ativa={ordem === "reuniao"} desc={desc} rotulo={ORDENS.reuniao}>Última reunião</Cabeca>
            </span>
            <span className="hidden md:block">Responsável</span>
            <span />
          </div>
          {linhas.map((c) => (
            <Link
              key={c.id}
              href={`/admin/relacionamento/${c.id}`}
              className={cn(
                "grid items-center gap-4 border-b border-border px-5 py-3 last:border-b-0 hover:bg-surface-muted/60",
                grade,
                c.combinados.atrasados > 0 && "bg-danger-soft/20",
              )}
            >
              <span className="hidden font-mono text-sm text-foreground/60 md:block">{c.codigo ? `#${c.codigo}` : "—"}</span>
              <div className="min-w-0">
                <p className="truncate font-medium text-foreground">{c.nome}</p>
                <p className="truncate text-xs text-foreground/50 md:hidden">
                  {c.codigo ? `#${c.codigo}` : ""}
                  {c.classe ? ` · classe ${c.classe}` : ""}
                </p>
              </div>
              <span className="flex flex-wrap items-center gap-1 text-xs">
                {c.combinados.nos + c.combinados.cliente === 0 ? (
                  <span className="text-sm text-foreground/35">—</span>
                ) : (
                  <>
                    {c.combinados.atrasados > 0 && (
                      <span className="inline-flex items-center gap-0.5 rounded-full bg-danger px-2 py-0.5 font-semibold text-white" title="Combinados com prazo vencido">
                        <AlertTriangle className="h-3 w-3" /> {c.combinados.atrasados}
                      </span>
                    )}
                    {c.combinados.nos > 0 && (
                      <span className="rounded-full bg-brand-soft px-2 py-0.5 font-medium text-brand" title="Nós devemos ao cliente">
                        devemos {c.combinados.nos}
                      </span>
                    )}
                    {c.combinados.cliente > 0 && (
                      <span className="rounded-full bg-warning-soft px-2 py-0.5 font-medium text-warning" title="O cliente ficou de fazer">
                        deve {c.combinados.cliente}
                      </span>
                    )}
                  </>
                )}
              </span>
              <span
                className={cn("hidden font-semibold md:block", c.classe ? CLASSE_COR[c.classe] : "text-foreground/30")}
                title={c.classe ? CLASSE_INFO[c.classe as "A" | "B" | "C"]?.nome : undefined}
              >
                {c.classe ?? "—"}
              </span>
              <span className="hidden text-sm text-foreground/70 md:block">
                {c.ultimaReuniao ? (
                  <>
                    {new Date(c.ultimaReuniao).toLocaleDateString("pt-BR", { day: "2-digit", month: "2-digit", year: "2-digit" })}{" "}
                    <span className="text-xs text-foreground/45">({dias(c.ultimaReuniao)} d)</span>
                  </>
                ) : (
                  <span className="text-foreground/35">—</span>
                )}
              </span>
              <span className="hidden truncate text-sm text-foreground/70 md:block">{c.responsavel ?? "—"}</span>
              <ChevronRight className="h-4 w-4 text-foreground/40" />
            </Link>
          ))}
        </div>
      )}
    </div>
  );
}
