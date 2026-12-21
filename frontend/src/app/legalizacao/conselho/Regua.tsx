import { cn } from "@/lib/cn";
import { PASSOS, PASSO_LABEL } from "@/lib/conselho-classe-regras";

/**
 * Os passos como pontos: feito, atual, pulado (tracejado) e pendência.
 * Padrão: os seis passos do Conselho; a Vigilância passa os seus.
 */
export function Regua({
  passo,
  pulaReducao,
  pendencia,
  grande,
  passos = PASSOS,
  rotulos = PASSO_LABEL as Record<string, string>,
  pulados,
}: {
  passo: string;
  pulaReducao?: boolean;
  pendencia: boolean;
  grande?: boolean;
  passos?: readonly string[];
  rotulos?: Record<string, string>;
  pulados?: string[];
}) {
  if (passo === "DISPENSADO") return <span className="text-xs text-foreground/50">Dispensada</span>;
  const atual = passo === "CONCLUIDO" ? passos.length : passos.indexOf(passo);
  const pula = new Set(pulados ?? (pulaReducao ? ["REDUCAO"] : []));
  return (
    <div className={cn("flex items-center", grande ? "gap-1.5" : "gap-1")} aria-label={`Passo: ${rotulos[passo] ?? passo}`}>
      {passos.map((k, i) => {
        const naoAplica = pula.has(k);
        const feito = i < atual;
        const agora = i === atual;
        return (
          <span key={k} className="flex flex-col items-center gap-0.5" title={rotulos[k] ?? k}>
            <span
              className={cn(
                "block rounded-full border",
                grande ? "h-3 w-3" : "h-2.5 w-2.5",
                naoAplica && !agora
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
            {grande && <span className={cn("text-[10px]", agora ? "font-semibold text-foreground" : "text-foreground/50")}>{rotulos[k] ?? k}</span>}
          </span>
        );
      })}
    </div>
  );
}
