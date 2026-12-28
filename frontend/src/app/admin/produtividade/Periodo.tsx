import Link from "next/link";
import { cn } from "@/lib/cn";
import { diaBrasilia, diaValido, somarDias } from "@/lib/produtividade";

/** Limite do período das telas de gestão: as funções SQL devolvem uma linha por pessoa e dia. */
const MAX_DIAS = 31;

export type PeriodoLido = { de: string; ate: string; dias: number; antesDe: string; antesAte: string; hoje: string };

/** Lê ?de=&ate= (padrão: últimos 7 dias) e calcula o período anterior de mesmo tamanho. */
export function lerPeriodo(sp: Record<string, string | string[] | undefined>, agoraMs: number): PeriodoLido {
  const hoje = diaBrasilia(agoraMs);
  const ate = diaValido(sp.ate as string) && (sp.ate as string) <= hoje ? (sp.ate as string) : hoje;
  let de = diaValido(sp.de as string) && (sp.de as string) <= ate ? (sp.de as string) : somarDias(ate, -6);
  if (de < somarDias(ate, -(MAX_DIAS - 1))) de = somarDias(ate, -(MAX_DIAS - 1));
  const dias = Math.round((Date.parse(`${ate}T12:00:00Z`) - Date.parse(`${de}T12:00:00Z`)) / 86_400_000) + 1;
  return { de, ate, dias, antesDe: somarDias(de, -dias), antesAte: somarDias(de, -1), hoje };
}

export function SeletorPeriodo({ base, periodo }: { base: string; periodo: PeriodoLido }) {
  const { de, ate, hoje } = periodo;
  const atalhos = [
    { rotulo: "7 dias", de: somarDias(hoje, -6), ate: hoje },
    { rotulo: "14 dias", de: somarDias(hoje, -13), ate: hoje },
    { rotulo: "30 dias", de: somarDias(hoje, -29), ate: hoje },
  ];
  return (
    <div className="flex flex-wrap items-center gap-2">
      {atalhos.map((a) => (
        <Link
          key={a.rotulo}
          href={`${base}?de=${a.de}&ate=${a.ate}`}
          className={cn(
            "rounded-lg border px-3 py-1.5 text-sm font-medium",
            a.de === de && a.ate === ate ? "border-brand bg-brand/10 text-brand" : "border-border text-foreground/70 hover:bg-surface-muted",
          )}
        >
          {a.rotulo}
        </Link>
      ))}
      <form className="ml-2 flex items-center gap-2 text-sm text-foreground/70">
        <input type="date" name="de" defaultValue={de} max={hoje} className="h-9 rounded-lg border border-border bg-surface px-2" />
        <span>a</span>
        <input type="date" name="ate" defaultValue={ate} max={hoje} className="h-9 rounded-lg border border-border bg-surface px-2" />
        <button type="submit" className="h-9 cursor-pointer rounded-lg border border-border px-3 font-medium hover:bg-surface-muted">
          Ver
        </button>
      </form>
    </div>
  );
}
