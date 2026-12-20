import Link from "next/link";
import { requireSuperAdmin } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { carregarBoletins, type Boletim } from "@/lib/agentes/boletim";
import { Card } from "@/components/ui/Card";
import { Alert } from "@/components/ui/Alert";
import { cn } from "@/lib/cn";
import { Avatar, Indicador, Ponto, SeloCarreira, haQuanto } from "./ui";

export const metadata = { title: "Agentes — Painel SOMA" };

// Fora do componente (react-hooks/purity não aceita Date.now() no render).
function agoraMs() {
  return Date.now();
}

/**
 * Equipe de agentes do Alfred (docs/orquestrador.md): um cartão por agente com
 * o boletim — rodou quando devia, olhou tudo, acertou, custo do mês.
 */
export default async function AgentesPage() {
  await requireSuperAdmin();
  const supabase = await createClient();
  let boletins: Boletim[] = [];
  let erro: string | null = null;
  try {
    boletins = await carregarBoletins(supabase);
  } catch (e) {
    erro = e instanceof Error ? e.message : String(e);
  }
  const agora = agoraMs();

  const ativos = boletins.filter((b) => b.agente.status_carreira !== "PLANEJADO");
  const planejados = boletins.filter((b) => b.agente.status_carreira === "PLANEJADO");
  const vermelhos = ativos.filter((b) => b.geral === "VERMELHO").length;
  const abertos = ativos.reduce((s, b) => s + b.abertos.total, 0);

  return (
    <div className="flex flex-col gap-6">
      <div>
        <h1 className="text-xl font-semibold text-foreground">Agentes</h1>
        <p className="text-sm text-foreground/60">
          A equipe do Alfred. Cada agente tem boletim: rodou quando devia, olhou tudo, acertou e quanto custou.
        </p>
      </div>

      {erro ? (
        <Alert>
          Não consegui ler o registro dos agentes ({erro}). Se for a primeira vez, falta aplicar a migration
          <code className="mx-1">20261220100000_fase_di_agentes_heimdall.sql</code>.
        </Alert>
      ) : (
        <>
          <div className="flex flex-wrap gap-3 text-sm">
            <Resumo rotulo="Agentes ativos" valor={ativos.length} />
            <Resumo rotulo="No vermelho" valor={vermelhos} destaque={vermelhos > 0} />
            <Resumo rotulo="Achados abertos" valor={abertos} />
            <Link href="/admin/agentes/memoria" className="group">
              <Card className="h-full px-4 py-3 transition-shadow group-hover:shadow-md">
                <div className="text-xs text-foreground/55">Memória do Alfred</div>
                <div className="text-sm font-medium text-brand">O que você ensinou →</div>
              </Card>
            </Link>
          </div>

          <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
            {ativos.map((b) => (
              <CartaoAgente key={b.agente.chave} b={b} agora={agora} />
            ))}
          </div>

          {planejados.length > 0 && (
            <div className="flex flex-col gap-3">
              <h2 className="text-sm font-semibold text-foreground/60">Planejados</h2>
              <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
                {planejados.map((b) => (
                  <Card key={b.agente.chave} className="flex items-start gap-3 p-4 opacity-70">
                    <Avatar chave={b.agente.chave} nome={b.agente.nome} />
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <span className="font-semibold text-foreground">{b.agente.nome}</span>
                        <SeloCarreira status={b.agente.status_carreira} />
                      </div>
                      <p className="mt-1 text-xs text-foreground/55">{b.agente.missao}</p>
                    </div>
                  </Card>
                ))}
              </div>
            </div>
          )}
        </>
      )}
    </div>
  );
}

function Resumo({ rotulo, valor, destaque }: { rotulo: string; valor: number; destaque?: boolean }) {
  return (
    <Card className={cn("px-4 py-3", destaque && "border-danger/40 bg-danger-soft")}>
      <div className="text-xs text-foreground/55">{rotulo}</div>
      <div className={cn("text-2xl font-semibold", destaque ? "text-danger" : "text-foreground")}>{valor}</div>
    </Card>
  );
}

function CartaoAgente({ b, agora }: { b: Boletim; agora: number }) {
  const borda = { VERDE: "border-success/40", AMARELO: "border-warning/50", VERMELHO: "border-danger/60", CINZA: "" }[b.geral];
  return (
    <Link href={`/admin/agentes/${b.agente.chave}`} className="group">
      <Card className={cn("flex h-full flex-col gap-3 p-4 transition-shadow group-hover:shadow-md", borda)}>
        <div className="flex items-start gap-3">
          <Avatar chave={b.agente.chave} nome={b.agente.nome} />
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-2">
              <Ponto cor={b.geral} />
              <span className="font-semibold text-foreground">{b.agente.nome}</span>
              <SeloCarreira status={b.agente.status_carreira} />
            </div>
            <p className="mt-1 line-clamp-2 text-xs text-foreground/55">{b.agente.missao}</p>
          </div>
        </div>
        <div className="flex flex-col gap-1.5 border-t border-border pt-3">
          <Indicador rotulo="Pontualidade" cor={b.pontualidade.cor} texto={b.pontualidade.texto} />
          <Indicador rotulo="Cobertura" cor={b.cobertura.cor} texto={b.cobertura.texto} />
          <Indicador rotulo="Precisão (30 dias)" cor={b.precisao.cor} texto={b.precisao.texto} />
          <Indicador rotulo="Custo do mês" cor={b.custo.cor} texto={b.custo.texto} />
        </div>
        <div className="mt-auto flex items-center justify-between text-xs text-foreground/55">
          <span>Último sinal {haQuanto(b.ultimoSinal, agora)}</span>
          {b.abertos.total > 0 ? (
            <span className={cn("font-medium", b.abertos.criticos + b.abertos.altos > 0 ? "text-danger" : "text-foreground/70")}>
              {b.abertos.total} achado(s) aberto(s)
            </span>
          ) : (
            <span>Nada aberto</span>
          )}
        </div>
      </Card>
    </Link>
  );
}
