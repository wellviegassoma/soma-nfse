import { cn } from "@/lib/cn";
import { PASSOS, PASSO_LABEL, type PassoOuFim } from "@/lib/conselho-classe-regras";

/** Os seis passos como pontos: feito, atual, não se aplica (redução) e pendência. */
export function Regua({
  passo,
  pulaReducao,
  pendencia,
  grande,
}: {
  passo: PassoOuFim;
  pulaReducao: boolean;
  pendencia: boolean;
  grande?: boolean;
}) {
  if (passo === "DISPENSADO") return <span className="text-xs text-foreground/50">Dispensada</span>;
  const atual = passo === "CONCLUIDO" ? PASSOS.length : PASSOS.indexOf(passo);
  return (
    <div className={cn("flex items-center", grande ? "gap-1.5" : "gap-1")} aria-label={`Passo: ${PASSO_LABEL[passo]}`}>
      {PASSOS.map((k, i) => {
        const naoAplica = k === "REDUCAO" && pulaReducao;
        const feito = i < atual;
        const agora = i === atual;
        return (
          <span key={k} className="flex flex-col items-center gap-0.5" title={PASSO_LABEL[k]}>
            <span
              className={cn(
                "block rounded-full border",
                grande ? "h-3 w-3" : "h-2.5 w-2.5",
                naoAplica
                  ? "border-dashed border-foreground/30 bg-transparent"
                  : feito
                    ? "border-transparent bg-success"
                    : agora
                      ? pendencia
                        ? "border-transparent bg-danger"
                        : "border-transparent bg-brand"
                      : "border-foreground/25 bg-surface-muted",
              )}
            />
            {grande && <span className={cn("text-[10px]", agora ? "font-semibold text-foreground" : "text-foreground/50")}>{PASSO_LABEL[k]}</span>}
          </span>
        );
      })}
    </div>
  );
}
