"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Card } from "@/components/ui/Card";
import { Button } from "@/components/ui/Button";
import { Alert } from "@/components/ui/Alert";
import { definirFechamentoAction } from "@/lib/actions/auditoria";
import { rotuloCompetencia } from "./formato";

type Excecao = { companyId: string; nome: string; fechadoAte: string };

const inputClasse = "h-10 rounded-lg border border-border bg-surface px-3 text-sm text-foreground";

export function TravaCompetencias({
  global,
  excecoes,
  podeEditar,
  empresas,
}: {
  global: string | null;
  excecoes: Excecao[];
  podeEditar: boolean;
  empresas: { id: string; nome: string }[];
}) {
  const router = useRouter();
  const [pendente, iniciar] = useTransition();
  const [erro, setErro] = useState<string | null>(null);
  const [globalNovo, setGlobalNovo] = useState(global ?? "");
  const [empresaNova, setEmpresaNova] = useState("");
  const [dataEmpresa, setDataEmpresa] = useState("");

  const salvar = (companyId: string | null, fechadoAte: string | null, confirmacao: string) => {
    if (!window.confirm(confirmacao)) return;
    setErro(null);
    iniciar(async () => {
      const r = await definirFechamentoAction({ companyId, fechadoAte });
      if ("error" in r) setErro(r.error);
      else router.refresh();
    });
  };

  return (
    <Card className="flex flex-col gap-4 p-4">
      <div className="flex flex-wrap items-end gap-6">
        <div>
          <div className="text-xs font-medium uppercase tracking-wide text-foreground/50">Fechado até (todas as empresas)</div>
          <div className="text-2xl font-semibold text-foreground">{global ? rotuloCompetencia(global) : "Trava desligada"}</div>
        </div>
        {podeEditar ? (
          <div className="flex flex-wrap items-end gap-2">
            <label className="flex flex-col gap-1 text-xs text-foreground/60">
              Nova data de fechamento
              <input
                type="month"
                className={inputClasse}
                value={globalNovo}
                onChange={(e) => setGlobalNovo(e.target.value)}
              />
            </label>
            <Button
              variant="secondary"
              loading={pendente}
              disabled={!globalNovo || globalNovo === global}
              onClick={() =>
                salvar(
                  null,
                  globalNovo,
                  `Fechar todas as empresas até ${rotuloCompetencia(globalNovo)}? Notas dessas competências passam a ir para a Auditoria.`,
                )
              }
            >
              Salvar
            </Button>
            {global ? (
              <Button
                variant="ghost"
                loading={pendente}
                onClick={() =>
                  salvar(null, null, "Desligar a trava? Notas de qualquer competência voltam a entrar direto no faturamento.")
                }
              >
                Desligar
              </Button>
            ) : null}
          </div>
        ) : (
          <p className="text-xs text-foreground/50">Só o Super Admin muda a data de fechamento.</p>
        )}
      </div>

      <div className="flex flex-col gap-2">
        <div className="text-sm font-medium text-foreground">Exceções por empresa</div>
        {excecoes.length === 0 ? (
          <p className="text-sm text-foreground/50">Nenhuma — todas seguem a data global.</p>
        ) : (
          <ul className="flex flex-col gap-1 text-sm">
            {excecoes.map((e) => (
              <li key={e.companyId} className="flex items-center gap-3">
                <span className="text-foreground">{e.nome}</span>
                <span className="text-foreground/60">fechada até {rotuloCompetencia(e.fechadoAte)}</span>
                {podeEditar ? (
                  <button
                    type="button"
                    className="text-xs text-danger hover:underline"
                    disabled={pendente}
                    onClick={() => salvar(e.companyId, null, `Remover a exceção de ${e.nome}? Ela volta a seguir a data global.`)}
                  >
                    remover
                  </button>
                ) : null}
              </li>
            ))}
          </ul>
        )}
        {podeEditar ? (
          <div className="flex flex-wrap items-end gap-2">
            <label className="flex flex-col gap-1 text-xs text-foreground/60">
              Empresa
              <select className={inputClasse} value={empresaNova} onChange={(e) => setEmpresaNova(e.target.value)}>
                <option value="">Escolha…</option>
                {empresas.map((e) => (
                  <option key={e.id} value={e.id}>
                    {e.nome}
                  </option>
                ))}
              </select>
            </label>
            <label className="flex flex-col gap-1 text-xs text-foreground/60">
              Fechada até
              <input type="month" className={inputClasse} value={dataEmpresa} onChange={(e) => setDataEmpresa(e.target.value)} />
            </label>
            <Button
              variant="secondary"
              loading={pendente}
              disabled={!empresaNova || !dataEmpresa}
              onClick={() => {
                const nome = empresas.find((e) => e.id === empresaNova)?.nome ?? "a empresa";
                salvar(empresaNova, dataEmpresa, `Fechar ${nome} até ${rotuloCompetencia(dataEmpresa)} (no lugar da data global)?`);
              }}
            >
              Adicionar exceção
            </Button>
          </div>
        ) : null}
      </div>
      {erro ? <Alert>{erro}</Alert> : null}
    </Card>
  );
}
