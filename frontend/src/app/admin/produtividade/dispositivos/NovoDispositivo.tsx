"use client";

import { useState, useTransition } from "react";
import { criarDispositivo } from "@/lib/actions/produtividade";
import { Card } from "@/components/ui/Card";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";
import { Select } from "@/components/ui/Select";
import { Alert } from "@/components/ui/Alert";

/**
 * Cadastra a máquina e mostra, uma única vez, o config.json que vai ao lado
 * do SomaAgente.exe. O token não fica guardado em lugar nenhum além dali.
 */
export function NovoDispositivo({ equipe }: { equipe: { id: string; nome: string }[] }) {
  const [userId, setUserId] = useState("");
  const [apelido, setApelido] = useState("");
  const [erro, setErro] = useState<string | null>(null);
  const [config, setConfig] = useState<string | null>(null);
  const [copiado, setCopiado] = useState(false);
  const [pendente, iniciar] = useTransition();

  function criar() {
    setErro(null);
    setCopiado(false);
    iniciar(async () => {
      const r = await criarDispositivo({ userId, apelido });
      if (r.error || !r.token) {
        setErro(r.error ?? "Não consegui criar o dispositivo.");
        return;
      }
      setConfig(JSON.stringify({ url: `${window.location.origin}/api/produtividade/ingest`, token: r.token }, null, 2));
      setApelido("");
      setUserId("");
    });
  }

  return (
    <Card className="flex flex-col gap-3 p-4">
      <h2 className="text-sm font-semibold text-foreground/70">Nova máquina</h2>
      <div className="flex flex-wrap items-end gap-3">
        <label className="flex min-w-[220px] flex-1 flex-col gap-1 text-xs text-foreground/60">
          Pessoa que usa
          <Select value={userId} onChange={(e) => setUserId(e.target.value)}>
            <option value="">Escolha…</option>
            {equipe.map((p) => (
              <option key={p.id} value={p.id}>
                {p.nome}
              </option>
            ))}
          </Select>
        </label>
        <label className="flex min-w-[220px] flex-1 flex-col gap-1 text-xs text-foreground/60">
          Nome da máquina
          <Input value={apelido} onChange={(e) => setApelido(e.target.value)} placeholder="Ex.: Notebook Dell do fiscal" maxLength={80} />
        </label>
        <Button onClick={criar} loading={pendente} disabled={!userId || apelido.trim().length < 2}>
          Gerar token
        </Button>
      </div>
      {erro && <Alert>{erro}</Alert>}
      {config && (
        <div className="flex flex-col gap-2">
          <Alert tone="warning">
            Copie agora: este token não aparece de novo. Salve o texto abaixo como <code>config.json</code> na mesma pasta do{" "}
            <code>SomaAgente.exe</code>.
          </Alert>
          <pre className="overflow-x-auto rounded-lg border border-border bg-surface-muted p-3 text-xs">{config}</pre>
          <div>
            <Button
              variant="secondary"
              onClick={() => {
                navigator.clipboard.writeText(config).then(() => setCopiado(true));
              }}
            >
              {copiado ? "Copiado" : "Copiar"}
            </Button>
          </div>
        </div>
      )}
    </Card>
  );
}
