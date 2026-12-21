/** Classe do cliente — definição combinada em 21/12/2026 (docs/relacionamento.md). */
export const CLASSE_INFO: Record<"A" | "B" | "C", { nome: string; texto: string }> = {
  A: {
    nome: "Estratégico",
    texto: "Honorário alto ou grande potencial (holding, várias empresas, sucessão). Atenção direta do sócio e reunião pelo menos a cada 3 meses.",
  },
  B: { nome: "Regular", texto: "Cliente estável, com reunião a cada 6 meses." },
  C: { nome: "Básico", texto: "Contato anual ou quando o cliente procura." },
};

export const CLASSE_RESUMO = (["A", "B", "C"] as const).map((c) => `${c} — ${CLASSE_INFO[c].nome}: ${CLASSE_INFO[c].texto}`).join("\n");
