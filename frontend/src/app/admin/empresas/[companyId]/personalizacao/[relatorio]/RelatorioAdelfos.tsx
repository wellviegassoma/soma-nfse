"use client";

import { useEffect, useMemo, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import { cn } from "@/lib/cn";
import { salvarRelatorioPersonalizadoAction } from "@/lib/actions/personalizacao";
import { deslocarCompetencia, formatarCompetencia } from "@/lib/personalizacao/registro";
import {
  arred,
  calcularQuadro,
  notaFechada,
  sincronizarNotas,
  type DadosAdelfos,
  type NotaRelatorio,
  type NotaSistema,
} from "@/lib/personalizacao/adelfos";
import { CampoValor, fmt } from "./CampoValor";
import { ImpressaoAdelfos } from "./ImpressaoAdelfos";

type Gravado = { status: "RASCUNHO" | "PRONTO"; atualizadoEm: string; atualizadoPor: string | null } | null;

const th = "px-2 py-2 text-left text-xs font-medium uppercase tracking-wide text-foreground/50";
const thNum = "px-2 py-2 text-right text-xs font-medium uppercase tracking-wide text-foreground/50";
const tdNum = "px-2 py-1 text-right tabular-nums";

export function RelatorioAdelfos({
  companyId,
  slug,
  empresa,
  competencia,
  inicial,
  gravado: gravadoInicial,
  baseAnterior,
  notasSistema,
}: {
  companyId: string;
  slug: string;
  empresa: string;
  competencia: string;
  inicial: DadosAdelfos;
  gravado: Gravado;
  baseAnterior: string | null;
  notasSistema: NotaSistema[];
}) {
  const router = useRouter();
  const [dados, setDados] = useState<DadosAdelfos>(inicial);
  const [gravado, setGravado] = useState<Gravado>(gravadoInicial);
  const [sujo, setSujo] = useState(false);
  const [msg, setMsg] = useState<{ tom: "ok" | "erro"; texto: string } | null>(null);
  const [salvando, startSalvar] = useTransition();
  const [somenteSemDono, setSomenteSemDono] = useState(false);

  const quadro = useMemo(() => calcularQuadro(dados), [dados]);
  const sinc = useMemo(() => sincronizarNotas(dados, notasSistema), [dados, notasSistema]);
  const temDiferencaSistema = sinc.novas + sinc.alteradas + sinc.sumiram.length > 0;
  const socios = dados.socios;

  useEffect(() => {
    if (!sujo) return;
    const aviso = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", aviso);
    return () => window.removeEventListener("beforeunload", aviso);
  }, [sujo]);

  function mudar(fn: (d: DadosAdelfos) => void) {
    setDados((atual) => {
      const novo = structuredClone(atual);
      fn(novo);
      return novo;
    });
    setSujo(true);
    setMsg(null);
  }

  function salvar(status: "RASCUNHO" | "PRONTO") {
    startSalvar(async () => {
      const r = await salvarRelatorioPersonalizadoAction({ companyId, relatorio: slug, competencia, dados, status });
      if ("error" in r) {
        setMsg({ tom: "erro", texto: r.error });
        return;
      }
      setGravado({ status, atualizadoEm: r.atualizadoEm, atualizadoPor: gravado?.atualizadoPor ?? null });
      setSujo(false);
      setMsg({ tom: "ok", texto: status === "PRONTO" ? "Salvo e marcado como pronto." : "Salvo." });
      router.refresh();
    });
  }

  function irPara(c: string) {
    if (sujo && !confirm("Há alterações não salvas neste mês. Sair mesmo assim?")) return;
    router.push(`?competencia=${c}`);
  }

  const status = gravado?.status ?? null;
  const notasVisiveis = somenteSemDono ? dados.notas.filter((n) => !notaFechada(n)) : dados.notas;

  return (
    <div className="flex flex-col gap-4">
      {/* ------------------------------------------------ cabeçalho */}
      <Card className="flex flex-wrap items-center justify-between gap-3 p-4 print:hidden">
        <div className="flex items-center gap-2">
          <Button variant="ghost" onClick={() => irPara(deslocarCompetencia(competencia, -1))} title="Mês anterior">
            ←
          </Button>
          <input
            type="month"
            value={competencia}
            onChange={(e) => e.target.value && irPara(e.target.value)}
            className="h-10 rounded-lg border border-border bg-surface px-3 text-sm"
          />
          <Button variant="ghost" onClick={() => irPara(deslocarCompetencia(competencia, 1))} title="Próximo mês">
            →
          </Button>
          <div className="ml-2 text-sm">
            <div className="font-semibold text-foreground">Separação por sócio · {formatarCompetencia(competencia)}</div>
            <div className="text-xs text-foreground/55">
              {!gravado
                ? "Mês ainda não salvo"
                : `${status === "PRONTO" ? "Pronto" : "Rascunho"} · salvo em ${new Date(gravado.atualizadoEm).toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo" })}${gravado.atualizadoPor ? ` por ${gravado.atualizadoPor}` : ""}`}
              {sujo && <span className="ml-1 font-medium text-amber-700">· alterações não salvas</span>}
            </div>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button variant="secondary" loading={salvando} onClick={() => salvar(status === "PRONTO" ? "PRONTO" : "RASCUNHO")}>
            Salvar
          </Button>
          {status === "PRONTO" ? (
            <Button variant="ghost" loading={salvando} onClick={() => salvar("RASCUNHO")}>
              Voltar a rascunho
            </Button>
          ) : (
            <Button variant="secondary" loading={salvando} onClick={() => salvar("PRONTO")}>
              Salvar como pronto
            </Button>
          )}
          <Button onClick={() => window.print()}>Imprimir / salvar PDF</Button>
        </div>
        {msg && (
          <div className={cn("w-full text-sm", msg.tom === "ok" ? "text-emerald-700" : "text-danger")}>{msg.texto}</div>
        )}
      </Card>

      {/* ------------------------------------------------ avisos */}
      <div className="flex flex-col gap-2 print:hidden">
        {!gravado && (
          <Aviso tom="info">
            Mês montado agora a partir das {dados.notas.length} notas emitidas em {formatarCompetencia(competencia)}
            {baseAnterior
              ? `; alíquota, fontes e despesas fixas copiadas de ${formatarCompetencia(baseAnterior)}`
              : "; alíquota e despesas no padrão da planilha"}
            . Confira e salve.
          </Aviso>
        )}
        {gravado && temDiferencaSistema && (
          <Aviso tom="alerta">
            As notas do sistema mudaram desde que este mês foi salvo:{" "}
            {[
              sinc.novas && `${sinc.novas} nova(s)`,
              sinc.alteradas && `${sinc.alteradas} com valor alterado`,
              sinc.sumiram.length && `${sinc.sumiram.length} que não está(ão) mais no sistema (${sinc.sumiram.map((n) => n.numero).join(", ")})`,
            ]
              .filter(Boolean)
              .join(", ")}
            .{" "}
            <button
              className="font-medium underline"
              onClick={() =>
                mudar((d) => {
                  Object.assign(d, sincronizarNotas(d, notasSistema).dados);
                })
              }
            >
              Atualizar notas
            </button>{" "}
            (o que já foi dividido é mantido).
          </Aviso>
        )}
        {quadro.notasPendentes > 0 && (
          <Aviso tom="alerta">
            {quadro.notasPendentes} nota(s) sem divisão completa entre os sócios — R$ {fmt(quadro.semDono)} fora do quadro.{" "}
            <button className="font-medium underline" onClick={() => setSomenteSemDono(true)}>
              Mostrar só essas
            </button>
          </Aviso>
        )}
      </div>

      {/* ------------------------------------------------ quadro */}
      <Card className="overflow-x-auto p-4 print:hidden">
        <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-sm font-semibold text-foreground">Quadro do mês</h3>
          <label className="flex items-center gap-2 text-sm text-foreground/70">
            Alíquota de impostos
            <CampoValor
              valor={arred(dados.aliquota * 100)}
              onChange={(v) => mudar((d) => void (d.aliquota = (v ?? 0) / 100))}
              className="w-20 border-border"
            />
            %
          </label>
        </div>
        <table className="w-full min-w-[760px] text-sm">
          <thead>
            <tr className="border-b border-border">
              <th className={th}>Sócios</th>
              {socios.map((s) => (
                <th key={s.id} className={thNum}>
                  {s.nome}
                </th>
              ))}
              <th className={thNum}>Total</th>
              <th className={th} title="Marcado = o médico recebe direto na conta PF (entra em “Valor já recebido”)">
                Recebe na PF
              </th>
            </tr>
          </thead>
          <tbody>
            {quadro.porFonte.map((l) => (
              <tr key={l.fonte.id} className="border-b border-border/50">
                <td className="px-2 py-1 text-foreground/80">{l.fonte.nome}</td>
                {socios.map((s) => (
                  <td key={s.id} className={tdNum}>
                    {fmt(l.valores[s.id] ?? 0)}
                  </td>
                ))}
                <td className={cn(tdNum, "font-medium")}>{fmt(l.total)}</td>
                <td className="px-2 py-1">
                  <input
                    type="checkbox"
                    checked={l.fonte.recebidoDireto}
                    onChange={(e) =>
                      mudar((d) => {
                        const f = d.fontes.find((x) => x.id === l.fonte.id);
                        if (f) f.recebidoDireto = e.target.checked;
                        else d.fontes.push({ ...l.fonte, recebidoDireto: e.target.checked });
                      })
                    }
                  />
                </td>
              </tr>
            ))}
            <LinhaTotal rotulo="Faturamento" valores={quadro.faturamento} total={quadro.totais.faturamento} socios={socios} forte />

            <tr className="border-b border-border/50">
              <td className="px-2 py-1 text-foreground/80">Impostos ({fmt(dados.aliquota * 100)}%)</td>
              {socios.map((s) => {
                const manual = dados.impostosManual[s.id];
                const temManual = manual !== null && manual !== undefined;
                return (
                  <td key={s.id} className="px-1 py-0.5">
                    <CampoValor
                      valor={quadro.impostos[s.id]}
                      destaque={temManual}
                      title={temManual ? `Digitado. Calculado: ${fmt(quadro.impostosCalculado[s.id])} — apague para voltar ao calculado` : undefined}
                      onChange={(v) => mudar((d) => void (d.impostosManual[s.id] = v))}
                    />
                  </td>
                );
              })}
              <td className={tdNum}>{fmt(quadro.totais.impostos)}</td>
              <td />
            </tr>
            {dados.despesas.map((linha, i) => (
              <tr key={linha.id} className="group border-b border-border/50">
                <td className="px-2 py-0.5">
                  <div className="flex items-center gap-1">
                    <input
                      value={linha.nome}
                      onChange={(e) => mudar((d) => void (d.despesas[i].nome = e.target.value))}
                      className="h-8 w-full rounded-md border border-transparent bg-transparent px-1 text-sm text-foreground/80 outline-none hover:border-border focus:border-brand"
                    />
                    <button
                      title="Remover linha"
                      className="invisible text-foreground/40 hover:text-danger group-hover:visible"
                      onClick={() => confirm(`Remover a linha “${linha.nome}”?`) && mudar((d) => void d.despesas.splice(i, 1))}
                    >
                      ✕
                    </button>
                  </div>
                </td>
                {socios.map((s) => (
                  <td key={s.id} className="px-1 py-0.5">
                    <CampoValor
                      valor={linha.valores[s.id] ?? 0}
                      onChange={(v) => mudar((d) => void (d.despesas[i].valores[s.id] = v ?? 0))}
                    />
                  </td>
                ))}
                <td className={tdNum}>{fmt(quadro.despesas[i]?.total ?? 0)}</td>
                <td />
              </tr>
            ))}
            <tr>
              <td colSpan={socios.length + 3} className="px-2 py-1">
                <button
                  className="text-xs font-medium text-brand hover:underline"
                  onClick={() =>
                    mudar((d) => void d.despesas.push({ id: `linha-${Date.now()}`, nome: "Nova despesa", valores: {} }))
                  }
                >
                  + linha de despesa / ajuste
                </button>
                <span className="ml-2 text-xs text-foreground/45">(valor negativo soma ao líquido)</span>
              </td>
            </tr>
            <LinhaTotal rotulo="Total descontos" valores={quadro.totalDescontos} total={quadro.totais.descontos} socios={socios} />
            <LinhaTotal rotulo="Líquido" valores={quadro.liquido} total={quadro.totais.liquido} socios={socios} forte />
            <tr className="border-b border-border/50">
              <td className="px-2 py-1 text-foreground/80" title="Soma das fontes marcadas “Recebe na PF”">
                Valor já recebido
              </td>
              {socios.map((s) => {
                const manual = dados.recebidoManual[s.id];
                const temManual = manual !== null && manual !== undefined;
                return (
                  <td key={s.id} className="px-1 py-0.5">
                    <CampoValor
                      valor={quadro.recebido[s.id]}
                      destaque={temManual}
                      title={temManual ? `Digitado. Calculado: ${fmt(quadro.recebidoCalculado[s.id])} — apague para voltar ao calculado` : undefined}
                      onChange={(v) => mudar((d) => void (d.recebidoManual[s.id] = v))}
                    />
                  </td>
                );
              })}
              <td className={tdNum}>{fmt(quadro.totais.recebido)}</td>
              <td />
            </tr>
            <LinhaTotal rotulo="Diferença a repassar" valores={quadro.diferenca} total={quadro.totais.diferenca} socios={socios} forte destaque />
          </tbody>
        </table>
        <p className="mt-2 text-xs text-foreground/45">
          Campos em amarelo foram digitados por cima do cálculo; apague o valor para voltar ao calculado. Aceita somas como
          na planilha (ex.: 8600+18378,95).
        </p>
      </Card>

      {/* ------------------------------------------------ recebimentos na conta da empresa */}
      <Card className="overflow-x-auto p-4 print:hidden">
        <h3 className="mb-2 text-sm font-semibold text-foreground">Pagamentos recebidos na conta da empresa</h3>
        <table className="w-full min-w-[700px] text-sm">
          <thead>
            <tr className="border-b border-border">
              <th className={th}>Fonte</th>
              <th className={thNum}>Faturado</th>
              <th className={thNum}>Recebido</th>
              <th className={th}>Data</th>
              <th className={th}>Obs.</th>
              <th className={thNum}>Diferença</th>
            </tr>
          </thead>
          <tbody>
            {quadro.porFonte
              .filter((l) => !l.fonte.recebidoDireto)
              .map((l) => {
                const r = dados.recebimentos[l.fonte.id] ?? { valor: null, data: null, obs: "" };
                const set = (p: Partial<typeof r>) =>
                  mudar((d) => void (d.recebimentos[l.fonte.id] = { ...r, ...p }));
                return (
                  <tr key={l.fonte.id} className="border-b border-border/50">
                    <td className="px-2 py-1 text-foreground/80">{l.fonte.nome}</td>
                    <td className={tdNum}>{fmt(l.total)}</td>
                    <td className="w-36 px-1 py-0.5">
                      <CampoValor valor={r.valor} placeholder="—" onChange={(v) => set({ valor: v })} />
                    </td>
                    <td className="w-40 px-1 py-0.5">
                      <input
                        type="date"
                        value={r.data ?? ""}
                        onChange={(e) => set({ data: e.target.value || null })}
                        className="h-8 rounded-md border border-transparent bg-transparent px-1 text-sm outline-none hover:border-border focus:border-brand"
                      />
                    </td>
                    <td className="px-1 py-0.5">
                      <input
                        value={r.obs}
                        onChange={(e) => set({ obs: e.target.value })}
                        className="h-8 w-full rounded-md border border-transparent bg-transparent px-1 text-sm outline-none hover:border-border focus:border-brand"
                      />
                    </td>
                    <td className={cn(tdNum, r.valor !== null && Math.abs(l.total - r.valor) > 0.009 && "text-amber-700")}>
                      {r.valor === null ? "—" : fmt(arred(l.total - r.valor))}
                    </td>
                  </tr>
                );
              })}
          </tbody>
        </table>
        <p className="mt-2 text-xs text-foreground/45">
          Fontes marcadas “Recebe na PF” no quadro não aparecem aqui. Uma nota pode ser recebida em outro mês — use a
          observação.
        </p>
      </Card>

      {/* ------------------------------------------------ notas */}
      <Card className="overflow-x-auto p-4 print:hidden">
        <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-sm font-semibold text-foreground">
            Notas do mês <span className="font-normal text-foreground/50">({dados.notas.length})</span>
          </h3>
          <div className="flex items-center gap-3 text-sm">
            <label className="flex items-center gap-1.5 text-foreground/70">
              <input type="checkbox" checked={somenteSemDono} onChange={(e) => setSomenteSemDono(e.target.checked)} />
              Só as sem divisão
            </label>
            <button
              className="text-xs font-medium text-brand hover:underline"
              onClick={() =>
                mudar((d) =>
                  void d.notas.push({
                    notaId: null,
                    numero: "",
                    data: null,
                    tomador: "Lançamento manual",
                    descricao: "",
                    valor: 0,
                    fonte: d.fontes[0]?.id ?? "",
                    alocacao: {},
                  }),
                )
              }
            >
              + lançamento sem nota
            </button>
          </div>
        </div>
        <table className="w-full min-w-[1100px] text-sm">
          <thead>
            <tr className="border-b border-border">
              <th className={th}>Nº</th>
              <th className={th}>Data</th>
              <th className={th}>Tomador</th>
              <th className={th}>Fonte</th>
              <th className={thNum}>Valor</th>
              <th className={th}>Tudo para</th>
              {socios.map((s) => (
                <th key={s.id} className={thNum}>
                  {s.nome}
                </th>
              ))}
              <th />
            </tr>
          </thead>
          <tbody>
            {notasVisiveis.map((n) => {
              const i = dados.notas.indexOf(n);
              const ok = notaFechada(n);
              const setNota = (fn: (x: NotaRelatorio) => void) => mudar((d) => fn(d.notas[i]));
              return (
                <tr key={n.notaId ?? `m-${i}`} className={cn("border-b border-border/50 align-top", !ok && "bg-amber-50/60")}>
                  <td className="px-2 py-1.5 tabular-nums">
                    {n.notaId ? (
                      n.numero
                    ) : (
                      <input
                        value={n.numero}
                        placeholder="—"
                        onChange={(e) => setNota((x) => void (x.numero = e.target.value))}
                        className="h-7 w-14 rounded border border-border bg-surface px-1 text-sm"
                      />
                    )}
                  </td>
                  <td className="whitespace-nowrap px-2 py-1.5 text-foreground/60">
                    {n.data ? n.data.split("-").reverse().join("/") : "—"}
                  </td>
                  <td className="max-w-[260px] px-2 py-1.5">
                    {n.notaId ? (
                      <details>
                        <summary className="cursor-pointer truncate text-foreground/85" title={n.tomador}>
                          {n.tomador}
                        </summary>
                        <p className="mt-1 whitespace-pre-wrap text-xs text-foreground/55">{n.descricao}</p>
                      </details>
                    ) : (
                      <input
                        value={n.tomador}
                        onChange={(e) => setNota((x) => void (x.tomador = e.target.value))}
                        className="h-7 w-full rounded border border-border bg-surface px-1 text-sm"
                      />
                    )}
                  </td>
                  <td className="px-1 py-1">
                    <select
                      value={n.fonte}
                      onChange={(e) => setNota((x) => void (x.fonte = e.target.value))}
                      className="h-8 max-w-[170px] rounded-md border border-border bg-surface px-1 text-sm"
                    >
                      {dados.fontes.map((f) => (
                        <option key={f.id} value={f.id}>
                          {f.nome}
                        </option>
                      ))}
                      {!dados.fontes.some((f) => f.id === n.fonte) && <option value={n.fonte}>{n.fonte}</option>}
                    </select>
                  </td>
                  <td className="px-1 py-1">
                    {n.notaId ? (
                      <div className="px-1.5 py-1 text-right font-medium tabular-nums">{fmt(n.valor)}</div>
                    ) : (
                      <CampoValor valor={n.valor} onChange={(v) => setNota((x) => void (x.valor = v ?? 0))} className="border-border" />
                    )}
                  </td>
                  <td className="px-1 py-1">
                    <select
                      value=""
                      onChange={(e) =>
                        e.target.value && setNota((x) => void (x.alocacao = { [e.target.value]: x.valor }))
                      }
                      className="h-8 rounded-md border border-border bg-surface px-1 text-sm"
                    >
                      <option value="">—</option>
                      {socios.map((s) => (
                        <option key={s.id} value={s.id}>
                          {s.nome}
                        </option>
                      ))}
                    </select>
                  </td>
                  {socios.map((s) => (
                    <td key={s.id} className="px-1 py-1">
                      <CampoValor
                        valor={n.alocacao[s.id] ?? null}
                        placeholder="—"
                        onChange={(v) =>
                          setNota((x) => {
                            if (v === null || v === 0) delete x.alocacao[s.id];
                            else x.alocacao[s.id] = v;
                          })
                        }
                      />
                    </td>
                  ))}
                  <td className="whitespace-nowrap px-2 py-1.5 text-xs">
                    {ok ? (
                      <span className="text-emerald-700">✓</span>
                    ) : (
                      <span className="text-amber-700" title="Soma dos sócios diferente do valor da nota">
                        falta {fmt(arred(n.valor - Object.values(n.alocacao).reduce((a, b) => a + (Number(b) || 0), 0)))}
                      </span>
                    )}
                    {!n.notaId && (
                      <button
                        title="Remover lançamento"
                        className="ml-2 text-foreground/40 hover:text-danger"
                        onClick={() => mudar((d) => void d.notas.splice(i, 1))}
                      >
                        ✕
                      </button>
                    )}
                  </td>
                </tr>
              );
            })}
            {notasVisiveis.length === 0 && (
              <tr>
                <td colSpan={socios.length + 7} className="px-2 py-6 text-center text-foreground/50">
                  {somenteSemDono ? "Todas as notas estão divididas." : "Nenhuma nota de saída nesta competência."}
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </Card>

      {/* ------------------------------------------------ fontes e observações */}
      <div className="grid gap-4 md:grid-cols-2 print:hidden">
        <Card className="p-4">
          <h3 className="mb-2 text-sm font-semibold text-foreground">Fontes</h3>
          <p className="mb-2 text-xs text-foreground/50">
            Nome que aparece no relatório. A classificação automática usa o tomador da nota; tomador pessoa física vai para
            Paciente PF.
          </p>
          <div className="flex flex-col gap-1">
            {dados.fontes.map((f, i) => (
              <div key={f.id} className="flex items-center gap-2">
                <input
                  value={f.nome}
                  onChange={(e) => mudar((d) => void (d.fontes[i].nome = e.target.value))}
                  className="h-8 flex-1 rounded-md border border-border bg-surface px-2 text-sm"
                />
                <label className="flex items-center gap-1 text-xs text-foreground/60">
                  <input
                    type="checkbox"
                    checked={f.recebidoDireto}
                    onChange={(e) => mudar((d) => void (d.fontes[i].recebidoDireto = e.target.checked))}
                  />
                  recebe na PF
                </label>
              </div>
            ))}
            <button
              className="mt-1 self-start text-xs font-medium text-brand hover:underline"
              onClick={() => {
                const nome = prompt("Nome da nova fonte:");
                if (nome?.trim())
                  mudar((d) => void d.fontes.push({ id: `f-${Date.now()}`, nome: nome.trim(), recebidoDireto: false }));
              }}
            >
              + fonte
            </button>
          </div>
        </Card>
        <Card className="p-4">
          <h3 className="mb-2 text-sm font-semibold text-foreground">Observações (saem no PDF)</h3>
          <textarea
            value={dados.observacoes}
            onChange={(e) => mudar((d) => void (d.observacoes = e.target.value))}
            rows={8}
            className="w-full rounded-lg border border-border bg-surface p-2 text-sm outline-none focus:border-brand"
          />
        </Card>
      </div>

      <ImpressaoAdelfos empresa={empresa} competencia={competencia} dados={dados} quadro={quadro} />
    </div>
  );
}

function LinhaTotal({
  rotulo,
  valores,
  total,
  socios,
  forte,
  destaque,
}: {
  rotulo: string;
  valores: Record<string, number>;
  total: number;
  socios: { id: string }[];
  forte?: boolean;
  destaque?: boolean;
}) {
  return (
    <tr className={cn("border-b border-border", forte && "font-semibold", destaque && "bg-brand/5")}>
      <td className="px-2 py-1.5">{rotulo}</td>
      {socios.map((s) => (
        <td key={s.id} className={cn(tdNum, "py-1.5", (valores[s.id] ?? 0) < 0 && "text-danger")}>
          {fmt(valores[s.id] ?? 0)}
        </td>
      ))}
      <td className={cn(tdNum, "py-1.5")}>{fmt(total)}</td>
      <td />
    </tr>
  );
}

function Aviso({ tom, children }: { tom: "info" | "alerta"; children: React.ReactNode }) {
  return (
    <div
      className={cn(
        "rounded-lg border px-3 py-2 text-sm",
        tom === "info" ? "border-sky-200 bg-sky-50 text-sky-900" : "border-amber-300 bg-amber-50 text-amber-900",
      )}
    >
      {children}
    </div>
  );
}
