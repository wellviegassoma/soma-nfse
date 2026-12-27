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
  produtivo_s?: number;
  improdutivo_s?: number;
  neutro_s?: number;
  nao_classificado_s?: number;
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

// ---------------------------------------------------------------- categorias

export type Classe = "produtivo" | "improdutivo" | "neutro" | "nao_classificado";

export const CLASSE_ROTULO: Record<Classe, string> = {
  produtivo: "Produtivo",
  improdutivo: "Improdutivo",
  neutro: "Neutro",
  nao_classificado: "Não classificado",
};

/** Cores das classes (fundo da barra / texto do selo). */
export const CLASSE_COR: Record<Classe, { barra: string; texto: string }> = {
  produtivo: { barra: "bg-success", texto: "text-success" },
  improdutivo: { barra: "bg-danger", texto: "text-danger" },
  neutro: { barra: "bg-foreground/35", texto: "text-foreground/60" },
  nao_classificado: { barra: "bg-warning", texto: "text-warning" },
};

export type Regra = { tipo: "programa" | "dominio"; valor: string; classe: Exclude<Classe, "nao_classificado">; user_id: string | null };
export type Exclusao = { tipo: "programa" | "dominio" | "titulo"; valor: string; ocultar: boolean };

function dominioBate(dominio: string, valor: string): boolean {
  return dominio === valor || dominio.endsWith(`.${valor}`);
}

/**
 * Espelho de public.produtividade_classificar (migration fase_ed) e do
 * agente (Agente.cs → Classificar). Mudou num, muda nos três.
 */
export function classificar(regras: Regra[], userId: string, programa: string | null, dominio: string | null): Classe {
  let melhor: Regra | null = null;
  for (const r of regras) {
    if (r.user_id && r.user_id !== userId) continue;
    const bate = dominio ? r.tipo === "dominio" && dominioBate(dominio, r.valor) : r.tipo === "programa" && r.valor === programa;
    if (!bate) continue;
    if (
      !melhor ||
      (!!r.user_id && !melhor.user_id) ||
      (!!r.user_id === !!melhor.user_id && r.valor.length > melhor.valor.length)
    ) {
      melhor = r;
    }
  }
  return melhor ? melhor.classe : "nao_classificado";
}

/** A exclusão mais específica que bate, ou null. Espelho de Agente.cs → Excluido. */
export function exclusaoQueBate(
  exclusoes: Exclusao[],
  programa: string | null,
  dominio: string | null,
  titulo: string | null,
): Exclusao | null {
  let melhor: Exclusao | null = null;
  const t = (titulo ?? "").toLowerCase();
  for (const e of exclusoes) {
    const bate =
      e.tipo === "dominio"
        ? !!dominio && dominioBate(dominio, e.valor)
        : e.tipo === "programa"
          ? e.valor === programa
          : t.includes(e.valor);
    if (bate && (!melhor || e.valor.length > melhor.valor.length)) melhor = e;
  }
  return melhor;
}

export type ConfigProdutividade = {
  expediente_inicio: string;
  expediente_fim: string;
  expediente_dias: number[];
  almoco_minutos: number;
  ocioso_segundos: number;
  envio_segundos: number;
  print_ativo: boolean;
  print_primeiro_s: number;
  print_intervalo_s: number;
  print_max_dia: number;
};

export const CONFIG_PADRAO: ConfigProdutividade = {
  expediente_inicio: "08:00",
  expediente_fim: "18:00",
  expediente_dias: [1, 2, 3, 4, 5],
  almoco_minutos: 60,
  ocioso_segundos: 180,
  envio_segundos: 300,
  print_ativo: true,
  print_primeiro_s: 60,
  print_intervalo_s: 300,
  print_max_dia: 30,
};

export const COLUNAS_CONFIG =
  "expediente_inicio, expediente_fim, expediente_dias, almoco_minutos, ocioso_segundos, envio_segundos, print_ativo, print_primeiro_s, print_intervalo_s, print_max_dia";

/** O instante cai no expediente? (dia da semana e hora de Brasília) */
export function noExpediente(cfg: ConfigProdutividade, instanteMs: number): boolean {
  const local = new Date(instanteMs - 3 * 3_600_000); // UTC-3 fixo
  const isodow = local.getUTCDay() === 0 ? 7 : local.getUTCDay();
  const hhmm = `${String(local.getUTCHours()).padStart(2, "0")}:${String(local.getUTCMinutes()).padStart(2, "0")}`;
  return cfg.expediente_dias.includes(isodow) && hhmm >= cfg.expediente_inicio.slice(0, 5) && hhmm < cfg.expediente_fim.slice(0, 5);
}

/**
 * Dias de expediente inteiros sem nenhum envio: os que ficam entre o dia do
 * último contato e hoje, sem contar nenhum dos dois. Não conhece feriado nem
 * férias — é um aviso para o sócio olhar, não uma acusação.
 */
export function diasUteisSemContato(ultimoMs: number, agoraMs: number, diasExpediente: number[]): number {
  const hoje = diaBrasilia(agoraMs);
  let n = 0;
  let dia = somarDias(diaBrasilia(ultimoMs), 1);
  for (let i = 0; i < 400 && dia < hoje; i++, dia = somarDias(dia, 1)) {
    const isodow = new Date(`${dia}T12:00:00Z`).getUTCDay() || 7;
    if (diasExpediente.includes(isodow)) n++;
  }
  return n;
}
