// Mesma regra de normalizarNome (lib/relacionamento.ts, server-only), para o
// navegador: sem acento, maiúsculas, espaços simples.
export function normalizarNomeCliente(nome: string): string {
  return nome
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toUpperCase()
    .replace(/\s+/g, " ")
    .trim();
}
