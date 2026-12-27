"use client";

import { useState } from "react";
import { Alert } from "@/components/ui/Alert";
import { Button } from "@/components/ui/Button";

/** Passo a passo mostrado logo depois de gerar um código de instalação. */
export function CodigoInstalacao({ codigo, apelido }: { codigo: string; apelido?: string }) {
  const [copiado, setCopiado] = useState(false);
  return (
    <div className="flex flex-col gap-3">
      <Alert tone="warning">
        Código de instalação{apelido ? ` de "${apelido}"` : ""}: vale 30 minutos e serve uma vez só. Ele não aparece de novo; se
        perder, gere outro na lista abaixo.
      </Alert>
      <div className="flex flex-wrap items-center gap-3">
        <span className="rounded-lg border border-border bg-surface-muted px-4 py-2 font-mono text-2xl font-semibold tracking-widest text-foreground">
          {codigo}
        </span>
        <Button
          variant="secondary"
          onClick={() => {
            navigator.clipboard.writeText(codigo).then(() => setCopiado(true));
          }}
        >
          {copiado ? "Copiado" : "Copiar"}
        </Button>
      </div>
      <ol className="list-decimal space-y-1 pl-5 text-sm text-foreground/75">
        <li>
          Na máquina da pessoa, com o usuário dela no Windows, baixe o instalador:{" "}
          <a href="/agente/SomaAgente.exe" className="font-medium text-primary hover:underline">
            SomaAgente.exe
          </a>
          .
        </li>
        <li>
          Abra o arquivo. Se o Windows mostrar &quot;O Windows protegeu o computador&quot;, clique em &quot;Mais informações&quot; e
          depois em &quot;Executar assim mesmo&quot;.
        </li>
        <li>Digite o código acima e clique em Instalar. O ícone do agente aparece ao lado do relógio.</li>
      </ol>
    </div>
  );
}
