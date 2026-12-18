"use client";

import { EditarTomadorButton } from "@/components/EditarTomadorButton";
import Link from "next/link";
import { useActionState, useState } from "react";
import { Card } from "@/components/ui/Card";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";
import { Select } from "@/components/ui/Select";
import { Field } from "@/components/ui/Field";
import { Alert } from "@/components/ui/Alert";
import { aprovarEEmitirItem, descartarItem, salvarItem } from "@/lib/actions/pedidos-nota";
import { calcularRetencoes, lerPercentual, tomadorRetem } from "@/lib/retencoes-nota";
import { Selo, STATUS_ITEM } from "../status";

export type ItemView = {
  id: string;
  ordem: number;
  status: string;
  customer_id: string | null;
  tomador_documento: string | null;
  tomador_nome: string | null;
  service_id: string | null;
  valor: number | null;
  descricao: string | null;
  competencia: string | null;
  iss_retido: boolean | null;
  aliquota_iss: number | null;
  irrf_pct: number | null;
  csrf_pct: number | null;
  inss_pct: number | null;
  confianca: string | null;
  alertas: { codigo: string; mensagem: string }[];
  pergunta_ao_cliente: string | null;
  erro: string | null;
  dps_id: string | null;
};

type ServicoView = {
  id: string;
  nome: string;
  descricao: string | null;
  issRetido: boolean;
  issRate: number | null;
  irrf: number | null;
  csrf: number | null;
};

function pctTexto(v: number | string | null | undefined) {
  return v != null && v !== "" ? String(Number(v)).replace(".", ",") : "";
}

function formatMoney(v: number) {
  return v.toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
}

const ALERTA_FORTE = new Set(["EMPRESA_PELO_NOME", "EMPRESA_ESCOLHIDA_IA", "POSSIVEL_DUPLICIDADE", "VALOR_ACIMA_PADRAO", "TOMADOR_DIVERGENTE", "COMPETENCIA_FORA_DO_MES", "AUDIO_NAO_TRANSCRITO"]);

export function ItemRascunho({
  item,
  companyId,
  servicos,
  tomadores,
  hoje,
  simples,
  issAliquotaPadrao,
}: {
  item: ItemView;
  companyId: string | null;
  servicos: ServicoView[];
  tomadores: { id: string; nome: string; documento: string | null }[];
  hoje: string;
  simples: boolean;
  issAliquotaPadrao: number | null;
}) {
  const [sEmitir, emitir, emitindo] = useActionState(aprovarEEmitirItem, undefined);
  const [sSalvar, salvar, salvando] = useActionState(salvarItem, undefined);
  const [sDesc, descartar, descartando] = useActionState(descartarItem, undefined);
  const [valor, setValor] = useState(item.valor != null ? Number(item.valor).toFixed(2).replace(".", ",") : "");
  const descricaoDoServico = (id: string) => servicos.find((s) => s.id === id)?.descricao ?? "";
  const [servicoId, setServicoId] = useState(item.service_id ?? "");
  // Sem descrição da IA, já vem a descrição padrão do serviço (igual à tela
  // Emitir Nota); trocar o serviço troca a descrição se ela ainda era a padrão.
  const [descricao, setDescricao] = useState(item.descricao || descricaoDoServico(item.service_id ?? ""));
  const [descricaoAnterior, setDescricaoAnterior] = useState<string | null>(null);
  const [competencia, setCompetencia] = useState(item.competencia ?? hoje);
  const editavel = ["RASCUNHO", "ERRO"].includes(item.status);
  const estado = sEmitir ?? sSalvar ?? sDesc;

  // Tomador: do cadastro, ou novo com nome + CPF/CNPJ vindos da mensagem.
  const [tomadorId, setTomadorId] = useState(item.customer_id ?? "");
  const temTomadorNovo = Boolean(item.tomador_nome || item.tomador_documento);
  const [novoNome, setNovoNome] = useState(item.tomador_nome ?? "");
  const [novoDoc, setNovoDoc] = useState(item.tomador_documento ?? "");
  const [cadastrar, setCadastrar] = useState(temTomadorNovo);
  const digitosDoc = novoDoc.replace(/\D/g, "");
  const problemaDoc =
    !digitosDoc ? null : digitosDoc.length === 11 ? null : digitosDoc.length === 14 ? null : "CPF tem 11 dígitos e CNPJ, 14.";

  // Retenções: o que o pedido trouxe; o resto, o padrão do serviço (igual à
  // tela Emitir Nota). Trocar o serviço volta para o padrão do novo serviço.
  const padraoRet = (id: string) => {
    const sv = servicos.find((x) => x.id === id);
    return {
      issRetido: sv?.issRetido ?? false,
      aliquotaIss: pctTexto(sv?.issRate ?? issAliquotaPadrao),
      irrf: pctTexto(sv?.irrf),
      csrf: pctTexto(sv?.csrf),
    };
  };
  const ini = padraoRet(item.service_id ?? "");
  const [issRetido, setIssRetido] = useState(item.iss_retido ?? ini.issRetido);
  const [aliquotaIss, setAliquotaIss] = useState(item.aliquota_iss != null ? pctTexto(item.aliquota_iss) : ini.aliquotaIss);
  const [irrfPct, setIrrfPct] = useState(item.irrf_pct != null ? pctTexto(item.irrf_pct) : ini.irrf);
  const [csrfPct, setCsrfPct] = useState(item.csrf_pct != null ? pctTexto(item.csrf_pct) : ini.csrf);
  const [inssPct, setInssPct] = useState(pctTexto(item.inss_pct));
  const [enviarWhatsapp, setEnviarWhatsapp] = useState(true);

  const docTomador = tomadorId ? (tomadores.find((t) => t.id === tomadorId)?.documento ?? null) : novoDoc;
  const retem = tomadorRetem(docTomador);
  const valorNum = Number(valor.replace(/\./g, "").replace(",", ".")) || 0;
  const pcts = {
    aliquotaIss: lerPercentual(aliquotaIss),
    irrfPct: lerPercentual(irrfPct),
    csrfPct: lerPercentual(csrfPct),
    inssPct: lerPercentual(inssPct),
  };
  const pctInvalido = Object.values(pcts).some((v) => v != null && (Number.isNaN(v) || v < 0 || v > 100));
  const ok = (v: number | null) => (v == null || Number.isNaN(v) ? null : v);
  const retencoes = calcularRetencoes(valorNum, {
    issRetido: retem && issRetido,
    aliquotaIss: ok(pcts.aliquotaIss),
    irrfPct: retem ? ok(pcts.irrfPct) : null,
    csrfPct: retem ? ok(pcts.csrfPct) : null,
    inssPct: retem ? ok(pcts.inssPct) : null,
  });
  const faltaAliquotaIss = retem && issRetido && simples && !(pcts.aliquotaIss && pcts.aliquotaIss > 0);

  return (
    <Card className="flex flex-col gap-4 p-5">
      <div className="flex items-center justify-between gap-2">
        <h3 className="text-sm font-semibold text-foreground">Nota {item.ordem + 1}</h3>
        <div className="flex items-center gap-2">
          {item.confianca && editavel ? <span className="text-xs text-foreground/50">confiança {item.confianca.toLowerCase()}</span> : null}
          <Selo s={item.status} mapa={STATUS_ITEM} />
        </div>
      </div>

      {item.alertas?.length && editavel ? (
        <ul className="flex flex-col gap-1.5">
          {item.alertas.map((a, i) => (
            <li
              key={i}
              className={`rounded-md px-3 py-1.5 text-xs ${ALERTA_FORTE.has(a.codigo) ? "bg-warning-soft text-warning" : "bg-surface-muted text-foreground/70"}`}
            >
              {a.mensagem}
            </li>
          ))}
        </ul>
      ) : null}
      {item.erro ? <Alert>{item.erro}</Alert> : null}
      {item.pergunta_ao_cliente && editavel ? (
        <p className="rounded-md border border-border px-3 py-2 text-xs text-foreground/70">
          <span className="font-medium text-foreground">Perguntar ao cliente:</span> {item.pergunta_ao_cliente}
        </p>
      ) : null}

      <form action={emitir} className="flex flex-col gap-3">
        <input type="hidden" name="itemId" value={item.id} />
        <Field label="Tomador" htmlFor={`tomador-${item.id}`}>
          <Select
            id={`tomador-${item.id}`}
            name="customerId"
            value={tomadorId}
            onChange={(e) => setTomadorId(e.target.value)}
            disabled={!editavel}
          >
            <option value="">{temTomadorNovo ? "— tomador novo (abaixo) —" : "— escolher —"}</option>
            {tomadores.map((t) => (
              <option key={t.id} value={t.id}>
                {t.nome}
              </option>
            ))}
          </Select>
        </Field>
        {tomadorId && companyId ? (
          <EditarTomadorButton companyId={companyId} customerId={tomadorId} className="-mt-1 self-start text-xs font-medium text-brand hover:underline">
            Editar cadastro deste tomador (CEP, endereço, e-mail…)
          </EditarTomadorButton>
        ) : null}
        {!tomadorId && editavel ? (
          <div className="flex flex-col gap-3 rounded-lg border border-brand/30 bg-brand/5 p-3">
            <p className="text-xs font-medium text-foreground">
              Tomador novo{temTomadorNovo ? " (dados da mensagem do cliente)" : ""}: confira e ele é cadastrado ao emitir.
            </p>
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="Nome" htmlFor={`tnome-${item.id}`}>
                <Input id={`tnome-${item.id}`} name="tomadorNome" value={novoNome} onChange={(e) => setNovoNome(e.target.value)} />
              </Field>
              <Field label="CPF ou CNPJ" htmlFor={`tdoc-${item.id}`} hint={problemaDoc ?? undefined}>
                <Input id={`tdoc-${item.id}`} name="tomadorDocumento" inputMode="numeric" value={novoDoc} onChange={(e) => setNovoDoc(e.target.value)} />
              </Field>
            </div>
            <label className="flex items-center gap-2 text-xs text-foreground/80">
              <input type="checkbox" name="cadastrarTomador" value="1" checked={cadastrar} onChange={(e) => setCadastrar(e.target.checked)} />
              Cadastrar este tomador ao aprovar (CNPJ: completa endereço pela Receita)
            </label>
            {companyId ? (
              <Link href={`/admin/emissao-notas/${companyId}/tomadores/novo`} target="_blank" className="text-xs text-brand hover:underline">
                Prefiro cadastrar com todos os dados (abre em outra aba; depois recarregue)
              </Link>
            ) : null}
          </div>
        ) : null}

        <Field label="Serviço" htmlFor={`servico-${item.id}`}>
          <Select
            id={`servico-${item.id}`}
            name="serviceId"
            value={servicoId}
            onChange={(e) => {
              const novo = e.target.value;
              // Escolher o serviço traz a descrição padrão dele. Se havia outra
              // descrição (da IA ou digitada), ela fica guardada para "voltar".
              const padrao = descricaoDoServico(novo);
              if (padrao && padrao !== descricao) {
                if (descricao.trim() && descricao !== descricaoDoServico(servicoId)) setDescricaoAnterior(descricao);
                setDescricao(padrao);
              }
              setServicoId(novo);
              const p = padraoRet(novo);
              setIssRetido(p.issRetido);
              setAliquotaIss(p.aliquotaIss);
              setIrrfPct(p.irrf);
              setCsrfPct(p.csrf);
            }}
            disabled={!editavel}
          >
            <option value="">— escolher —</option>
            {servicos.map((s) => (
              <option key={s.id} value={s.id}>
                {s.nome}
              </option>
            ))}
          </Select>
        </Field>

        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Valor (R$)" htmlFor={`valor-${item.id}`}>
            <Input id={`valor-${item.id}`} name="valor" inputMode="decimal" value={valor} onChange={(e) => setValor(e.target.value)} disabled={!editavel} />
          </Field>
          <Field label="Data (competência)" htmlFor={`comp-${item.id}`} hint={competencia === hoje ? "Hoje" : undefined}>
            <Input
              id={`comp-${item.id}`}
              name="competencia"
              type="date"
              value={competencia}
              onChange={(e) => setCompetencia(e.target.value)}
              disabled={!editavel}
            />
          </Field>
        </div>

        <Field label="Descrição" htmlFor={`desc-${item.id}`} hint={!item.descricao && descricao ? "Descrição padrão do serviço" : undefined}>
          <textarea
            id={`desc-${item.id}`}
            name="descricao"
            value={descricao}
            onChange={(e) => setDescricao(e.target.value)}
            disabled={!editavel}
            rows={3}
            className="rounded-lg border border-border bg-surface px-3 py-2 text-sm text-foreground"
          />
        </Field>
        {descricaoAnterior && editavel ? (
          <div className="-mt-1 flex flex-wrap gap-3 text-xs">
            <button
              type="button"
              className="text-brand hover:underline"
              onClick={() => {
                setDescricao(descricaoAnterior);
                setDescricaoAnterior(null);
              }}
            >
              ↩ Voltar para a descrição anterior
            </button>
            <button
              type="button"
              className="text-brand hover:underline"
              onClick={() => {
                setDescricao(`${descricao.trim()} ${descricaoAnterior.trim()}`.trim());
                setDescricaoAnterior(null);
              }}
            >
              + Juntar com a descrição anterior
            </button>
          </div>
        ) : null}
        {companyId && editavel ? (
          <a
            href={`/admin/pedidos-nota/notas/${companyId}${novoNome || item.tomador_nome ? `?q=${encodeURIComponent(novoNome || item.tomador_nome || "")}` : ""}`}
            target="_blank"
            rel="noreferrer"
            className="-mt-1 self-start text-xs text-brand hover:underline"
          >
            Consultar notas já emitidas desta empresa ↗
          </a>
        ) : null}

        {servicoId && (tomadorId || digitosDoc) ? (
          <div className="flex flex-col gap-3 rounded-lg border border-border p-3">
            <p className="text-sm font-semibold text-foreground">Impostos retidos pelo tomador</p>
            {!retem ? (
              <p className="text-xs text-foreground/55">Tomador pessoa física: não há retenção. O líquido é o valor da nota.</p>
            ) : (
              <>
                <input type="hidden" name="retencoes" value="1" />
                <input type="hidden" name="issRetido" value={issRetido ? "1" : "0"} />
                <p className="-mt-2 text-xs text-foreground/55">
                  Já vem com o padrão do serviço{item.iss_retido != null ? " e o que a mensagem informou" : ""}. Mude só se este
                  tomador desconta algo diferente.
                </p>
                <label className="flex items-center gap-2 text-sm text-foreground">
                  <input
                    type="checkbox"
                    checked={issRetido}
                    onChange={(e) => setIssRetido(e.target.checked)}
                    disabled={!editavel}
                    className="h-4 w-4 rounded border-border accent-brand"
                  />
                  O tomador vai reter o ISS
                </label>
                <div className="grid grid-cols-2 gap-3">
                  {issRetido ? (
                    <Field
                      label={simples ? "Alíquota do ISS (%), obrigatória" : "Alíquota do ISS (%)"}
                      htmlFor={`aliq-${item.id}`}
                      hint={simples ? "No Simples, use a alíquota de ISS do DAS do mês." : undefined}
                    >
                      <Input id={`aliq-${item.id}`} name="aliquotaIss" inputMode="decimal" placeholder="2,00" value={aliquotaIss} onChange={(e) => setAliquotaIss(e.target.value)} disabled={!editavel} />
                    </Field>
                  ) : (
                    <input type="hidden" name="aliquotaIss" value={aliquotaIss} />
                  )}
                  <Field label="IRRF (%)" htmlFor={`irrf-${item.id}`}>
                    <Input id={`irrf-${item.id}`} name="irrfPct" inputMode="decimal" placeholder="0" value={irrfPct} onChange={(e) => setIrrfPct(e.target.value)} disabled={!editavel} />
                  </Field>
                  <Field label="PIS/COFINS/CSLL (%)" htmlFor={`csrf-${item.id}`}>
                    <Input id={`csrf-${item.id}`} name="csrfPct" inputMode="decimal" placeholder="0" value={csrfPct} onChange={(e) => setCsrfPct(e.target.value)} disabled={!editavel} />
                  </Field>
                  <Field label="INSS (%)" htmlFor={`inss-${item.id}`}>
                    <Input id={`inss-${item.id}`} name="inssPct" inputMode="decimal" placeholder="0" value={inssPct} onChange={(e) => setInssPct(e.target.value)} disabled={!editavel} />
                  </Field>
                </div>
              </>
            )}
            <div className="flex flex-col gap-1 border-t border-border pt-2 text-sm">
              <div className="flex justify-between text-foreground/60">
                <span>Valor da nota</span>
                <span>{formatMoney(valorNum)}</span>
              </div>
              {retencoes.total > 0 ? (
                <div className="flex justify-between text-foreground/60">
                  <span>Retido pelo tomador</span>
                  <span>− {formatMoney(retencoes.total)}</span>
                </div>
              ) : null}
              <div className="flex justify-between font-semibold text-foreground">
                <span>Líquido a receber</span>
                <span>{formatMoney(retencoes.liquido)}</span>
              </div>
            </div>
            {retem && pctInvalido ? <Alert tone="warning">Algum percentual está inválido. Use um número entre 0 e 100.</Alert> : null}
            {faltaAliquotaIss ? <Alert tone="warning">Informe a alíquota do ISS para reter o ISS no Simples.</Alert> : null}
          </div>
        ) : null}

        {editavel ? (
          <label className="flex items-center gap-2 text-sm text-foreground">
            <input
              type="checkbox"
              name="enviarWhatsapp"
              value="1"
              checked={enviarWhatsapp}
              onChange={(e) => setEnviarWhatsapp(e.target.checked)}
              className="h-4 w-4 rounded border-border accent-brand"
            />
            Enviar a nota ao cliente pelo WhatsApp
            {!enviarWhatsapp ? <span className="text-xs text-foreground/55">(a equipe manda por e-mail)</span> : null}
          </label>
        ) : null}

        {editavel ? (
          <div className="flex flex-wrap gap-2">
            <Button type="submit" loading={emitindo} disabled={emitindo || salvando || (retem && pctInvalido) || faltaAliquotaIss}>
              {enviarWhatsapp ? "Aprovar e emitir" : "Aprovar e emitir sem enviar"}
            </Button>
            <Button type="submit" formAction={salvar} variant="secondary" loading={salvando} disabled={emitindo || salvando}>
              Salvar sem emitir
            </Button>
            <Button type="submit" formAction={descartar} variant="ghost" loading={descartando} disabled={emitindo}>
              Descartar esta nota
            </Button>
          </div>
        ) : item.dps_id && companyId ? (
          <Link href={`/admin/emissao-notas/${companyId}/notas/${item.dps_id}`} className="text-sm text-brand hover:underline">
            Ver nota emitida →
          </Link>
        ) : null}
      </form>

      {estado?.error ? <Alert>{estado.error}</Alert> : estado?.ok ? <Alert tone="success">{estado.ok}</Alert> : null}
    </Card>
  );
}
