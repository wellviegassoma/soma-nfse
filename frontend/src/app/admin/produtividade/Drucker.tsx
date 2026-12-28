import Link from "next/link";
import type { SupabaseClient } from "@supabase/supabase-js";
import { Card } from "@/components/ui/Card";
import { diaPorExtenso } from "@/lib/produtividade";
import { COLUNAS_PARECER, SECAO_TITULO, type Parecer, type SecaoTexto } from "@/lib/produtividade-drucker";

/** O parecer mais recente do Drucker (ou o pedido por id). Tabela ainda não criada = null. */
export async function lerParecer(supabase: SupabaseClient, id?: string | null): Promise<Parecer | null> {
  let q = supabase.from("produtividade_pareceres").select(COLUNAS_PARECER);
  q = id ? q.eq("id", id) : q.order("criado_em", { ascending: false });
  const { data, error } = await q.limit(1).maybeSingle();
  if (error || !data) return null;
  return data as unknown as Parecer;
}

const fmtQuando = new Intl.DateTimeFormat("pt-BR", { timeZone: "America/Sao_Paulo", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });

export function quandoParecer(p: Pick<Parecer, "criado_em" | "periodo_inicio" | "periodo_fim">): string {
  return `Semana de ${diaPorExtenso(p.periodo_inicio)} a ${diaPorExtenso(p.periodo_fim)} · escrito em ${fmtQuando.format(new Date(p.criado_em))}`;
}

function Selo() {
  return (
    <span className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-violet-700 text-sm font-semibold text-white" aria-hidden>
      D
    </span>
  );
}

function Texto({ children }: { children: string }) {
  return <p className="whitespace-pre-line text-sm leading-relaxed text-foreground/80">{children.trim()}</p>;
}

/**
 * A fala do Drucker numa tela da Produtividade: a manchete e as seções que
 * interessam ali. Sem parecer ainda, um convite curto para pedir o primeiro.
 */
export function AnaliseDrucker({
  parecer,
  secoes,
  passos = false,
  completa = true,
}: {
  parecer: Parecer | null;
  secoes: SecaoTexto[];
  passos?: boolean;
  /** Mostra o link para a análise completa (desligado na própria aba Drucker). */
  completa?: boolean;
}) {
  if (!parecer) {
    return (
      <Card className="flex items-center gap-3 p-4">
        <Selo />
        <p className="text-sm text-foreground/65">
          O Drucker ainda não escreveu nenhuma análise. Ele escreve toda segunda-feira; para ter uma agora, peça em{" "}
          <Link href="/admin/produtividade/drucker" className="font-medium text-brand hover:underline">
            Drucker
          </Link>
          .
        </p>
      </Card>
    );
  }
  const lista = (parecer.secoes.proximos_passos ?? []).filter(Boolean);
  return (
    <Card className="flex flex-col gap-4 border-l-4 border-l-violet-700 p-5">
      <div className="flex items-start gap-3">
        <Selo />
        <div className="flex flex-col gap-1">
          <span className="text-xs font-medium text-foreground/55">Análise do Drucker · {quandoParecer(parecer)}</span>
          <p className="text-base font-semibold leading-snug text-foreground">{parecer.manchete}</p>
        </div>
      </div>
      {secoes.map((s) =>
        parecer.secoes[s]?.trim() ? (
          <div key={s} className="flex flex-col gap-1">
            <h3 className="text-sm font-semibold text-foreground">{SECAO_TITULO[s]}</h3>
            <Texto>{parecer.secoes[s]}</Texto>
          </div>
        ) : null,
      )}
      {passos && lista.length > 0 && (
        <div className="flex flex-col gap-1">
          <h3 className="text-sm font-semibold text-foreground">O que decidir nesta semana</h3>
          <ol className="list-decimal space-y-1 pl-5 text-sm leading-relaxed text-foreground/80">
            {lista.map((p, i) => (
              <li key={i}>{p}</li>
            ))}
          </ol>
        </div>
      )}
      {completa && (
        <Link href="/admin/produtividade/drucker" className="text-sm font-medium text-brand hover:underline">
          Ver a análise completa e os achados em aberto →
        </Link>
      )}
    </Card>
  );
}
