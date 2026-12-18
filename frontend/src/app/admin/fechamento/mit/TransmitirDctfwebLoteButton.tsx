"use client";

import { useState } from "react";
import { Button } from "@/components/ui/Button";
import { Alert } from "@/components/ui/Alert";
import { marcarDctfwebNewtonAction } from "@/lib/actions/newton";

type Empresa = { id: string; nome: string };

// Encerrar o MIT não basta: a declaração da DCTFWeb criada por ele fica
// "Em andamento" até ser transmitida, e enquanto isso a guia não sai
// (caso da Santos e Santos, 12/2026). Mesmo passo do card da empresa e do
// Newton — e marca no Newton, pra ele não tentar transmitir de novo.
export function TransmitirDctfwebLoteButton({ competencia, empresas }: { competencia: string; empresas: Empresa[] }) {
  const [confirmando, setConfirmando] = useState(false);
  const [rodando, setRodando] = useState(false);
  const [indice, setIndice] = useState(0);
  const [empresaAtual, setEmpresaAtual] = useState<string | null>(null);
  const [resumo, setResumo] = useState<{ sucessos: number; falhas: string[] } | null>(null);
  const [ano, mes] = competencia.split("-");

  async function rodar() {
    setRodando(true);
    setResumo(null);
    let sucessos = 0;
    const falhas: string[] = [];

    for (let i = 0; i < empresas.length; i++) {
      const empresa = empresas[i];
      setIndice(i + 1);
      setEmpresaAtual(empresa.nome);
      try {
        const resposta = await fetch(`/admin/empresas/${empresa.id}/integra-contador/dctfweb/transmitir/${ano}/${mes}`, {
          method: "POST",
        });
        const corpo = await resposta.json().catch(() => null);
        if (!resposta.ok) {
          falhas.push(`${empresa.nome}: ${corpo?.error ?? `HTTP ${resposta.status}`}`);
          continue;
        }
        await marcarDctfwebNewtonAction({ companyId: empresa.id, competencia }).catch(() => null);
        sucessos += 1;
      } catch {
        falhas.push(`${empresa.nome}: sem resposta`);
      }
    }

    setResumo({ sucessos, falhas });
    setEmpresaAtual(null);
    setRodando(false);
    setConfirmando(false);
  }

  return (
    <div className="flex flex-col gap-2">
      {!confirmando && (
        <Button
          type="button"
          variant="danger"
          loading={rodando}
          onClick={() => setConfirmando(true)}
          disabled={empresas.length === 0}
        >
          Transmitir DCTFWeb ({empresas.length})
        </Button>
      )}

      {confirmando && (
        <Alert tone="danger">
          <div className="flex flex-col gap-3">
            <span>
              Isso vai <strong>transmitir oficialmente</strong> a DCTFWeb de{" "}
              <strong>{empresas.length} empresa(s)</strong> com MIT já encerrado, competência {competencia}. A
              DCTFWeb junta o MIT e a folha do eSocial e é ela que libera a guia. Confirma?
            </span>
            <div className="flex gap-2">
              <Button variant="danger" loading={rodando} onClick={rodar}>
                Sim, transmitir
              </Button>
              <Button variant="ghost" onClick={() => setConfirmando(false)}>
                Cancelar
              </Button>
            </div>
          </div>
        </Alert>
      )}

      {rodando && (
        <p className="text-xs text-foreground/60">
          {indice}/{empresas.length} — {empresaAtual}
        </p>
      )}

      {resumo && (
        <Alert tone={resumo.falhas.length === 0 ? "success" : "warning"}>
          {resumo.sucessos} DCTFWeb transmitida(s) — agora é só baixar as guias.
          {resumo.falhas.length > 0 && (
            <span className="mt-1 block">
              {resumo.falhas.length} com falha: {resumo.falhas.join("; ")}.
            </span>
          )}
        </Alert>
      )}
    </div>
  );
}
