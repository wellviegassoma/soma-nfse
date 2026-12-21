import Link from "next/link";
import { Card } from "@/components/ui/Card";
import { requirePermissao } from "@/lib/auth";
import { anoCampanhaPadrao } from "@/lib/conselho-classe";
import { previaVigilancia } from "@/lib/vigilancia";
import { CFG, type TipoCiclo } from "@/lib/vigilancia-regras";
import { dataBr } from "@/lib/conselho-classe-regras";
import { BotoesGerarVig } from "./BotoesGerarVig";

export async function PaginaGerar({ tipo, searchParams }: { tipo: TipoCiclo; searchParams: Record<string, string | string[] | undefined> }) {
  await requirePermissao("legalizacao.editar");
  const cfg = CFG[tipo];
  const sp = searchParams;
  const ano = Number(Array.isArray(sp.ano) ? sp.ano[0] : sp.ano) || anoCampanhaPadrao();
  const previa = await previaVigilancia(ano, tipo);
  const grupos = (["VERIFICAR", "CONFIRMAR", "DISPENSAR", "EM_DIA"] as const)
    .map((g) => ({ g, ls: previa.linhas.filter((l) => l.sugestao === g) }))
    .filter((x) => x.g !== "EM_DIA" || tipo !== "VIGILANCIA");
  const rot = {
    CONFIRMAR: tipo === "ALVARA" ? "Sugestão: renovar / atualizar" : tipo === "CNES" ? "Renovar (vencido ou vencendo)" : "Sugestão: precisa",
    VERIFICAR: "Verificar na análise",
    DISPENSAR: "Sugestão: dispensar",
    EM_DIA: "Já em dia (sem trabalho)",
  };

  return (
    <div className="flex flex-col gap-5">
      <div>
        <Link href={`${cfg.rota}?ano=${ano}`} className="text-sm text-foreground/60 hover:underline">
          ← {cfg.nome} {ano}
        </Link>
        <h1 className="mt-1 text-xl font-semibold text-foreground">Gerar obrigações de {ano}</h1>
        <p className="text-sm text-foreground/60">
          Uma linha para cada cliente ativo, PJ e PF.{" "}
          {tipo === "CNES"
            ? "Pela última consulta ao DataSUS: em dia nasce em dia; vencido, vencendo ou desativado vai para Renovar; sem CNES vai para a Análise."
            : tipo === "ALVARA"
            ? "Quem já tem alvará válido nasce em dia (sem trabalho); os demais começam na Análise."
            : "Todas começam na Análise. Os CNAEs vêm da leitura da Receita feita no Conselho de Classe."}{" "}
          Gerar de novo só acrescenta quem falta.
        </p>
      </div>
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-5">
        <Resumo rotulo="A criar" valor={previa.linhas.length} />
        {grupos.map(({ g, ls }) => (
          <Resumo key={g} rotulo={rot[g]} valor={ls.length} />
        ))}
      </div>
      <Card className="p-4 text-sm">
        <div className="mb-2 font-medium">Por município</div>
        <div className="flex flex-wrap gap-2">
          {Object.entries(previa.porMunicipio)
            .sort((a, b) => b[1] - a[1])
            .map(([k, n]) => (
              <span key={k} className="rounded-full border border-border px-3 py-1 text-xs">
                {k} {n}
              </span>
            ))}
        </div>
        {previa.municipiosSemRegra.length > 0 && (
          <p className="mt-3 rounded-md bg-warning-soft px-3 py-2 text-xs text-warning">
            Calendário a definir: {previa.municipiosSemRegra.join(", ")}. Dá para gerar assim e{" "}
            <Link href={`${cfg.rota}/calendarios`} className="underline">
              preencher depois
            </Link>
            .
          </p>
        )}
        {previa.jaGeradas > 0 && <p className="mt-3 text-xs text-foreground/60">{previa.jaGeradas} obrigação(ões) de {ano} já existem e não serão tocadas.</p>}
      </Card>
      {previa.linhas.length > 0 && (
        <>
          <BotoesGerarVig ano={ano} total={previa.linhas.length} tipo={tipo} />
          {grupos.map(({ g, ls }) =>
            ls.length ? (
              <Card key={g} className="overflow-hidden">
                <div className="border-b border-border px-4 py-2 text-sm font-semibold">
                  {rot[g]} · {ls.length}
                </div>
                <div className="max-h-96 overflow-y-auto">
                  <table className="w-full text-xs">
                    <tbody className="divide-y divide-border">
                      {ls.map((l, i) => (
                        <tr key={`${l.codigo}-${i}`}>
                          <td className="px-4 py-1.5">
                            {l.codigo && <span className="mr-1 text-foreground/40">#{l.codigo}</span>}
                            {l.empresa}
                            {l.pf && <span className="ml-1 rounded bg-surface-muted px-1 text-[10px] font-semibold">PF</span>}
                          </td>
                          <td className="px-3 py-1.5">{l.municipio}</td>
                          <td className="px-3 py-1.5">{l.vence ? `vence ${dataBr(l.vence)}` : "—"}</td>
                          <td className="px-3 py-1.5 text-foreground/60">{l.motivo}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </Card>
            ) : null,
          )}
        </>
      )}
    </div>
  );
}

function Resumo({ rotulo, valor }: { rotulo: string; valor: number }) {
  return (
    <Card className="p-4">
      <div className="text-2xl font-semibold">{valor}</div>
      <div className="text-xs text-foreground/60">{rotulo}</div>
    </Card>
  );
}
