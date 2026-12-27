import Link from "next/link";
import { requirePermissao } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { Card } from "@/components/ui/Card";
import { Alert } from "@/components/ui/Alert";
import { cn } from "@/lib/cn";
import {
  CLASSE_COR,
  CLASSE_ROTULO,
  diaBrasilia,
  diaPorExtenso,
  diaValido,
  duracao,
  hora,
  somarDias,
  type Classe,
  type ResumoDia,
} from "@/lib/produtividade";

export const metadata = { title: "Produtividade — Painel SOMA" };

// Fora do componente (react-hooks/purity não aceita Date.now() no render).
function agoraMs() {
  return Date.now();
}

type Linha = {
  userId: string;
  nome: string;
  dias: number;
  ativo: number;
  ocioso: number;
  fora: number;
  produtivo: number;
  improdutivo: number;
  neutro: number;
  naoClassificado: number;
  primeiro: string | null;
  ultimo: string | null;
};

/**
 * Produtividade → Equipe (docs/produtividade.md): por pessoa, no período,
 * quanto tempo de uso ativo no expediente, dividido em produtivo, improdutivo,
 * neutro e não classificado, quanto ocioso e quanto fora do expediente.
 * Só sócios (produtividade.ver).
 */
export default async function ProdutividadePage(props: PageProps<"/admin/produtividade">) {
  await requirePermissao("produtividade.ver");
  const sp = await props.searchParams;
  const hoje = diaBrasilia(agoraMs());
  const de = diaValido(sp.de as string) ? (sp.de as string) : hoje;
  const ateBruto = diaValido(sp.ate as string) ? (sp.ate as string) : de;
  const ate = ateBruto < de ? de : ateBruto;
  const umDia = de === ate;

  const supabase = await createClient();
  const [resumo, dispositivos] = await Promise.all([
    supabase.rpc("produtividade_resumo_dias", { p_inicio: de, p_fim: ate }),
    supabase.from("produtividade_dispositivos").select("user_id, ativo"),
  ]);
  const erro = resumo.error?.message ?? dispositivos.error?.message ?? null;

  const linhas = new Map<string, Linha>();
  const linhaDe = (userId: string) => {
    let l = linhas.get(userId);
    if (!l) {
      l = { userId, nome: userId, dias: 0, ativo: 0, ocioso: 0, fora: 0, produtivo: 0, improdutivo: 0, neutro: 0, naoClassificado: 0, primeiro: null, ultimo: null };
      linhas.set(userId, l);
    }
    return l;
  };
  for (const d of dispositivos.data ?? []) if (d.ativo) linhaDe(d.user_id as string);
  for (const r of (resumo.data ?? []) as ResumoDia[]) {
    const l = linhaDe(r.user_id);
    l.dias++;
    l.ativo += Number(r.ativo_expediente_s);
    l.ocioso += Number(r.ocioso_expediente_s);
    l.fora += Number(r.ativo_fora_s);
    // Colunas da fase 2; ausentes enquanto a migration fase_ed não for aplicada.
    l.produtivo += Number(r.produtivo_s ?? 0);
    l.improdutivo += Number(r.improdutivo_s ?? 0);
    l.neutro += Number(r.neutro_s ?? 0);
    l.naoClassificado += Number(r.nao_classificado_s ?? 0);
    if (r.primeiro_uso && (!l.primeiro || r.primeiro_uso < l.primeiro)) l.primeiro = r.primeiro_uso;
    if (r.ultimo_uso && (!l.ultimo || r.ultimo_uso > l.ultimo)) l.ultimo = r.ultimo_uso;
  }
  if (linhas.size) {
    const { data: perfis } = await supabase.from("profiles").select("id, full_name, email").in("id", [...linhas.keys()]);
    for (const p of perfis ?? []) {
      const l = linhas.get(p.id as string);
      if (l) l.nome = (p.full_name || p.email || p.id) as string;
    }
  }
  const lista = [...linhas.values()].sort((a, b) => a.nome.localeCompare(b.nome));

  const atalhos = [
    { rotulo: "Hoje", de: hoje, ate: hoje },
    { rotulo: "Ontem", de: somarDias(hoje, -1), ate: somarDias(hoje, -1) },
    { rotulo: "7 dias", de: somarDias(hoje, -6), ate: hoje },
    { rotulo: "30 dias", de: somarDias(hoje, -29), ate: hoje },
  ];

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold text-foreground">Produtividade</h1>
          <p className="text-sm text-foreground/60">
            Uso dos computadores da equipe. {umDia ? `Dia: ${diaPorExtenso(de)}.` : `Período: ${diaPorExtenso(de)} a ${diaPorExtenso(ate)}.`}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-3 text-xs text-foreground/60">
          {(["produtivo", "neutro", "nao_classificado", "improdutivo"] as Classe[]).map((c) => (
            <span key={c} className="flex items-center gap-1.5">
              <span className={cn("h-2.5 w-2.5 rounded-sm", CLASSE_COR[c].barra)} /> {CLASSE_ROTULO[c]}
            </span>
          ))}
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        {atalhos.map((a) => (
          <Link
            key={a.rotulo}
            href={`/admin/produtividade?de=${a.de}&ate=${a.ate}`}
            className={cn(
              "rounded-lg border px-3 py-1.5 text-sm font-medium",
              a.de === de && a.ate === ate ? "border-brand bg-brand/10 text-brand" : "border-border text-foreground/70 hover:bg-surface-muted",
            )}
          >
            {a.rotulo}
          </Link>
        ))}
        <form className="ml-2 flex items-center gap-2 text-sm text-foreground/70">
          <input type="date" name="de" defaultValue={de} max={hoje} className="h-9 rounded-lg border border-border bg-surface px-2" />
          <span>a</span>
          <input type="date" name="ate" defaultValue={ate} max={hoje} className="h-9 rounded-lg border border-border bg-surface px-2" />
          <button type="submit" className="h-9 cursor-pointer rounded-lg border border-border px-3 font-medium hover:bg-surface-muted">
            Ver
          </button>
        </form>
      </div>

      {erro ? (
        <Alert>
          Não consegui ler os dados ({erro}). Se for a primeira vez, falta aplicar a migration
          <code className="mx-1">20261227100000_fase_ec_produtividade.sql</code>.
        </Alert>
      ) : lista.length === 0 ? (
        <Card className="p-6 text-sm text-foreground/60">
          Nenhuma máquina cadastrada ainda. Comece em{" "}
          <Link href="/admin/produtividade/dispositivos" className="font-medium text-brand hover:underline">
            Dispositivos
          </Link>
          .
        </Card>
      ) : (
        <Card className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-border text-left text-xs text-foreground/55">
                <th className="px-4 py-3 font-medium">Pessoa</th>
                <th className="px-4 py-3 text-right font-medium">Ativo no expediente</th>
                <th className="px-4 py-3 font-medium">Como usou</th>
                <th className="px-4 py-3 text-right font-medium">Produtivo</th>
                <th className="px-4 py-3 text-right font-medium">Improdutivo</th>
                <th className="px-4 py-3 text-right font-medium">Ocioso no expediente</th>
                <th className="px-4 py-3 text-right font-medium">Ativo fora do expediente</th>
                {umDia ? (
                  <>
                    <th className="px-4 py-3 text-right font-medium">Primeiro uso</th>
                    <th className="px-4 py-3 text-right font-medium">Último uso</th>
                  </>
                ) : (
                  <th className="px-4 py-3 text-right font-medium">Dias com registro</th>
                )}
              </tr>
            </thead>
            <tbody>
              {lista.map((l) => {
                const partes: { classe: Classe; seg: number }[] = [
                  { classe: "produtivo", seg: l.produtivo },
                  { classe: "neutro", seg: l.neutro },
                  { classe: "nao_classificado", seg: l.naoClassificado },
                  { classe: "improdutivo", seg: l.improdutivo },
                ];
                const pct = (seg: number) => (l.ativo ? `${Math.round((seg / l.ativo) * 100)}%` : "—");
                return (
                  <tr key={l.userId} className="border-b border-border/60 last:border-0 hover:bg-surface-muted/50">
                    <td className="px-4 py-3">
                      <Link href={`/admin/produtividade/${l.userId}?dia=${ate}`} className="font-medium text-foreground hover:text-brand">
                        {l.nome}
                      </Link>
                    </td>
                    {l.dias === 0 ? (
                      <td colSpan={umDia ? 8 : 7} className="px-4 py-3 text-right text-foreground/45">
                        Sem registro no período
                      </td>
                    ) : (
                      <>
                        <td className="px-4 py-3 text-right tabular-nums">{duracao(l.ativo)}</td>
                        <td className="px-4 py-3">
                          <div className="flex h-2.5 w-40 overflow-hidden rounded-full bg-surface-muted">
                            {partes.map((p) =>
                              p.seg > 0 && l.ativo > 0 ? (
                                <div
                                  key={p.classe}
                                  title={`${CLASSE_ROTULO[p.classe]}: ${duracao(p.seg)} (${pct(p.seg)})`}
                                  className={CLASSE_COR[p.classe].barra}
                                  style={{ width: `${(p.seg / l.ativo) * 100}%` }}
                                />
                              ) : null,
                            )}
                          </div>
                        </td>
                        <td className="px-4 py-3 text-right tabular-nums text-success">
                          {duracao(l.produtivo)} <span className="text-xs text-foreground/45">{pct(l.produtivo)}</span>
                        </td>
                        <td className={cn("px-4 py-3 text-right tabular-nums", l.improdutivo >= 600 ? "font-medium text-danger" : "text-foreground/65")}>
                          {duracao(l.improdutivo)} <span className="text-xs text-foreground/45">{pct(l.improdutivo)}</span>
                        </td>
                        <td className="px-4 py-3 text-right tabular-nums text-foreground/65">{duracao(l.ocioso)}</td>
                        <td className={cn("px-4 py-3 text-right tabular-nums", l.fora >= 600 ? "font-medium text-warning" : "text-foreground/65")}>
                          {duracao(l.fora)}
                        </td>
                        {umDia ? (
                          <>
                            <td className="px-4 py-3 text-right tabular-nums">{hora(l.primeiro)}</td>
                            <td className="px-4 py-3 text-right tabular-nums">{hora(l.ultimo)}</td>
                          </>
                        ) : (
                          <td className="px-4 py-3 text-right tabular-nums">{l.dias}</td>
                        )}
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
        Produtivo, improdutivo e neutro vêm das regras em Categorias; o que não tem regra aparece como não classificado. Ativo = houve
        teclado ou mouse. Ocioso = mais de 3 minutos sem entrada (ligação, leitura e reunião também caem aqui). O agente não
        registra o que é digitado.
      </p>
    </div>
  );
}
