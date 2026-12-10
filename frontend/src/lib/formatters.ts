const formatadorMoeda = new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" });

export function formatarMoeda(valor: number): string {
  return formatadorMoeda.format(valor);
}

// `.toLocaleString("pt-BR")` sem `timeZone` usa o fuso do PROCESSO que
// roda o código — nos Server Components isso é o servidor da Vercel
// (UTC), não o fuso de quem está vendo a tela. Como o Brasil inteiro
// está em UTC-3 fixo (sem horário de verão desde 2019), isso mostrava
// todo horário 3h à frente do horário real de Brasília. Usar sempre
// esta função em vez de `.toLocaleString("pt-BR")` direto.
const formatadorDataHoraBrasilia = new Intl.DateTimeFormat("pt-BR", {
  timeZone: "America/Sao_Paulo",
  day: "2-digit",
  month: "2-digit",
  year: "numeric",
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
});

export function formatarDataHora(iso: string): string {
  return formatadorDataHoraBrasilia.format(new Date(iso));
}

/** Recebe uma fração (0.05) e formata como percentual (5,0%). */
export function formatarPercentual(fracao: number, casasDecimais = 1): string {
  return `${(fracao * 100).toFixed(casasDecimais).replace(".", ",")}%`;
}

export type StatusTone = "danger" | "warning" | "success" | "neutral";

export const STATUS_PILL_CLASSES: Record<StatusTone, string> = {
  danger: "bg-danger-soft text-danger",
  warning: "bg-warning-soft text-warning",
  success: "bg-success-soft text-success",
  neutral: "bg-surface-muted text-foreground/50",
};

export function formatarCnpj(cnpj: string | null | undefined): string | null {
  if (!cnpj) return null;
  const digitos = cnpj.replace(/\D/g, "");
  if (digitos.length !== 14) return cnpj;
  return digitos.replace(/(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})/, "$1.$2.$3/$4-$5");
}

export function formatarCpf(cpf: string | null | undefined): string | null {
  if (!cpf) return null;
  const digitos = cpf.replace(/\D/g, "");
  if (digitos.length !== 11) return cpf;
  return digitos.replace(/(\d{3})(\d{3})(\d{3})(\d{2})/, "$1.$2.$3-$4");
}

/** CPF ou CNPJ formatado conforme a quantidade de dígitos. */
export function formatarCpfCnpj(doc: string | null | undefined): string | null {
  if (!doc) return null;
  const n = doc.replace(/\D/g, "").length;
  return n === 11 ? formatarCpf(doc) : formatarCnpj(doc);
}

const formatadorDataBrasilia = new Intl.DateTimeFormat("pt-BR", {
  timeZone: "America/Sao_Paulo",
  day: "2-digit",
  month: "2-digit",
  year: "numeric",
});

/** Só a data (dd/mm/aaaa), no fuso de Brasília. */
export function formatarData(iso: string | null | undefined): string | null {
  if (!iso) return null;
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? null : formatadorDataBrasilia.format(d);
}

/** Checksum dos dois dígitos verificadores do CPF (algoritmo oficial). */
export function isCpfValido(cpf: string): boolean {
  const digitos = cpf.replace(/\D/g, "");
  if (digitos.length !== 11 || /^(\d)\1{10}$/.test(digitos)) return false;

  const calcularDigito = (base: string, pesoInicial: number): number => {
    const soma = base
      .split("")
      .reduce((acc, digito, i) => acc + Number(digito) * (pesoInicial - i), 0);
    const resto = (soma * 10) % 11;
    return resto === 10 ? 0 : resto;
  };

  const digito1 = calcularDigito(digitos.slice(0, 9), 10);
  const digito2 = calcularDigito(digitos.slice(0, 9) + digito1, 11);
  return digitos === digitos.slice(0, 9) + String(digito1) + String(digito2);
}

type EmpresaComDocumento = { cnpj: string | null; cpf: string | null; cnpj_tecnico?: string | null };

/** CNPJ técnico (alfanumérico, IN RFB 2.229/2024) sem máscara e em maiúsculas. */
export function normalizarCnpjTecnico(valor: string | null | undefined): string {
  return String(valor ?? "").toUpperCase().replace(/[^0-9A-Z]/g, "");
}

/** Confere formato e dígitos verificadores do CNPJ (numérico ou
 * alfanumérico): cada posição vale o código ASCII − 48, módulo 11. */
export function isCnpjTecnicoValido(valor: string | null | undefined): boolean {
  const v = normalizarCnpjTecnico(valor);
  if (!/^[0-9A-Z]{12}[0-9]{2}$/.test(v)) return false;
  if (/^(.)\1+$/.test(v)) return false;
  const dv = (base: string) => {
    const pesos = base.length === 12 ? [5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2] : [6, 5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2];
    const soma = base.split("").reduce((acc, c, i) => acc + (c.charCodeAt(0) - 48) * pesos[i], 0);
    const resto = soma % 11;
    return resto < 2 ? 0 : 11 - resto;
  };
  const d1 = dv(v.slice(0, 12));
  const d2 = dv(v.slice(0, 12) + d1);
  return v.slice(12) === `${d1}${d2}`;
}

export function formatarCnpjTecnico(valor: string | null | undefined): string | null {
  if (!valor) return null;
  const v = normalizarCnpjTecnico(valor);
  if (v.length !== 14) return valor;
  return v.replace(/^(.{2})(.{3})(.{3})(.{4})(.{2})$/, "$1.$2.$3/$4-$5");
}

/** CNPJ ou CPF, o que estiver preenchido — nunca ambos (ver check
 * constraint `companies_documento_por_tipo`). */
export function documentoEmpresa(empresa: EmpresaComDocumento): string | null {
  return empresa.cnpj || empresa.cpf || null;
}

export function formatarDocumentoEmpresa(
  empresa: EmpresaComDocumento,
): { label: "CNPJ" | "CPF"; valor: string } | null {
  if (empresa.cnpj) return { label: "CNPJ", valor: formatarCnpj(empresa.cnpj)! };
  if (empresa.cpf) {
    // Cliente PF com CNPJ técnico (reforma tributária): mostra os dois juntos.
    const tecnico = formatarCnpjTecnico(empresa.cnpj_tecnico);
    return { label: "CPF", valor: `${formatarCpf(empresa.cpf)!}${tecnico ? ` · CNPJ técnico ${tecnico}` : ""}` };
  }
  return null;
}

type EnderecoEmpresa = {
  address_street: string | null;
  address_number: string | null;
  address_complement: string | null;
  address_neighborhood: string | null;
  address_zip: string | null;
  municipality_name: string | null;
  state: string | null;
};

// Retorna null quando não há NENHUM dado de endereço — a chamada exibe
// "Não cadastrado" nesse caso, em vez de uma string vazia estranha.
export function formatarEndereco(empresa: EnderecoEmpresa): string | null {
  const rua = [empresa.address_street, empresa.address_number].filter(Boolean).join(", ");
  const linha1 = [rua, empresa.address_complement].filter(Boolean).join(" - ");
  const cidadeUf = [empresa.municipality_name, empresa.state].filter(Boolean).join("/");
  const linha2 = [empresa.address_neighborhood, cidadeUf || null].filter(Boolean).join(", ");
  const cepFormatado = empresa.address_zip?.replace(/(\d{5})(\d{3})/, "$1-$2");
  const partes = [linha1, linha2, cepFormatado ? `CEP ${cepFormatado}` : null].filter(Boolean);
  return partes.length > 0 ? partes.join(" — ") : null;
}
