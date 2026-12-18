"use client";

import { useEffect, useMemo, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import {
  DndContext,
  DragOverlay,
  PointerSensor,
  useDraggable,
  useDroppable,
  useSensor,
  useSensors,
  type DragEndEvent,
  type DragStartEvent,
} from "@dnd-kit/core";
import { moverProspectEtapa } from "@/lib/actions/comercial";
import { Card } from "@/components/ui/Card";
import { Alert } from "@/components/ui/Alert";
import { Input } from "@/components/ui/Input";
import { Select } from "@/components/ui/Select";
import { cn } from "@/lib/cn";
import { normalizarBusca } from "./busca";

type Etapa = { id: string; nome: string; cor: string; tipo: string };
type Prospect = {
  id: string;
  nome: string;
  especialidade: string | null;
  cidade: string | null;
  honorario_soma: number | null;
  etapa_id: string;
  responsavelId: string | null;
  responsavelNome: string | null;
  tipoOnboarding: string | null;
  /** Nome, especialidade, cidade, indicação, origem, responsável e documento, já normalizados. */
  busca: string;
};

type Filtros = { texto: string; responsavel: string; tipo: string; cidade: string };
const FILTROS_VAZIOS: Filtros = { texto: "", responsavel: "", tipo: "", cidade: "" };
const CHAVE_FILTROS = "comercial-filtros";
const SEM_RESPONSAVEL = "__sem__";

function casaFiltros(p: Prospect, f: Filtros): boolean {
  if (f.responsavel === SEM_RESPONSAVEL) {
    if (p.responsavelId) return false;
  } else if (f.responsavel && p.responsavelId !== f.responsavel) {
    return false;
  }
  if (f.tipo && p.tipoOnboarding !== f.tipo) return false;
  if (f.cidade && normalizarBusca(p.cidade ?? "") !== f.cidade) return false;
  const termos = normalizarBusca(f.texto).split(/\s+/).filter(Boolean);
  return termos.every((t) => {
    if (p.busca.includes(t)) return true;
    // CPF/CNPJ digitado com pontuação: compara só os dígitos.
    const digitos = t.replace(/\D/g, "");
    return digitos.length >= 3 && digitos.length === t.replace(/[.\-\/]/g, "").length && p.busca.includes(digitos);
  });
}

function formatMoney(value: number | null) {
  if (value == null) return null;
  return value.toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
}

function ProspectCardContent({ prospect }: { prospect: Prospect }) {
  const especialidadeECidade = [prospect.especialidade, prospect.cidade].filter(Boolean).join(" · ");
  return (
    <>
      <span className="text-sm font-medium text-foreground">{prospect.nome}</span>
      {especialidadeECidade && (
        <p className="mt-0.5 text-xs text-foreground/50">{especialidadeECidade}</p>
      )}
      <div className="mt-1 flex items-center justify-between text-xs text-foreground/50">
        <span>{formatMoney(prospect.honorario_soma) ?? "—"}</span>
        <span>{prospect.responsavelNome ?? "—"}</span>
      </div>
    </>
  );
}

function DraggableProspectCard({
  prospect,
  podeEditar,
  clienteAtivo,
}: {
  prospect: Prospect;
  podeEditar: boolean;
  clienteAtivo: boolean;
}) {
  const { attributes, listeners, setNodeRef, isDragging } = useDraggable({
    id: prospect.id,
    disabled: !podeEditar,
  });

  return (
    <div
      ref={setNodeRef}
      className={cn(
        "touch-none rounded-xl border border-border bg-surface p-3 shadow-sm",
        podeEditar && "cursor-grab active:cursor-grabbing",
        isDragging && "opacity-30",
      )}
      {...(podeEditar ? { ...listeners, ...attributes } : {})}
    >
      <Link href={`/comercial/${prospect.id}`} className="block hover:underline">
        <ProspectCardContent prospect={prospect} />
      </Link>
      {clienteAtivo && (
        <Link
          href={`/comercial/${prospect.id}#mensagem-novo-cliente`}
          className="mt-2 block text-xs font-medium text-brand hover:underline"
        >
          Mensagem de novo cliente →
        </Link>
      )}
    </div>
  );
}

function DroppableColumn({ etapa, children }: { etapa: Etapa; children: React.ReactNode }) {
  const { setNodeRef, isOver } = useDroppable({ id: etapa.id });
  return (
    <div
      ref={setNodeRef}
      className={cn(
        "flex min-h-[120px] flex-1 flex-col gap-2 overflow-y-auto rounded-lg p-1.5 transition-colors",
        isOver && "bg-brand/10 ring-2 ring-brand",
      )}
    >
      {children}
    </div>
  );
}

export function KanbanBoard({
  etapas,
  prospects: prospectsIniciais,
  podeEditar,
  podeConfirmarCliente,
}: {
  etapas: Etapa[];
  prospects: Prospect[];
  podeEditar: boolean;
  podeConfirmarCliente: boolean;
}) {
  const [prospects, setProspects] = useState(prospectsIniciais);
  const [filtros, setFiltros] = useState<Filtros>(FILTROS_VAZIOS);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [, startTransition] = useTransition();
  const router = useRouter();

  // distance de 8px evita que um clique simples (abrir o detalhe pelo Link)
  // seja interpretado como início de arraste.
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 8 } }));

  // Guarda os filtros na aba do navegador: abrir um card e voltar não perde a busca.
  useEffect(() => {
    try {
      const salvo = sessionStorage.getItem(CHAVE_FILTROS);
      // eslint-disable-next-line react-hooks/set-state-in-effect -- leitura única do sessionStorage após montar (evita divergência de hidratação)
      if (salvo) setFiltros({ ...FILTROS_VAZIOS, ...JSON.parse(salvo) });
    } catch {
      // sessionStorage indisponível ou valor inválido: começa sem filtro.
    }
  }, []);

  function mudarFiltro(campo: keyof Filtros, valor: string) {
    setFiltros((atual) => {
      const novo = { ...atual, [campo]: valor };
      try {
        sessionStorage.setItem(CHAVE_FILTROS, JSON.stringify(novo));
      } catch {
        // ignora
      }
      return novo;
    });
  }

  function limparFiltros() {
    setFiltros(FILTROS_VAZIOS);
    try {
      sessionStorage.removeItem(CHAVE_FILTROS);
    } catch {
      // ignora
    }
  }

  const responsaveis = useMemo(() => {
    const mapa = new Map<string, string>();
    for (const p of prospects) if (p.responsavelId) mapa.set(p.responsavelId, p.responsavelNome ?? "Sem nome");
    return [...mapa].sort((a, b) => a[1].localeCompare(b[1], "pt-BR"));
  }, [prospects]);
  const temSemResponsavel = prospects.some((p) => !p.responsavelId);

  const cidades = useMemo(() => {
    const mapa = new Map<string, string>();
    for (const p of prospects) {
      const c = p.cidade?.trim();
      if (c && !mapa.has(normalizarBusca(c))) mapa.set(normalizarBusca(c), c);
    }
    return [...mapa].sort((a, b) => a[1].localeCompare(b[1], "pt-BR"));
  }, [prospects]);

  const filtrando = Object.values(filtros).some(Boolean);
  const visiveis = filtrando ? prospects.filter((p) => casaFiltros(p, filtros)) : prospects;

  const porEtapa = new Map<string, Prospect[]>();
  for (const p of visiveis) {
    const lista = porEtapa.get(p.etapa_id) ?? [];
    lista.push(p);
    porEtapa.set(p.etapa_id, lista);
  }
  const activeProspect = activeId ? prospects.find((p) => p.id === activeId) : null;

  function handleDragStart(event: DragStartEvent) {
    setError(null);
    setActiveId(event.active.id as string);
  }

  function handleDragEnd(event: DragEndEvent) {
    setActiveId(null);
    const { active, over } = event;
    if (!over) return;

    const prospectId = active.id as string;
    const etapaDestinoId = over.id as string;
    const prospect = prospects.find((p) => p.id === prospectId);
    if (!prospect || prospect.etapa_id === etapaDestinoId) return;

    const etapaDestino = etapas.find((e) => e.id === etapaDestinoId);
    if (!etapaDestino) return;

    // Etapa TERMINAL_GANHO nunca move direto — abre a tela de confirmação
    // que cria a empresa de verdade (mesma regra do menu antigo).
    if (etapaDestino.tipo === "TERMINAL_GANHO") {
      if (!podeConfirmarCliente) {
        setError("Virar Cliente Ativo cria a empresa no sistema e fica com a equipe da SOMA. Peça pra alguém da equipe confirmar.");
        return;
      }
      router.push(`/comercial/${prospectId}/confirmar-cliente`);
      return;
    }

    const etapaAnterior = prospect.etapa_id;
    setProspects((prev) => prev.map((p) => (p.id === prospectId ? { ...p, etapa_id: etapaDestinoId } : p)));
    startTransition(() => {
      moverProspectEtapa(prospectId, etapaDestinoId).catch(() => {
        setProspects((prev) => prev.map((p) => (p.id === prospectId ? { ...p, etapa_id: etapaAnterior } : p)));
        setError("Não foi possível mover o prospect. Tente de novo.");
      });
    });
  }

  return (
    <div className="flex flex-col gap-3">
      {error && <Alert tone="danger">{error}</Alert>}
      <div className="flex flex-col gap-2 rounded-xl border border-border bg-surface p-3 lg:flex-row lg:items-center">
        <Input
          type="search"
          value={filtros.texto}
          onChange={(e) => mudarFiltro("texto", e.target.value)}
          placeholder="Buscar por nome, especialidade, cidade, indicação ou CPF/CNPJ"
          aria-label="Buscar prospect"
          className="h-10 lg:flex-1"
        />
        <Select
          value={filtros.responsavel}
          onChange={(e) => mudarFiltro("responsavel", e.target.value)}
          aria-label="Filtrar por responsável"
          className="h-10 lg:w-48"
        >
          <option value="">Todos os responsáveis</option>
          {responsaveis.map(([id, nome]) => (
            <option key={id} value={id}>
              {nome}
            </option>
          ))}
          {temSemResponsavel && <option value={SEM_RESPONSAVEL}>Sem responsável</option>}
        </Select>
        <Select
          value={filtros.tipo}
          onChange={(e) => mudarFiltro("tipo", e.target.value)}
          aria-label="Filtrar por tipo"
          className="h-10 lg:w-44"
        >
          <option value="">Todos os tipos</option>
          <option value="TRANSICAO_CONTABIL">Transição contábil</option>
          <option value="ABERTURA_NOVO_CNPJ">Abertura de CNPJ</option>
        </Select>
        <Select
          value={filtros.cidade}
          onChange={(e) => mudarFiltro("cidade", e.target.value)}
          aria-label="Filtrar por cidade"
          className="h-10 lg:w-44"
        >
          <option value="">Todas as cidades</option>
          {cidades.map(([chave, nome]) => (
            <option key={chave} value={chave}>
              {nome}
            </option>
          ))}
        </Select>
        {filtrando && (
          <div className="flex items-center justify-between gap-3 text-sm lg:justify-start">
            <span className="whitespace-nowrap text-foreground/60">
              {visiveis.length} de {prospects.length}
            </span>
            <button type="button" onClick={limparFiltros} className="whitespace-nowrap font-medium text-brand hover:underline">
              Limpar
            </button>
          </div>
        )}
      </div>
      <DndContext
        id="comercial-kanban"
        sensors={sensors}
        onDragStart={handleDragStart}
        onDragEnd={handleDragEnd}
      >
        <div
          className="flex gap-4 overflow-x-auto pb-4"
          style={{ height: "calc(100vh - 280px)", minHeight: 360 }}
        >
          {etapas.map((etapa) => {
            const cards = porEtapa.get(etapa.id) ?? [];
            return (
              <div key={etapa.id} className="flex w-[85vw] shrink-0 flex-col gap-3 sm:w-72">
                <div
                  className="flex shrink-0 items-center justify-between rounded-lg px-3 py-2 text-sm font-semibold text-white"
                  style={{ backgroundColor: etapa.cor }}
                >
                  <span>{etapa.nome}</span>
                  <span className="rounded-full bg-black/15 px-2 py-0.5 text-xs">{cards.length}</span>
                </div>
                <DroppableColumn etapa={etapa}>
                  {cards.map((prospect) => (
                    <DraggableProspectCard
                      key={prospect.id}
                      prospect={prospect}
                      podeEditar={podeEditar}
                      clienteAtivo={etapa.tipo === "TERMINAL_GANHO"}
                    />
                  ))}
                  {cards.length === 0 && (
                    <p className="px-1 text-xs text-foreground/40">
                      {filtrando ? "Nenhum resultado nesta etapa." : "Arraste um prospect pra cá."}
                    </p>
                  )}
                </DroppableColumn>
              </div>
            );
          })}
        </div>
        <DragOverlay>
          {activeProspect && (
            <Card className="w-72 rotate-2 p-3 shadow-lg">
              <ProspectCardContent prospect={activeProspect} />
            </Card>
          )}
        </DragOverlay>
      </DndContext>
    </div>
  );
}
