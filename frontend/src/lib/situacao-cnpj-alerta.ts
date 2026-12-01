// Regra única do alerta de CNPJ fora de ATIVA (faixa fixa do painel e
// Intimações). Sem dependência de servidor.
//
// O alerta vale enquanto a situação não for ATIVA — a menos que alguém da
// equipe tenha confirmado a regularização ("Regularizado, tirar alerta") para
// ESTA situação e ESTA data. Se a BrasilAPI mostrar outra situação ou data, a
// confirmação antiga não vale e o alerta volta.
export type LinhaSituacao = {
  situacao: string | null;
  data_situacao: string | null;
  alerta_dispensado_situacao?: string | null;
  alerta_dispensado_data?: string | null;
};

export function alertaCnpjAtivo(s: LinhaSituacao): boolean {
  if (!s.situacao || s.situacao === "ATIVA") return false;
  const dispensado =
    s.alerta_dispensado_situacao === s.situacao &&
    (s.alerta_dispensado_data ?? null) === (s.data_situacao ? String(s.data_situacao).slice(0, 10) : null);
  return !dispensado;
}

export const CAMPOS_ALERTA_CNPJ =
  "company_id, situacao, data_situacao, motivo, situacao_anterior, alerta_dispensado_situacao, alerta_dispensado_data";
