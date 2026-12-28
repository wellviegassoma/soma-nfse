import Link from "next/link";
import { requirePermissao } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { Card } from "@/components/ui/Card";
import { Alert } from "@/components/ui/Alert";
import { cn } from "@/lib/cn";
import { diaPorExtenso } from "@/lib/produtividade";
import { CATEGORIA_ROTULO, type AchadoDrucker } from "@/lib/produtividade-drucker";
import { AnaliseDrucker, lerParecer } from "../Drucker";
import { PedirAnalise, TratarAchado } from "./Acoes";

export const metadata = { title: "Drucker — Produtividade — Painel SOMA" };
// "Pedir análise agora" chama a IA dentro da ação desta página.
export const maxDuration = 300;

const PESO: Record<string, number> = { CRITICA: 0, ALTA: 1, MEDIA: 2, BAIXA: 3 };
const ORDEM_CATEGORIA = ["equipe", "automacao", "maquinas"];

/**
 * Produtividade → Drucker (docs/produtividade.md, seção 16): a análise do
 * gestor de produtividade, os achados em aberto e as análises anteriores.
 * Só sócios.
 */
export default async function DruckerPage(props: PageProps<"/admin/produtividade/drucker">) {
  await requirePermissao("produtividade.ver");
  const sp = await props.searchParams;
  const pedido = typeof sp.p === "string" && /^[0-9a-f-]{36}$/i.test(sp.p) ? sp.p : null;

  const supabase = await createClient();
  const [parecer, historicoR, achadosR] = await Promise.all([
    lerParecer(supabase, pedido),
    supabase.from("produtividade_pareceres").select("id, periodo_inicio, periodo_fim, manchete, criado_em").order("criado_em", { ascending: false }).limit(12),
    // Registro único dos agentes: leitura com a service role, depois da checagem de sócio acima.
    createAdminClient()
      .from("agente_achados")
      .select("id, categoria, gravidade, titulo, detalhe, primeira_vez, ultima_vez, ocorrencias")
      .eq("agente", "drucker")
      .eq("status", "ABERTO")
      .limit(200),
  ]);
  const achados = ((achadosR.data ?? []) as AchadoDrucker[]).sort(
    (a, b) => PESO[a.gravidade] - PESO[b.gravidade] || a.titulo.localeCompare(b.titulo),
  );
  const historico = historicoR.data ?? [];

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-xl font-semibold text-foreground">Drucker</h1>
          <p className="max-w-2xl text-sm text-foreground/60">
            O gestor de produtividade da equipe. Todo dia útil aponta as exceções; toda segunda-feira escreve a análise da semana. O que for
            grave chega no seu resumo das 8h pelo Alfred.
          </p>
        </div>
        <PedirAnalise />
      </div>

      {historicoR.error && (
        <Alert>
          Não consegui ler as análises ({historicoR.error.message}). Se for a primeira vez, falta aplicar a migration
          <code className="mx-1">20261228120000_fase_eh_drucker.sql</code>.
        </Alert>
      )}

      <AnaliseDrucker parecer={parecer} secoes={["equipe", "pessoas", "automacao", "maquinas"]} passos completa={false} />

      <Card className="p-5">
        <h2 className="text-sm font-semibold text-foreground">Achados em aberto</h2>
        <p className="mt-1 text-xs text-foreground/55">
          Regras sobre os últimos 7 dias. O que deixa de acontecer some sozinho. “Tratado” fecha o achado (ele volta se continuar); “Não
          procede” faz o Drucker parar de apontar.
        </p>
        {achados.length === 0 ? (
          <p className="mt-3 text-sm text-foreground/60">Nenhuma exceção em aberto.</p>
        ) : (
          <div className="mt-4 flex flex-col gap-5">
            {ORDEM_CATEGORIA.filter((c) => achados.some((a) => a.categoria === c)).map((c) => (
              <div key={c} className="flex flex-col gap-2">
                <h3 className="text-xs font-semibold uppercase tracking-wide text-foreground/50">{CATEGORIA_ROTULO[c] ?? c}</h3>
                <ul className="flex flex-col divide-y divide-border">
                  {achados
                    .filter((a) => a.categoria === c)
                    .map((a) => (
                      <li key={a.id} className="flex flex-wrap items-start justify-between gap-3 py-2.5">
                        <div className="flex min-w-0 flex-1 items-start gap-3">
                          <span
                            className={cn("mt-1.5 h-2 w-2 shrink-0 rounded-full", a.gravidade === "ALTA" || a.gravidade === "CRITICA" ? "bg-danger" : "bg-warning")}
                          />
                          <div className="min-w-0">
                            <p className="text-sm font-medium text-foreground">{a.titulo}</p>
                            {a.detalhe && <p className="text-sm text-foreground/60">{a.detalhe}</p>}
                            <p className="mt-0.5 text-xs text-foreground/45">
                              Desde {diaPorExtenso(a.primeira_vez.slice(0, 10))}
                              {a.ocorrencias > 1 && ` · apontado ${a.ocorrencias} vezes`}
                            </p>
                          </div>
                        </div>
                        <TratarAchado id={a.id} />
                      </li>
                    ))}
                </ul>
              </div>
            ))}
          </div>
        )}
      </Card>

      {historico.length > 1 && (
        <Card className="p-5">
          <h2 className="text-sm font-semibold text-foreground">Análises anteriores</h2>
          <ul className="mt-3 flex flex-col divide-y divide-border">
            {historico.map((h) => (
              <li key={h.id as string} className="py-2">
                <Link
                  href={`/admin/produtividade/drucker?p=${h.id}`}
                  className={cn("block text-sm hover:text-brand", parecer?.id === h.id ? "font-semibold text-brand" : "text-foreground/80")}
                >
                  <span className="text-foreground/55">
                    {diaPorExtenso(h.periodo_inicio as string)} a {diaPorExtenso(h.periodo_fim as string)}:
                  </span>{" "}
                  {h.manchete as string}
                </Link>
              </li>
            ))}
          </ul>
        </Card>
      )}

      <p className="text-xs text-foreground/45">
        O Drucker lê os mesmos números das abas Gestão, Automação e Máquinas e não inventa nenhum. Ele mede uso do computador, não entrega:
        reunião, telefone e papel aparecem como tempo parado. Os achados são um convite para conversar, não uma conclusão; ele não fala com
        ninguém da equipe e nada do que aponta vira tarefa de alguém.
      </p>
    </div>
  );
}
