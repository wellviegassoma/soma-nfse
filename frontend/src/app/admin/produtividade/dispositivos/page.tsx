import Link from "next/link";
import { requirePermissao } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { listarEquipe } from "@/lib/tarefas";
import { formatarDataHora } from "@/lib/formatters";
import { Card } from "@/components/ui/Card";
import { Alert } from "@/components/ui/Alert";
import { cn } from "@/lib/cn";
import { NovoDispositivo } from "./NovoDispositivo";
import { RevogarDispositivo } from "./RevogarDispositivo";

export const metadata = { title: "Dispositivos — Produtividade — Painel SOMA" };

function agoraMs() {
  return Date.now();
}

type Dispositivo = {
  id: string;
  user_id: string;
  apelido: string;
  ativo: boolean;
  nome_maquina: string | null;
  usuario_windows: string | null;
  agente_versao: string | null;
  ultima_comunicacao: string | null;
};

/**
 * Produtividade → Dispositivos: cada máquina monitorada, de quem é e quando
 * falou pela última vez. É aqui que nasce o token que vai no config.json do
 * agente (agente-produtividade/).
 */
export default async function DispositivosPage() {
  await requirePermissao("produtividade.ver");
  const supabase = await createClient();
  const [{ data, error }, equipe] = await Promise.all([
    supabase
      .from("produtividade_dispositivos")
      .select("id, user_id, apelido, ativo, nome_maquina, usuario_windows, agente_versao, ultima_comunicacao")
      .order("ativo", { ascending: false })
      .order("apelido"),
    listarEquipe(),
  ]);
  const dispositivos = (data ?? []) as Dispositivo[];
  const nomes = new Map(equipe.map((e) => [e.id, e.nome]));
  const agora = agoraMs();

  return (
    <div className="flex flex-col gap-6">
      <div>
        <Link href="/admin/produtividade" className="text-sm text-foreground/55 hover:text-brand">
          ← Equipe
        </Link>
        <h1 className="text-xl font-semibold text-foreground">Dispositivos</h1>
        <p className="text-sm text-foreground/60">
          Cada máquina monitorada tem um token próprio, que só serve para enviar dados. Trocou ou perdeu a máquina: revogue.
        </p>
      </div>

      {error ? (
        <Alert>
          Não consegui ler os dispositivos ({error.message}). Se for a primeira vez, falta aplicar a migration
          <code className="mx-1">20261227100000_fase_ec_produtividade.sql</code>.
        </Alert>
      ) : (
        <>
          <NovoDispositivo equipe={equipe} />

          <Card className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-border text-left text-xs text-foreground/55">
                  <th className="px-4 py-3 font-medium">Máquina</th>
                  <th className="px-4 py-3 font-medium">Pessoa</th>
                  <th className="px-4 py-3 font-medium">Nome no Windows</th>
                  <th className="px-4 py-3 font-medium">Agente</th>
                  <th className="px-4 py-3 font-medium">Última comunicação</th>
                  <th className="px-4 py-3 font-medium">Situação</th>
                  <th className="px-4 py-3" />
                </tr>
              </thead>
              <tbody>
                {dispositivos.length === 0 && (
                  <tr>
                    <td colSpan={7} className="px-4 py-6 text-center text-foreground/50">
                      Nenhum dispositivo ainda.
                    </td>
                  </tr>
                )}
                {dispositivos.map((d) => {
                  const minutos = d.ultima_comunicacao ? (agora - Date.parse(d.ultima_comunicacao)) / 60_000 : null;
                  const situacao = !d.ativo
                    ? { texto: "Revogado", classe: "text-foreground/40" }
                    : minutos == null
                      ? { texto: "Nunca comunicou", classe: "text-warning" }
                      : minutos <= 15
                        ? { texto: "Ligado agora", classe: "text-success" }
                        : { texto: "Desligado ou sem internet", classe: "text-foreground/55" };
                  return (
                    <tr key={d.id} className={cn("border-b border-border/60 last:border-0", !d.ativo && "opacity-60")}>
                      <td className="px-4 py-3 font-medium text-foreground">{d.apelido}</td>
                      <td className="px-4 py-3">{nomes.get(d.user_id) ?? d.user_id}</td>
                      <td className="px-4 py-3 text-foreground/65">
                        {d.nome_maquina ? `${d.nome_maquina}${d.usuario_windows ? ` \\ ${d.usuario_windows}` : ""}` : "—"}
                      </td>
                      <td className="px-4 py-3 tabular-nums text-foreground/65">{d.agente_versao ?? "—"}</td>
                      <td className="px-4 py-3 tabular-nums text-foreground/65">
                        {d.ultima_comunicacao ? formatarDataHora(d.ultima_comunicacao) : "—"}
                      </td>
                      <td className={cn("px-4 py-3 font-medium", situacao.classe)}>{situacao.texto}</td>
                      <td className="px-4 py-3 text-right">{d.ativo && <RevogarDispositivo id={d.id} apelido={d.apelido} />}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </Card>
        </>
      )}
    </div>
  );
}
