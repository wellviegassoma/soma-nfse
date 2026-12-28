import { cn } from "@/lib/cn";
import type { Cor } from "@/lib/agentes/boletim";

// Peças visuais do painel de agentes (server-safe, sem estado).

const COR_PONTO: Record<Cor, string> = {
  VERDE: "bg-success",
  AMARELO: "bg-warning",
  VERMELHO: "bg-danger",
  CINZA: "bg-foreground/20",
};

const COR_TEXTO: Record<Cor, string> = {
  VERDE: "text-success",
  AMARELO: "text-warning",
  VERMELHO: "text-danger",
  CINZA: "text-foreground/50",
};

export function Ponto({ cor, className }: { cor: Cor; className?: string }) {
  return <span className={cn("inline-block h-2.5 w-2.5 shrink-0 rounded-full", COR_PONTO[cor], className)} />;
}

export function Indicador({ rotulo, cor, texto }: { rotulo: string; cor: Cor; texto: string }) {
  return (
    <div className="flex items-center justify-between gap-2 text-xs">
      <span className="text-foreground/55">{rotulo}</span>
      <span className={cn("flex items-center gap-1.5 font-medium", COR_TEXTO[cor])}>
        <Ponto cor={cor} className="h-2 w-2" />
        {texto}
      </span>
    </div>
  );
}

const CORES_AVATAR: Record<string, string> = {
  alfred: "bg-slate-700",
  heimdall: "bg-amber-600",
  sherlock: "bg-stone-700",
  norma: "bg-teal-700",
  rui: "bg-indigo-700",
  drucker: "bg-violet-700",
  serena: "bg-rose-600",
  newton: "bg-sky-700",
  aslan: "bg-yellow-700",
  pedido_nota: "bg-emerald-700",
};

export function Avatar({ chave, nome, tamanho = "md" }: { chave: string; nome: string; tamanho?: "md" | "lg" }) {
  const iniciais = nome
    .split(/\s+/)
    .slice(0, 2)
    .map((p) => p[0]?.toUpperCase() ?? "")
    .join("");
  return (
    <span
      className={cn(
        "inline-flex shrink-0 items-center justify-center rounded-full font-semibold text-white",
        CORES_AVATAR[chave] ?? "bg-foreground/50",
        tamanho === "lg" ? "h-14 w-14 text-lg" : "h-10 w-10 text-sm",
      )}
    >
      {iniciais}
    </span>
  );
}

const CARREIRA: Record<string, { texto: string; classe: string }> = {
  PLANEJADO: { texto: "Planejado", classe: "bg-foreground/5 text-foreground/50" },
  ESTAGIO: { texto: "Estágio", classe: "bg-warning-soft text-warning" },
  EFETIVO: { texto: "Efetivo", classe: "bg-success-soft text-success" },
  PAUSADO: { texto: "Pausado", classe: "bg-danger-soft text-danger" },
  DESLIGADO: { texto: "Desligado", classe: "bg-foreground/5 text-foreground/40" },
};

export function SeloCarreira({ status }: { status: string }) {
  const c = CARREIRA[status] ?? CARREIRA.PLANEJADO;
  return <span className={cn("rounded-full px-2 py-0.5 text-[11px] font-semibold", c.classe)}>{c.texto}</span>;
}

const GRAVIDADE: Record<string, string> = {
  CRITICA: "bg-danger text-white",
  ALTA: "bg-danger-soft text-danger",
  MEDIA: "bg-warning-soft text-warning",
  BAIXA: "bg-foreground/5 text-foreground/60",
};

const GRAVIDADE_TEXTO: Record<string, string> = { CRITICA: "Crítica", ALTA: "Alta", MEDIA: "Média", BAIXA: "Baixa" };

export function SeloGravidade({ gravidade }: { gravidade: string }) {
  return (
    <span className={cn("rounded px-1.5 py-0.5 text-[11px] font-semibold uppercase tracking-wide", GRAVIDADE[gravidade])}>
      {GRAVIDADE_TEXTO[gravidade] ?? gravidade}
    </span>
  );
}

/** "há 5 min", "há 3 h", "há 2 dias". */
export function haQuanto(iso: string | null, agora: number): string {
  if (!iso) return "nunca";
  const min = Math.max(0, Math.round((agora - new Date(iso).getTime()) / 60_000));
  if (min < 1) return "agora";
  if (min < 60) return `há ${min} min`;
  const h = Math.round(min / 60);
  if (h < 48) return `há ${h} h`;
  return `há ${Math.round(h / 24)} dias`;
}
