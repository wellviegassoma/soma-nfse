"use client";

import { useState, useTransition } from "react";
import { salvarConfiguracao } from "@/lib/actions/produtividade";
import type { ConfigProdutividade } from "@/lib/produtividade";
import { Card } from "@/components/ui/Card";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";
import { Alert } from "@/components/ui/Alert";

const DIAS = [
  { n: 1, rotulo: "Seg" },
  { n: 2, rotulo: "Ter" },
  { n: 3, rotulo: "Qua" },
  { n: 4, rotulo: "Qui" },
  { n: 5, rotulo: "Sex" },
  { n: 6, rotulo: "Sáb" },
  { n: 7, rotulo: "Dom" },
];

export function FormConfiguracao({ inicial }: { inicial: ConfigProdutividade }) {
  const [c, setC] = useState({
    ...inicial,
    expediente_inicio: inicial.expediente_inicio.slice(0, 5),
    expediente_fim: inicial.expediente_fim.slice(0, 5),
  });
  const [erro, setErro] = useState<string | null>(null);
  const [salvo, setSalvo] = useState(false);
  const [pendente, iniciar] = useTransition();

  const numero = (campo: keyof ConfigProdutividade) => (e: React.ChangeEvent<HTMLInputElement>) => {
    setSalvo(false);
    setC((a) => ({ ...a, [campo]: Number(e.target.value) }));
  };

  function salvar() {
    setErro(null);
    setSalvo(false);
    iniciar(async () => {
      const r = await salvarConfiguracao({
        expediente_inicio: c.expediente_inicio,
        expediente_fim: c.expediente_fim,
        expediente_dias: c.expediente_dias,
        almoco_minutos: c.almoco_minutos,
        ocioso_segundos: c.ocioso_segundos,
        print_ativo: c.print_ativo,
        print_primeiro_s: c.print_primeiro_s,
        print_intervalo_s: c.print_intervalo_s,
        print_max_dia: c.print_max_dia,
      });
      if (r.error) setErro(r.error);
      else setSalvo(true);
    });
  }

  const rotulo = "flex flex-col gap-1 text-xs text-foreground/60";
  return (
    <div className="flex max-w-3xl flex-col gap-4">
      <Card className="flex flex-col gap-4 p-4">
        <h2 className="text-sm font-semibold text-foreground/80">Expediente</h2>
        <div className="flex flex-wrap items-end gap-3">
          <label className={rotulo}>
            Início
            <Input type="time" value={c.expediente_inicio} onChange={(e) => setC((a) => ({ ...a, expediente_inicio: e.target.value }))} className="w-32" />
          </label>
          <label className={rotulo}>
            Fim
            <Input type="time" value={c.expediente_fim} onChange={(e) => setC((a) => ({ ...a, expediente_fim: e.target.value }))} className="w-32" />
          </label>
          <label className={rotulo}>
            Almoço previsto (min)
            <Input type="number" min={0} max={240} value={c.almoco_minutos} onChange={numero("almoco_minutos")} className="w-32" />
          </label>
          <label className={rotulo}>
            Ocioso depois de (s)
            <Input type="number" min={30} max={3600} value={c.ocioso_segundos} onChange={numero("ocioso_segundos")} className="w-32" />
          </label>
        </div>
        <div className="flex flex-wrap gap-2">
          {DIAS.map((d) => {
            const marcado = c.expediente_dias.includes(d.n);
            return (
              <label key={d.n} className="flex cursor-pointer items-center gap-1.5 rounded-lg border border-border px-3 py-1.5 text-sm">
                <input
                  type="checkbox"
                  checked={marcado}
                  onChange={() =>
                    setC((a) => ({
                      ...a,
                      expediente_dias: marcado ? a.expediente_dias.filter((x) => x !== d.n) : [...a.expediente_dias, d.n].sort(),
                    }))
                  }
                />
                {d.rotulo}
              </label>
            );
          })}
        </div>
        <p className="text-xs text-foreground/50">Fora do expediente o uso continua sendo registrado, mas nunca há print.</p>
      </Card>

      <Card className="flex flex-col gap-4 p-4">
        <h2 className="text-sm font-semibold text-foreground/80">Prints</h2>
        <label className="flex items-center gap-2 text-sm text-foreground/80">
          <input type="checkbox" checked={c.print_ativo} onChange={(e) => setC((a) => ({ ...a, print_ativo: e.target.checked }))} className="h-4 w-4" />
          Capturar a tela em uso improdutivo
        </label>
        <div className="flex flex-wrap items-end gap-3">
          <label className={rotulo}>
            1º print depois de (s)
            <Input type="number" min={10} max={3600} value={c.print_primeiro_s} onChange={numero("print_primeiro_s")} className="w-36" />
          </label>
          <label className={rotulo}>
            Depois, a cada (s)
            <Input type="number" min={30} max={3600} value={c.print_intervalo_s} onChange={numero("print_intervalo_s")} className="w-36" />
          </label>
          <label className={rotulo}>
            Máximo por pessoa por dia
            <Input type="number" min={0} max={500} value={c.print_max_dia} onChange={numero("print_max_dia")} className="w-36" />
          </label>
        </div>
        <p className="text-xs text-foreground/50">
          O print só acontece no expediente, em programa ou site classificado como improdutivo e fora da lista &ldquo;Nunca capturar&rdquo;.
        </p>
      </Card>

      {erro && <Alert>{erro}</Alert>}
      {salvo && <Alert tone="success">Salvo. As máquinas recebem em até 5 minutos.</Alert>}
      <div>
        <Button onClick={salvar} loading={pendente}>
          Salvar
        </Button>
      </div>
    </div>
  );
}
