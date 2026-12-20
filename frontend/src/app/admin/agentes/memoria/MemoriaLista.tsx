"use client";

import { useState, useTransition } from "react";
import { criarMemoria, editarMemoria, mudarStatusMemoria } from "@/lib/actions/agentes-memoria";
import { Button } from "@/components/ui/Button";
import { cn } from "@/lib/cn";

type Tipo = "PREFERENCIA" | "DECISAO" | "REGRA" | "FATO";
type Escopo = "WELLINGTON" | "GERAL" | "REGIME" | "EMPRESA";

export type MemoriaTela = {
  id: string;
  conteudo: string;
  tipo: Tipo;
  escopo: Escopo;
  status: "PROPOSTA" | "ATIVA" | "ARQUIVADA";
  origem: string;
  criadaTxt: string;
};

const TIPO_TXT: Record<Tipo, string> = { PREFERENCIA: "Preferência", DECISAO: "Decisão", REGRA: "Regra", FATO: "Fato" };
const ESCOPO_TXT: Record<Escopo, string> = { WELLINGTON: "Wellington", GERAL: "SOMA toda", REGIME: "Regime", EMPRESA: "Empresa" };
const ORIGEM_TXT: Record<string, string> = { WHATSAPP: "pelo WhatsApp", PAINEL: "pelo painel", SEMENTE: "sugestão inicial" };

const campo = "rounded-lg border border-border bg-surface px-2 py-1.5 text-sm text-foreground";

export function MemoriaLista({ memorias, vazio }: { memorias: MemoriaTela[]; vazio: string }) {
  if (!memorias.length) return vazio ? <p className="px-5 py-8 text-center text-sm text-foreground/50">{vazio}</p> : null;
  return (
    <div className="divide-y divide-border">
      {memorias.map((m) => (
        <Linha key={m.id} m={m} />
      ))}
    </div>
  );
}

function Linha({ m }: { m: MemoriaTela }) {
  const [pendente, iniciar] = useTransition();
  const [erro, setErro] = useState<string | null>(null);
  const [editando, setEditando] = useState(false);

  function executar(acao: () => Promise<{ error?: string }>, depois?: () => void) {
    setErro(null);
    iniciar(async () => {
      const r = await acao();
      if (r.error) setErro(r.error);
      else depois?.();
    });
  }

  if (editando) {
    return (
      <div className="px-5 py-4">
        <Formulario
          inicial={m}
          pendente={pendente}
          erro={erro}
          rotulo="Salvar"
          onCancelar={() => setEditando(false)}
          onSalvar={(v) => executar(() => editarMemoria(m.id, v), () => setEditando(false))}
        />
      </div>
    );
  }

  return (
    <div className={cn("flex flex-col gap-2 px-5 py-4 sm:flex-row sm:items-start", pendente && "opacity-60")}>
      <div className="min-w-0 flex-1">
        <p className="whitespace-pre-wrap break-words text-sm text-foreground">{m.conteudo}</p>
        <div className="mt-1 flex flex-wrap gap-x-3 gap-y-1 text-xs text-foreground/50">
          <span className="rounded bg-foreground/5 px-1.5 py-0.5 text-foreground/60">{TIPO_TXT[m.tipo]}</span>
          <span>Vale para: {ESCOPO_TXT[m.escopo]}</span>
          <span>
            {m.criadaTxt} · {ORIGEM_TXT[m.origem] ?? m.origem}
          </span>
        </div>
        {erro && <p className="mt-1 text-xs text-danger">{erro}</p>}
      </div>
      <div className="flex shrink-0 flex-wrap gap-2">
        {m.status === "PROPOSTA" && (
          <Botao disabled={pendente} forte onClick={() => executar(() => mudarStatusMemoria(m.id, "aprovar"))}>
            Aprovar
          </Botao>
        )}
        {m.status !== "ARQUIVADA" && (
          <Botao disabled={pendente} onClick={() => setEditando(true)}>
            Editar
          </Botao>
        )}
        {m.status === "ARQUIVADA" ? (
          <Botao disabled={pendente} onClick={() => executar(() => mudarStatusMemoria(m.id, "reativar"))}>
            Reativar
          </Botao>
        ) : (
          <Botao disabled={pendente} onClick={() => executar(() => mudarStatusMemoria(m.id, "arquivar"))}>
            {m.status === "PROPOSTA" ? "Descartar" : "Arquivar"}
          </Botao>
        )}
      </div>
    </div>
  );
}

export function NovaMemoria() {
  const [aberto, setAberto] = useState(false);
  const [pendente, iniciar] = useTransition();
  const [erro, setErro] = useState<string | null>(null);
  if (!aberto) {
    return (
      <div className="border-b border-border px-5 py-3">
        <Button variant="secondary" onClick={() => setAberto(true)}>
          Ensinar algo novo
        </Button>
      </div>
    );
  }
  return (
    <div className="border-b border-border px-5 py-4">
      <Formulario
        inicial={{ conteudo: "", tipo: "PREFERENCIA", escopo: "WELLINGTON" }}
        pendente={pendente}
        erro={erro}
        rotulo="Guardar"
        onCancelar={() => setAberto(false)}
        onSalvar={(v) => {
          setErro(null);
          iniciar(async () => {
            const r = await criarMemoria(v);
            if (r.error) setErro(r.error);
            else setAberto(false);
          });
        }}
      />
    </div>
  );
}

type Valores = { conteudo: string; tipo: Tipo; escopo: "WELLINGTON" | "GERAL" };

function Formulario({
  inicial,
  pendente,
  erro,
  rotulo,
  onSalvar,
  onCancelar,
}: {
  inicial: { conteudo: string; tipo: Tipo; escopo: Escopo };
  pendente: boolean;
  erro: string | null;
  rotulo: string;
  onSalvar: (v: Valores) => void;
  onCancelar: () => void;
}) {
  const [conteudo, setConteudo] = useState(inicial.conteudo);
  const [tipo, setTipo] = useState<Tipo>(inicial.tipo);
  const [escopo, setEscopo] = useState<"WELLINGTON" | "GERAL">(inicial.escopo === "GERAL" ? "GERAL" : "WELLINGTON");
  return (
    <form
      className="flex flex-col gap-3"
      onSubmit={(e) => {
        e.preventDefault();
        onSalvar({ conteudo, tipo, escopo });
      }}
    >
      <textarea
        value={conteudo}
        onChange={(e) => setConteudo(e.target.value)}
        maxLength={500}
        rows={2}
        placeholder='Ex.: "Relatório para mim: o que precisa de atenção primeiro."'
        className={cn(campo, "w-full resize-y")}
        autoFocus
      />
      <div className="flex flex-wrap items-center gap-3 text-sm">
        <label className="flex items-center gap-2 text-foreground/70">
          Tipo
          <select value={tipo} onChange={(e) => setTipo(e.target.value as Tipo)} className={campo}>
            {(Object.keys(TIPO_TXT) as Tipo[]).map((t) => (
              <option key={t} value={t}>
                {TIPO_TXT[t]}
              </option>
            ))}
          </select>
        </label>
        <label className="flex items-center gap-2 text-foreground/70">
          Vale para
          <select value={escopo} onChange={(e) => setEscopo(e.target.value as "WELLINGTON" | "GERAL")} className={campo}>
            <option value="WELLINGTON">Wellington</option>
            <option value="GERAL">SOMA toda</option>
          </select>
        </label>
        <div className="ml-auto flex gap-2">
          <Button type="button" variant="ghost" onClick={onCancelar} disabled={pendente}>
            Cancelar
          </Button>
          <Button type="submit" loading={pendente}>
            {rotulo}
          </Button>
        </div>
      </div>
      {erro && <p className="text-xs text-danger">{erro}</p>}
    </form>
  );
}

function Botao({ children, onClick, disabled, forte }: { children: React.ReactNode; onClick: () => void; disabled?: boolean; forte?: boolean }) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      className={cn(
        "rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors disabled:opacity-50",
        forte ? "border-brand bg-brand text-brand-foreground hover:bg-brand-hover" : "border-border text-foreground/70 hover:bg-surface-muted",
      )}
    >
      {children}
    </button>
  );
}
