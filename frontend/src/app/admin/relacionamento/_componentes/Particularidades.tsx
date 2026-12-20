"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Plus, Quote, Tag, User, X } from "lucide-react";
import { adicionarParticularidade, removerParticularidade } from "@/lib/actions/relacionamento";
import type { EmpresaCompleta, Particularidade } from "@/lib/relacionamento";
import { BotaoTexto, campo, Erro, Secao, tituloNome } from "./ui";

function dataCurta(iso: string) {
  return new Date(iso).toLocaleDateString("pt-BR", { day: "2-digit", month: "2-digit", year: "2-digit" });
}

/** De onde vem: só aparece quando não é desta empresa — vale também nas outras empresas da pessoa/reunião. */
function Origem({ p }: { p: Particularidade }) {
  if (p.escopo === "PESSOA" && p.escopoNome) {
    return (
      <span className="inline-flex items-center gap-1" title="Sobre esta pessoa: aparece em todas as empresas dela">
        <User className="h-3 w-3" /> {tituloNome(p.escopoNome).split(" ")[0]}
      </span>
    );
  }
  if (p.reuniaoData) {
    return (
      <span className="inline-flex items-center gap-1" title="Saiu de uma reunião: aparece em todas as empresas da reunião">
        <Quote className="h-3 w-3" /> Reunião {dataCurta(p.reuniaoData).slice(0, 5)}
        {p.minuto ? ` · ${p.minuto.replace(/^00:/, "")}` : ""}
      </span>
    );
  }
  return null;
}

export function Particularidades({ empresa }: { empresa: EmpresaCompleta }) {
  const router = useRouter();
  const ficha = empresa.ficha!;
  const etiquetas = ficha.particularidades.filter((p) => p.tipo === "ETIQUETA");
  const notas = ficha.particularidades.filter((p) => p.tipo === "NOTA");
  const [novaEtiqueta, setNovaEtiqueta] = useState("");
  const [novaNota, setNovaNota] = useState("");
  const [escrevendoNota, setEscrevendoNota] = useState(false);
  const [erro, setErro] = useState<string | null>(null);
  const [pendente, startTransition] = useTransition();
  const podeEditar = empresa.podeEditar;

  function adicionar(tipo: "ETIQUETA" | "NOTA", texto: string, limpar: () => void) {
    if (!texto.trim()) return;
    setErro(null);
    startTransition(async () => {
      const r = await adicionarParticularidade({ companyId: empresa.id, tipo, texto });
      if (r.error) return setErro(r.error);
      limpar();
      router.refresh();
    });
  }

  function remover(p: Particularidade) {
    const aviso = p.escopo === "EMPRESA" ? "" : " Ela também sai das outras empresas ligadas.";
    if (!confirm(`Remover "${p.texto.slice(0, 60)}"?${aviso}`)) return;
    startTransition(async () => {
      const r = await removerParticularidade(empresa.id, p.id);
      if (r.error) setErro(r.error);
      router.refresh();
    });
  }

  return (
    <Secao titulo="Particularidades" icone={Tag}>
      <div className="flex flex-wrap items-center gap-1.5">
        {etiquetas.map((e) => (
          <span
            key={e.id}
            title={[e.criadaPor, dataCurta(e.criadaEm)].filter(Boolean).join(" · ")}
            className="group inline-flex items-center gap-1 rounded-full border border-border bg-surface-muted py-1 pl-2.5 pr-1.5 text-xs text-foreground/75"
          >
            {e.texto}
            {e.escopo === "PESSOA" && <User className="h-3 w-3 text-foreground/35" aria-label="Sobre a pessoa" />}
            {podeEditar && (
              <button type="button" onClick={() => remover(e)} className="cursor-pointer rounded-full p-0.5 text-foreground/30 opacity-0 hover:bg-danger-soft hover:text-danger group-hover:opacity-100" aria-label="Remover etiqueta">
                <X className="h-3 w-3" />
              </button>
            )}
          </span>
        ))}
        {podeEditar && (
          <form
            onSubmit={(ev) => {
              ev.preventDefault();
              adicionar("ETIQUETA", novaEtiqueta, () => setNovaEtiqueta(""));
            }}
          >
            <input
              value={novaEtiqueta}
              onChange={(e) => setNovaEtiqueta(e.target.value)}
              maxLength={40}
              disabled={pendente}
              placeholder="+ etiqueta"
              className="h-7 w-32 rounded-full border border-dashed border-border bg-transparent px-2.5 text-xs text-foreground placeholder:text-foreground/40 outline-none focus:w-48 focus:border-brand"
            />
          </form>
        )}
      </div>

      <ul className="mt-4 flex flex-col gap-3">
        {notas.map((n) => (
          <li key={n.id} className="group text-sm leading-relaxed text-foreground/75">
            <p className="whitespace-pre-line">{n.texto}</p>
            <p className="mt-0.5 flex flex-wrap items-center gap-2 text-[11px] text-foreground/40">
              <Origem p={n} />
              {n.escopo === "EMPRESA" && (
                <span>
                  {n.criadaPor?.split(" ")[0]} · {dataCurta(n.criadaEm)}
                </span>
              )}
              {podeEditar && (
                <button type="button" onClick={() => remover(n)} className="cursor-pointer text-foreground/40 opacity-0 hover:text-danger group-hover:opacity-100">
                  remover
                </button>
              )}
            </p>
          </li>
        ))}
      </ul>

      {podeEditar &&
        (escrevendoNota ? (
          <div className="mt-3">
            <textarea
              className={campo("h-20 resize-y py-2")}
              autoFocus
              value={novaNota}
              onChange={(e) => setNovaNota(e.target.value)}
              placeholder="O que é bom saber antes de falar com esta empresa?"
            />
            <div className="mt-2 flex gap-2">
              <button
                type="button"
                disabled={pendente}
                onClick={() =>
                  adicionar("NOTA", novaNota, () => {
                    setNovaNota("");
                    setEscrevendoNota(false);
                  })
                }
                className="h-8 cursor-pointer rounded-lg bg-brand px-3 text-xs font-medium text-brand-foreground hover:bg-brand-hover disabled:opacity-60"
              >
                Salvar nota
              </button>
              <button type="button" onClick={() => setEscrevendoNota(false)} className="h-8 cursor-pointer rounded-lg border border-border px-3 text-xs font-medium text-foreground/70 hover:bg-surface-muted">
                Cancelar
              </button>
            </div>
          </div>
        ) : (
          <BotaoTexto className="mt-2" onClick={() => setEscrevendoNota(true)}>
            <Plus className="h-3.5 w-3.5" /> Nota
          </BotaoTexto>
        ))}
      {etiquetas.length === 0 && notas.length === 0 && !escrevendoNota && (
        <p className="mt-2 text-xs text-foreground/45">
          Ex.: prefere e-mail, decide em família, detalhista. Só os sócios e o responsável veem isso.
        </p>
      )}
      <Erro texto={erro} />
    </Secao>
  );
}
