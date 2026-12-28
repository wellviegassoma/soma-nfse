// O parecer do Drucker (lib/agentes/drucker.ts) como as telas da
// Produtividade o leem. Sem "server-only": também é usado nos componentes.

export type SecoesParecer = {
  equipe: string;
  pessoas: string;
  automacao: string;
  maquinas: string;
  proximos_passos: string[];
};

export type Parecer = {
  id: string;
  periodo_inicio: string;
  periodo_fim: string;
  origem: "CRON" | "MANUAL";
  manchete: string;
  secoes: SecoesParecer;
  criado_em: string;
};

export const COLUNAS_PARECER = "id, periodo_inicio, periodo_fim, origem, manchete, secoes, criado_em";

export type SecaoTexto = Exclude<keyof SecoesParecer, "proximos_passos">;

export const SECAO_TITULO: Record<SecaoTexto, string> = {
  equipe: "A equipe na semana",
  pessoas: "Pessoas: quem pede uma conversa",
  automacao: "Trabalho manual e automação",
  maquinas: "Equipamentos",
};

export type AchadoDrucker = {
  id: string;
  categoria: string;
  gravidade: "BAIXA" | "MEDIA" | "ALTA" | "CRITICA";
  titulo: string;
  detalhe: string | null;
  primeira_vez: string;
  ultima_vez: string;
  ocorrencias: number;
};

export const CATEGORIA_ROTULO: Record<string, string> = {
  equipe: "Equipe",
  maquinas: "Equipamentos",
  automacao: "Automação",
};
