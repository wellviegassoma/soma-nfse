"use client";

import { useState, useTransition } from "react";
import { criarDispositivo } from "@/lib/actions/produtividade";
import { Card } from "@/components/ui/Card";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";
import { Select } from "@/components/ui/Select";
import { Alert } from "@/components/ui/Alert";
import { CodigoInstalacao } from "./CodigoInstalacao";

/**
 * Cadastra a máquina e mostra, uma única vez, o código de instalação que a
 * pessoa digita no SomaAgente.exe.
 */
export function NovoDispositivo({ equipe }: { equipe: { id: string; nome: string }[] }) {
  const [userId, setUserId] = useState("");
  const [apelido, setApelido] = useState("");
  const [erro, setErro] = useState<string | null>(null);
  const [codigo, setCodigo] = useState<{ codigo: string; apelido: string } | null>(null);
  const [pendente, iniciar] = useTransition();

  function criar() {
    setErro(null);
    iniciar(async () => {
      const r = await criarDispositivo({ userId, apelido });
      if (r.error || !r.codigo) {
        setErro(r.error ?? "Não consegui criar o dispositivo.");
        return;
      }
      setCodigo({ codigo: r.codigo, apelido: apelido.trim() });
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
          Gerar código de instalação
        </Button>
      </div>
      {erro && <Alert>{erro}</Alert>}
      {codigo && <CodigoInstalacao codigo={codigo.codigo} apelido={codigo.apelido} />}
    </Card>
  );
}
