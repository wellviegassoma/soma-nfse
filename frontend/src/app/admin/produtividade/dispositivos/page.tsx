import { requirePermissao } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { listarEquipe } from "@/lib/tarefas";
import { formatarDataHora } from "@/lib/formatters";
import { Card } from "@/components/ui/Card";
import { Alert } from "@/components/ui/Alert";
import { cn } from "@/lib/cn";
import { NovoDispositivo } from "./NovoDispositivo";
import { RevogarDispositivo } from "./RevogarDispositivo";
import { NovoCodigo } from "./NovoCodigo";
import { COLUNAS_CONFIG, CONFIG_PADRAO, diasUteisSemContato, type ConfigProdutividade } from "@/lib/produtividade";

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
  codigo_expira: string | null;
};

/**
 * Produtividade → Dispositivos: cada máquina monitorada, de quem é e quando
 * falou pela última vez. É aqui que nasce o código de instalação que a pessoa
 * digita no SomaAgente.exe, e onde aparece a máquina que parou de enviar.
 */
export default async function DispositivosPage() {
  await requirePermissao("produtividade.ver");
  const supabase = await createClient();
  const [{ data, error }, equipe, { data: cfgBanco }] = await Promise.all([
    supabase
      .from("produtividade_dispositivos")
      .select("id, user_id, apelido, ativo, nome_maquina, usuario_windows, agente_versao, ultima_comunicacao, codigo_expira")
      .order("ativo", { ascending: false })
      .order("apelido"),
    listarEquipe(),
    supabase.from("produtividade_configuracao").select(COLUNAS_CONFIG).maybeSingle(),
  ]);
  const cfg = { ...CONFIG_PADRAO, ...((cfgBanco ?? {}) as Partial<ConfigProdutividade>) };
  const dispositivos = (data ?? []) as Dispositivo[];
  const nomes = new Map(equipe.map((e) => [e.id, e.nome]));
  const agora = agoraMs();
  // Máquina ativa que passou pelo menos um dia de expediente inteiro sem enviar nada.
  const parados = new Map<string, number>();
  for (const d of dispositivos) {
    if (!d.ativo || !d.ultima_comunicacao) continue;
    const n = diasUteisSemContato(Date.parse(d.ultima_comunicacao), agora, cfg.expediente_dias);
    if (n > 0) parados.set(d.id, n);
  }

  return (
    <div className="flex flex-col gap-6">
      <div>
        <h1 className="text-xl font-semibold text-foreground">Dispositivos</h1>
        <p className="text-sm text-foreground/60">
          Cada máquina é instalada com um código gerado aqui e ganha um token próprio, que só serve para enviar dados. Trocou ou
          perdeu a máquina: revogue.
        </p>
      </div>

      {error ? (
        <Alert>
          Não consegui ler os dispositivos ({error.message}). Se for a primeira vez, falta aplicar a migration
          <code className="mx-1">20261227230000_fase_ef_produtividade_instalacao.sql</code>.
        </Alert>
      ) : (
        <>
          <NovoDispositivo equipe={equipe} />

          {parados.size > 0 && (
            <Alert tone="warning">
              {parados.size === 1 ? "Uma máquina passou" : `${parados.size} máquinas passaram`} pelo menos um dia de expediente inteiro sem
              enviar nada. Pode ser férias, folga ou máquina desligada; se a pessoa trabalhou, o agente foi encerrado ou removido.
            </Alert>
          )}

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
                      ? d.codigo_expira && Date.parse(d.codigo_expira) > agora
                        ? { texto: "Aguardando instalação", classe: "text-warning" }
                        : { texto: "Nunca comunicou", classe: "text-warning" }
                      : minutos <= 15
                        ? { texto: "Ligado agora", classe: "text-success" }
                        : parados.has(d.id)
                          ? { texto: `Parado há ${parados.get(d.id)} ${parados.get(d.id) === 1 ? "dia útil" : "dias úteis"}`, classe: "text-danger" }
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
                      <td className="px-4 py-3 text-right">
                        {d.ativo && (
                          <span className="inline-flex items-center gap-4">
                            <NovoCodigo id={d.id} apelido={d.apelido} />
                            <RevogarDispositivo id={d.id} apelido={d.apelido} />
                          </span>
                        )}
                      </td>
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
