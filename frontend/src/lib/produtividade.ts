// Produtividade — leitura dos blocos de uso enviados pelo agente
// (docs/produtividade.md). Só funções puras e tipos; quem consulta o banco são
// as páginas de /admin/produtividade, com a sessão do sócio (RLS).

export type BlocoUso = {
  inicio: string;
  fim: string;
  tipo: "ativo" | "ocioso";
  programa: string | null;
  titulo: string | null;
  dominio: string | null;
};

export type ResumoDia = {
  user_id: string;
  dia: string;
  ativo_expediente_s: number;
  ocioso_expediente_s: number;
  ativo_fora_s: number;
  primeiro_uso: string | null;
  ultimo_uso: string | null;
};

// Brasília não tem horário de verão desde 2019: UTC-3 fixo.
const FUSO = "-03:00";
const DIA = /^\d{4}-\d{2}-\d{2}$/;

const fmtDia = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo" });
const fmtHora = new Intl.DateTimeFormat("pt-BR", { timeZone: "America/Sao_Paulo", hour: "2-digit", minute: "2-digit" });

export function diaValido(v: string | undefined | null): v is string {
  return !!v && DIA.test(v) && !Number.isNaN(Date.parse(`${v}T00:00:00${FUSO}`));
}

/** Dia (AAAA-MM-DD) em Brasília de um instante. */
export function diaBrasilia(instanteMs: number): string {
  return fmtDia.format(new Date(instanteMs));
}

export function somarDias(dia: string, n: number): string {
  return diaBrasilia(Date.parse(`${dia}T12:00:00${FUSO}`) + n * 86_400_000);
}

/** Instante (ms) de uma hora cheia do dia em Brasília. */
export function instante(dia: string, hora: number): number {
  return Date.parse(`${dia}T00:00:00${FUSO}`) + hora * 3_600_000;
}

export function hora(iso: string | number | null | undefined): string {
  if (iso == null) return "—";
  return fmtHora.format(new Date(iso));
}

export function diaPorExtenso(dia: string): string {
  return new Intl.DateTimeFormat("pt-BR", { timeZone: "America/Sao_Paulo", weekday: "long", day: "2-digit", month: "2-digit", year: "numeric" }).format(
    new Date(`${dia}T12:00:00${FUSO}`),
  );
}

/** 3725 → "1h02". Abaixo de 1 min mostra "<1min". */
export function duracao(segundos: number): string {
  if (segundos <= 0) return "0min";
  if (segundos < 60) return "<1min";
  const min = Math.round(segundos / 60);
  const h = Math.floor(min / 60);
  const m = min % 60;
  return h ? `${h}h${String(m).padStart(2, "0")}` : `${m}min`;
}

function segundosDe(b: BlocoUso): number {
  return (Date.parse(b.fim) - Date.parse(b.inicio)) / 1000;
}

/** Como o programa aparece na tela: site quando é navegador, senão o executável. */
export function rotuloUso(b: Pick<BlocoUso, "programa" | "dominio">): string {
  return b.dominio ?? b.programa ?? "(sem janela)";
}

/** Tempo ativo por programa/site, do maior para o menor. */
export function maisUsados(blocos: BlocoUso[]): { rotulo: string; site: boolean; segundos: number }[] {
  const mapa = new Map<string, { rotulo: string; site: boolean; segundos: number }>();
  for (const b of blocos) {
    if (b.tipo !== "ativo") continue;
    const rotulo = rotuloUso(b);
    const atual = mapa.get(rotulo) ?? { rotulo, site: !!b.dominio, segundos: 0 };
    atual.segundos += segundosDe(b);
    mapa.set(rotulo, atual);
  }
  return [...mapa.values()].sort((a, b) => b.segundos - a.segundos);
}

/**
 * Junta blocos vizinhos iguais. O agente corta tudo a cada 5 minutos do
 * relógio; para ler, "Domínio 09:02–09:41" é uma linha só.
 */
export function juntarVizinhos(blocos: BlocoUso[]): BlocoUso[] {
  const saida: BlocoUso[] = [];
  for (const b of blocos) {
    const ant = saida[saida.length - 1];
    if (
      ant &&
      ant.tipo === b.tipo &&
      ant.programa === b.programa &&
      ant.titulo === b.titulo &&
      ant.dominio === b.dominio &&
      Date.parse(b.inicio) - Date.parse(ant.fim) < 2000
    ) {
      ant.fim = b.fim;
    } else {
      saida.push({ ...b });
    }
  }
  return saida;
}

export type Almoco =
  | { situacao: "pausa"; inicio: number; fim: number; minutos: number; longo: boolean }
  | { situacao: "sem_pausa" }
  | { situacao: "indefinido" };

/**
 * O agente não sabe quando a pessoa almoça; a tela deduz. Almoço = maior
 * intervalo SEM uso ativo entre 11h e 15h (ocioso, bloqueado ou desligado),
 * entre dois usos do dia. Sem intervalo de pelo menos 30 min, e com uso antes,
 * durante e depois da janela, conta como "trabalhou no almoço".
 *
 * Limite: sem teclado e mouse não é sinônimo de almoço — ligação longa ou
 * reunião presencial perto do meio-dia dão o mesmo sinal.
 */
export function deduzirAlmoco(blocos: BlocoUso[], dia: string, almocoMinutos: number): Almoco {
  const ativos = blocos
    .filter((b) => b.tipo === "ativo")
    .map((b) => ({ ini: Date.parse(b.inicio), fim: Date.parse(b.fim) }))
    .sort((a, b) => a.ini - b.ini);
  const janelaIni = instante(dia, 11);
  const janelaFim = instante(dia, 15);

  // Só intervalos ENTRE dois usos: assim sempre houve uso antes e depois.
  let melhor: { ini: number; fim: number } | null = null;
  for (let i = 1; i < ativos.length; i++) {
    const ini = Math.max(ativos[i - 1].fim, janelaIni);
    const fim = Math.min(ativos[i].ini, janelaFim);
    if (fim > ini && (!melhor || fim - ini > melhor.fim - melhor.ini)) melhor = { ini, fim };
  }

  const minutos = melhor ? Math.round((melhor.fim - melhor.ini) / 60_000) : 0;
  if (melhor && minutos >= 30) {
    return { situacao: "pausa", inicio: melhor.ini, fim: melhor.fim, minutos, longo: minutos > almocoMinutos + 10 };
  }
  // Sem pausa: só afirma "trabalhou no almoço" se usou a máquina antes, durante e depois da janela.
  const usouAntes = ativos.some((a) => a.ini < janelaIni);
  const usouDurante = ativos.some((a) => a.fim > janelaIni && a.ini < janelaFim);
  const usouDepois = ativos.some((a) => a.fim > janelaFim);
  return usouAntes && usouDurante && usouDepois ? { situacao: "sem_pausa" } : { situacao: "indefinido" };
}
