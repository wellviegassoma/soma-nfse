"use client";

import { useActionState, useState } from "react";
import { Button } from "@/components/ui/Button";
import { salvarRegraVig } from "@/lib/actions/vigilancia";
import type { RegraMunicipio, TipoCiclo } from "@/lib/vigilancia-regras";

const cls = "h-9 rounded-md border border-border bg-surface px-2 text-sm";

export function RegraForm({
  tipo = "VIGILANCIA",
  ibge,
  nome,
  uf,
  regra,
}: {
  tipo?: TipoCiclo;
  ibge: string;
  nome: string;
  uf: string | null;
  regra: RegraMunicipio | null;
}) {
  const [estado, acao, salvando] = useActionState(salvarRegraVig, undefined);
  const [modo, setModo] = useState<string>(regra?.modo ?? "AFAZER");
  return (
    <form action={acao} className="grid grid-cols-2 gap-3 text-xs sm:grid-cols-5">
      <input type="hidden" name="ibge" value={ibge} />
      <input type="hidden" name="tipo" value={tipo} />
      <input type="hidden" name="nome" value={nome} />
      <input type="hidden" name="uf" value={uf ?? ""} />
      <label className="col-span-2 flex flex-col gap-1">
        Como vence
        <select name="modo" value={modo} onChange={(e) => setModo(e.target.value)} className={cls}>
          <option value="AFAZER">A definir</option>
          <option value="DATA_FIXA">Data fixa todo ano (ex.: 30/04)</option>
          <option value="MESES_APOS_EMISSAO">Meses após a emissão (cada cliente tem a sua data)</option>
          <option value="INDETERMINADO">Indeterminado (não vence)</option>
          {tipo === "ALVARA" && <option value="VALIDADE_PROPRIA">Validade própria (a escrita em cada alvará)</option>}
        </select>
      </label>
      {modo === "DATA_FIXA" && (
        <>
          <label className="flex flex-col gap-1">
            Dia
            <input name="dia" type="number" min={1} max={31} defaultValue={regra?.dia ?? ""} className={cls} />
          </label>
          <label className="flex flex-col gap-1">
            Mês
            <input name="mes" type="number" min={1} max={12} defaultValue={regra?.mes ?? ""} className={cls} />
          </label>
        </>
      )}
      {modo === "MESES_APOS_EMISSAO" && (
        <label className="flex flex-col gap-1">
          Meses
          <input name="meses" type="number" min={1} max={120} defaultValue={regra?.meses ?? 12} className={cls} />
        </label>
      )}
      {modo !== "AFAZER" && (
        <>
          <label className="flex flex-col gap-1">
            Começar com (dias antes)
            <input name="antecedencia" type="number" min={0} max={365} defaultValue={regra?.antecedencia_dias ?? 60} className={cls} />
          </label>
          <label className="flex items-center gap-2 self-end pb-2">
            <input type="checkbox" name="temTaxa" defaultChecked={regra?.tem_taxa ?? false} />
            Tem taxa
          </label>
          <label className="col-span-2 flex flex-col gap-1 sm:col-span-5">
            Observação
            <input name="observacao" defaultValue={regra?.observacao ?? ""} className={cls} />
          </label>
        </>
      )}
      <div className="col-span-2 flex items-center gap-3 sm:col-span-5">
        <Button type="submit" loading={salvando} className="h-9">
          Salvar
        </Button>
        {estado && <span className={estado.ok ? "text-success" : "text-danger"}>{estado.ok ? estado.mensagem : estado.erro}</span>}
      </div>
    </form>
  );
}
