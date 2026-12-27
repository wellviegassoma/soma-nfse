"use client";

import { useState, useTransition } from "react";
import { adicionarExclusao, definirRegra, removerExclusao, removerRegra } from "@/lib/actions/produtividade";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";
import { Select } from "@/components/ui/Select";
import { cn } from "@/lib/cn";

type ClasseRegra = "produtivo" | "improdutivo" | "neutro";

const BOTOES: { classe: ClasseRegra; rotulo: string; cor: string }[] = [
  { classe: "produtivo", rotulo: "Produtivo", cor: "border-success/40 text-success hover:bg-success-soft" },
  { classe: "neutro", rotulo: "Neutro", cor: "border-border text-foreground/65 hover:bg-surface-muted" },
  { classe: "improdutivo", rotulo: "Improdutivo", cor: "border-danger/40 text-danger hover:bg-danger-soft" },
];

/** Três botões para classificar um item da fila de não classificados. */
export function ClassificarBotoes({ tipo, valor }: { tipo: "programa" | "dominio"; valor: string }) {
  const [erro, setErro] = useState<string | null>(null);
  const [pendente, iniciar] = useTransition();
  return (
    <span className="inline-flex items-center gap-1.5">
      {erro && <span className="text-xs text-danger">{erro}</span>}
      {BOTOES.map((b) => (
        <button
          key={b.classe}
          type="button"
          disabled={pendente}
          onClick={() =>
            iniciar(async () => {
              const r = await definirRegra({ tipo, valor, classe: b.classe });
              setErro(r.error ?? null);
            })
          }
          className={cn("cursor-pointer rounded-md border px-2 py-1 text-xs font-medium disabled:opacity-50", b.cor)}
        >
          {b.rotulo}
        </button>
      ))}
    </span>
  );
}

/** Troca a classe de uma regra existente ou remove. */
export function RegraControles({ id, tipo, valor, classe, userId }: { id: string; tipo: "programa" | "dominio"; valor: string; classe: ClasseRegra; userId: string | null }) {
  const [erro, setErro] = useState<string | null>(null);
  const [pendente, iniciar] = useTransition();
  return (
    <span className="inline-flex items-center gap-2">
      {erro && <span className="text-xs text-danger">{erro}</span>}
      <select
        value={classe}
        disabled={pendente}
        onChange={(e) =>
          iniciar(async () => {
            const r = await definirRegra({ tipo, valor, classe: e.target.value as ClasseRegra, userId });
            setErro(r.error ?? null);
          })
        }
        className="h-8 rounded-md border border-border bg-surface px-2 text-xs"
      >
        <option value="produtivo">Produtivo</option>
        <option value="neutro">Neutro</option>
        <option value="improdutivo">Improdutivo</option>
      </select>
      <button
        type="button"
        disabled={pendente}
        onClick={() =>
          iniciar(async () => {
            const r = await removerRegra(id);
            setErro(r.error ?? null);
          })
        }
        className="cursor-pointer text-xs font-medium text-danger hover:underline disabled:opacity-50"
      >
        Remover
      </button>
    </span>
  );
}

export function NovaRegra({ equipe }: { equipe: { id: string; nome: string }[] }) {
  const [tipo, setTipo] = useState<"dominio" | "programa">("dominio");
  const [valor, setValor] = useState("");
  const [classe, setClasse] = useState<ClasseRegra>("produtivo");
  const [userId, setUserId] = useState("");
  const [erro, setErro] = useState<string | null>(null);
  const [pendente, iniciar] = useTransition();

  function salvar() {
    setErro(null);
    iniciar(async () => {
      const r = await definirRegra({ tipo, valor, classe, userId: userId || null });
      if (r.error) setErro(r.error);
      else setValor("");
    });
  }

  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap items-end gap-2">
        <label className="flex flex-col gap-1 text-xs text-foreground/60">
          Tipo
          <Select value={tipo} onChange={(e) => setTipo(e.target.value as "dominio" | "programa")} className="h-10 w-36">
            <option value="dominio">Site</option>
            <option value="programa">Programa</option>
          </Select>
        </label>
        <label className="flex min-w-[220px] flex-1 flex-col gap-1 text-xs text-foreground/60">
          {tipo === "dominio" ? "Endereço (vale para os subdomínios)" : "Nome do executável, sem .exe"}
          <Input
            value={valor}
            onChange={(e) => setValor(e.target.value)}
            placeholder={tipo === "dominio" ? "web.whatsapp.com" : "excel"}
            className="h-10"
          />
        </label>
        <label className="flex flex-col gap-1 text-xs text-foreground/60">
          Classe
          <Select value={classe} onChange={(e) => setClasse(e.target.value as ClasseRegra)} className="h-10 w-40">
            <option value="produtivo">Produtivo</option>
            <option value="neutro">Neutro</option>
            <option value="improdutivo">Improdutivo</option>
          </Select>
        </label>
        <label className="flex flex-col gap-1 text-xs text-foreground/60">
          Vale para
          <Select value={userId} onChange={(e) => setUserId(e.target.value)} className="h-10 w-52">
            <option value="">Todos</option>
            {equipe.map((p) => (
              <option key={p.id} value={p.id}>
                Só {p.nome}
              </option>
            ))}
          </Select>
        </label>
        <Button onClick={salvar} loading={pendente} disabled={valor.trim().length < 2}>
          Adicionar
        </Button>
      </div>
      {erro && <span className="text-xs text-danger">{erro}</span>}
    </div>
  );
}

export function NovaExclusao() {
  const [tipo, setTipo] = useState<"dominio" | "programa" | "titulo">("dominio");
  const [valor, setValor] = useState("");
  const [ocultar, setOcultar] = useState(true);
  const [erro, setErro] = useState<string | null>(null);
  const [pendente, iniciar] = useTransition();

  function salvar() {
    setErro(null);
    iniciar(async () => {
      const r = await adicionarExclusao({ tipo, valor, ocultar });
      if (r.error) setErro(r.error);
      else setValor("");
    });
  }

  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap items-end gap-2">
        <label className="flex flex-col gap-1 text-xs text-foreground/60">
          Tipo
          <Select value={tipo} onChange={(e) => setTipo(e.target.value as "dominio" | "programa" | "titulo")} className="h-10 w-44">
            <option value="dominio">Site</option>
            <option value="programa">Programa</option>
            <option value="titulo">Título contém</option>
          </Select>
        </label>
        <label className="flex min-w-[220px] flex-1 flex-col gap-1 text-xs text-foreground/60">
          {tipo === "dominio" ? "Endereço (vale para os subdomínios)" : tipo === "programa" ? "Nome do executável, sem .exe" : "Trecho do título da janela"}
          <Input value={valor} onChange={(e) => setValor(e.target.value)} className="h-10" />
        </label>
        <label className="flex h-10 items-center gap-2 text-sm text-foreground/75">
          <input type="checkbox" checked={ocultar} onChange={(e) => setOcultar(e.target.checked)} className="h-4 w-4" />
          Ocultar também o nome e o endereço
        </label>
        <Button onClick={salvar} loading={pendente} disabled={valor.trim().length < 2}>
          Adicionar
        </Button>
      </div>
      {erro && <span className="text-xs text-danger">{erro}</span>}
    </div>
  );
}

export function RemoverExclusao({ id }: { id: string }) {
  const [erro, setErro] = useState<string | null>(null);
  const [pendente, iniciar] = useTransition();
  return (
    <span className="inline-flex items-center gap-2">
      {erro && <span className="text-xs text-danger">{erro}</span>}
      <button
        type="button"
        disabled={pendente}
        onClick={() => {
          if (!window.confirm("Tirar da lista? A partir daí esse item volta a poder ser capturado, se for classificado como improdutivo.")) return;
          iniciar(async () => {
            const r = await removerExclusao(id);
            setErro(r.error ?? null);
          });
        }}
        className="cursor-pointer text-xs font-medium text-danger hover:underline disabled:opacity-50"
      >
        Remover
      </button>
    </span>
  );
}
