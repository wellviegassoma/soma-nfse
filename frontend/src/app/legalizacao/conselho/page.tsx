import Link from "next/link";
import { Card } from "@/components/ui/Card";
import { Input } from "@/components/ui/Input";
import { Button } from "@/components/ui/Button";
import { cn } from "@/lib/cn";
import { temPermissao } from "@/lib/auth";
import {
  anoCampanhaPadrao,
  carregarDetalheCiclo,
  carregarPainelConselho,
  lerParametrosConselho,
  listarSiglasConselho,
  type Cobertura,
  type FiltroPasso,
} from "@/lib/conselho-classe";
import { PASSOS, PASSO_LABEL, dataBr, diasAte, rotuloSigla } from "@/lib/conselho-classe-regras";
import { urlConselho } from "./url";
import { TabelaConselho } from "./TabelaConselho";
import { PainelCiclo } from "./PainelCiclo";

export const metadata = { title: "Conselho de Classe — Legalização" };

const textoDias = (d: number) => (d === 0 ? "hoje" : d > 0 ? `em ${d} dia${d === 1 ? "" : "s"}` : `há ${-d} dia${d === -1 ? "" : "s"}`);

export default async function ConselhoPage(props: PageProps<"/legalizacao/conselho">) {
  const anoPadrao = anoCampanhaPadrao();
  const p = lerParametrosConselho(await props.searchParams, anoPadrao);
  const [painel, podeEditar, detalhe, siglas] = await Promise.all([
    carregarPainelConselho(p),
    temPermissao("legalizacao.editar"),
    p.item ? carregarDetalheCiclo(p.item) : Promise.resolve(null),
    listarSiglasConselho(),
  ]);
  const u = (m: Parameters<typeof urlConselho>[1]) => urlConselho(p, m, anoPadrao);

  const anos = [...new Set([...painel.anosExistentes, anoPadrao, p.ano])].sort();
  const naoGerado = painel.totais.total === 0;

  // Próximo da fila: o item depois do atual na lista filtrada (o atual vai
  // sair dela quando mudar de passo).
  const idx = p.item ? painel.linhas.findIndex((l) => l.id === p.item) : -1;
  const proximo = idx >= 0 ? painel.linhas[idx + 1] ?? null : painel.linhas[0] ?? null;
  const posicaoFila = idx >= 0 ? `${idx + 1} de ${painel.linhas.length}` : null;

  const blocos: { k: FiltroPasso; label: string; total: number; alerta?: string; perigo?: boolean }[] = [
    ...PASSOS.map((k, i) => ({
      k,
      label: `${i + 1} ${PASSO_LABEL[k]}`,
      total: painel.funil[k].total,
      alerta: painel.funil[k].atrasados ? `${painel.funil[k].atrasados} atrasado(s)` : undefined,
    })),
    { k: "PENDENCIA" as const, label: "Pendência", total: painel.pendencias, perigo: painel.pendencias > 0 },
  ];

  return (
    <div className="flex flex-col gap-5">
      {/* Cabeçalho */}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold text-foreground">Conselho de Classe</h1>
          <p className="text-sm text-foreground/60">
            Anuidade da PJ, ano a ano. Seis passos: análise, redução, boleto, envio, pagamento e certificado.
          </p>
          <div className="mt-2 flex flex-wrap gap-1">
            {anos.map((a) => (
              <Link
                key={a}
                href={urlConselho({ ...p, ano: a, item: null }, {}, anoPadrao)}
                className={cn(
                  "rounded-md px-2.5 py-1 text-sm",
                  a === p.ano ? "bg-foreground font-semibold text-background" : "text-foreground/60 hover:bg-surface-muted",
                )}
              >
                {a}
              </Link>
            ))}
          </div>
        </div>
        <div className="flex flex-wrap gap-2">
          <Link href="/legalizacao/conselho/calendarios">
            <Button variant="secondary">Calendários</Button>
          </Link>
          {podeEditar && (
            <Link href={`/legalizacao/conselho/gerar?ano=${p.ano}`}>
              <Button variant={naoGerado ? "primary" : "secondary"}>
                {naoGerado ? `Gerar obrigações de ${p.ano}` : "Gerar / acrescentar empresas"}
              </Button>
            </Link>
          )}
        </div>
      </div>

      {naoGerado ? (
        <Card className="p-8 text-center text-sm text-foreground/60">
          As obrigações de {p.ano} ainda não foram geradas.
          {podeEditar && (
            <>
              {" "}
              <Link href={`/legalizacao/conselho/gerar?ano=${p.ano}`} className="font-medium text-brand underline">
                Ver a prévia e gerar
              </Link>
              .
            </>
          )}
        </Card>
      ) : (
        <>
          {painel.cobertura && <AvisoCobertura c={painel.cobertura} ano={p.ano} podeEditar={podeEditar} />}

          {/* Progresso geral + linha do tempo por conselho */}
          <Card className="flex flex-col gap-4 p-5">
            <div className="grid gap-4 sm:grid-cols-2">
              <Barra rotulo="Análise feita" valor={painel.totais.analisados} total={painel.totais.total} cor="bg-brand" />
              <Barra rotulo="Concluídas (com certificado)" valor={painel.totais.concluidos} total={painel.totais.obrigatorios} cor="bg-success" />
            </div>
            {painel.progresso.length > 0 && (
              <div className="flex flex-col gap-2 border-t border-border pt-4">
                {painel.progresso.map(({ calendario: c, total, concluidos }) => {
                  const fases: { rotulo: string; ate: string | null; de?: string | null }[] = [
                    ...(c.reducao_inicio ? [{ rotulo: "Redução", de: c.reducao_inicio, ate: c.reducao_fim }] : []),
                    { rotulo: "Anuidade vence", ate: c.vencimento },
                  ];
                  return (
                    <div key={c.id} className="flex flex-wrap items-center gap-2 text-xs">
                      <span className="w-32 shrink-0 font-semibold text-foreground">
                        {c.nome ?? `${c.sigla}-${c.uf}`}
                      </span>
                      {fases.map((f) => {
                        const d = f.ate ? diasAte(painel.hoje, f.ate) : null;
                        const aberta = f.de ? painel.hoje >= f.de && d != null && d >= 0 : d != null && d >= 0;
                        return (
                          <span
                            key={f.rotulo}
                            className={cn(
                              "rounded-md px-2 py-1",
                              d != null && d < 0
                                ? "bg-surface-muted text-foreground/40 line-through"
                                : aberta && d != null && d <= 15
                                  ? "bg-warning-soft font-medium text-warning"
                                  : "bg-surface-muted text-foreground/70",
                            )}
                          >
                            {f.rotulo}
                            {f.de ? ` ${dataBr(f.de).slice(0, 5)}–${dataBr(f.ate).slice(0, 5)}` : ` ${dataBr(f.ate)}`}
                            {d != null && d >= 0 && ` · ${f.de ? "fecha" : "vence"} ${textoDias(d)}`}
                          </span>
                        );
                      })}
                      <span className="ml-auto text-foreground/50">
                        {concluidos} de {total} concluída(s)
                      </span>
                    </div>
                  );
                })}
              </div>
            )}
            {painel.conselhosSemCalendario.length > 0 && (
              <p className="rounded-md bg-warning-soft px-3 py-2 text-xs text-warning">
                Calendário não definido: {painel.conselhosSemCalendario.join(", ")}.{" "}
                <Link href="/legalizacao/conselho/calendarios" className="font-medium underline">
                  Preencher vencimentos
                </Link>
              </p>
            )}
          </Card>

          {/* Funil dos seis passos */}
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4 lg:grid-cols-7">
            {blocos.map((b) => (
              <Link key={b.k} href={u({ p: b.k, item: null })}>
                <Card
                  className={cn(
                    "h-full p-3 transition-shadow hover:shadow-md",
                    b.perigo && "bg-danger-soft",
                    p.p === b.k && "ring-2 ring-brand/50",
                  )}
                >
                  <div className={cn("text-xs", b.perigo ? "text-danger" : "text-foreground/60")}>{b.label}</div>
                  <div className={cn("text-2xl font-semibold", b.perigo ? "text-danger" : "text-foreground")}>{b.total}</div>
                  <div className="h-4 text-[11px] font-medium text-danger">{b.alerta}</div>
                </Card>
              </Link>
            ))}
          </div>
          <div className="-mt-2 flex flex-wrap items-center gap-3 text-xs text-foreground/60">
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

          {/* Filtros: conselho + busca + trabalhar a fila */}
          <div className="flex flex-wrap items-center gap-2">
            <Chip href={u({ c: "", item: null })} ativo={!p.c} rotulo="Todos" />
            {Object.entries(painel.porSigla)
              // "Sem conselho" sempre por último: é o grupo que a ideia é não usar.
              .sort((a, b) => (a[0] === "SEM" ? 1 : 0) - (b[0] === "SEM" ? 1 : 0) || b[1] - a[1])
              .map(([s, total]) => {
                const aqui = painel.porSiglaNoPasso[s] ?? 0;
                const nome = s === "SEM" ? "Sem conselho" : rotuloSigla(s);
                // Nada deste grupo no passo aberto: o clique mostra todas as
                // obrigações dele (inclusive as dispensadas), em vez de uma lista vazia.
                return aqui > 0 || p.p === "TODOS" ? (
                  <Chip key={s} href={u({ c: s, item: null })} ativo={p.c === s} rotulo={`${nome} ${aqui}`} />
                ) : (
                  <Chip
                    key={s}
                    href={u({ c: s, p: "TODOS", item: null })}
                    ativo={p.c === s}
                    apagado
                    titulo={`Nenhuma neste passo. Clique para ver as ${total} do ano (todos os passos).`}
                    rotulo={`${nome} 0 · ${total} no ano`}
                  />
                );
              })}
            <form className="ml-auto flex gap-2">
              <input type="hidden" name="ano" value={p.ano} />
              {p.p !== "ANALISE" && <input type="hidden" name="p" value={p.p.toLowerCase()} />}
              {p.c && <input type="hidden" name="c" value={p.c} />}
              <Input name="q" defaultValue={p.q} placeholder="Cliente, código ou CNPJ" className="h-9 w-56" />
              <Button type="submit" variant="secondary" className="h-9">
                Buscar
              </Button>
            </form>
          </div>

          <div className={cn("grid gap-4", detalhe && "lg:grid-cols-[minmax(0,1fr)_400px]")}>
            <Card className="overflow-hidden">
              <div className="flex items-center justify-between gap-2 border-b border-border px-4 py-3">
                <div className="text-sm font-semibold text-foreground">
                  {p.p === "TODOS" ? "Todas" : p.p === "PENDENCIA" ? "Com pendência" : PASSO_LABEL[p.p]}
                  <span className="ml-2 font-normal text-foreground/50">{painel.linhas.length}</span>
                </div>
                {painel.linhas.length > 0 && !detalhe && p.p !== "CONCLUIDO" && p.p !== "DISPENSADO" && (
                  <Link href={u({ item: painel.linhas[0].id })}>
                    <Button className="h-9">Trabalhar esta fila ({painel.linhas.length})</Button>
                  </Link>
                )}
              </div>
              <TabelaConselho
                linhas={painel.linhas}
                filtro={p.p}
                hrefItem={Object.fromEntries(painel.linhas.map((l) => [l.id, u({ item: l.id })]))}
                selecionado={p.item}
                compacta={!!detalhe}
              />
            </Card>

            {detalhe && (
              <PainelCiclo
                key={`${detalhe.ciclo.id}-${detalhe.ciclo.passo}-${detalhe.ciclo.reducao_situacao ?? ""}-${detalhe.ciclo.pendencia_motivo ?? ""}`}
                detalhe={JSON.parse(JSON.stringify(detalhe))}
                hoje={painel.hoje}
                hrefFechar={u({ item: null })}
                hrefProximo={proximo && proximo.id !== p.item ? u({ item: proximo.id }) : u({ item: null })}
                posicaoFila={posicaoFila}
                siglas={siglas}
              />
            )}
          </div>
        </>
      )}
    </div>
  );
}

function AvisoCobertura({ c, ano, podeEditar }: { c: Cobertura; ano: number; podeEditar: boolean }) {
  const faltam = c.empresasFora.length + c.conselhosFora.length;
  if (!faltam && !c.inativasEmAndamento.length) {
    return (
      <div className="rounded-lg bg-success-soft px-4 py-2 text-sm text-success">
        Todas as {c.pjAtivas} PJ ativas e todos os conselhos do cadastro estão na campanha de {ano}.
      </div>
    );
  }
  const nome = (x: { codigo: string | null; empresa: string }) => `${x.codigo ? `#${x.codigo} ` : ""}${x.empresa}`;
  return (
    <div className="flex flex-col gap-2 rounded-lg bg-warning-soft px-4 py-3 text-sm text-warning">
      {faltam > 0 && (
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div>
            <div className="font-semibold">
              {faltam} {faltam === 1 ? "item fora" : "itens fora"} da campanha de {ano}
            </div>
            <ul className="mt-1 list-disc pl-5 text-xs">
              {c.empresasFora.map((e) => (
                <li key={`e-${nome(e)}`}>{nome(e)} — empresa sem obrigação (cliente novo?)</li>
              ))}
              {c.conselhosFora.map((e) => (
                <li key={`c-${nome(e)}-${e.conselho}`}>
                  {nome(e)} — {e.conselho} está no cadastro e não tem obrigação
                </li>
              ))}
            </ul>
          </div>
          {podeEditar && (
            <Link href={`/legalizacao/conselho/gerar?ano=${ano}`}>
              <Button className="h-9">Ver e acrescentar</Button>
            </Link>
          )}
        </div>
      )}
      {c.inativasEmAndamento.length > 0 && (
        <div className="text-xs">
          <span className="font-semibold">Empresa inativada com obrigação em andamento:</span>{" "}
          {c.inativasEmAndamento.map((e) => `${nome(e)}${e.conselho ? ` (${e.conselho})` : ""}`).join("; ")}. Dispense ou conclua.
        </div>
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

function Chip({
  href,
  ativo,
  rotulo,
  apagado,
  titulo,
}: {
  href: string;
  ativo: boolean;
  rotulo: string;
  apagado?: boolean;
  titulo?: string;
}) {
  return (
    <Link
      href={href}
      title={titulo}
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
