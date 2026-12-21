import Link from "next/link";
import { ChevronRight, MessageCircle, Search } from "lucide-react";
import { requireRelacionamentoAccess, requireUser } from "@/lib/auth";
import { cn } from "@/lib/cn";
import { listarCarteira } from "@/lib/relacionamento";
import { contarParaRevisar } from "@/lib/relacionamento-reunioes";
import { FiltroCarteira } from "./_componentes/FiltroCarteira";
import { CLASSE_INFO, CLASSE_RESUMO } from "./_componentes/classe";

export const metadata = { title: "Relacionamento — Painel SOMA" };

const CLASSE_COR: Record<string, string> = { A: "text-success", B: "text-brand", C: "text-warning" };

function dias(iso: string) {
  return Math.max(0, Math.floor((Date.now() - new Date(iso).getTime()) / 86_400_000));
}

// Carteira do Relacionamento (docs/relacionamento.md): o cliente é a empresa cadastrada.
export default async function RelacionamentoCarteiraPage(props: PageProps<"/admin/relacionamento">) {
  await requireRelacionamentoAccess();
  const user = await requireUser();
  const sp = await props.searchParams;
  const busca = typeof sp.q === "string" ? sp.q.trim() : "";
  const meus = sp.meus === "1";
  const [carteira, paraRevisar] = await Promise.all([listarCarteira(busca), contarParaRevisar()]);
  const linhas = meus ? carteira.filter((c) => c.responsavelId === user.id) : carteira;
  const grade = "grid-cols-[minmax(0,1fr)_56px_96px_20px] md:grid-cols-[minmax(0,1fr)_150px_60px_130px_70px_110px_20px]";

  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold text-foreground">Relacionamento</h1>
          <p className="text-sm text-foreground/60">Suas empresas, o que ficou pendente e com quem falar.</p>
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

      <FiltroCarteira busca={busca} meus={meus} />

      {linhas.length === 0 ? (
        <div className="flex flex-col items-center gap-2 rounded-xl border border-dashed border-border bg-surface p-10 text-center">
          <Search className="h-6 w-6 text-foreground/30" />
          <p className="font-medium text-foreground">{busca ? "Nenhuma empresa com essa busca" : "Busque uma empresa para começar"}</p>
          <p className="max-w-md text-sm text-foreground/55">
            Toda empresa cadastrada tem a sua página de relacionamento. Aqui aparecem as que já têm pessoas, ficha ou reuniões; as
            reuniões do Gemini entram sozinhas.
          </p>
        </div>
      ) : (
        <div className="overflow-hidden rounded-xl border border-border bg-surface shadow-sm">
          <div className={cn("grid gap-4 border-b border-border bg-surface-muted px-5 py-2.5 text-xs font-medium text-foreground/50", grade)}>
            <span>Empresa</span>
            <span className="hidden md:block">Responsável</span>
            <span className="cursor-help" title={CLASSE_RESUMO}>
              Classe
            </span>
            <span className="hidden md:block">Última reunião</span>
            <span className="hidden md:block">Pessoas</span>
            <span>Tarefas abertas</span>
            <span />
          </div>
          {linhas.map((c) => (
            <Link
              key={c.id}
              href={`/admin/relacionamento/${c.id}`}
              className={cn("grid items-center gap-4 border-b border-border px-5 py-3.5 last:border-b-0 hover:bg-surface-muted/60", grade)}
            >
              <div className="min-w-0">
                <p className="truncate font-medium text-foreground">{c.nome}</p>
                <p className="truncate text-xs text-foreground/55">{c.codigo ? `#${c.codigo}` : ""}</p>
              </div>
              <span className="hidden truncate text-sm text-foreground/70 md:block">{c.responsavel ?? "—"}</span>
              <span className={cn("font-semibold", c.classe ? CLASSE_COR[c.classe] : "text-foreground/30")} title={c.classe ? CLASSE_INFO[c.classe as "A" | "B" | "C"]?.nome : undefined}>{c.classe ?? "—"}</span>
              <span className="hidden text-sm text-foreground/70 md:block">
                {c.ultimaReuniao ? (
                  <>
                    {new Date(c.ultimaReuniao).toLocaleDateString("pt-BR", { day: "2-digit", month: "2-digit", year: "2-digit" })}{" "}
                    <span className="text-xs text-foreground/45">({dias(c.ultimaReuniao)} d)</span>
                  </>
                ) : (
                  "—"
                )}
              </span>
              <span className="hidden text-sm text-foreground/70 md:block">{c.pessoas}</span>
              <span>
                {c.tarefasAbertas > 0 ? (
                  <span className="rounded-full bg-warning-soft px-2 py-0.5 text-xs font-medium text-warning">{c.tarefasAbertas}</span>
                ) : (
                  <span className="text-sm text-foreground/40">0</span>
                )}
              </span>
              <ChevronRight className="h-4 w-4 text-foreground/40" />
            </Link>
          ))}
        </div>
      )}
    </div>
  );
}
