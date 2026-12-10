// Números de telefone do WhatsApp (formato da Meta: só dígitos, com DDI).

export function soDigitos(s: string) {
  return s.replace(/\D/g, "");
}

/**
 * Celular brasileiro chega da Meta às vezes sem o nono dígito (5524 8xxx-xxxx
 * em vez de 5524 98xxx-xxxx). Considera as duas formas o mesmo número.
 */
export function variantesTelefone(numero: string): string[] {
  const d = soDigitos(numero);
  const v = new Set([d]);
  if (d.startsWith("55") && d.length === 13 && d[4] === "9") v.add(d.slice(0, 4) + d.slice(5));
  if (d.startsWith("55") && d.length === 12) v.add(d.slice(0, 4) + "9" + d.slice(4));
  return [...v];
}

export function mesmoTelefone(a: string, b: string): boolean {
  const va = new Set(variantesTelefone(a));
  return variantesTelefone(b).some((t) => t && va.has(t));
}
