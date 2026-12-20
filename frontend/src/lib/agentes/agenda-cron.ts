// Leitura mínima das expressões de cron do vercel.json (5 campos, UTC):
// "*", "*/n", "a", "a-b", "a-b/n" e listas "a,b". É o que o Heimdall precisa
// para saber quando cada cron deveria ter batido por último.

type Campo = Set<number>;

function expandir(parte: string, min: number, max: number): Campo {
  const valores = new Set<number>();
  for (const item of parte.split(",")) {
    const [faixa, passoTxt] = item.split("/");
    const passo = passoTxt ? Number(passoTxt) : 1;
    let ini = min;
    let fim = max;
    if (faixa !== "*") {
      const [a, b] = faixa.split("-").map(Number);
      ini = a;
      fim = b ?? (passoTxt ? max : a);
    }
    if (!Number.isFinite(ini) || !Number.isFinite(fim) || !Number.isFinite(passo) || passo <= 0) {
      throw new Error(`Cron inválido: "${parte}"`);
    }
    for (let v = ini; v <= fim; v += passo) valores.add(v);
  }
  return valores;
}

export type AgendaCron = {
  minutos: Campo;
  horas: Campo;
  dias: Campo;
  meses: Campo;
  semana: Campo;
  diaLivre: boolean;
  semanaLivre: boolean;
};

export function lerCron(expr: string): AgendaCron {
  const p = expr.trim().split(/\s+/);
  if (p.length !== 5) throw new Error(`Cron inválido: "${expr}"`);
  const semana = expandir(p[4], 0, 7);
  if (semana.has(7)) semana.add(0);
  return {
    minutos: expandir(p[0], 0, 59),
    horas: expandir(p[1], 0, 23),
    dias: expandir(p[2], 1, 31),
    meses: expandir(p[3], 1, 12),
    semana,
    diaLivre: p[2] === "*",
    semanaLivre: p[4] === "*",
  };
}

function bate(a: AgendaCron, d: Date): boolean {
  if (!a.minutos.has(d.getUTCMinutes()) || !a.horas.has(d.getUTCHours()) || !a.meses.has(d.getUTCMonth() + 1)) return false;
  const dia = a.dias.has(d.getUTCDate());
  const sem = a.semana.has(d.getUTCDay());
  // Regra do cron: com dia do mês e dia da semana restritos, vale qualquer um.
  if (!a.diaLivre && !a.semanaLivre) return dia || sem;
  return dia && sem;
}

/** Último horário (UTC, minuto cheio) em que o cron deveria ter rodado até `ate`. Procura até 32 dias para trás. */
export function ultimaExecucaoPrevista(expr: string, ate: Date): Date | null {
  const a = lerCron(expr);
  const d = new Date(ate);
  d.setUTCSeconds(0, 0);
  for (let i = 0; i < 32 * 24 * 60; i++) {
    if (bate(a, d)) return d;
    d.setUTCMinutes(d.getUTCMinutes() - 1);
  }
  return null;
}
