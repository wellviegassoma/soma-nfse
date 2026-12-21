"use client";

import { useState } from "react";
import { ArrowDownLeft, ArrowUpRight, Search } from "lucide-react";
import { cn } from "@/lib/cn";
import type { Combinado } from "@/lib/relacionamento-combinados";
import { ListaCombinados } from "../_componentes/ListaCombinados";
import { CLASSE_INFO } from "../_componentes/classe";
import { campo } from "../_componentes/ui";

type Lado = "TODOS" | "NOS" | "CLIENTE";
type Acomp = "TODOS" | "COBRAR" | "ACOMPANHAR";

function normalizar(s: string) {
  return s
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase();
}

function Pilula({
  ativo,
  onClick,
  children,
}: {
  ativo: boolean;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={cn(
        "inline-flex h-8 cursor-pointer items-center gap-1 rounded-lg border px-3 text-xs font-medium transition-colors",
        ativo
          ? "border-brand bg-brand-soft text-brand"
          : "border-border bg-surface text-foreground/60 hover:bg-surface-muted",
      )}
    >
      {children}
    </button>
  );
}

export function CentralCombinados({
  combinados,
  equipe,
  userId,
}: {
  combinados: Combinado[];
  equipe: { id: string; nome: string }[];
  userId: string;
}) {
  const temMeus = combinados.some((c) => c.responsavelId === userId);
  const [dono, setDono] = useState<string>(temMeus ? userId : "TODOS");
  const [lado, setLado] = useState<Lado>("TODOS");
  const [acomp, setAcomp] = useState<Acomp>("TODOS");
  const [classe, setClasse] = useState<string>("TODAS");
  const [busca, setBusca] = useState("");

  // Contador do topo: respeita só o filtro de dono (visão "minha" ou do escritório).
  const doDono = combinados.filter(
    (c) => dono === "TODOS" || c.responsavelId === dono,
  );
  const abertos = doDono.filter((c) => c.situacao === "ABERTO");
  const nos = abertos.filter((c) => c.lado === "NOS");
  const cliente = abertos.filter((c) => c.lado === "CLIENTE");
  const paraCobrar = cliente.filter((c) => c.acompanhamento !== "ACOMPANHAR");

  const b = normalizar(busca.trim());
  const filtrados = doDono.filter((c) => {
    if (lado !== "TODOS" && c.lado !== lado) return false;
    if (
      acomp !== "TODOS" &&
      (c.lado !== "CLIENTE" || (c.acompanhamento ?? "COBRAR") !== acomp)
    )
      return false;
    if (classe !== "TODAS" && (c.classe ?? "SEM") !== classe) return false;
    if (
      b &&
      !normalizar(`${c.codigo ?? ""} ${c.empresa} ${c.texto}`).includes(b)
    )
      return false;
    return true;
  });

  return (
    <div className="flex flex-col gap-5">
      <div className="grid gap-3 sm:grid-cols-2">
        <button
          type="button"
          onClick={() => {
            setLado(lado === "NOS" ? "TODOS" : "NOS");
            setAcomp("TODOS");
          }}
          className={cn(
            "flex cursor-pointer items-center gap-4 rounded-xl border bg-surface p-4 text-left shadow-sm transition-colors",
            lado === "NOS"
              ? "border-brand ring-4 ring-brand/10"
              : "border-border hover:border-brand/40",
          )}
        >
          <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-brand-soft">
            <ArrowUpRight className="h-5 w-5 text-brand" />
          </span>
          <div>
            <p className="text-xs font-medium text-foreground/55">
              Nós prometemos
            </p>
            <p className="text-2xl font-semibold text-foreground">
              {nos.length}
              {nos.some((c) => c.atrasado) && (
                <span className="ml-2 text-sm font-medium text-danger">
                  {nos.filter((c) => c.atrasado).length} atrasado(s)
                </span>
              )}
            </p>
          </div>
        </button>
        <button
          type="button"
          onClick={() => {
            setLado(lado === "CLIENTE" ? "TODOS" : "CLIENTE");
          }}
          className={cn(
            "flex cursor-pointer items-center gap-4 rounded-xl border bg-surface p-4 text-left shadow-sm transition-colors",
            lado === "CLIENTE"
              ? "border-warning ring-4 ring-warning/10"
              : "border-border hover:border-warning/40",
          )}
        >
          <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-warning-soft">
            <ArrowDownLeft className="h-5 w-5 text-warning" />
          </span>
          <div>
            <p className="text-xs font-medium text-foreground/55">
              Clientes ficaram de fazer
            </p>
            <p className="text-2xl font-semibold text-foreground">
              {cliente.length}
              <span className="ml-2 text-sm font-medium text-warning">
                {paraCobrar.length} para cobrar
              </span>
              {cliente.some((c) => c.atrasado) && (
                <span className="ml-2 text-sm font-medium text-danger">
                  {cliente.filter((c) => c.atrasado).length} atrasado(s)
                </span>
              )}
            </p>
          </div>
        </button>
      </div>

      <div className="flex flex-col gap-3 rounded-xl border border-border bg-surface p-4 shadow-sm">
        <div className="flex flex-wrap items-center gap-2">
          <Pilula ativo={dono === userId} onClick={() => setDono(userId)}>
            Meus
          </Pilula>
          <Pilula ativo={dono === "TODOS"} onClick={() => setDono("TODOS")}>
            Todo o escritório
          </Pilula>
          <select
            value={dono !== userId && dono !== "TODOS" ? dono : ""}
            onChange={(e) => setDono(e.target.value || "TODOS")}
            className={campo("h-8 w-auto cursor-pointer text-xs")}
          >
            <option value="">De outra pessoa…</option>
            {equipe
              .filter((p) => p.id !== userId)
              .map((p) => (
                <option key={p.id} value={p.id}>
                  {p.nome}
                </option>
              ))}
          </select>
          <div className="relative ml-auto min-w-[220px] flex-1 sm:max-w-xs">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-foreground/35" />
            <input
              value={busca}
              onChange={(e) => setBusca(e.target.value)}
              placeholder="Cliente, código ou assunto"
              className={campo("h-8 pl-8 text-xs")}
            />
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-[11px] font-medium uppercase tracking-wide text-foreground/40">
            Lado
          </span>
          <Pilula ativo={lado === "TODOS"} onClick={() => setLado("TODOS")}>
            Todos
          </Pilula>
          <Pilula ativo={lado === "NOS"} onClick={() => setLado("NOS")}>
            Nós prometemos
          </Pilula>
          <Pilula ativo={lado === "CLIENTE"} onClick={() => setLado("CLIENTE")}>
            Cliente ficou de fazer
          </Pilula>
          <span className="ml-3 text-[11px] font-medium uppercase tracking-wide text-foreground/40">
            Cliente
          </span>
          <Pilula
            ativo={acomp === "COBRAR"}
            onClick={() => setAcomp(acomp === "COBRAR" ? "TODOS" : "COBRAR")}
          >
            Para cobrar
          </Pilula>
          <Pilula
            ativo={acomp === "ACOMPANHAR"}
            onClick={() =>
              setAcomp(acomp === "ACOMPANHAR" ? "TODOS" : "ACOMPANHAR")
            }
          >
            Só acompanhar
          </Pilula>
          <span className="ml-3 text-[11px] font-medium uppercase tracking-wide text-foreground/40">
            Classe
          </span>
          {(["A", "B", "C"] as const).map((k) => (
            <Pilula
              key={k}
              ativo={classe === k}
              onClick={() => setClasse(classe === k ? "TODAS" : k)}
            >
              <span title={CLASSE_INFO[k].nome}>{k}</span>
            </Pilula>
          ))}
        </div>
      </div>

      <ListaCombinados
        combinados={filtrados}
        equipe={equipe}
        mostrarEmpresa
        vazio={
          combinados.length === 0
            ? "Nenhum combinado ainda. Eles nascem quando uma reunião é aprovada."
            : "Nenhum combinado com esses filtros."
        }
      />
    </div>
  );
}
