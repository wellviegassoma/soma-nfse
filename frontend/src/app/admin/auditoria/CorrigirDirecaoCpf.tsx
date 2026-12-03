"use client";

import { useState, useTransition } from "react";
import { Card } from "@/components/ui/Card";
import { Button } from "@/components/ui/Button";
import { Alert } from "@/components/ui/Alert";
import { formatarMoeda } from "@/lib/formatters";
import { corrigirDirecaoCpfAction, type ResultadoCorrecaoCpf } from "@/lib/actions/auditoria";
import { rotuloCompetencia } from "./formato";

/** Correção única das notas de CPF (Livro Caixa/CEI) gravadas como "direção indefinida". */
export function CorrigirDirecaoCpf() {
  const [pendente, iniciar] = useTransition();
  const [resultado, setResultado] = useState<ResultadoCorrecaoCpf | null>(null);
  const [erro, setErro] = useState<string | null>(null);

  const rodar = (aplicar: boolean, incluirFechadas = false, removerAlheias = false) => {
    const confirmacao = removerAlheias
      ? `Apagar ${resultado?.alheias ?? 0} nota(s) de outra empresa gravadas aqui? Elas continuam na empresa certa.`
      : incluirFechadas
      ? `Corrigir também as ${resultado?.saidasFechadas.length ?? 0} notas emitidas em competência FECHADA? Elas passam a contar no faturamento desses meses.`
      : "Corrigir a direção dessas notas? As emitidas em competência fechada não são alteradas.";
    if ((aplicar || removerAlheias) && !window.confirm(confirmacao)) return;
    setErro(null);
    iniciar(async () => {
      const r = await corrigirDirecaoCpfAction({ aplicar, incluirFechadas, removerAlheias });
      if ("error" in r) setErro(r.error);
      else setResultado(r.resultado);
    });
  };

  const aCorrigir = resultado ? resultado.entradas + resultado.saidasAbertas : 0;

  return (
    <Card className="flex flex-col gap-3 p-4">
      <div className="flex flex-wrap items-center gap-3">
        <div className="min-w-0 flex-1">
          <div className="text-sm font-medium text-foreground">Notas de CPF com direção indefinida</div>
          <p className="text-xs text-foreground/60">
            Notas de Livro Caixa/CEI gravadas antes da leitura do CPF. Simule primeiro: emitidas em competência fechada
            não são alteradas (mudariam o faturamento).
          </p>
        </div>
        <Button variant="secondary" loading={pendente} onClick={() => rodar(false)}>
          Simular
        </Button>
        <Button
          loading={pendente}
          disabled={!resultado || resultado.aplicado || aCorrigir === 0}
          onClick={() => rodar(true)}
        >
          Aplicar correção
        </Button>
        <Button
          variant="danger"
          loading={pendente}
          disabled={!resultado || resultado.aplicado || resultado.saidasFechadas.length === 0}
          onClick={() => rodar(true, true)}
        >
          Aplicar incluindo meses fechados
        </Button>
        <Button
          variant="danger"
          loading={pendente}
          disabled={!resultado || resultado.alheiasRemovidas || resultado.alheias === 0}
          onClick={() => rodar(false, false, true)}
        >
          Remover notas de outra empresa{resultado && resultado.alheias > 0 ? ` (${resultado.alheias})` : ""}
        </Button>
      </div>
      {erro ? <Alert>{erro}</Alert> : null}
      {resultado ? (
        <div className="flex flex-col gap-2 text-sm">
          <Alert tone={resultado.aplicado ? "success" : "warning"}>
            {resultado.aplicado ? "Corrigido. " : "Simulação (nada alterado). "}
            {resultado.analisadas} nota(s) indefinidas analisadas: {resultado.entradas} viram nota tomada,{" "}
            {resultado.saidasAbertas} viram nota emitida em competência aberta, {resultado.saidasFechadas.length}{" "}
            {resultado.fechadasAplicadas ? "emitidas em competência fechada (corrigidas também)" : "seriam emitidas em competência fechada (não alteradas)"} e {resultado.continuamIndefinidas} continuam indefinidas.
          </Alert>
          {resultado.alheiasRemovidas ? (
            <Alert tone="success">{resultado.alheias} nota(s) de outra empresa removidas.</Alert>
          ) : resultado.alheias > 0 ? (
            <div className="text-xs text-foreground/70">
              {resultado.alheias} indefinida(s) são de outra empresa: o documento da pessoa não está no XML e a mesma
              nota já existe na empresa certa.
            </div>
          ) : null}
          {resultado.empresasIndefinidas.length > 0 ? (
            <ul className="flex flex-col gap-1 text-xs text-foreground/80">
              {resultado.empresasIndefinidas.map((e, i) => (
                <li key={i}>
                  {e.empresa} · último NSU {e.ultimoNsu ?? "—"} · certificado: {e.certificado}
                </li>
              ))}
            </ul>
          ) : null}
          {resultado.indefinidas.length > 0 ? (
            <details className="text-xs text-foreground/80">
              <summary className="cursor-pointer">Ver as {resultado.indefinidas.length} que continuam indefinidas</summary>
              <ul className="mt-1 flex flex-col gap-1">
                {resultado.indefinidas.map((n, i) => (
                  <li key={i}>
                    {n.empresa} · Nº {n.numero ?? "—"} · {n.competencia ? rotuloCompetencia(n.competencia) : "—"} ·{" "}
                    {formatarMoeda(n.valor ?? 0)} · prestador {n.prestador ?? "—"} ({n.prestadorDoc ?? "sem doc"}) → tomador{" "}
                    {n.tomador ?? "—"} ({n.tomadorDoc ?? "sem doc"}){n.semXml ? " · sem XML" : ""}
                    {n.ondeAparece ? ` · CPF em: ${n.ondeAparece}` : ""}
                    {` · origem ${n.origem ?? "—"}${n.nsu != null ? ` NSU ${n.nsu}` : ""} · gravada em ${n.gravadaEm ? n.gravadaEm.slice(0, 10) : "—"}`}
                    {n.tambemEm.length > 0 ? ` · também em: ${n.tambemEm.join(", ")}` : " · não está em outra empresa"}
                  </li>
                ))}
              </ul>
            </details>
          ) : null}
          {resultado.saidasFechadas.length > 0 ? (
            <ul className="flex flex-col gap-1 text-xs text-foreground/80">
              {resultado.saidasFechadas.map((s, i) => (
                <li key={i}>
                  {s.empresa} · Nº {s.numero ?? "—"} · {s.competencia ? rotuloCompetencia(s.competencia) : "—"} ·{" "}
                  {formatarMoeda(s.valor ?? 0)}
                </li>
              ))}
            </ul>
          ) : null}
        </div>
      ) : null}
    </Card>
  );
}
