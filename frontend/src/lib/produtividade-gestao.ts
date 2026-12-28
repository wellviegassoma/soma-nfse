// Produtividade — painel de gestão e oportunidades de automação
// (docs/produtividade.md, seção 15). Só funções puras: recebem o que as
// funções SQL da migration fase_eg devolvem e montam o que as telas mostram.
//
// Tudo aqui mede USO DE FERRAMENTA, não entrega nem qualidade. Os limites
// abaixo são ponto de partida, escolhidos antes de haver dados da equipe:
// rever depois de algumas semanas de uso.

import type { Classe, ConfigProdutividade, ResumoDia } from "@/lib/produtividade";

// ------------------------------------------------------------------ limites
export const LIMITES = {
  /** Dias com registro para comparar médias (abaixo disso, não há alerta de tendência). */
  diasMinimos: 3,
  /** Pessoas com registro para comparar com a mediana da equipe. */
  pessoasParaMediana: 4,
  quedaPct: 20,
  quedaGravePct: 35,
  /** Tempo ativo por dia abaixo deste percentual da mediana da equipe. */
  jornadaCurtaPct: 70,
  /** Média diária fora do expediente (s) que conta como sobrecarga. */
  foraDiaS: 30 * 60,
  improdutivoPct: 10,
  improdutivoMinS: 30 * 60,
  /** Trocas de janela por hora: acima de 1,5x a mediana e deste piso. */
  trocasHoraPiso: 20,
  naoClassificadoPct: 25,
  /** Parte do expediente parada (fora o almoço) que conta como ociosidade. */
  ociosoPct: 35,
  ociosoGravePct: 50,
  // Automação
  teclasPorMin: 40,
  cliquesPorMin: 10,
  copiasPorHora: 15,
  telasPorDia: 25,
  vaiEVoltaPorDia: 10,
  /** Atividade abaixo disto (h/mês projetadas) não entra no ranking. */
  horasMesMinimas: 2,
  diasUteisMes: 21,
} as const;

// -------------------------------------------------------------------- tipos
export type GestaoDia = {
  user_id: string;
  dia: string;
  trocas: number;
  foco_s: number;
  almoco_min: number;
  usou_antes: boolean;
  usou_durante: boolean;
  usou_depois: boolean;
  teclas: number;
  cliques: number;
  copias: number;
  medido_s: number;
};

export type Atividade = {
  programa: string | null;
  dominio: string | null;
  classe: Classe;
  segundos: number;
  pessoas: number;
  dias_pessoa: number;
  titulos: number;
  teclas: number;
  cliques: number;
  copias: number;
  medido_s: number;
};

export type Alternancia = { a: string; b: string; vezes: number; pessoas: number; dias_pessoa: number; segundos: number };

export type Pessoa = {
  userId: string;
  nome: string;
  /** Dias com uso ativo no expediente. */
  dias: number;
  /** Dias com qualquer registro (inclui fim de semana e fora do expediente). */
  diasQualquer: number;
  ativo: number;
  produtivo: number;
  improdutivo: number;
  neutro: number;
  naoClassificado: number;
  ocioso: number;
  fora: number;
  foco: number;
  trocas: number;
  almocoDias: number;
  almocoMinutos: number;
  almocoSemPausa: number;
  almocoLongo: number;
  teclas: number;
  cliques: number;
  copias: number;
  medido: number;
};

export function pessoaVazia(userId: string, nome = userId): Pessoa {
  return {
    userId,
    nome,
    dias: 0,
    diasQualquer: 0,
    ativo: 0,
    produtivo: 0,
    improdutivo: 0,
    neutro: 0,
    naoClassificado: 0,
    ocioso: 0,
    fora: 0,
    foco: 0,
    trocas: 0,
    almocoDias: 0,
    almocoMinutos: 0,
    almocoSemPausa: 0,
    almocoLongo: 0,
    teclas: 0,
    cliques: 0,
    copias: 0,
    medido: 0,
  };
}

// ------------------------------------------------------------------ pessoas
/** Soma, por pessoa, os dias do período. Só dias com uso no expediente entram nas médias de jornada e almoço. */
export function montarPessoas(resumo: ResumoDia[], gestao: GestaoDia[], cfg: Pick<ConfigProdutividade, "almoco_minutos">): Map<string, Pessoa> {
  const pessoas = new Map<string, Pessoa>();
  const de = (id: string) => {
    let p = pessoas.get(id);
    if (!p) {
      p = pessoaVazia(id);
      pessoas.set(id, p);
    }
    return p;
  };
  const noExpediente = new Set<string>();
  for (const r of resumo) {
    const p = de(r.user_id);
    const ativo = Number(r.ativo_expediente_s);
    p.diasQualquer++;
    if (ativo > 0) {
      p.dias++;
      noExpediente.add(`${r.user_id}|${r.dia}`);
    }
    p.ativo += ativo;
    p.ocioso += Number(r.ocioso_expediente_s);
    p.fora += Number(r.ativo_fora_s);
    p.produtivo += Number(r.produtivo_s ?? 0);
    p.improdutivo += Number(r.improdutivo_s ?? 0);
    p.neutro += Number(r.neutro_s ?? 0);
    p.naoClassificado += Number(r.nao_classificado_s ?? 0);
  }
  for (const g of gestao) {
    const p = de(g.user_id);
    p.foco += Number(g.foco_s);
    p.trocas += Number(g.trocas);
    p.teclas += Number(g.teclas);
    p.cliques += Number(g.cliques);
    p.copias += Number(g.copias);
    p.medido += Number(g.medido_s);
    if (!noExpediente.has(`${g.user_id}|${g.dia}`)) continue;
    // Mesma regra de deduzirAlmoco (lib/produtividade.ts).
    const min = Number(g.almoco_min);
    if (min >= 30) {
      p.almocoDias++;
      p.almocoMinutos += min;
      if (min > cfg.almoco_minutos + 10) p.almocoLongo++;
    } else if (g.usou_antes && g.usou_durante && g.usou_depois) {
      p.almocoSemPausa++;
    }
  }
  return pessoas;
}

export type Indicadores = {
  ativoDia: number | null;
  produtivoDia: number | null;
  produtivoPct: number | null;
  focoPct: number | null;
  trocasHora: number | null;
  foraDia: number | null;
  almocoMedio: number | null;
};

export function indicadores(p: Pessoa): Indicadores {
  return {
    ativoDia: p.dias ? p.ativo / p.dias : null,
    produtivoDia: p.dias ? p.produtivo / p.dias : null,
    produtivoPct: p.ativo ? (p.produtivo / p.ativo) * 100 : null,
    focoPct: p.ativo ? Math.min(100, (p.foco / p.ativo) * 100) : null,
    trocasHora: p.ativo >= 1800 ? p.trocas / (p.ativo / 3600) : null,
    foraDia: p.diasQualquer ? p.fora / p.diasQualquer : null,
    almocoMedio: p.almocoDias ? p.almocoMinutos / p.almocoDias : null,
  };
}

export function mediana(valores: number[]): number | null {
  const v = valores.filter((x) => Number.isFinite(x)).sort((a, b) => a - b);
  if (!v.length) return null;
  const m = Math.floor(v.length / 2);
  return v.length % 2 ? v[m] : (v[m - 1] + v[m]) / 2;
}

/** Variação percentual de `antes` para `agora`; null quando não dá para comparar. */
export function variacao(agora: number | null, antes: number | null): number | null {
  if (agora == null || antes == null || antes <= 0) return null;
  return ((agora - antes) / antes) * 100;
}

// ------------------------------------------------------------------ alertas
export type Alerta = {
  userId: string;
  nome: string;
  tipo: "queda" | "jornada_curta" | "sobrecarga" | "almoco" | "improdutivo" | "fragmentacao" | "ociosidade" | "sem_registro";
  gravidade: "alta" | "media";
  texto: string;
};

function horas(segundos: number): string {
  const min = Math.round(segundos / 60);
  const h = Math.floor(min / 60);
  return h ? `${h}h${String(min % 60).padStart(2, "0")}` : `${min}min`;
}

/**
 * As exceções que merecem a atenção do sócio. Cada pessoa é comparada primeiro
 * com o próprio período anterior; a comparação com a equipe só entra quando há
 * gente suficiente para a mediana fazer sentido.
 */
export function gerarAlertas(atual: Pessoa[], anterior: Map<string, Pessoa>): Alerta[] {
  const L = LIMITES;
  const alertas: Alerta[] = [];
  const comRegistro = atual.filter((p) => p.dias >= L.diasMinimos);
  const temMediana = comRegistro.length >= L.pessoasParaMediana;
  const medAtivoDia = temMediana ? mediana(comRegistro.map((p) => indicadores(p).ativoDia ?? NaN)) : null;
  const medTrocas = temMediana ? mediana(comRegistro.map((p) => indicadores(p).trocasHora ?? NaN)) : null;

  for (const p of atual) {
    const novo = (tipo: Alerta["tipo"], gravidade: Alerta["gravidade"], texto: string) =>
      alertas.push({ userId: p.userId, nome: p.nome, tipo, gravidade, texto });
    const i = indicadores(p);

    if (p.diasQualquer === 0) {
      novo("sem_registro", "media", "Sem nenhum registro no período (férias, folga ou agente parado: confira em Dispositivos).");
      continue;
    }

    // Sobrecarga vale mesmo com poucos dias: é o que mais custa deixar passar.
    if (i.foraDia != null && i.foraDia >= L.foraDiaS) {
      novo("sobrecarga", i.foraDia >= 2 * L.foraDiaS ? "alta" : "media", `Média de ${horas(i.foraDia)} por dia fora do expediente.`);
    }
    if (p.almocoSemPausa >= 2 && p.almocoSemPausa * 2 >= p.dias) {
      novo("sobrecarga", "media", `Trabalhou no horário de almoço em ${p.almocoSemPausa} de ${p.dias} dias.`);
    }
    if (p.almocoLongo >= 2 && p.almocoLongo * 2 >= p.dias) {
      novo("almoco", "media", `Almoço acima do combinado em ${p.almocoLongo} de ${p.dias} dias (média de ${Math.round(i.almocoMedio ?? 0)} min).`);
    }
    if (p.ativo > 0 && p.improdutivo >= L.improdutivoMinS && (p.improdutivo / p.ativo) * 100 >= L.improdutivoPct) {
      novo("improdutivo", "media", `${Math.round((p.improdutivo / p.ativo) * 100)}% do tempo ativo em uso improdutivo (${horas(p.improdutivo)}).`);
    }

    if (p.dias < L.diasMinimos) continue;

    // O almoço é contado como ocioso (decisão do escritório): sai da conta.
    const parado = Math.max(0, p.ocioso - p.almocoMinutos * 60);
    const paradoPct = p.ativo + parado > 0 ? (parado / (p.ativo + parado)) * 100 : 0;
    if (paradoPct >= L.ociosoPct) {
      novo(
        "ociosidade",
        paradoPct >= L.ociosoGravePct ? "alta" : "media",
        `${Math.round(paradoPct)}% do expediente sem uso do computador, fora o almoço (${horas(parado / p.dias)} por dia). Pode ser reunião, telefone ou papel.`,
      );
    }

    const ant = anterior.get(p.userId);
    if (ant && ant.dias >= L.diasMinimos) {
      const v = variacao(i.produtivoDia, indicadores(ant).produtivoDia);
      if (v != null && v <= -L.quedaPct) {
        novo(
          "queda",
          v <= -L.quedaGravePct ? "alta" : "media",
          `Tempo produtivo por dia caiu ${Math.round(-v)}% em relação ao período anterior (de ${horas(indicadores(ant).produtivoDia ?? 0)} para ${horas(i.produtivoDia ?? 0)}).`,
        );
      }
    }
    if (medAtivoDia && i.ativoDia != null && i.ativoDia < (medAtivoDia * L.jornadaCurtaPct) / 100) {
      novo("jornada_curta", "media", `${horas(i.ativoDia)} de uso ativo por dia, ${Math.round(100 - (i.ativoDia / medAtivoDia) * 100)}% abaixo da mediana da equipe.`);
    }
    if (medTrocas && i.trocasHora != null && i.trocasHora >= L.trocasHoraPiso && i.trocasHora >= medTrocas * 1.5) {
      novo("fragmentacao", "media", `${Math.round(i.trocasHora)} trocas de janela por hora (mediana da equipe: ${Math.round(medTrocas)}): trabalho muito interrompido.`);
    }
  }
  const peso = { alta: 0, media: 1 };
  return alertas.sort((a, b) => peso[a.gravidade] - peso[b.gravidade] || a.nome.localeCompare(b.nome));
}

// ---------------------------------------------------------------- automação
export type Sinal = "digitacao" | "copias" | "cliques" | "lote" | "vai_e_volta";

export const SINAL_ROTULO: Record<Sinal, string> = {
  digitacao: "Digitação pesada",
  copias: "Muito copiar e colar",
  cliques: "Muitos cliques",
  lote: "Muitas telas por dia",
  vai_e_volta: "Vai e volta com outro programa",
};

export const SINAL_SUGESTAO: Record<Sinal, string> = {
  digitacao: "Avaliar IA ou importação de arquivo para preencher no lugar da digitação.",
  copias: "Avaliar integração ou robô que leve o dado de um sistema ao outro.",
  cliques: "Avaliar rotina em lote ou robô para a sequência de cliques repetida.",
  lote: "Mesma rotina repetida para muitos itens: candidata a processamento em lote.",
  vai_e_volta: "Dado passado à mão entre dois programas: candidata a integração.",
};

export type Oportunidade = {
  rotulo: string;
  site: boolean;
  classe: Classe;
  segundos: number;
  horasMes: number;
  pessoas: number;
  teclasMin: number | null;
  cliquesMin: number | null;
  copiasHora: number | null;
  telasDia: number | null;
  /** Com quem mais alterna, quando há vai e volta. */
  parceiro: string | null;
  sinais: Sinal[];
  pontos: number;
};

export function rotuloAtividade(a: Pick<Atividade, "programa" | "dominio">): string {
  return a.dominio ?? a.programa ?? "(sem janela)";
}

/**
 * Ranking do que vale automatizar: horas por mês que a atividade consome na
 * equipe, pesadas pelos sinais de trabalho manual. `diasBase` = dias com
 * registro no período, para projetar o mês.
 */
export function oportunidades(atividades: Atividade[], alternancias: Alternancia[], diasBase: number): Oportunidade[] {
  const L = LIMITES;
  const dias = Math.max(1, diasBase);
  const vaiEVolta = new Map<string, { parceiro: string; porDia: number }>();
  for (const alt of alternancias) {
    const porDia = alt.dias_pessoa ? Number(alt.vezes) / Number(alt.dias_pessoa) : 0;
    for (const [eu, outro] of [
      [alt.a, alt.b],
      [alt.b, alt.a],
    ]) {
      const atual = vaiEVolta.get(eu);
      if (!atual || porDia > atual.porDia) vaiEVolta.set(eu, { parceiro: outro, porDia });
    }
  }

  // Regras por pessoa podem dar classes diferentes à mesma atividade: soma tudo e fica a classe de mais tempo.
  const porRotulo = new Map<string, Atividade & { maiorClasse: number }>();
  for (const a of atividades) {
    const rotulo = rotuloAtividade(a);
    const seg = Number(a.segundos);
    const atual = porRotulo.get(rotulo);
    if (!atual) {
      porRotulo.set(rotulo, { ...a, segundos: seg, maiorClasse: seg });
      continue;
    }
    atual.segundos += seg;
    atual.pessoas = Math.max(Number(atual.pessoas), Number(a.pessoas));
    atual.dias_pessoa = Math.max(Number(atual.dias_pessoa), Number(a.dias_pessoa));
    atual.titulos = Number(atual.titulos) + Number(a.titulos);
    atual.teclas = Number(atual.teclas) + Number(a.teclas);
    atual.cliques = Number(atual.cliques) + Number(a.cliques);
    atual.copias = Number(atual.copias) + Number(a.copias);
    atual.medido_s = Number(atual.medido_s) + Number(a.medido_s);
    if (seg > atual.maiorClasse) {
      atual.maiorClasse = seg;
      atual.classe = a.classe;
    }
  }

  const lista: Oportunidade[] = [];
  for (const [rotulo, a] of porRotulo) {
    if (a.classe === "improdutivo" || rotulo === "(privado)" || rotulo === "(sem janela)") continue;
    const horasMes = (a.segundos / 3600 / dias) * L.diasUteisMes;
    if (horasMes < L.horasMesMinimas) continue;
    const medido = Number(a.medido_s);
    // Menos de 10 min medidos não dá taxa confiável.
    const teclasMin = medido >= 600 ? Number(a.teclas) / (medido / 60) : null;
    const cliquesMin = medido >= 600 ? Number(a.cliques) / (medido / 60) : null;
    const copiasHora = medido >= 600 ? Number(a.copias) / (medido / 3600) : null;
    const telasDia = Number(a.dias_pessoa) ? Number(a.titulos) / Number(a.dias_pessoa) : null;
    const vv = vaiEVolta.get(rotulo);

    const sinais: Sinal[] = [];
    if (teclasMin != null && teclasMin >= L.teclasPorMin) sinais.push("digitacao");
    if (copiasHora != null && copiasHora >= L.copiasPorHora) sinais.push("copias");
    if (vv && vv.porDia >= L.vaiEVoltaPorDia) sinais.push("vai_e_volta");
    if (cliquesMin != null && cliquesMin >= L.cliquesPorMin) sinais.push("cliques");
    if (telasDia != null && telasDia >= L.telasPorDia) sinais.push("lote");

    lista.push({
      rotulo,
      site: !!a.dominio,
      classe: a.classe,
      segundos: a.segundos,
      horasMes,
      pessoas: Number(a.pessoas),
      teclasMin,
      cliquesMin,
      copiasHora,
      telasDia,
      parceiro: vv && vv.porDia >= L.vaiEVoltaPorDia ? vv.parceiro : null,
      sinais,
      pontos: horasMes * (1 + 0.5 * sinais.length),
    });
  }
  return lista.sort((x, y) => y.pontos - x.pontos);
}
