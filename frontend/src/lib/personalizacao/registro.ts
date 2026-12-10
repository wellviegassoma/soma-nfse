// Personalização — quais empresas têm relatório sob medida.
//
// Cada relatório é feito em código para um cliente específico (ver
// docs/personalizacao.md). Empresa fora desta lista mostra a aba vazia.
// A chave é o id da empresa (companies.id), que não muda; o código do
// cliente fica no comentário só para facilitar a leitura.

export type RelatorioPersonalizado = {
  /** Identificador gravado em relatorios_personalizados.relatorio. Nunca renomear. */
  slug: string;
  titulo: string;
  descricao: string;
};

const REGISTRO: Record<string, RelatorioPersonalizado[]> = {
  // 088 — ADELFOS MEDICAL LTDA
  "1a0701a4-136d-4312-ac52-ce8d1339448d": [
    {
      slug: "adelfos-separacao-socios",
      titulo: "Separação por sócio",
      descricao:
        "Notas do mês separadas por médico, impostos e despesas de cada sócio, o que já foi recebido direto na PF e o que falta repassar.",
    },
  ],
  // 414 — IMPERIAL RADIOLOGIA LTDA
  "034ffa71-54bb-4798-acc1-12d4ac69ac22": [
    {
      slug: "imperial-separacao-socios",
      titulo: "Separação por sócio",
      descricao:
        "Notas do mês separadas por médico, impostos por tributo com o que os tomadores já retiveram na fonte e o que vai para guia, despesas e líquido de cada sócio.",
    },
  ],
};

export function relatoriosDaEmpresa(companyId: string): RelatorioPersonalizado[] {
  return REGISTRO[companyId] ?? [];
}

export function relatorioDaEmpresa(companyId: string, slug: string): RelatorioPersonalizado | null {
  return relatoriosDaEmpresa(companyId).find((r) => r.slug === slug) ?? null;
}

/** "AAAA-MM" válido? */
export function competenciaValida(c: string | null | undefined): c is string {
  return !!c && /^\d{4}-(0[1-9]|1[0-2])$/.test(c);
}

/** Mês anterior ao corrente (Brasília) — o relatório normalmente é do mês fechado. */
export function competenciaPadrao(agora = new Date()): string {
  const br = new Date(agora.toLocaleString("en-US", { timeZone: "America/Sao_Paulo" }));
  const d = new Date(br.getFullYear(), br.getMonth() - 1, 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
}

export function formatarCompetencia(c: string): string {
  const [ano, mes] = c.split("-");
  return `${mes}/${ano}`;
}

export function deslocarCompetencia(c: string, meses: number): string {
  const [ano, mes] = c.split("-").map(Number);
  const d = new Date(ano, mes - 1 + meses, 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
}
