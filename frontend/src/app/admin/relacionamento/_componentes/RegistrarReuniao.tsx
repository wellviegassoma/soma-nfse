"use client";

import { useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { upload } from "@vercel/blob/client";
import { FileText, Loader2, Paperclip, Sparkles, X } from "lucide-react";
import { cn } from "@/lib/cn";
import { registrarReuniao } from "@/lib/actions/relacionamento-reunioes";
import { campo, Erro } from "./ui";

const FORMATOS = [
  { id: "PRESENCIAL", rotulo: "Presencial" },
  { id: "MEET", rotulo: "Google Meet" },
  { id: "VIDEO", rotulo: "Outra chamada de vídeo" },
  { id: "TELEFONE", rotulo: "Telefone" },
] as const;

function agoraLocal() {
  const d = new Date();
  d.setMinutes(d.getMinutes() - d.getTimezoneOffset());
  return d.toISOString().slice(0, 16);
}

/**
 * Registrar uma reunião na página da empresa (docs/relacionamento.md, Fase 2b):
 * a ata vai para o Blob privado, a IA lê e a reunião abre na revisão.
 */
export function RegistrarReuniao({
  companyId,
  sugestoes,
  aoFechar,
}: {
  companyId: string;
  /** Pessoas da empresa, para marcar quem participou com um clique. */
  sugestoes: string[];
  aoFechar: () => void;
}) {
  const router = useRouter();
  const inputArquivo = useRef<HTMLInputElement>(null);
  const [quando, setQuando] = useState(agoraLocal());
  const [formato, setFormato] = useState<(typeof FORMATOS)[number]["id"]>("PRESENCIAL");
  const [participantes, setParticipantes] = useState<string[]>([]);
  const [novoParticipante, setNovoParticipante] = useState("");
  const [arquivo, setArquivo] = useState<File | null>(null);
  const [texto, setTexto] = useState("");
  const [etapa, setEtapa] = useState<string | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [, startTransition] = useTransition();

  function alternar(nome: string) {
    setParticipantes((p) => (p.includes(nome) ? p.filter((x) => x !== nome) : [...p, nome]));
  }

  function incluirDigitado() {
    const n = novoParticipante.trim();
    if (n.length >= 2 && !participantes.includes(n)) setParticipantes((p) => [...p, n]);
    setNovoParticipante("");
  }

  function escolherArquivo(f: File | null) {
    setErro(null);
    if (f && !/\.(pdf|docx|txt)$/i.test(f.name)) {
      setErro("Use PDF, Word (.docx) ou .txt. Arquivo .doc antigo: salve como .docx ou cole o texto.");
      return;
    }
    setArquivo(f);
  }

  function enviar() {
    setErro(null);
    if (!arquivo && texto.trim().length < 40) return setErro("Anexe a ata ou cole o texto da reunião.");
    startTransition(async () => {
      try {
        let blob: { pathname: string } | null = null;
        if (arquivo) {
          setEtapa("Enviando a ata…");
          blob = await upload(`reunioes/${companyId}/${arquivo.name}`, arquivo, {
            access: "private",
            handleUploadUrl: "/api/relacionamento/reunioes/upload",
          });
        }
        setEtapa("Lendo a ata…");
        const r = await registrarReuniao({
          companyId,
          realizadaEm: quando,
          formato,
          participantes,
          texto: texto.trim() || undefined,
          blobPathname: blob?.pathname,
          nomeArquivo: arquivo?.name,
        });
        if (r.error || !r.id) {
          setEtapa(null);
          return setErro(r.error ?? "Não foi possível registrar.");
        }
        router.push(`/admin/relacionamento/reunioes/${r.id}`);
      } catch {
        setEtapa(null);
        setErro("Não foi possível enviar o arquivo. Tente de novo ou cole o texto.");
      }
    });
  }

  const ocupado = etapa !== null;

  return (
    <div className="fixed inset-0 z-40 flex items-start justify-center overflow-y-auto bg-black/30 p-4 sm:p-10" onClick={() => !ocupado && aoFechar()}>
      <div
        role="dialog"
        aria-label="Registrar reunião"
        className="w-full max-w-2xl rounded-xl border border-border bg-surface shadow-xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between border-b border-border px-5 py-4">
          <div>
            <h2 className="text-base font-semibold text-foreground">Registrar reunião</h2>
            <p className="text-xs text-foreground/55">A IA lê a ata e prepara resumo, tarefas e o que vai para a ficha. Você revisa antes de valer.</p>
          </div>
          <button type="button" disabled={ocupado} onClick={aoFechar} className="cursor-pointer rounded-md p-1 text-foreground/40 hover:bg-surface-muted hover:text-foreground" aria-label="Fechar">
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="flex flex-col gap-4 p-5">
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="flex flex-col gap-1 text-xs font-medium text-foreground/60">
              Quando
              <input type="datetime-local" value={quando} onChange={(e) => setQuando(e.target.value)} className={campo()} />
            </label>
            <label className="flex flex-col gap-1 text-xs font-medium text-foreground/60">
              Formato
              <select value={formato} onChange={(e) => setFormato(e.target.value as typeof formato)} className={campo("cursor-pointer")}>
                {FORMATOS.map((f) => (
                  <option key={f.id} value={f.id}>
                    {f.rotulo}
                  </option>
                ))}
              </select>
            </label>
          </div>

          <div className="flex flex-col gap-1.5">
            <span className="text-xs font-medium text-foreground/60">Quem participou (do cliente)</span>
            <div className="flex flex-wrap gap-1.5">
              {[...new Set([...sugestoes, ...participantes])].map((n) => (
                <button
                  key={n}
                  type="button"
                  onClick={() => alternar(n)}
                  className={cn(
                    "cursor-pointer rounded-full border px-2.5 py-1 text-xs font-medium transition-colors",
                    participantes.includes(n) ? "border-brand bg-brand-soft text-brand" : "border-border text-foreground/60 hover:bg-surface-muted",
                  )}
                >
                  {n}
                </button>
              ))}
              <input
                value={novoParticipante}
                onChange={(e) => setNovoParticipante(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    incluirDigitado();
                  }
                }}
                onBlur={incluirDigitado}
                placeholder="+ outro nome"
                className="h-7 w-36 rounded-full border border-dashed border-border bg-transparent px-2.5 text-xs outline-none focus:border-brand"
              />
            </div>
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            <div className="flex flex-col gap-1">
              <span className="text-xs font-medium text-foreground/60">Ata (PDF, Word ou .txt)</span>
              <input
                ref={inputArquivo}
                type="file"
                accept=".pdf,.docx,.txt,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document,text/plain"
                className="hidden"
                onChange={(e) => escolherArquivo(e.target.files?.[0] ?? null)}
              />
              {arquivo ? (
                <div className="flex h-32 flex-col items-center justify-center gap-2 rounded-lg border border-brand/40 bg-brand-soft/40 p-3 text-center">
                  <FileText className="h-6 w-6 text-brand" />
                  <span className="line-clamp-2 break-all text-sm font-medium text-foreground">{arquivo.name}</span>
                  <button type="button" disabled={ocupado} onClick={() => escolherArquivo(null)} className="cursor-pointer text-xs text-foreground/50 hover:text-danger">
                    Trocar
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => inputArquivo.current?.click()}
                  onDragOver={(e) => e.preventDefault()}
                  onDrop={(e) => {
                    e.preventDefault();
                    escolherArquivo(e.dataTransfer.files?.[0] ?? null);
                  }}
                  className="flex h-32 cursor-pointer flex-col items-center justify-center gap-2 rounded-lg border border-dashed border-border text-sm text-foreground/55 hover:border-brand hover:bg-brand-soft/30 hover:text-brand"
                >
                  <Paperclip className="h-5 w-5" />
                  Clique ou arraste o arquivo
                </button>
              )}
            </div>
            <label className="flex flex-col gap-1 text-xs font-medium text-foreground/60">
              {arquivo ? "Observações (opcional)" : "…ou cole o texto da ata"}
              <textarea
                value={texto}
                onChange={(e) => setTexto(e.target.value)}
                placeholder={arquivo ? "Algo que não está na ata e a IA deve considerar." : "Cole aqui a ata ou suas anotações da reunião."}
                className={campo("h-32 resize-none py-2 leading-relaxed")}
              />
            </label>
          </div>

          <Erro texto={erro} />
        </div>

        <div className="flex items-center justify-end gap-2 border-t border-border px-5 py-3">
          <button type="button" disabled={ocupado} onClick={aoFechar} className="h-9 cursor-pointer rounded-lg px-3 text-sm font-medium text-foreground/60 hover:bg-surface-muted">
            Cancelar
          </button>
          <button
            type="button"
            disabled={ocupado}
            onClick={enviar}
            className="inline-flex h-9 cursor-pointer items-center gap-2 rounded-lg bg-brand px-4 text-sm font-medium text-brand-foreground hover:bg-brand-hover disabled:cursor-wait disabled:opacity-70"
          >
            {ocupado ? <Loader2 className="h-4 w-4 animate-spin" /> : <Sparkles className="h-4 w-4" />}
            {etapa ?? "Registrar e ler a ata"}
          </button>
        </div>
      </div>
    </div>
  );
}
