import Link from "next/link";
import { requireSuperAdmin } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { Card } from "@/components/ui/Card";
import { Alert } from "@/components/ui/Alert";
import { MemoriaLista, NovaMemoria, type MemoriaTela } from "./MemoriaLista";

export const metadata = { title: "Memória do Alfred — Painel SOMA" };

const DATA = new Intl.DateTimeFormat("pt-BR", { timeZone: "America/Sao_Paulo", day: "2-digit", month: "2-digit", year: "numeric" });

/** O que o Wellington ensinou ao Alfred (docs/alfred-memoria.md). */
export default async function MemoriaAlfredPage() {
  await requireSuperAdmin();
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("agente_memoria")
    .select("id, conteudo, tipo, escopo, status, origem, criada_em")
    .order("criada_em", { ascending: false });

  const todas: MemoriaTela[] = (data ?? []).map((m) => ({
    id: m.id as string,
    conteudo: m.conteudo as string,
    tipo: m.tipo as MemoriaTela["tipo"],
    escopo: m.escopo as MemoriaTela["escopo"],
    status: m.status as MemoriaTela["status"],
    origem: m.origem as string,
    criadaTxt: DATA.format(new Date(m.criada_em as string)),
  }));
  const propostas = todas.filter((m) => m.status === "PROPOSTA");
  const ativas = todas.filter((m) => m.status === "ATIVA");
  const arquivadas = todas.filter((m) => m.status === "ARQUIVADA");

  return (
    <div className="flex flex-col gap-6">
      <div>
        <Link href="/admin/agentes" className="text-xs text-foreground/50 hover:text-foreground/80">
          ← Agentes
        </Link>
        <h1 className="mt-1 text-xl font-semibold text-foreground">Memória do Alfred</h1>
        <p className="text-sm text-foreground/60">
          O que você ensinou ao Alfred. As ativas entram em toda conversa dele no WhatsApp. Você ensina por aqui ou dizendo
          &quot;Alfred, anota: …&quot;.
        </p>
      </div>

      {error ? (
        <Alert>
          Não consegui ler a memória ({error.message}). Se for a primeira vez, falta aplicar a migration
          <code className="mx-1">20261220210000_fase_dm_agente_memoria.sql</code>.
        </Alert>
      ) : (
        <>
          {propostas.length > 0 && (
            <Card className="border-warning/50">
              <h2 className="border-b border-border px-5 py-3 text-sm font-semibold text-foreground">
                Esperando sua aprovação ({propostas.length})
              </h2>
              <MemoriaLista memorias={propostas} vazio="" />
            </Card>
          )}

          <Card>
            <h2 className="border-b border-border px-5 py-3 text-sm font-semibold text-foreground">Ativas ({ativas.length})</h2>
            <NovaMemoria />
            <MemoriaLista memorias={ativas} vazio="Nenhuma memória ativa ainda." />
          </Card>

          {arquivadas.length > 0 && (
            <details>
              <summary className="cursor-pointer text-sm font-semibold text-foreground/60">Arquivadas ({arquivadas.length})</summary>
              <Card className="mt-3">
                <MemoriaLista memorias={arquivadas} vazio="" />
              </Card>
            </details>
          )}
        </>
      )}
    </div>
  );
}
