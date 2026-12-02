"use client";

import { useState } from "react";
import { Button } from "@/components/ui/Button";
import { EnviadoClienteBotao } from "../EnviadoClienteBotao";

// Imagem + texto para o contador mandar ao cliente pelo WhatsApp (manual,
// sem integração). Ambos vêm da análise SALVA — mudou algo, salve antes.
export function ComunicarCliente({
  companyId,
  texto,
  enviadoEm,
}: {
  companyId: string;
  texto: string;
  enviadoEm: string | null;
}) {
  const [aberto, setAberto] = useState(false);
  const [textoEditado, setTextoEditado] = useState(texto);
  const [copiado, setCopiado] = useState<"texto" | "imagem" | null>(null);
  // Muda a cada abertura para não reaproveitar imagem antiga do cache.
  const [versao, setVersao] = useState(0);
  // Mesmos custos/b2b da URL da página, para a imagem bater com o texto.
  const params = new URLSearchParams(typeof window !== "undefined" ? window.location.search : "");
  const extra = ["custos", "b2b"]
    .filter((k) => params.get(k))
    .map((k) => `&${k}=${encodeURIComponent(params.get(k)!)}`)
    .join("");
  const src = `/admin/reforma-tributaria/${companyId}/imagem?v=${versao}${extra}`;

  async function copiarImagem() {
    try {
      const blob = await (await fetch(src)).blob();
      await navigator.clipboard.write([new ClipboardItem({ "image/png": blob })]);
      setCopiado("imagem");
    } catch {
      alert("O navegador não deixou copiar a imagem. Use 'Baixar imagem'.");
    }
  }

  if (!aberto) {
    return (
      <div className="mt-5 flex flex-wrap items-start gap-3 border-t border-border/70 pt-4">
        <div>
        <Button
          type="button"
          onClick={() => {
            setVersao(Date.now());
            setTextoEditado(texto);
            setCopiado(null);
            setAberto(true);
          }}
        >
          Gerar imagem e texto para o cliente
        </Button>
        <p className="mt-1.5 text-xs text-foreground/55">
          Usa a análise salva. Se você mudou algo acima, salve antes de gerar.
        </p>
        </div>
        <EnviadoClienteBotao companyId={companyId} enviadoEm={enviadoEm} grande />
      </div>
    );
  }

  return (
    <div className="mt-5 border-t border-border/70 pt-4">
      <div className="mb-3 flex items-center justify-between">
        <h3 className="text-sm font-semibold text-foreground">Para enviar ao cliente</h3>
        <button type="button" onClick={() => setAberto(false)} className="text-xs font-medium text-brand hover:underline">
          Fechar
        </button>
      </div>
      <div className="grid gap-5 lg:grid-cols-[360px_1fr]">
        <div className="flex flex-col gap-2">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={src}
            alt="Imagem da análise para o cliente"
            width={1080}
            height={1350}
            className="h-auto w-full rounded-xl border border-border bg-white shadow-sm"
          />
          <div className="flex flex-wrap gap-2">
            <a
              href={`${src}&download=1`}
              className="inline-flex h-9 items-center rounded-lg bg-brand px-3 text-sm font-medium text-brand-foreground hover:bg-brand-hover"
            >
              Baixar imagem
            </a>
            <button
              type="button"
              onClick={copiarImagem}
              className="inline-flex h-9 items-center rounded-lg border border-border px-3 text-sm font-medium text-foreground hover:bg-surface-muted"
            >
              {copiado === "imagem" ? "Imagem copiada ✓" : "Copiar imagem"}
            </button>
          </div>
        </div>
        <div className="flex flex-col gap-2">
          <label htmlFor="texto-cliente" className="text-sm font-medium text-foreground">
            Texto (pode ajustar antes de copiar)
          </label>
          <textarea
            id="texto-cliente"
            rows={16}
            value={textoEditado}
            onChange={(ev) => {
              setTextoEditado(ev.target.value);
              setCopiado(null);
            }}
            className="w-full rounded-lg border border-border bg-surface px-3.5 py-2 text-[14px] leading-relaxed text-foreground outline-none focus:border-brand focus:ring-4 focus:ring-brand/15"
          />
          <div>
            <button
              type="button"
              onClick={async () => {
                await navigator.clipboard.writeText(textoEditado);
                setCopiado("texto");
              }}
              className="inline-flex h-9 items-center rounded-lg border border-border px-3 text-sm font-medium text-foreground hover:bg-surface-muted"
            >
              {copiado === "texto" ? "Texto copiado ✓" : "Copiar texto"}
            </button>
          </div>
          <div className="mt-3 border-t border-border/70 pt-3">
            <div className="mb-1.5 text-xs text-foreground/55">Mandou a imagem e o texto no WhatsApp? Marque aqui:</div>
            <EnviadoClienteBotao companyId={companyId} enviadoEm={enviadoEm} grande />
          </div>
        </div>
      </div>
    </div>
  );
}
