import Link from "next/link";
import { Card } from "@/components/ui/Card";
import { Input } from "@/components/ui/Input";
import { Button } from "@/components/ui/Button";
import { cn } from "@/lib/cn";
import { temPermissao } from "@/lib/auth";
import { anoCampanhaPadrao } from "@/lib/conselho-classe";
import { carregarDetalheVig, carregarPainelVig, lerParametrosVig, type FiltroVig } from "@/lib/vigilancia";
import { CFG, descreverRegra, passosDe, rotulosPassos, type TipoCiclo } from "@/lib/vigilancia-regras";
import { ConsultarTodosCnesButton } from "../cnes/ConsultarCnesButton";
import { urlVig } from "./url";
import { TabelaVig } from "./TabelaVig";
import { PainelVig } from "./PainelVig";
import { SincronizarSeiButton } from "./SincronizarSeiButton";

/**
 * Tela das abas por município (Vigilância Sanitária e Alvará de
 * Funcionamento): mesmo chassi, textos e rotas vêm do CFG do tipo.
 */
export async function PaginaMunicipal({
  tipo,
  searchParams,
}: {
  tipo: TipoCiclo;
  searchParams: Record<string, string | string[] | undefined>;
}) {
  const cfg = CFG[tipo];
  const PASSO_VIG_LABEL = rotulosPassos(tipo);
  const anoPadrao = anoCampanhaPadrao();
  const p = lerParametrosVig(searchParams, anoPadrao);
  const [painel, podeEditar, detalhe] = await Promise.all([
    carregarPainelVig(p, tipo),
    temPermissao("legalizacao.editar"),
    p.item ? carregarDetalheVig(p.item, tipo) : Promise.resolve(null),
  ]);
  const u = (m: Parameters<typeof urlVig>[1]) => urlVig(p, m, anoPadrao, cfg.rota);
  const anos = [...new Set([...painel.anosExistentes, anoPadrao, p.ano])].sort();
  const naoGerado = painel.totais.total === 0;

  const idx = p.item ? painel.linhas.findIndex((l) => l.id === p.item) : -1;
  const proximo = idx >= 0 ? painel.linhas[idx + 1] ?? null : painel.linhas[0] ?? null;

  const blocos: { k: FiltroVig; label: string; total: number; alerta?: string; perigo?: boolean }[] = [
    ...passosDe(tipo).map((k, i) => ({
      k,
      label: `${i + 1} ${PASSO_VIG_LABEL[k]}`,
      total: painel.funil[k].total,
      alerta: painel.funil[k].vencidos ? `${painel.funil[k].vencidos} vencida(s)` : undefined,
    })),
    { k: "PENDENCIA" as const, label: "Pendência", total: painel.pendencias, perigo: painel.pendencias > 0 },
  ];

  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold text-foreground">{cfg.nome}</h1>
          <p className="text-sm text-foreground/60">
            {tipo === "CNES"
              ? "Todos os clientes (PJ e PF). Consulta diária ao DataSUS: vence 6 meses depois da última atualização; 30 dias antes a linha volta para a fila, e quando o DataSUS mostra a atualização ela volta sozinha para Em dia."
              : tipo === "ALVARA"
              ? "Todos os clientes (PJ e PF), ano a ano. Onde o alvará não vence, quem já tem fica em dia; alteração contratual (endereço, atividade, denominação) reabre."
              : "Todos os clientes (PJ e PF), ano a ano. O vencimento depende do município. Passos: análise, documentos, taxa, protocolo, exigência e licença."}
          </p>
          <div className="mt-2 flex flex-wrap gap-1">
            {anos.map((a) => (
              <Link
                key={a}
                href={urlVig({ ...p, ano: a, item: null }, {}, anoPadrao, cfg.rota)}
                className={cn("rounded-md px-2.5 py-1 text-sm", a === p.ano ? "bg-foreground font-semibold text-background" : "text-foreground/60 hover:bg-surface-muted")}
              >
                {a}
              </Link>
            ))}
          </div>
        </div>
        <div className="flex flex-wrap gap-2">
          {tipo === "CNES" ? (
            <ConsultarTodosCnesButton />
          ) : (
            <>
              {!naoGerado && <SincronizarSeiButton ano={p.ano} tipo={tipo} />}
              <Link href={`${cfg.rota}/calendarios`}>
                <Button variant="secondary">Calendários</Button>
              </Link>
            </>
          )}
          {podeEditar && (
            <Link href={`${cfg.rota}/gerar?ano=${p.ano}`}>
              <Button variant={naoGerado ? "primary" : "secondary"}>{naoGerado ? `Gerar obrigações de ${p.ano}` : "Gerar / acrescentar clientes"}</Button>
            </Link>
          )}
        </div>
      </div>

      {naoGerado ? (
        <Card className="p-8 text-center text-sm text-foreground/60">
          As obrigações de {p.ano} ainda não foram geradas.{" "}
          {podeEditar && (
            <Link href={`${cfg.rota}/gerar?ano=${p.ano}`} className="font-medium text-brand underline">
              Ver a prévia e gerar
            </Link>
          )}
        </Card>
      ) : (
        <>
          {painel.cobertura &&
            (painel.cobertura.fora === 0 ? (
              <div className="rounded-lg bg-success-soft px-4 py-2 text-sm text-success">
                Todos os {painel.cobertura.ativos} clientes ativos (PJ e PF) estão na campanha de {p.ano}.
              </div>
            ) : (
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-warning-soft px-4 py-2 text-sm text-warning">
                <span className="font-semibold">
                  {painel.cobertura.fora} cliente(s) ativo(s) fora da campanha de {p.ano} (cliente novo?).
                </span>
                {podeEditar && (
                  <Link href={`${cfg.rota}/gerar?ano=${p.ano}`}>
                    <Button className="h-9">Ver e acrescentar</Button>
                  </Link>
                )}
              </div>
            ))}

          <Card className="flex flex-col gap-4 p-5">
            <div className="grid gap-4 sm:grid-cols-2">
              <Barra rotulo="Análise feita" valor={painel.totais.analisados} total={painel.totais.total} cor="bg-brand" />
              <Barra
                rotulo={tipo === "ALVARA" ? "Alvarás em dia ou emitidos" : tipo === "CNES" ? "CNES em dia" : "Licenças emitidas (concluídas)"}
                valor={painel.totais.concluidos}
                total={painel.totais.obrigatorios}
                cor="bg-success"
              />
            </div>
            {painel.timeline.length > 0 && (
              <div className="flex flex-col gap-2 border-t border-border pt-4">
                {painel.timeline.map((t) => (
                  <div key={t.regra.id} className="flex flex-wrap items-center gap-2 text-xs">
                    <span className="w-36 shrink-0 font-semibold text-foreground">{t.regra.municipality_name ?? "Todos os clientes"}</span>
                    <span className="rounded-md bg-surface-muted px-2 py-1 text-foreground/70">
                      {tipo === "CNES" ? `${t.regra.meses ?? 6} meses após a atualização · fila ${t.regra.antecedencia_dias} dias antes` : descreverRegra(t.regra)}
                    </span>
                    {t.emDia > 0 && <span className="rounded-md bg-success-soft px-2 py-1 font-medium text-success">{t.emDia} em dia</span>}
                    {t.vencidas > 0 && <span className="rounded-md bg-danger-soft px-2 py-1 font-medium text-danger">{t.vencidas} vencida(s)</span>}
                    {t.em30 > 0 && <span className="rounded-md bg-warning-soft px-2 py-1 font-medium text-warning">{t.em30} em 30 dias</span>}
                    {t.em60 > 0 && <span className="rounded-md bg-surface-muted px-2 py-1 text-foreground/70">{t.em60} em 31–60 dias</span>}
                    {t.em90 > 0 && <span className="rounded-md bg-surface-muted px-2 py-1 text-foreground/70">{t.em90} em 61–90 dias</span>}
                    {t.semVencimento > 0 && (
                      <span className="rounded-md bg-surface-muted px-2 py-1 text-foreground/70">
                        {t.semVencimento}{" "}
                        {tipo === "ALVARA" ? "a analisar (sem alvará ou sem data)" : tipo === "CNES" ? "sem CNES no DataSUS" : "sem vencimento conhecido"}
                      </span>
                    )}
                    {t.regra.tem_taxa && <span className="rounded-md bg-surface-muted px-2 py-1 text-foreground/70">tem taxa</span>}
                    {tipo !== "CNES" && (
                      <span className="ml-auto text-foreground/50">
                        {t.concluidas} de {t.total} concluída(s)
                      </span>
                    )}
                  </div>
                ))}
              </div>
            )}
          </Card>

          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4 lg:grid-cols-7">
            {blocos.map((b) => (
              <Link key={b.k} href={u({ p: b.k, item: null })}>
                <Card className={cn("h-full p-3 transition-shadow hover:shadow-md", b.perigo && "bg-danger-soft", p.p === b.k && "ring-2 ring-brand/50")}>
                  <div className={cn("text-xs", b.perigo ? "text-danger" : "text-foreground/60")}>{b.label}</div>
                  <div className={cn("text-2xl font-semibold", b.perigo ? "text-danger" : "text-foreground")}>{b.total}</div>
                  <div className="h-4 text-[11px] font-medium text-danger">{b.alerta}</div>
                </Card>
              </Link>
            ))}
          </div>
          <div className="-mt-2 flex flex-wrap items-center gap-3 text-xs text-foreground/60">
            {tipo !== "VIGILANCIA" && (
              <Link href={u({ p: "EM_DIA", item: null })} className={cn("hover:underline", p.p === "EM_DIA" && "font-semibold text-foreground")}>
                Em dia {painel.funil.EM_DIA.total}
              </Link>
            )}
            <Link href={u({ p: "CONCLUIDO", item: null })} className={cn("hover:underline", p.p === "CONCLUIDO" && "font-semibold text-foreground")}>
              Concluídas {painel.funil.CONCLUIDO.total}
            </Link>
            <Link href={u({ p: "DISPENSADO", item: null })} className={cn("hover:underline", p.p === "DISPENSADO" && "font-semibold text-foreground")}>
              Dispensadas {painel.funil.DISPENSADO.total}
            </Link>
            <Link href={u({ p: "TODOS", item: null })} className={cn("hover:underline", p.p === "TODOS" && "font-semibold text-foreground")}>
              Todas {painel.totais.total}
            </Link>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <Chip href={u({ m: "", item: null })} ativo={!p.m} rotulo="Todos" />
            {painel.municipios.map((m) =>
              m.aqui > 0 || p.p === "TODOS" ? (
                <Chip key={m.chave} href={u({ m: m.chave, item: null })} ativo={p.m === m.chave} rotulo={`${m.nome} ${m.aqui}`} />
              ) : (
                <Chip
                  key={m.chave}
                  href={u({ m: m.chave, p: "TODOS", item: null })}
                  ativo={p.m === m.chave}
                  apagado
                  rotulo={`${m.nome} 0 · ${m.total} no ano`}
                />
              ),
            )}
            <form className="ml-auto flex gap-2">
              <input type="hidden" name="ano" value={p.ano} />
              {p.p !== "ANALISE" && <input type="hidden" name="p" value={p.p.toLowerCase()} />}
              {p.m && <input type="hidden" name="m" value={p.m} />}
              <Input name="q" defaultValue={p.q} placeholder="Cliente, código, CNPJ ou CPF" className="h-9 w-56" />
              <Button type="submit" variant="secondary" className="h-9">
                Buscar
              </Button>
            </form>
          </div>

          <div className={cn("grid gap-4", detalhe && "lg:grid-cols-[minmax(0,1fr)_400px]")}>
            <Card className="overflow-hidden">
              <div className="flex items-center justify-between gap-2 border-b border-border px-4 py-3">
                <div className="text-sm font-semibold text-foreground">
                  {p.p === "TODOS" ? "Todas" : p.p === "PENDENCIA" ? "Com pendência" : PASSO_VIG_LABEL[p.p]}
                  <span className="ml-2 font-normal text-foreground/50">{painel.linhas.length}</span>
                </div>
                {painel.linhas.length > 0 && !detalhe && !["CONCLUIDO", "DISPENSADO", "EM_DIA"].includes(p.p) && (
                  <Link href={u({ item: painel.linhas[0].id })}>
                    <Button className="h-9">Trabalhar esta fila ({painel.linhas.length})</Button>
                  </Link>
                )}
              </div>
              <TabelaVig
                tipo={tipo}
                linhas={painel.linhas}
                filtro={p.p}
                hrefItem={Object.fromEntries(painel.linhas.map((l) => [l.id, u({ item: l.id })]))}
                selecionado={p.item}
                compacta={!!detalhe}
              />
            </Card>
            {detalhe && (
              <PainelVig
                tipo={tipo}
                key={`${detalhe.ciclo.id}-${detalhe.ciclo.passo}-${detalhe.ciclo.pendencia_motivo ?? ""}`}
                detalhe={JSON.parse(JSON.stringify(detalhe))}
                hrefFechar={u({ item: null })}
                hrefProximo={proximo && proximo.id !== p.item ? u({ item: proximo.id }) : u({ item: null })}
                posicaoFila={idx >= 0 ? `${idx + 1} de ${painel.linhas.length}` : null}
              />
            )}
          </div>
        </>
      )}
    </div>
  );
}

function Barra({ rotulo, valor, total, cor }: { rotulo: string; valor: number; total: number; cor: string }) {
  const pct = total ? Math.round((valor / total) * 100) : 0;
  return (
    <div>
      <div className="flex justify-between text-xs text-foreground/60">
        <span>{rotulo}</span>
        <span>
          {valor} de {total} · {pct}%
        </span>
      </div>
      <div className="mt-1.5 h-2 rounded-full bg-surface-muted">
        <div className={cn("h-2 rounded-full", cor)} style={{ width: `${pct}%` }} />
      </div>
    </div>
  );
}

function Chip({ href, ativo, rotulo, apagado }: { href: string; ativo: boolean; rotulo: string; apagado?: boolean }) {
  return (
    <Link
      href={href}
      className={cn(
        "rounded-full border px-3 py-1 text-xs",
        ativo
          ? "border-transparent bg-foreground text-background"
          : apagado
            ? "border-dashed border-border text-foreground/40 hover:bg-surface-muted"
            : "border-border text-foreground/70 hover:bg-surface-muted",
      )}
    >
      {rotulo}
    </Link>
  );
}
