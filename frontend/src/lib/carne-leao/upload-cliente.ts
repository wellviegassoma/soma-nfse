// Upload no navegador: sobe para o Blob privado (pathname com uuid, sem CPF)
// e calcula o SHA-256 para recusar o mesmo arquivo duas vezes no mês.
import { upload } from "@vercel/blob/client";

export type Enviado = { pathname: string; nome: string; tamanho: number; mime: string; sha256: string };

const EXT_OK = /\.(pdf|jpe?g|png|webp|csv|txt)$/i;

function mimeDe(f: File): string {
  if (f.type) return f.type === "image/jpg" ? "image/jpeg" : f.type;
  if (/\.pdf$/i.test(f.name)) return "application/pdf";
  if (/\.png$/i.test(f.name)) return "image/png";
  if (/\.webp$/i.test(f.name)) return "image/webp";
  if (/\.csv$/i.test(f.name)) return "text/csv";
  if (/\.txt$/i.test(f.name)) return "text/plain";
  return "image/jpeg";
}

export function aceito(f: File): boolean {
  return EXT_OK.test(f.name) || /^(image\/(jpeg|png|webp)|application\/pdf)$/.test(f.type);
}

export async function enviarArquivo(f: File): Promise<Enviado> {
  const hash = await crypto.subtle.digest("SHA-256", await f.arrayBuffer());
  const sha256 = Array.from(new Uint8Array(hash), (b) => b.toString(16).padStart(2, "0")).join("");
  const ext = (f.name.split(".").pop() || "pdf").toLowerCase().replace(/[^a-z0-9]/g, "").slice(0, 5) || "pdf";
  const mime = mimeDe(f);
  const blob = await upload(`carne-leao/${crypto.randomUUID()}.${ext}`, f, { access: "private", handleUploadUrl: "/api/carne-leao/upload", contentType: mime });
  return { pathname: blob.pathname, nome: f.name, tamanho: f.size, mime, sha256 };
}

/** Baixa a resposta de uma rota de CSV/ZIP; devolve os problemas quando 409. */
export async function baixarDaRota(url: string): Promise<{ ok: true } | { error: string; problemas?: string[] }> {
  const r = await fetch(url, { cache: "no-store" });
  if (!r.ok) {
    const j = (await r.json().catch(() => null)) as { error?: string; problemas?: string[] } | null;
    return { error: j?.error ?? `Erro ${r.status}`, problemas: j?.problemas };
  }
  const nome = r.headers.get("content-disposition")?.match(/filename="([^"]+)"/)?.[1] ?? "carne-leao.csv";
  const blob = await r.blob();
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = nome;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 30_000);
  return { ok: true };
}
