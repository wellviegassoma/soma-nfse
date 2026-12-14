"use client";

import { useMemo, useState } from "react";
import { receitaLivroCaixaAnual, type AnaliseReforma, type LivroCaixa } from "@/lib/reforma-tributaria/analise";
import { PainelAnalise } from "./PainelAnalise";
import { Card } from "@/components/ui/Card";
import { Input } from "@/components/ui/Input";
import { Select } from "@/components/ui/Select";
import { Field } from "@/components/ui/Field";
import { cn } from "@/lib/cn";
import { formatarMoeda, formatarPercentual } from "@/lib/formatters";
import {
  NOME_REGIME,
  consolidarLivroCaixa,
  fatorR,
  melhorCenario,
  percentualHospitalarDe,
  regimeAtualSimulado,
  simularTodos,
  type Cenario,
  type EntradaSimulacao,
} from "@/lib/reforma-tributaria/motor";
import {
  ALIQUOTAS_REFERENCIA,
  ANOS_SIMULACAO,
  OPCOES_REDUCAO,
  type AnoSimulacao,
} from "@/lib/reforma-tributaria/parametros";
import type { TaxRegime } from "@/lib/types";

type CampoNumero = "receitaAnual" | "salariosAnual" | "proLaboreAnual" | "fgtsAnual";
type CampoPct = "aliquotaIss" | "custosCreditaveisPct" | "percentualB2b";

export function SimuladorEmpresa({
  companyId,
  taxRegime,
  inicial,
  sistema,
  analise,
  textoCliente,
  mesesLivroCaixa,
  folhaInformada,
  equiparacaoCadastro,
  naturezaSemEquiparacao,
}: {
  companyId: string;
  taxRegime: TaxRegime | null;
  inicial: EntradaSimulacao;
  sistema: EntradaSimulacao;
  analise: AnaliseReforma | null;
  textoCliente: string | null;
  mesesLivroCaixa: string[]; // "YYYY-MM", mais antigo primeiro
  folhaInformada: boolean;
  equiparacaoCadastro: boolean;
  naturezaSemEquiparacao: string | null;
}) {
  const [base, setE] = useState<EntradaSimulacao>(inicial);
  const [ano, setAno] = useState<AnoSimulacao>(2027);
  const [livroCaixa, setLivroCaixa] = useState<LivroCaixa>(
    analise?.livroCaixa ?? { tem: false, mediaMensal: null, meses: {} },
  );
  const regimeAtual = regimeAtualSimulado(taxRegime);

  const lc = receitaLivroCaixaAnual(livroCaixa);
  // `e` = dados editados + receita do livro caixa (somada à da PJ no motor).
  const e = useMemo(() => ({ ...base, receitaLivroCaixaAnual: lc.anual }), [base, lc.anual]);

  const porAno = useMemo(
    () => ANOS_SIMULACAO.map((a) => ({ ano: a, cenarios: simularTodos(e, a) })),
    [e],
  );
  const cenarios = porAno.find((p) => p.ano === ano)!.cenarios;
  const melhor = melhorCenario(cenarios);
  const atual = regimeAtual ? cenarios.find((c) => c.regime === regimeAtual)! : null;
  const atualHoje = regimeAtual ? porAno[0].cenarios.find((c) => c.regime === regimeAtual)! : null;
  const fr = fatorR(consolidarLivroCaixa(e));
  const aliq = ALIQUOTAS_REFERENCIA[ano];

  const num = (campo: CampoNumero) => ({
    value: Math.round(base[campo] * 100) / 100,
    onChange: (ev: React.ChangeEvent<HTMLInputElement>) =>
      setE((s) => ({ ...s, [campo]: Math.max(0, Number(ev.target.value) || 0) })),
  });
  const pct = (campo: CampoPct) => ({
    value: Math.round(base[campo] * 10000) / 100,
    onChange: (ev: React.ChangeEvent<HTMLInputElement>) =>
      setE((s) => ({ ...s, [campo]: Math.min(100, Math.max(0, Number(ev.target.value) || 0)) / 100 })),
  });

  return (
    <div className="flex flex-col gap-6">
      <Card className="p-6">
        <div className="mb-4 flex items-center justify-between">
          <h2 className="text-sm font-semibold text-foreground">Dados do cliente (12 meses)</h2>
          <button
            type="button"
            onClick={() => setE(sistema)}
            className="text-xs font-medium text-brand hover:underline"
          >
            Voltar aos dados do sistema
          </button>
        </div>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-5">
          <Field label="Receita anual (R$)" htmlFor="receita">
            <Input id="receita" type="number" step="1000" {...num("receitaAnual")} />
          </Field>
          <CampoEquiparacao
            base={base}
            sistema={sistema}
            setE={setE}
            equiparacaoCadastro={equiparacaoCadastro}
            naturezaSemEquiparacao={naturezaSemEquiparacao}
          />
          <Field label="Salários (R$/ano)" htmlFor="sal" hint={folhaInformada ? undefined : "Sem folha no sistema"}>
            <Input id="sal" type="number" step="1000" {...num("salariosAnual")} />
          </Field>
          <Field label="Pró-labore (R$/ano)" htmlFor="pl">
            <Input id="pl" type="number" step="1000" {...num("proLaboreAnual")} />
          </Field>
          <Field label="FGTS (R$/ano)" htmlFor="fgts">
            <Input id="fgts" type="number" step="100" {...num("fgtsAnual")} />
          </Field>
          <Field
            label="ISS fora do Simples (%)"
            htmlFor="iss"
            hint={e.issFixoAnual != null ? `ISS fixo: ${formatarMoeda(e.issFixoAnual)}/ano` : undefined}
          >
            <Input id="iss" type="number" step="0.5" disabled={e.issFixoAnual != null} {...pct("aliquotaIss")} />
          </Field>
          <Field label="Redução CBS/IBS (cClassTrib)" htmlFor="red">
            <Select
              id="red"
              value={String(e.reducaoCbsIbs)}
              onChange={(ev) => setE((s) => ({ ...s, reducaoCbsIbs: Number(ev.target.value) }))}
            >
              {OPCOES_REDUCAO.map((o) => (
                <option key={o.valor} value={o.valor}>
                  {o.rotulo}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Compras com crédito (% receita)" htmlFor="custos" hint="Aluguel, software, insumos de PJ do regime regular">
            <Input id="custos" type="number" step="0.5" {...pct("custosCreditaveisPct")} />
          </Field>
          <Field label="Receita de clientes PJ (%)" htmlFor="b2b" hint="Clientes que aproveitam crédito de CBS/IBS">
            <Input id="b2b" type="number" step="5" {...pct("percentualB2b")} />
          </Field>
          <Field
            label="Anexo do Simples"
            htmlFor="fr"
            hint={
              e.anexoIV
                ? "Anexo IV: INSS patronal fora do DAS (GPS sobre a folha)"
                : fr != null
                  ? `Folha ÷ receita = ${formatarPercentual(fr)} → Anexo ${!e.sujeitoFatorR || fr >= 0.28 ? "III" : "V"}`
                  : undefined
            }
          >
            <Select
              id="fr"
              value={e.anexoIV ? "4" : e.sujeitoFatorR ? "1" : "0"}
              onChange={(ev) =>
                setE((s) => ({ ...s, anexoIV: ev.target.value === "4", sujeitoFatorR: ev.target.value === "1" }))
              }
            >
              <option value="0">Anexo III (não sujeito ao Fator R)</option>
              <option value="1">Fator R (Anexo III ou V)</option>
              <option value="4">Anexo IV (ex.: advocacia)</option>
            </Select>
          </Field>
        </div>
      </Card>

      <PainelLivroCaixa
        livroCaixa={livroCaixa}
        setLivroCaixa={setLivroCaixa}
        meses={mesesLivroCaixa}
        lc={lc}
        receitaPj={base.receitaAnual}
      />

      <div className="flex flex-wrap gap-1 border-b border-border">
        {ANOS_SIMULACAO.map((a) => (
          <button
            key={a}
            type="button"
            onClick={() => setAno(a)}
            className={cn(
              "border-b-2 px-3 py-2 text-sm font-medium",
              a === ano ? "border-brand text-brand" : "border-transparent text-foreground/55 hover:text-foreground",
            )}
          >
            {a}
          </button>
        ))}
        <span className="ml-auto self-center text-xs text-foreground/55">
          CBS {formatarPercentual(aliq.cbs, 2)} + IBS {formatarPercentual(aliq.ibsUf + aliq.ibsMun, 2)}
          {aliq.oficial ? " · oficial" : " · estimativa"}
        </span>
      </div>

      <Recomendacao ano={ano} atual={atual} atualHoje={atualHoje} melhor={melhor} regimeAtual={regimeAtual} />

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
        {cenarios.map((c) => (
          <CartaoCenario
            key={c.regime}
            c={c}
            atual={c.regime === regimeAtual}
            melhor={melhor?.regime === c.regime}
            mostrarCredito={e.percentualB2b > 0}
          />
        ))}
      </div>

      <Card className="overflow-x-auto">
        <div className="px-4 pt-4 text-sm font-semibold text-foreground">Linha do tempo da transição — carga efetiva/ano</div>
        <table className="mt-2 w-full min-w-[760px] text-sm">
          <thead>
            <tr className="border-b border-border text-left text-xs text-foreground/55">
              <th className="px-4 py-2 font-medium">Regime</th>
              {porAno.map((p) => (
                <th key={p.ano} className="px-3 py-2 text-right font-medium">
                  {p.ano}
                  {!ALIQUOTAS_REFERENCIA[p.ano].oficial && <span className="text-warning">*</span>}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {(["SIMPLES", "SIMPLES_HIBRIDO", "LUCRO_PRESUMIDO"] as const).map((r) => (
              <tr key={r} className="border-b border-border/60 last:border-0">
                <td className="px-4 py-2 font-medium text-foreground">
                  {NOME_REGIME[r]}
                  {r === regimeAtual && <span className="ml-1 text-xs text-foreground/45">(atual)</span>}
                </td>
                {porAno.map((p) => {
                  const c = p.cenarios.find((x) => x.regime === r)!;
                  const ehMelhor = melhorCenario(p.cenarios)?.regime === r;
                  return (
                    <td
                      key={p.ano}
                      className={cn(
                        "px-3 py-2 text-right tabular-nums",
                        ehMelhor && "font-semibold text-success",
                        !c.elegivel && "text-foreground/30",
                      )}
                    >
                      {c.elegivel ? formatarMoeda(c.cargaEfetiva) : "—"}
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
        <p className="px-4 pb-4 pt-2 text-xs text-foreground/50">
          Verde = menor carga no ano. * alíquota estimada (a base oficial da Receita só tem 2026 até o Senado fixar a de
          referência). ISS cai 10 p.p./ano de 2029 a 2032 e acaba em 2033.
        </p>
      </Card>

      <PainelAnalise
        companyId={companyId}
        textoCliente={textoCliente}
        analise={analise}
        regimeAtual={regimeAtual}
        ano={ano}
        sugestao={melhor && regimeAtual ? (melhor.regime === regimeAtual ? "SEM_MUDANCA" : "COM_MUDANCA") : null}
        mudancaSugerida={melhor && melhor.regime !== regimeAtual ? melhor.regime : null}
        rotuloMelhor={melhor && melhor.regime !== regimeAtual ? NOME_REGIME[melhor.regime] : null}
        montarDados={() => ({
          temLivroCaixa: livroCaixa.tem,
          livroCaixaMediaMensal: livroCaixa.mediaMensal,
          livroCaixaMeses: livroCaixa.meses,
          entrada: {
            receitaAnual: base.receitaAnual,
            receitaHospitalarAnual: base.receitaHospitalarAnual,
            percentualHospitalar: base.percentualHospitalar,
            salariosAnual: base.salariosAnual,
            proLaboreAnual: base.proLaboreAnual,
            fgtsAnual: base.fgtsAnual,
            sujeitoFatorR: base.sujeitoFatorR,
            anexoIV: Boolean(base.anexoIV),
            aliquotaIss: base.aliquotaIss,
            reducaoCbsIbs: base.reducaoCbsIbs,
            custosCreditaveisPct: base.custosCreditaveisPct,
            percentualB2b: base.percentualB2b,
          },
        })}
      />

      <Checklist2027 regimeAtual={regimeAtual} />
    </div>
  );
}

function rotuloMes(m: string) {
  const [a, mm] = m.split("-");
  return `${mm}/${a}`;
}

function PainelLivroCaixa({
  livroCaixa,
  setLivroCaixa,
  meses,
  lc,
  receitaPj,
}: {
  livroCaixa: LivroCaixa;
  setLivroCaixa: React.Dispatch<React.SetStateAction<LivroCaixa>>;
  meses: string[];
  lc: ReturnType<typeof receitaLivroCaixaAnual>;
  receitaPj: number;
}) {
  const origem =
    lc.origem === "meses+media"
      ? `${lc.mesesInformados} mês(es) informados + média nos demais`
      : lc.origem === "meses"
        ? `${lc.mesesInformados} mês(es) informados, projetado para 12`
        : lc.origem === "media"
          ? "média mensal × 12"
          : "nada informado ainda";
  return (
    <Card className="p-6">
      <label className="flex items-center gap-2 text-sm font-semibold text-foreground">
        <input
          type="checkbox"
          className="h-4 w-4 accent-[var(--brand)]"
          checked={livroCaixa.tem}
          onChange={(ev) => setLivroCaixa((s) => ({ ...s, tem: ev.target.checked }))}
        />
        Sócio tem livro caixa na pessoa física (carnê-leão)
      </label>
      <p className="mt-1 text-xs text-foreground/55">
        Para quem fatura parte pela PJ e parte na PF: a receita do livro caixa é somada à da PJ na simulação, como se
        tudo passasse a ser faturado pela empresa (muda a faixa do Simples, o Fator R e todos os tributos).
      </p>
      {livroCaixa.tem && (
        <div className="mt-4 flex flex-col gap-4">
          <div className="w-[260px]">
            <Field label="Faturamento médio mensal (R$)" htmlFor="lcmedia" hint="Usado nos meses não informados abaixo">
              <Input
                id="lcmedia"
                type="number"
                step="100"
                min={0}
                value={livroCaixa.mediaMensal ?? ""}
                onChange={(ev) =>
                  setLivroCaixa((s) => ({
                    ...s,
                    mediaMensal: ev.target.value === "" ? null : Math.max(0, Number(ev.target.value) || 0),
                  }))
                }
              />
            </Field>
          </div>
          <div>
            <div className="mb-2 text-sm font-medium text-foreground">Ou mês a mês (opcional)</div>
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-4 lg:grid-cols-6">
              {meses.map((m) => (
                <Field key={m} label={rotuloMes(m)} htmlFor={`lc-${m}`}>
                  <Input
                    id={`lc-${m}`}
                    type="number"
                    step="100"
                    min={0}
                    value={livroCaixa.meses[m] ?? ""}
                    onChange={(ev) =>
                      setLivroCaixa((s) => {
                        const novos = { ...s.meses };
                        const v = Number(ev.target.value);
                        if (ev.target.value === "" || !(v > 0)) delete novos[m];
                        else novos[m] = v;
                        return { ...s, meses: novos };
                      })
                    }
                  />
                </Field>
              ))}
            </div>
          </div>
          <div className="rounded-lg bg-brand-soft px-4 py-3 text-sm text-foreground">
            Livro caixa: <strong>{formatarMoeda(lc.anual)}/ano</strong> ({origem}) · PJ {formatarMoeda(receitaPj)} ·{" "}
            <strong>receita simulada {formatarMoeda(receitaPj + lc.anual)}</strong>
          </div>
        </div>
      )}
    </Card>
  );
}

function Recomendacao({
  ano,
  atual,
  atualHoje,
  melhor,
  regimeAtual,
}: {
  ano: AnoSimulacao;
  atual: Cenario | null;
  atualHoje: Cenario | null;
  melhor: Cenario | null;
  regimeAtual: ReturnType<typeof regimeAtualSimulado>;
}) {
  if (!melhor) return null;
  const economia = atual ? atual.cargaEfetiva - melhor.cargaEfetiva : 0;
  const trocar = atual != null && melhor.regime !== regimeAtual && economia > 0.005;
  return (
    <Card className={cn("p-5", trocar ? "border-success/40 bg-success-soft" : "")}>
      <div className="grid gap-4 sm:grid-cols-3">
        <div>
          <div className="text-xs text-foreground/55">Hoje (2026, regime atual)</div>
          <div className="text-lg font-semibold text-foreground">{atualHoje ? formatarMoeda(atualHoje.total) : "—"}</div>
        </div>
        <div>
          <div className="text-xs text-foreground/55">{ano} no regime atual</div>
          <div className="text-lg font-semibold text-foreground">{atual ? formatarMoeda(atual.total) : "—"}</div>
          {atual && atualHoje && atualHoje.total > 0 && (
            <div className={cn("text-xs", atual.total > atualHoje.total ? "text-danger" : "text-success")}>
              {atual.total >= atualHoje.total ? "+" : "−"}
              {formatarMoeda(Math.abs(atual.total - atualHoje.total))} vs. hoje
            </div>
          )}
        </div>
        <div>
          <div className="text-xs text-foreground/55">Melhor opção em {ano}</div>
          <div className="text-lg font-semibold text-foreground">{NOME_REGIME[melhor.regime]}</div>
          <div className="text-xs text-foreground/60">
            {!regimeAtual
              ? "Sem regime de PJ atual para comparar (pessoa física, Lucro Real ou não informado)"
              : trocar
                ? `Economia estimada de ${formatarMoeda(economia)}/ano`
                : "Manter o regime atual"}
          </div>
        </div>
      </div>
    </Card>
  );
}

function CartaoCenario({
  c,
  atual,
  melhor,
  mostrarCredito,
}: {
  c: Cenario;
  atual: boolean;
  melhor: boolean;
  mostrarCredito: boolean;
}) {
  return (
    <Card className={cn("flex flex-col p-5", melhor && "ring-2 ring-success/50", !c.elegivel && "opacity-60")}>
      <div className="flex items-start justify-between gap-2">
        <div className="text-sm font-semibold text-foreground">{NOME_REGIME[c.regime]}</div>
        <div className="flex gap-1">
          {atual && <span className="rounded-full bg-brand-soft px-2 py-0.5 text-xs font-medium text-brand">atual</span>}
          {melhor && <span className="rounded-full bg-success-soft px-2 py-0.5 text-xs font-medium text-success">melhor</span>}
        </div>
      </div>
      {!c.elegivel ? (
        <p className="mt-3 text-sm text-foreground/60">{c.motivoInelegivel}</p>
      ) : (
        <>
          <div className="mt-2 text-2xl font-semibold text-foreground">{formatarMoeda(c.total)}</div>
          <div className="text-xs text-foreground/55">{formatarPercentual(c.aliquotaEfetiva, 2)} da receita</div>
          <ul className="mt-4 flex flex-col gap-1.5 text-sm">
            {c.componentes.map((k) => (
              <li key={k.rotulo} className="flex justify-between gap-3">
                <span
                  className={cn(
                    "text-foreground/70",
                    k.destaque === "novo" && "text-brand",
                    k.destaque === "saindo" && "text-warning",
                  )}
                >
                  {k.rotulo}
                </span>
                <span className="tabular-nums">{formatarMoeda(k.valor)}</span>
              </li>
            ))}
          </ul>
          <div className="mt-4 border-t border-border pt-3 text-xs text-foreground/60">
            <div className="flex justify-between">
              <span>Crédito gerado ao cliente PJ</span>
              <span className="tabular-nums">{formatarMoeda(c.creditoGeradoCliente)}</span>
            </div>
            {mostrarCredito && (
              <div className="mt-1 flex justify-between font-medium text-foreground">
                <span>Carga efetiva (− crédito aproveitado)</span>
                <span className="tabular-nums">{formatarMoeda(c.cargaEfetiva)}</span>
              </div>
            )}
          </div>
          {c.avisos.length > 0 && (
            <ul className="mt-3 list-disc pl-4 text-xs text-foreground/50">
              {c.avisos.map((a) => (
                <li key={a}>{a}</li>
              ))}
            </ul>
          )}
        </>
      )}
    </Card>
  );
}

const CHECKLIST_COMUM = [
  "Cadastro de serviços: conferir CST, cClassTrib e cIndOp de cada serviço (aba Serviços da empresa) — é o que define a redução de CBS/IBS e o local do IBS.",
  "NFS-e: grupo IBSCBS preenchido; CBS/IBS calculados “por fora” (não compõem a base de IRPJ/CSLL nem do ISS a partir de 2027). Conferir no DANFSe gerado.",
  "Preço: CBS/IBS são destacados por fora — revisar tabela de preços e propostas, principalmente para clientes PJ.",
  "Contratos longos: incluir cláusula de reequilíbrio pela troca de PIS/COFINS por CBS (LC 214, art. 378).",
  "Fornecedores: preferir quem está no regime regular (crédito cheio); Simples puro gera crédito pequeno.",
  "Fluxo de caixa: preparar para o split payment (recolhimento na liquidação do pagamento).",
  "Imposto Seletivo começa em 2027, mas só para bens prejudiciais à saúde/meio ambiente — em regra não atinge prestadores de serviço.",
  "Retenções federais (IRRF, CSRF 4,65%) continuam; a parte de PIS/COFINS da CSRF muda com a extinção — acompanhar normas da RFB.",
];

const CHECKLIST_SIMPLES = [
  "Decidir: CBS/IBS dentro do DAS (puro) ou por fora (híbrido). Híbrido compensa quando a maior parte da receita vem de PJ que aproveita crédito.",
  "PGDAS-D 2027: a fatia de PIS/COFINS vira CBS; conferir a segregação de receitas e o código de atividade (cAtivSN) na nota.",
  "Troca para o Lucro Presumido só vale para o ano todo: opção na 1ª DARF de IRPJ/CSLL do ano (exclusão do Simples comunicada até janeiro).",
];

const CHECKLIST_PRESUMIDO = [
  "PIS/COFINS acabam na competência 12/2026: última EFD-Contribuições; tirar as rubricas do sistema a partir de 01/2027.",
  "Apuração de CBS/IBS com crédito: guardar notas de compras com CBS/IBS destacado — viram crédito financeiro.",
  "Voltar para o Simples: opção até o último dia útil de janeiro, sem débitos com a RFB/PGFN e dentro do limite de R$ 4,8 mi.",
  "Receita acima de R$ 5 mi: presunção +10% sobre o excedente (LC 224/2025).",
];

function Checklist2027({ regimeAtual }: { regimeAtual: ReturnType<typeof regimeAtualSimulado> }) {
  const especificos =
    regimeAtual === "SIMPLES" ? CHECKLIST_SIMPLES : regimeAtual === "LUCRO_PRESUMIDO" ? CHECKLIST_PRESUMIDO : [];
  return (
    <Card className="p-6">
      <h2 className="text-sm font-semibold text-foreground">Checklist 2027 — o que conferir na nota e no sistema</h2>
      <ol className="mt-3 list-decimal space-y-1.5 pl-5 text-sm text-foreground/75">
        {[...especificos, ...CHECKLIST_COMUM].map((item) => (
          <li key={item}>{item}</li>
        ))}
      </ol>
      <p className="mt-4 text-xs text-foreground/50">
        Simulação sem efeito vinculante (Portaria Cotec nº 342/2026). Confirmar com o contador responsável antes de
        orientar o cliente.
      </p>
    </Card>
  );
}

// Equiparação hospitalar (Lei 9.249/95 art. 15 §1º III "a"): marcação + % da
// receita, para qualquer empresa — inclusive do Simples, para simular a saída
// para o Presumido com presunção 8% (IRPJ) / 12% (CSLL) na fatia equiparada.
function CampoEquiparacao({
  base,
  sistema,
  setE,
  equiparacaoCadastro,
  naturezaSemEquiparacao,
}: {
  base: EntradaSimulacao;
  sistema: EntradaSimulacao;
  setE: React.Dispatch<React.SetStateAction<EntradaSimulacao>>;
  equiparacaoCadastro: boolean;
  naturezaSemEquiparacao: string | null;
}) {
  const pctAtual = percentualHospitalarDe(base);
  const pctNotas = percentualHospitalarDe({ ...sistema, percentualHospitalar: undefined });
  const ligado = pctAtual > 0;
  const fmt = (v: number) => `${(v * 100).toLocaleString("pt-BR", { maximumFractionDigits: 1 })}%`;
  const hint = naturezaSemEquiparacao
    ? undefined
    : pctNotas > 0
      ? `Notas marcadas: ${fmt(pctNotas)} · só afeta o Presumido`
      : equiparacaoCadastro
        ? "Marcada no cadastro, sem notas marcadas — informe o % · só afeta o Presumido"
        : "Só afeta o Presumido (presunção 8% IRPJ / 12% CSLL)";
  return (
    <Field label="Equiparação hospitalar" htmlFor="hosp" hint={hint}>
      <div className="flex items-center gap-2">
        <label className="flex h-10 shrink-0 cursor-pointer items-center gap-1.5 text-sm text-foreground">
          <input
            type="checkbox"
            checked={ligado}
            onChange={(ev) =>
              setE((s) => ({ ...s, percentualHospitalar: ev.target.checked ? pctNotas || 1 : 0 }))
            }
            className="h-4 w-4 accent-brand"
          />
          Tem
        </label>
        <div className="relative flex-1">
          <Input
            id="hosp"
            type="number"
            step="5"
            min={0}
            max={100}
            disabled={!ligado}
            value={Math.round(pctAtual * 1000) / 10}
            onChange={(ev) =>
              setE((s) => ({
                ...s,
                percentualHospitalar: Math.min(Math.max(Number(ev.target.value) || 0, 0), 100) / 100,
              }))
            }
            className="pr-8"
          />
          <span className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-sm text-foreground/50">%</span>
        </div>
      </div>
      {naturezaSemEquiparacao && (
        <p className="mt-1 text-xs font-medium text-danger">
          Natureza {naturezaSemEquiparacao}: a equiparação exige sociedade empresária — precisa transformar antes.
        </p>
      )}
    </Field>
  );
}
