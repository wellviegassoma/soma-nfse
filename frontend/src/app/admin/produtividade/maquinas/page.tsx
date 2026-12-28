import Link from "next/link";
import { requirePermissao } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { listarEquipe } from "@/lib/tarefas";
import { Card } from "@/components/ui/Card";
import { Alert } from "@/components/ui/Alert";
import { cn } from "@/lib/cn";
import { diaBrasilia, somarDias } from "@/lib/produtividade";
import {
  COLUNAS_INVENTARIO_LISTA,
  avaliarMaquina,
  corDaNota,
  discoDoSistema,
  ramGb,
  type InventarioMaquina,
  type SaudeResumo,
} from "@/lib/produtividade-maquinas";
import { AnaliseDrucker, lerParecer } from "../Drucker";

export const metadata = { title: "Máquinas — Produtividade — Painel SOMA" };

function agoraMs() {
  return Date.now();
}

const DIAS_SAUDE = 14;

/**
 * Produtividade → Máquinas: o parque inteiro, com nota de saúde e as
 * candidatas a upgrade primeiro. A nota vem do inventário e do uso de
 * memória, processador e disco nos últimos 14 dias (lib/produtividade-maquinas.ts).
 */
export default async function MaquinasPage() {
  await requirePermissao("produtividade.ver");
  const supabase = await createClient();
  const hoje = diaBrasilia(agoraMs());
  const [dispositivosR, inventarioR, saudeR, equipe] = await Promise.all([
    supabase.from("produtividade_dispositivos").select("id, user_id, apelido, nome_maquina").eq("ativo", true),
    supabase.from("produtividade_inventario").select(COLUNAS_INVENTARIO_LISTA),
    supabase.rpc("produtividade_saude_resumo", { p_inicio: somarDias(hoje, -(DIAS_SAUDE - 1)), p_fim: hoje }),
    listarEquipe(),
  ]);
  const erro = dispositivosR.error?.message ?? inventarioR.error?.message ?? saudeR.error?.message ?? null;
  if (erro) {
    return (
      <Alert>
        Não consegui ler as máquinas ({erro}). Se for a primeira vez, falta aplicar a migration
        <code className="mx-1">20261227190000_fase_ee_produtividade_maquinas.sql</code>.
      </Alert>
    );
  }
  const nomes = new Map(equipe.map((e) => [e.id, e.nome]));
  const inventarios = new Map(((inventarioR.data ?? []) as unknown as InventarioMaquina[]).map((i) => [i.dispositivo_id, i]));
  const saudes = new Map(((saudeR.data ?? []) as SaudeResumo[]).map((s) => [s.dispositivo_id, s]));

  const linhas = (dispositivosR.data ?? [])
    .map((d) => {
      const inv = inventarios.get(d.id as string) ?? null;
      const saude = saudes.get(d.id as string) ?? null;
      return { d, inv, saude, av: inv ? avaliarMaquina(inv, saude) : null };
    })
    .sort((a, b) => (a.av?.nota ?? 101) - (b.av?.nota ?? 101));
  const candidatas = linhas.filter((l) => l.av?.candidata).length;
  const semInventario = linhas.filter((l) => !l.inv).length;

  return (
    <div className="flex flex-col gap-6">
      <div>
        <h1 className="text-xl font-semibold text-foreground">Máquinas</h1>
        <p className="text-sm text-foreground/60">
          {linhas.length} {linhas.length === 1 ? "máquina" : "máquinas"} · {candidatas} {candidatas === 1 ? "candidata" : "candidatas"} a upgrade
          {semInventario > 0 && ` · ${semInventario} ainda sem inventário`}
        </p>
      </div>

      <AnaliseDrucker parecer={await lerParecer(supabase)} secoes={["maquinas"]} />

      {linhas.length === 0 ? (
        <Card className="p-6 text-sm text-foreground/60">Nenhuma máquina cadastrada.</Card>
      ) : (
        <Card className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-border text-left text-xs text-foreground/55">
                <th className="px-4 py-3 font-medium">Nota</th>
                <th className="px-4 py-3 font-medium">Máquina</th>
                <th className="px-4 py-3 font-medium">Pessoa</th>
                <th className="px-4 py-3 font-medium">Processador</th>
                <th className="px-4 py-3 text-right font-medium">Memória</th>
                <th className="px-4 py-3 font-medium">Disco do sistema</th>
                <th className="px-4 py-3 text-right font-medium">Uso médio (14 dias)</th>
                <th className="px-4 py-3 font-medium">O que pesa</th>
              </tr>
            </thead>
            <tbody>
              {linhas.map(({ d, inv, saude, av }) => {
                const disco = inv ? discoDoSistema(inv) : null;
                return (
                  <tr key={d.id as string} className="border-b border-border/60 align-top last:border-0 hover:bg-surface-muted/50">
                    <td className={cn("px-4 py-3 text-lg font-semibold tabular-nums", av ? corDaNota(av.nota) : "text-foreground/30")}>
                      {av ? av.nota : "—"}
                    </td>
                    <td className="px-4 py-3">
                      <Link href={`/admin/produtividade/maquinas/${d.id}`} className="font-medium text-foreground hover:text-brand">
                        {d.apelido as string}
                      </Link>
                      <div className="text-xs text-foreground/50">{inv ? [inv.fabricante, inv.modelo].filter(Boolean).join(" ") : (d.nome_maquina as string | null) ?? ""}</div>
                    </td>
                    <td className="px-4 py-3">{nomes.get(d.user_id as string) ?? ""}</td>
                    {!inv ? (
                      <td colSpan={5} className="px-4 py-3 text-foreground/45">
                        Aguardando o primeiro inventário (precisa do agente 0.3.0 ou mais novo).
                      </td>
                    ) : (
                      <>
                        <td className="max-w-[220px] px-4 py-3 text-foreground/75" title={inv.cpu ?? undefined}>
                          <div className="truncate">{inv.cpu ?? "—"}</div>
                        </td>
                        <td className="px-4 py-3 text-right tabular-nums">{ramGb(inv) != null ? `${ramGb(inv)} GB` : "—"}</td>
                        <td className="px-4 py-3">
                          {disco ? (
                            <>
                              <span className={cn("font-medium", disco.tipo === "HDD" && "text-danger")}>{disco.tipo === "?" ? "Tipo não informado" : disco.tipo}</span>{" "}
                              <span className="tabular-nums text-foreground/65">{disco.gb} GB</span>
                              {saude?.disco_livre_pct != null && <span className="text-xs text-foreground/50"> · {saude.disco_livre_pct}% livre</span>}
                            </>
                          ) : (
                            "—"
                          )}
                        </td>
                        <td className="px-4 py-3 text-right tabular-nums text-foreground/75">
                          {saude && Number(saude.horas) > 0 ? (
                            <>
                              memória {Math.round(Number(saude.mem_media))}% · CPU {Math.round(Number(saude.cpu_media))}%
                              <div className="text-xs text-foreground/45">{saude.horas} h medidas</div>
                            </>
                          ) : (
                            <span className="text-foreground/40">sem medição</span>
                          )}
                        </td>
                        <td className="px-4 py-3">
                          {av && av.achados.length > 0 ? (
                            <ul className="flex flex-col gap-0.5 text-xs text-foreground/75">
                              {av.achados.slice(0, 3).map((a) => (
                                <li key={a.texto}>{a.texto}</li>
                              ))}
                              {av.upgrades.map((u) => (
                                <li key={u} className="font-semibold text-brand">
                                  → {u}
                                </li>
                              ))}
                            </ul>
                          ) : (
                            <span className="text-xs text-success">Nada a apontar</span>
                          )}
                        </td>
                      </>
                    )}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </Card>
      )}

      <p className="text-xs text-foreground/45">
        Nota de 0 a 100: cada problema tira pontos. O uso é medido só com a máquina ligada e alguém logado, e só entra na nota depois de 8
        horas medidas. A saúde do disco é a que o Windows informa; o desgaste detalhado do SSD exigiria rodar como administrador.
      </p>
    </div>
  );
}
