"use client";

import { useMemo, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Card } from "@/components/ui/Card";
import { Button } from "@/components/ui/Button";
import { Alert } from "@/components/ui/Alert";
import { cn } from "@/lib/cn";
import { formatarDataHora, formatarMoeda, formatarPercentual } from "@/lib/formatters";
import { aprovarPendenciasAction, recusarPendenciasAction } from "@/lib/actions/auditoria";
import type { ImpactoMes, LadoPendencia, PainelAuditoria, StatusPendencia } from "@/lib/auditoria";
import { rotuloCompetencia } from "./formato";

type Pendencia = PainelAuditoria["pendencias"][number];

const ORIGEM: Record<string, string> = {
  sincronizacao: "Busca automática (ADN)",
  importado_manual: "XML importado",
  emitido_sistema: "Emitida pelo sistema",
};

function Diferenca({ antes, depois, formato }: { antes: number; depois: number; formato: (n: number) => string }) {
  const delta = depois - antes;
  const mudou = Math.abs(delta) > 0.004;
  return (
    <span className="whitespace-nowrap">
      <span className="text-foreground/50">{formato(antes)}</span>
      {" → "}
      <span className={cn("font-medium", mudou ? (delta > 0 ? "text-danger" : "text-success") : "text-foreground")}>
        {formato(depois)}
      </span>
    </span>
  );
}

const pct = (n: number) => formatarPercentual(n, 2);

// Faixa e selo de cada lado, do ponto de vista do cliente.
const ESTILO_LADO: Record<LadoPendencia, { faixa: string; selo: string; nota: string; cancelamento: string }> = {
  emitidas: {
    faixa: "border-l-4 border-l-success",
    selo: "bg-success-soft text-success",
    nota: "Emitida pelo cliente",
    cancelamento: "Cancelamento de nota emitida pelo cliente",
  },
  tomadas: {
    faixa: "border-l-4 border-l-brand",
    selo: "bg-brand-soft text-brand",
    nota: "Tomada pelo cliente",
    cancelamento: "Cancelamento de nota tomada pelo cliente",
  },
  conferir: {
    faixa: "border-l-4 border-l-warning",
    selo: "bg-warning-soft text-warning",
    nota: "Cliente não é prestador nem tomador",
    cancelamento: "Cancelamento (cliente não é prestador nem tomador)",
  },
};

/** Quem prestou e quem contratou, com o cliente marcado. */
function PapelDoCliente({ p, lado }: { p: Pendencia; lado: LadoPendencia }) {
  const cliente = p.empresa.nome;
  if (lado === "emitidas") {
    return (
      <div className="text-sm text-foreground">
        O cliente <strong>prestou</strong> o serviço para <strong>{p.tomadorNome ?? "tomador não informado"}</strong>
        <span className="text-foreground/60"> · entra no faturamento</span>
        <div className="text-xs text-foreground/60">
          Prestador: {cliente} (cliente) → Tomador: {p.tomadorNome ?? "—"}
        </div>
      </div>
    );
  }
  if (lado === "tomadas") {
    return (
      <div className="text-sm text-foreground">
        O cliente <strong>contratou</strong> o serviço de <strong>{p.prestadorNome ?? "prestador não informado"}</strong>
        <span className="text-foreground/60"> · não muda o faturamento</span>
        <div className="text-xs text-foreground/60">
          Prestador: {p.prestadorNome ?? "—"} → Tomador: {cliente} (cliente)
        </div>
      </div>
    );
  }
  return (
    <div className="text-sm text-foreground">
      Prestador: <strong>{p.prestadorNome ?? "—"}</strong> → Tomador: <strong>{p.tomadorNome ?? "—"}</strong>
      <div className="text-xs text-foreground/60">
        O documento do cliente não está em nenhum dos dois lados (pode ser destinatário ou intermediário).
      </div>
    </div>
  );
}

function TabelaImpacto({ meses, simples }: { meses: ImpactoMes[]; simples: boolean }) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-xs">
        <thead className="text-left text-foreground/50">
          <tr>
            <th className="py-1 pr-3 font-medium">Competência</th>
            <th className="py-1 pr-3 font-medium">Faturamento do mês</th>
            {simples ? (
              <>
                <th className="py-1 pr-3 font-medium">RBT12</th>
                <th className="py-1 pr-3 font-medium">Fator R</th>
                <th className="py-1 pr-3 font-medium">Anexo · alíquota</th>
                <th className="py-1 pr-3 font-medium">DAS calculado</th>
                <th className="py-1 pr-3 font-medium">DAS transmitido</th>
              </>
            ) : null}
          </tr>
        </thead>
        <tbody>
          {meses.map((m) => (
            <tr key={m.competencia} className="border-t border-border">
              <td className="py-1 pr-3">
                {rotuloCompetencia(m.competencia)}
                {m.mesDaNota ? <span className="ml-1 text-foreground/50">(mês da nota)</span> : null}
                {m.manual ? (
                  <span className="ml-1 text-warning" title="Faturamento manual prevalece sobre as notas neste mês">
                    manual
                  </span>
                ) : null}
              </td>
              <td className="py-1 pr-3">
                <Diferenca antes={m.faturamentoAntes} depois={m.faturamentoDepois} formato={formatarMoeda} />
              </td>
              {simples ? (
                <>
                  <td className="py-1 pr-3">
                    <Diferenca antes={m.rbt12Antes ?? 0} depois={m.rbt12Depois ?? 0} formato={formatarMoeda} />
                  </td>
                  <td className="py-1 pr-3">
                    {m.fatorRAntes == null && m.fatorRDepois == null ? (
                      "—"
                    ) : (
                      <Diferenca antes={m.fatorRAntes ?? 0} depois={m.fatorRDepois ?? 0} formato={pct} />
                    )}
                  </td>
                  <td className="py-1 pr-3 whitespace-nowrap">
                    {m.anexoAntes === m.anexoDepois ? m.anexoDepois : `${m.anexoAntes} → ${m.anexoDepois}`} ·{" "}
                    <Diferenca antes={m.aliquotaAntes ?? 0} depois={m.aliquotaDepois ?? 0} formato={pct} />
                  </td>
                  <td className="py-1 pr-3">
                    <Diferenca antes={m.dasAntes ?? 0} depois={m.dasDepois ?? 0} formato={formatarMoeda} />
                  </td>
                  <td className="py-1 pr-3 whitespace-nowrap">
                    {m.dasTransmitido == null ? (
                      <span className="text-foreground/40">—</span>
                    ) : (
                      <>
                        {formatarMoeda(m.dasTransmitido)}
                        {Math.abs(m.dasTransmitido - (m.dasDepois ?? 0)) > 0.01 ? (
                          <span className="ml-1 font-medium text-danger">
                            dif. {formatarMoeda((m.dasDepois ?? 0) - m.dasTransmitido)}
                          </span>
                        ) : null}
                      </>
                    )}
                  </td>
                </>
              ) : null}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function PendenciasLista({
  pendencias,
  status,
  lado,
}: {
  pendencias: Pendencia[];
  status: StatusPendencia;
  lado: LadoPendencia;
}) {
  const router = useRouter();
  const [selecionadas, setSelecionadas] = useState<Set<string>>(new Set());
  const [observacao, setObservacao] = useState("");
  const [mensagem, setMensagem] = useState<{ tom: "success" | "danger"; texto: string } | null>(null);
  const [pendente, iniciar] = useTransition();
  const aberta = status === "pendente";
  const [empresaFiltro, setEmpresaFiltro] = useState("");

  // Empresas que aparecem na lista, com quantas notas cada uma tem.
  const empresas = useMemo(() => {
    const mapa = new Map<string, { id: string; rotulo: string; qtd: number }>();
    for (const p of pendencias) {
      const atual = mapa.get(p.companyId);
      if (atual) atual.qtd += 1;
      else
        mapa.set(p.companyId, {
          id: p.companyId,
          rotulo: `${p.empresa.codigoCliente ? `${p.empresa.codigoCliente} — ` : ""}${p.empresa.nome}`,
          qtd: 1,
        });
    }
    return [...mapa.values()].sort((a, b) => b.qtd - a.qtd || a.rotulo.localeCompare(b.rotulo, "pt-BR"));
  }, [pendencias]);

  // Depois de aprovar todas de uma empresa ela some da lista: volta a mostrar todas.
  const filtroAtivo = empresas.some((e) => e.id === empresaFiltro) ? empresaFiltro : "";
  const visiveis = filtroAtivo ? pendencias.filter((p) => p.companyId === filtroAtivo) : pendencias;

  // Trocar o filtro limpa a seleção: nunca aprovar/recusar o que não está na tela.
  const trocarFiltro = (id: string) => {
    setEmpresaFiltro(id);
    setSelecionadas(new Set());
  };

  const alternar = (id: string) =>
    setSelecionadas((s) => {
      const n = new Set(s);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });

  const decidir = (acao: "aprovar" | "recusar", ids: string[]) => {
    if (ids.length === 0) return;
    const texto =
      acao === "aprovar"
        ? `Aprovar ${ids.length} nota(s)? As que ainda não estão no sistema entram no faturamento e mudam os números dos meses fechados mostrados; as que já estão (canceladas) ficam só registradas como cientes.`
        : `Recusar ${ids.length} nota(s)? Elas não entram no sistema.`;
    if (!window.confirm(texto)) return;
    setMensagem(null);
    iniciar(async () => {
      const r =
        acao === "aprovar"
          ? await aprovarPendenciasAction({ ids, observacao: observacao || undefined })
          : await recusarPendenciasAction({ ids, observacao });
      if ("error" in r) setMensagem({ tom: "danger", texto: r.error });
      else {
        setMensagem({ tom: "success", texto: r.mensagem ?? "Feito." });
        setSelecionadas(new Set());
        setObservacao("");
        router.refresh();
      }
    });
  };

  return (
    <div className="flex flex-col gap-4">
      {empresas.length > 1 ? (
        <div className="flex flex-wrap items-end gap-2">
          <label className="flex flex-col gap-1 text-xs text-foreground/60">
            Filtrar por empresa
            <select
              className="h-10 min-w-72 rounded-lg border border-border bg-surface px-3 text-sm text-foreground"
              value={filtroAtivo}
              onChange={(e) => trocarFiltro(e.target.value)}
            >
              <option value="">Todas as empresas ({pendencias.length})</option>
              {empresas.map((e) => (
                <option key={e.id} value={e.id}>
                  {e.rotulo} ({e.qtd})
                </option>
              ))}
            </select>
          </label>
          {filtroAtivo ? (
            <Button variant="ghost" onClick={() => trocarFiltro("")}>
              Limpar filtro
            </Button>
          ) : null}
        </div>
      ) : null}
      {aberta ? (
        <Card className="sticky top-28 z-[5] flex flex-wrap items-end gap-3 p-3">
          <label className="flex items-center gap-2 text-sm">
            <input
              type="checkbox"
              checked={visiveis.length > 0 && selecionadas.size === visiveis.length}
              onChange={(e) => setSelecionadas(e.target.checked ? new Set(visiveis.map((p) => p.id)) : new Set())}
            />
            {filtroAtivo ? "Selecionar todas desta empresa nesta aba" : "Selecionar todas desta aba"} ({selecionadas.size}/
            {visiveis.length})
          </label>
          <label className="flex min-w-64 flex-1 flex-col gap-1 text-xs text-foreground/60">
            Observação (obrigatória para recusar)
            <input
              className="h-10 rounded-lg border border-border bg-surface px-3 text-sm text-foreground"
              value={observacao}
              onChange={(e) => setObservacao(e.target.value)}
              placeholder="Ex.: DAS de outubro retificado / nota emitida por engano, cliente vai cancelar"
            />
          </label>
          <Button
            loading={pendente}
            disabled={selecionadas.size === 0}
            onClick={() => decidir("aprovar", visiveis.filter((p) => selecionadas.has(p.id)).map((p) => p.id))}
          >
            Aprovar selecionadas
          </Button>
          <Button
            variant="danger"
            loading={pendente}
            disabled={selecionadas.size === 0 || observacao.trim().length < 5}
            onClick={() => decidir("recusar", visiveis.filter((p) => selecionadas.has(p.id)).map((p) => p.id))}
          >
            Recusar selecionadas
          </Button>
        </Card>
      ) : null}
      {mensagem ? <Alert tone={mensagem.tom}>{mensagem.texto}</Alert> : null}

      {visiveis.map((p) => {
        const simples = p.empresa.regime === "SIMPLES_NACIONAL";
        const estilo = ESTILO_LADO[lado];
        return (
          <Card key={p.id} className={cn("flex flex-col gap-3 p-4", estilo.faixa)}>
            <div className="flex flex-wrap items-start gap-3">
              {aberta ? (
                <input
                  type="checkbox"
                  className="mt-1"
                  checked={selecionadas.has(p.id)}
                  onChange={() => alternar(p.id)}
                  aria-label="Selecionar"
                />
              ) : null}
              <div className="flex min-w-0 flex-1 flex-col gap-1">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-semibold text-foreground">
                    {p.empresa.codigoCliente ? `${p.empresa.codigoCliente} — ` : ""}
                    {p.empresa.nome}
                  </span>
                  <span className={cn("rounded-full px-2.5 py-0.5 text-xs font-semibold", estilo.selo)}>
                    {p.tipo === "cancelamento" ? estilo.cancelamento : estilo.nota}
                  </span>
                  {p.cancelada || p.motivoCancelamento ? (
                    <span className="rounded-full bg-danger-soft px-2 py-0.5 text-xs font-medium text-danger">
                      Nota cancelada
                    </span>
                  ) : null}
                  {aberta && p.jaNoSistema ? (
                    <span className="rounded-full bg-success-soft px-2 py-0.5 text-xs font-medium text-success">
                      Já no sistema — sem impacto
                    </span>
                  ) : null}
                  <span className="text-xs text-foreground/50">
                    {p.empresa.regime?.replaceAll("_", " ").toLowerCase() ?? "regime não informado"}
                  </span>
                </div>
                <PapelDoCliente p={p} lado={lado} />
                <div className="text-sm text-foreground/80">
                  Nº {p.numero ?? "—"} · competência <strong>{rotuloCompetencia(p.competencia)}</strong> (fechada até{" "}
                  {rotuloCompetencia(p.empresa.fechadoAte)}) · {formatarMoeda(p.valorServico ?? 0)}
                </div>
                {p.tomadorNoIntermediario ? (
                  <div className="text-xs font-medium text-warning">
                    Cliente no campo “intermediário”, sem tomador: conta como nota tomada, mas o prestador deveria
                    corrigir a nota.
                  </div>
                ) : null}
                <div className="text-xs text-foreground/50">
                  Emitida em {p.dataEmissao ? formatarDataHora(p.dataEmissao) : "—"} · {ORIGEM[p.origem] ?? p.origem} ·
                  retida em {formatarDataHora(p.detectadaEm)} · chave {p.chaveAcesso}
                  {p.motivoCancelamento ? ` · motivo: ${p.motivoCancelamento}` : ""}
                </div>
                {!aberta ? (
                  <div className="text-xs text-foreground/70">
                    {status === "aprovada" ? "Aprovada" : "Recusada"} por {p.decididoPorNome ?? "—"} em{" "}
                    {p.decididoEm ? formatarDataHora(p.decididoEm) : "—"}
                    {p.observacao ? ` — “${p.observacao}”` : ""}
                  </div>
                ) : null}
              </div>
              <div className="flex gap-2">
                <a
                  href={`/admin/auditoria/${p.id}/pdf`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex h-10 items-center rounded-lg border border-border px-3 text-sm font-medium text-foreground hover:bg-surface-muted"
                  title="Abre o PDF da nota (DANFSe) em outra aba"
                >
                  Ver PDF
                </a>
              {aberta ? (
                <>
                  <Button variant="secondary" loading={pendente} onClick={() => decidir("aprovar", [p.id])}>
                    {p.jaNoSistema ? "Ciente" : "Aprovar"}
                  </Button>
                  {p.jaNoSistema ? null : (
                  <Button
                    variant="ghost"
                    loading={pendente}
                    disabled={observacao.trim().length < 5}
                    title={observacao.trim().length < 5 ? "Escreva o motivo na observação acima" : undefined}
                    onClick={() => decidir("recusar", [p.id])}
                  >
                    Recusar
                  </Button>
                  )}
                </>
              ) : null}
              </div>
            </div>

            {aberta && p.impacto ? (
              <div className="flex flex-col gap-2 rounded-lg bg-surface-muted/50 p-3">
                <div className="text-xs font-medium uppercase tracking-wide text-foreground/50">
                  Impacto se aprovar (antes → depois)
                </div>
                {p.impacto.aviso ? <p className="text-xs text-foreground/70">{p.impacto.aviso}</p> : null}
                {p.impacto.meses.length > 0 ? <TabelaImpacto meses={p.impacto.meses} simples={simples} /> : null}
                {p.impacto.trimestre ? (
                  <div className="text-xs">
                    Faturamento do {p.impacto.trimestre.rotulo}:{" "}
                    <Diferenca antes={p.impacto.trimestre.antes} depois={p.impacto.trimestre.depois} formato={formatarMoeda} />
                  </div>
                ) : null}
              </div>
            ) : null}
          </Card>
        );
      })}
    </div>
  );
}
