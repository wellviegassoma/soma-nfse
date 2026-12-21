import Link from "next/link";
import { AlertTriangle, ArrowLeft, CheckCircle2, Clock, Inbox, Loader2 } from "lucide-react";
import { requireRelacionamentoAccess } from "@/lib/auth";
import { cn } from "@/lib/cn";
import { listarReunioes, type StatusReuniao } from "@/lib/relacionamento-reunioes";

export const metadata = { title: "Reuniões — Painel SOMA" };

const ABAS: { chave: string; rotulo: string; status: StatusReuniao[] }[] = [
  { chave: "revisar", rotulo: "Para revisar", status: ["PARA_REVISAR", "PROCESSANDO", "ERRO"] },
  { chave: "aprovadas", rotulo: "Aprovadas", status: ["APROVADA"] },
  { chave: "fora", rotulo: "Ignoradas e descartadas", status: ["IGNORADA", "DESCARTADA"] },
];

const SELO: Record<StatusReuniao, { rotulo: string; cor: string; icone: typeof Clock }> = {
  PROCESSANDO: { rotulo: "IA lendo", cor: "bg-brand-soft text-brand", icone: Loader2 },
  PARA_REVISAR: { rotulo: "Para revisar", cor: "bg-warning-soft text-warning", icone: Clock },
  APROVADA: { rotulo: "Aprovada", cor: "bg-success-soft text-success", icone: CheckCircle2 },
  DESCARTADA: { rotulo: "Descartada", cor: "bg-surface-muted text-foreground/55", icone: Inbox },
  IGNORADA: { rotulo: "Ignorada", cor: "bg-surface-muted text-foreground/55", icone: Inbox },
  ERRO: { rotulo: "Erro", cor: "bg-danger-soft text-danger", icone: AlertTriangle },
};

function data(iso: string | null) {
  return iso ? new Date(iso).toLocaleDateString("pt-BR", { day: "2-digit", month: "2-digit", year: "2-digit" }) : "—";
}

export default async function ReunioesPage(props: PageProps<"/admin/relacionamento/reunioes">) {
  await requireRelacionamentoAccess();
  const sp = await props.searchParams;
  const aba = ABAS.find((a) => a.chave === sp.aba) ?? ABAS[0];
  const linhas = await listarReunioes(aba.status);

  return (
    <div className="flex flex-col gap-5">
      <Link href="/admin/relacionamento" className="inline-flex w-fit items-center gap-1 text-sm text-foreground/55 hover:text-foreground">
        <ArrowLeft className="h-4 w-4" /> Relacionamento
      </Link>
      <div>
        <h1 className="text-xl font-semibold text-foreground">Reuniões</h1>
        <p className="text-sm text-foreground/60">
          Chegam das Anotações do Gemini ou são registradas na página do cliente. A IA propõe os combinados e as notas da ficha; nada entra sem a sua revisão.
        </p>
      </div>
      <nav className="flex gap-1 border-b border-border">
        {ABAS.map((a) => (
          <Link
            key={a.chave}
            href={`/admin/relacionamento/reunioes?aba=${a.chave}`}
            className={cn(
              "border-b-2 px-3 py-2.5 text-sm font-medium",
              a.chave === aba.chave ? "border-brand text-brand" : "border-transparent text-foreground/55 hover:text-foreground",
            )}
          >
            {a.rotulo}
          </Link>
        ))}
      </nav>
      {linhas.length === 0 ? (
        <div className="rounded-xl border border-dashed border-border bg-surface p-10 text-center text-sm text-foreground/55">
          {aba.chave === "revisar" ? "Nenhuma reunião esperando revisão." : "Nada aqui."}
        </div>
      ) : (
        <ul className="overflow-hidden rounded-xl border border-border bg-surface shadow-sm">
          {linhas.map((r) => {
            const s = SELO[r.status];
            const Icone = s.icone;
            return (
              <li key={r.id} className="border-b border-border last:border-b-0">
                <Link href={`/admin/relacionamento/reunioes/${r.id}`} className="flex items-center gap-4 px-5 py-3.5 hover:bg-surface-muted/60">
                  <span className="w-16 shrink-0 text-sm text-foreground/60">{data(r.realizadaEm)}</span>
                  <div className="min-w-0 flex-1">
                    <p className="truncate font-medium text-foreground">{r.titulo}</p>
                    <p className="truncate text-xs text-foreground/55">
                      {r.empresas.length ? r.empresas.map((e) => (e.codigo ? `#${e.codigo}` : e.nome)).join(" · ") : "Empresa não identificada"}
                      {r.itens ? ` · ${r.itens} itens` : ""}
                      {r.erro ? ` · ${r.erro}` : ""}
                    </p>
                  </div>
                  <span className={cn("inline-flex shrink-0 items-center gap-1 rounded-full px-2 py-0.5 text-xs font-medium", s.cor)}>
                    <Icone className={cn("h-3 w-3", r.status === "PROCESSANDO" && "animate-spin")} />
                    {s.rotulo}
                  </span>
                </Link>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
