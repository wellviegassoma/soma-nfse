"use client";

import { useEffect, useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  ArrowLeft,
  ArrowUpRight,
  Building2,
  Check,
  CheckCircle2,
  ChevronDown,
  FileText,
  Lightbulb,
  Paperclip,
  ListChecks,
  RefreshCw,
  Sparkles,
  Trash2,
  Undo2,
  X,
} from "lucide-react";
import { cn } from "@/lib/cn";
import {
  aprovarReuniao,
  atualizarItemReuniao,
  atualizarSinalReuniao,
  adicionarEmpresaNaReuniao,
  definirEmpresaPrincipal,
  removerEmpresaDaReuniao,
  descartarReuniao,
  reprocessarReuniao,
} from "@/lib/actions/relacionamento-reunioes";
import type { ItemReuniao, ReuniaoCompleta, SinalReuniao } from "@/lib/relacionamento-reunioes";
import { BuscaEmpresa, campo, Erro, Secao } from "../../_componentes/ui";
import { BlocoParecer } from "../../_componentes/Parecer";

const FORMATO: Record<string, string> = { PRESENCIAL: "Presencial", MEET: "Google Meet", VIDEO: "Chamada de vídeo", TELEFONE: "Telefone" };

const TIPO_ITEM: Record<ItemReuniao["tipo"], { rotulo: string; cor: string }> = {
  TAREFA_EQUIPE: { rotulo: "Nós · equipe", cor: "bg-brand-soft text-brand" },
  COMPROMISSO_SOCIO: { rotulo: "Nós · sócio", cor: "bg-brand-soft text-brand" },
  PENDENCIA_CLIENTE: { rotulo: "Cliente ficou de fazer", cor: "bg-warning-soft text-warning" },
  DECISAO: { rotulo: "Decisão", cor: "bg-surface-muted text-foreground/60" },
};

const TIPO_SINAL: Record<SinalReuniao["tipo"], { rotulo: string; cor: string; vira: string }> = {
  ELOGIO: { rotulo: "Elogio", cor: "bg-success-soft text-success", vira: "nota na ficha" },
  RECLAMACAO: { rotulo: "Reclamação", cor: "bg-danger-soft text-danger", vira: "alerta na próxima reunião" },
  OPORTUNIDADE: { rotulo: "Oportunidade", cor: "bg-success-soft text-success", vira: "aparece na próxima reunião" },
  RISCO: { rotulo: "Risco", cor: "bg-danger-soft text-danger", vira: "alerta na próxima reunião" },
  INFO_ESTRATEGICA: { rotulo: "Estratégico", cor: "bg-brand-soft text-brand", vira: "nota na ficha" },
  PREFERENCIA: { rotulo: "Preferência", cor: "bg-surface-muted text-foreground/70", vira: "etiqueta na ficha" },
  PAPEL_PESSOA: { rotulo: "Papel", cor: "bg-surface-muted text-foreground/70", vira: "papel da pessoa" },
};

function dataHora(iso: string | null) {
  if (!iso) return "data desconhecida";
  return new Date(iso).toLocaleString("pt-BR", { day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" });
}

type Opcoes = {
  empresas: { id: string; nome: string }[];
  departamentos: { id: string; nome: string }[];
  equipe: { id: string; nome: string }[];
};

function LinhaItem({ item, opcoes, editavel }: { item: ItemReuniao; opcoes: Opcoes; editavel: boolean }) {
  const [i, setI] = useState(item);
  const [erro, setErro] = useState<string | null>(null);
  const [, startTransition] = useTransition();
  const descartado = i.status === "DESCARTADO";
  const aprovado = i.status === "APROVADO";

  function salvar(patch: Partial<ItemReuniao>) {
    const novo = { ...i, ...patch };
    setI(novo);
    setErro(null);
    startTransition(async () => {
      const r = await atualizarItemReuniao({
        itemId: i.id,
        ...(patch.tipo !== undefined && { tipo: patch.tipo }),
        ...(patch.texto !== undefined && { texto: patch.texto }),
        ...(patch.companyId !== undefined && { companyId: patch.companyId }),
        ...(patch.departamentoId !== undefined && { departamentoId: patch.departamentoId }),
        ...(patch.responsavelId !== undefined && { responsavelId: patch.responsavelId }),
        ...(patch.prazo !== undefined && { prazo: patch.prazo }),
        ...(patch.status !== undefined && patch.status !== "APROVADO" && { status: patch.status }),
        ...(patch.acompanhamento && { acompanhamento: patch.acompanhamento }),
      });
      if (r.error) setErro(r.error);
    });
  }

  const falta = !descartado && i.tipo !== "DECISAO" && !i.companyId;
  const travado = !editavel || aprovado;

  return (
    <li className={cn("rounded-lg border p-3", descartado ? "border-dashed border-border opacity-55" : falta ? "border-warning/50" : "border-border")}>
      <div className="flex flex-wrap items-start gap-2">
        <select
          disabled={travado || descartado}
          value={i.tipo}
          onChange={(e) => salvar({ tipo: e.target.value as ItemReuniao["tipo"] })}
          className={cn("h-7 cursor-pointer rounded-md border-0 px-2 text-xs font-medium outline-none", TIPO_ITEM[i.tipo].cor)}
        >
          {Object.entries(TIPO_ITEM).map(([k, v]) => (
            <option key={k} value={k}>
              {v.rotulo}
            </option>
          ))}
        </select>
        <input
          disabled={travado || descartado}
          defaultValue={i.texto}
          onBlur={(e) => e.target.value.trim() !== i.texto && salvar({ texto: e.target.value.trim() })}
          className={cn("min-w-[220px] flex-1 rounded-md border border-transparent bg-transparent px-1.5 py-1 text-sm font-medium text-foreground outline-none hover:border-border focus:border-brand", descartado && "line-through")}
        />
        {aprovado ? (
          <span className="inline-flex items-center gap-1 rounded-md bg-success-soft px-2 py-1 text-xs font-medium text-success">
            <Check className="h-3.5 w-3.5" />{" "}
            {i.tipo === "DECISAO" ? "Registrada" : i.situacao === "CONCLUIDO" ? "Concluído" : i.situacao === "CANCELADO" ? "Cancelado" : "Combinado aberto"}
          </span>
        ) : (
          editavel && (
            <button
              type="button"
              onClick={() => salvar({ status: descartado ? "PROPOSTO" : "DESCARTADO" })}
              className="inline-flex cursor-pointer items-center gap-1 rounded-md px-2 py-1 text-xs font-medium text-foreground/50 hover:bg-surface-muted hover:text-foreground"
            >
              {descartado ? <Undo2 className="h-3.5 w-3.5" /> : <Trash2 className="h-3.5 w-3.5" />}
              {descartado ? "Voltar" : "Descartar"}
            </button>
          )
        )}
      </div>

      {!descartado && i.tipo !== "DECISAO" && (
        <div className="mt-2 grid gap-2 sm:grid-cols-4">
          <select disabled={travado} value={i.companyId ?? ""} onChange={(e) => salvar({ companyId: e.target.value || null })} className={campo(cn("h-8 text-xs", !i.companyId && "border-warning"))}>
            <option value="">Empresa…</option>
            {opcoes.empresas.map((e) => (
              <option key={e.id} value={e.id}>
                {e.nome}
              </option>
            ))}
          </select>
          {i.tipo === "PENDENCIA_CLIENTE" ? (
            <select
              disabled={travado}
              value={i.acompanhamento ?? "COBRAR"}
              onChange={(e) => salvar({ acompanhamento: e.target.value as "COBRAR" | "ACOMPANHAR" })}
              className={campo("h-8 text-xs")}
              title="Cobrar: entra na fila de cobrança. Só acompanhar: é coisa do cliente; perguntar na próxima reunião."
            >
              <option value="COBRAR">Cobrar o cliente</option>
              <option value="ACOMPANHAR">Só acompanhar</option>
            </select>
          ) : (
            <span className="flex h-8 items-center text-xs text-foreground/45">Nós entregamos</span>
          )}
          <select disabled={travado} value={i.responsavelId ?? ""} onChange={(e) => salvar({ responsavelId: e.target.value || null })} className={campo("h-8 text-xs")}>
            <option value="">Dono: você, ao aprovar</option>
            {opcoes.equipe.map((p) => (
              <option key={p.id} value={p.id}>
                {p.nome}
              </option>
            ))}
          </select>
          <input
            disabled={travado}
            type="date"
            value={i.prazo ?? ""}
            onChange={(e) => salvar({ prazo: e.target.value || null })}
            className={campo("h-8 text-xs")}
            title="Sem prazo: data da reunião + 7 dias (nosso) ou + 10 dias (do cliente)"
          />
        </div>
      )}

      {i.trecho && (
        <p className="mt-2 text-xs text-foreground/50">
          {i.minuto && <span className="mr-1.5 font-mono text-foreground/40">{i.minuto.replace(/^00:/, "")}</span>}
          {i.quem && <span className="mr-1 font-medium text-foreground/60">{i.quem}:</span>}“{i.trecho}”
        </p>
      )}
      <Erro texto={erro} />
    </li>
  );
}

function LinhaSinal({ sinal, editavel }: { sinal: SinalReuniao; editavel: boolean }) {
  const [s, setS] = useState(sinal);
  const [, startTransition] = useTransition();
  const descartado = s.status === "DESCARTADO";
  const t = TIPO_SINAL[s.tipo];

  function salvar(patch: { texto?: string; status?: "PROPOSTO" | "DESCARTADO" }) {
    setS((x) => ({ ...x, ...patch }));
    startTransition(async () => {
      await atualizarSinalReuniao({ sinalId: s.id, ...patch });
    });
  }

  return (
    <li className={cn("rounded-lg border p-3", descartado ? "border-dashed border-border opacity-55" : "border-border")}>
      <div className="mb-1 flex items-center justify-between gap-2">
        <span className={cn("shrink-0 rounded-md px-2 py-1 text-[11px] font-medium", t.cor)}>{t.rotulo}</span>
      </div>
      <div className="flex items-start gap-2">
        <textarea
          disabled={!editavel || descartado || s.status !== "PROPOSTO"}
          defaultValue={s.texto}
          onBlur={(e) => e.target.value.trim() !== s.texto && salvar({ texto: e.target.value.trim() })}
          className={cn("field-sizing-content min-w-0 flex-1 resize-none rounded-md border border-transparent bg-transparent px-1.5 py-1 text-sm leading-snug text-foreground outline-none hover:border-border focus:border-brand", descartado && "line-through")}
        />
        {s.status === "PROPOSTO" || s.status === "DESCARTADO" ? (
          editavel && (
            <button
              type="button"
              onClick={() => salvar({ status: descartado ? "PROPOSTO" : "DESCARTADO" })}
              className="inline-flex shrink-0 cursor-pointer items-center gap-1 rounded-md px-2 py-1 text-xs font-medium text-foreground/50 hover:bg-surface-muted hover:text-foreground"
            >
              {descartado ? <Undo2 className="h-3.5 w-3.5" /> : <Trash2 className="h-3.5 w-3.5" />}
              {descartado ? "Voltar" : "Descartar"}
            </button>
          )
        ) : (
          <span className="inline-flex shrink-0 items-center gap-1 text-xs font-medium text-success">
            <Check className="h-3.5 w-3.5" /> Na ficha
          </span>
        )}
      </div>
      <p className="mt-1.5 pl-1 text-[11px] text-foreground/45">
        {s.pessoaNome && <span className="mr-1 font-medium text-foreground/60">{s.pessoaNome} ·</span>}
        {!descartado && <span className="mr-1">→ {t.vira} ·</span>}
        {s.minuto && <span className="mr-1 font-mono">{s.minuto.replace(/^00:/, "")}</span>}
        {s.trecho && <>“{s.trecho}”</>}
      </p>
    </li>
  );
}

export function RevisaoReuniao({
  reuniao,
  opcoes,
  podeRevisar,
  podeReprocessar,
}: {
  reuniao: ReuniaoCompleta;
  opcoes: Opcoes;
  podeRevisar: boolean;
  podeReprocessar: boolean;
}) {
  const router = useRouter();
  const [adicionando, setAdicionando] = useState(reuniao.empresas.length === 0);
  const [verTexto, setVerTexto] = useState(false);
  const [erro, setErro] = useState<string | null>(null);
  const [aviso, setAviso] = useState<string | null>(null);
  const [pendente, startTransition] = useTransition();

  const editavel = podeRevisar && reuniao.status === "PARA_REVISAR";
  const manual = reuniao.origem === "MANUAL";

  // Enquanto a IA lê a ata, a página se atualiza sozinha.
  useEffect(() => {
    if (reuniao.status !== "PROCESSANDO") return;
    const t = setInterval(() => router.refresh(), 4000);
    return () => clearInterval(t);
  }, [reuniao.status, router]);
  const acoes = reuniao.itens.filter((i) => i.tipo !== "DECISAO");

  function mexerEmpresa(acao: () => Promise<{ error?: string }>) {
    setErro(null);
    startTransition(async () => {
      const r = await acao();
      if (r.error) return setErro(r.error);
      setAdicionando(false);
      router.refresh();
    });
  }

  function aprovar() {
    setErro(null);
    startTransition(async () => {
      const r = await aprovarReuniao(reuniao.id);
      if (r.error) return setErro(r.error);
      setAviso(`Reunião aprovada. ${r.combinados ?? 0} combinado(s) aberto(s) — acompanhe em Relacionamento › Combinados.`);
      router.refresh();
    });
  }

  function descartar() {
    if (!confirm("Descartar esta reunião? Nada vira combinado nem ficha.")) return;
    startTransition(async () => {
      const r = await descartarReuniao(reuniao.id);
      if (r.error) return setErro(r.error);
      router.push("/admin/relacionamento/reunioes");
    });
  }

  function reprocessar() {
    startTransition(async () => {
      const r = await reprocessarReuniao(reuniao.id);
      if (r.error) return setErro(r.error);
      setAviso("Lendo de novo… atualize em um minuto.");
      router.refresh();
    });
  }

  return (
    <div className="flex flex-col gap-5 pb-24">
      <Link href="/admin/relacionamento/reunioes" className="inline-flex w-fit items-center gap-1 text-sm text-foreground/55 hover:text-foreground">
        <ArrowLeft className="h-4 w-4" /> Reuniões
      </Link>

      <header className="rounded-xl border border-border bg-surface p-5 shadow-sm">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <h1 className="text-xl font-semibold text-foreground">{reuniao.titulo}</h1>
            <p className="text-sm text-foreground/60">
              {manual ? `${FORMATO[reuniao.formato ?? ""] ?? "Registrada à mão"} · ` : ""}
              {dataHora(reuniao.realizadaEm)}
              {reuniao.duracaoMin ? ` · ${reuniao.duracaoMin} min` : ""}
              {reuniao.participantes.length ? ` · ${reuniao.participantes.join(", ")}` : ""}
            </p>
          </div>
          <div className="flex items-center gap-2">
            {reuniao.ataNome && (
              <a
                href={`/api/relacionamento/reunioes/${reuniao.id}/ata`}
                target="_blank"
                rel="noreferrer"
                className="inline-flex max-w-[220px] items-center gap-1 rounded-lg border border-border px-3 py-1.5 text-xs font-medium text-foreground/70 hover:bg-surface-muted"
                title={reuniao.ataNome}
              >
                <Paperclip className="h-3 w-3 shrink-0" /> <span className="truncate">{reuniao.ataNome}</span>
              </a>
            )}
            {reuniao.link && (
              <a href={reuniao.link} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 rounded-lg border border-border px-3 py-1.5 text-xs font-medium text-foreground/70 hover:bg-surface-muted">
                Gemini <ArrowUpRight className="h-3 w-3" />
              </a>
            )}
            {podeReprocessar && reuniao.status !== "APROVADA" && (
              <button type="button" disabled={pendente} onClick={reprocessar} className="inline-flex cursor-pointer items-center gap-1 rounded-lg border border-border px-3 py-1.5 text-xs font-medium text-foreground/70 hover:bg-surface-muted">
                <RefreshCw className="h-3 w-3" /> Ler de novo
              </button>
            )}
          </div>
        </div>
        {reuniao.status === "PROCESSANDO" && (
          <p className="mt-3 inline-flex items-center gap-2 rounded-lg bg-brand-soft px-3 py-2 text-sm text-brand">
            <RefreshCw className="h-3.5 w-3.5 animate-spin" /> A IA está lendo {manual ? "a ata" : "esta reunião"}. A página se atualiza sozinha (leva cerca de meio minuto).
          </p>
        )}
        {reuniao.status === "ERRO" && <p className="mt-3 rounded-lg bg-danger-soft px-3 py-2 text-sm text-danger">Falhou: {reuniao.erro}</p>}
        {reuniao.status === "APROVADA" && (
          <p className="mt-3 inline-flex items-center gap-1.5 rounded-lg bg-success-soft px-3 py-2 text-sm text-success">
            <CheckCircle2 className="h-4 w-4" /> Aprovada — os itens viraram combinados e os sinais foram para a ficha.
          </p>
        )}
        {reuniao.resumo && <p className="mt-4 border-t border-border pt-4 text-sm leading-relaxed text-foreground/80">{reuniao.resumo}</p>}
        {reuniao.decisoes.length > 0 && (
          <ul className="mt-3 flex flex-col gap-1">
            {reuniao.decisoes.map((d) => (
              <li key={d} className="flex items-start gap-2 text-sm text-foreground/75">
                <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-success" /> {d}
              </li>
            ))}
          </ul>
        )}
      </header>

      <Secao
        titulo={`Empresas da reunião (${reuniao.empresas.length})`}
        icone={Building2}
        acao={
          editavel && !adicionando ? (
            <button type="button" onClick={() => setAdicionando(true)} className="cursor-pointer text-xs font-medium text-brand hover:underline">
              + Adicionar empresa
            </button>
          ) : null
        }
      >
        {reuniao.motivoCliente && (
          <p className="mb-3 flex items-start gap-1.5 text-xs text-foreground/60">
            <Sparkles className="mt-0.5 h-3.5 w-3.5 shrink-0 text-brand" />
            {reuniao.confianca ? `Confiança ${reuniao.confianca.toLowerCase()} · ` : ""}
            {reuniao.motivoCliente}
          </p>
        )}
        {reuniao.empresas.length > 0 ? (
          <div className="flex flex-wrap gap-2">
            {reuniao.empresas.map((e) => (
              <span
                key={e.id}
                className={cn(
                  "inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-sm",
                  e.principal ? "border-brand bg-brand-soft text-brand" : "border-border bg-surface-muted text-foreground/80",
                )}
              >
                {e.codigo && <span className="font-mono text-[11px] opacity-70">#{e.codigo}</span>}
                <Link href={`/admin/relacionamento/${e.id}`} className="max-w-[260px] truncate font-medium hover:underline">
                  {e.nome}
                </Link>
                {e.principal ? (
                  <span className="text-[10px] font-semibold uppercase tracking-wide">principal</span>
                ) : (
                  editavel && (
                    <button
                      type="button"
                      onClick={() => mexerEmpresa(() => definirEmpresaPrincipal(reuniao.id, e.id))}
                      className="cursor-pointer text-[11px] text-foreground/45 hover:text-brand"
                      title="Tornar a principal"
                    >
                      principal?
                    </button>
                  )
                )}
                {editavel && (
                  <button
                    type="button"
                    onClick={() => mexerEmpresa(() => removerEmpresaDaReuniao(reuniao.id, e.id))}
                    className="cursor-pointer rounded p-0.5 text-foreground/35 hover:bg-danger-soft hover:text-danger"
                    aria-label={`Tirar ${e.nome} da reunião`}
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                )}
              </span>
            ))}
          </div>
        ) : (
          <p className="text-sm text-foreground/55">A IA não identificou a empresa. Escolha abaixo.</p>
        )}
        {editavel && adicionando && (
          <div className="mt-3 flex items-center gap-2">
            <div className="flex-1">
              <BuscaEmpresa autoFocus onEscolher={(e) => mexerEmpresa(() => adicionarEmpresaNaReuniao(reuniao.id, e.id))} />
            </div>
            {reuniao.empresas.length > 0 && (
              <button type="button" onClick={() => setAdicionando(false)} className="cursor-pointer text-foreground/40 hover:text-foreground" aria-label="Cancelar">
                <X className="h-4 w-4" />
              </button>
            )}
          </div>
        )}
        <p className="mt-3 text-[11px] text-foreground/45">
          A reunião aparece na página de todas estas empresas. Itens viram tarefa na empresa escolhida em cada um.
        </p>
      </Secao>

      <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_380px]">
        <Secao titulo={`Combinados (${acoes.length})`} icone={ListChecks}>
          {reuniao.itens.length === 0 ? (
            <p className="text-sm text-foreground/50">A IA não encontrou nada combinado nesta reunião.</p>
          ) : (
            <ul className="flex flex-col gap-2">
              {reuniao.itens.map((i) => (
                <LinhaItem key={`${i.id}-${i.status}`} item={i} opcoes={opcoes} editavel={editavel} />
              ))}
            </ul>
          )}
          <p className="mt-3 text-[11px] text-foreground/45">
            Nada vai para o Módulo de Tarefas: os combinados ficam no Relacionamento, com dono e prazo. Sem dono: você, ao aprovar. Sem prazo:
            reunião + 7 dias (nosso) ou + 10 (do cliente).
          </p>
        </Secao>

        <Secao titulo="Para a ficha do cliente" icone={Lightbulb}>
          {reuniao.sinais.length === 0 ? (
            <p className="text-sm text-foreground/50">Nada para a ficha (ou você não vê a ficha deste cliente).</p>
          ) : (
            <ul className="flex flex-col gap-2">
              {reuniao.sinais.map((s) => (
                <LinhaSinal key={`${s.id}-${s.status}`} sinal={s} editavel={editavel} />
              ))}
            </ul>
          )}
        </Secao>
      </div>

      {podeRevisar && <BlocoParecer reuniaoId={reuniao.id} inicial={reuniao.parecer} />}

      {reuniao.texto && (
        <section className="rounded-xl border border-border bg-surface shadow-sm">
          <button type="button" onClick={() => setVerTexto((v) => !v)} className="flex w-full cursor-pointer items-center justify-between p-5 text-left">
            <span className="flex items-center gap-2 text-sm font-semibold text-foreground/80">
              <FileText className="h-4 w-4 text-foreground/40" /> {manual ? "Texto da ata" : "Documento do Gemini (resumo e transcrição)"}
            </span>
            <ChevronDown className={cn("h-4 w-4 text-foreground/40 transition-transform", verTexto && "rotate-180")} />
          </button>
          {verTexto && (
            <pre className="max-h-[600px] overflow-auto whitespace-pre-wrap border-t border-border px-5 py-4 font-sans text-sm leading-relaxed text-foreground/75">{reuniao.texto}</pre>
          )}
        </section>
      )}

      {editavel && (
        <div className="sticky bottom-4 z-10 flex flex-wrap items-center gap-3 rounded-xl border border-border bg-surface/95 p-3 shadow-lg backdrop-blur">
          <button
            type="button"
            disabled={pendente || reuniao.empresas.length === 0}
            onClick={aprovar}
            className="inline-flex h-10 cursor-pointer items-center gap-2 rounded-lg bg-brand px-4 text-sm font-medium text-brand-foreground hover:bg-brand-hover disabled:cursor-not-allowed disabled:opacity-50"
            title={reuniao.empresas.length === 0 ? "Escolha a empresa primeiro" : undefined}
          >
            <Check className="h-4 w-4" /> {pendente ? "Aprovando…" : "Aprovar e abrir os combinados"}
          </button>
          <button type="button" disabled={pendente} onClick={descartar} className="inline-flex h-10 cursor-pointer items-center gap-2 rounded-lg px-3 text-sm font-medium text-foreground/60 hover:bg-surface-muted">
            Descartar reunião
          </button>
          <span className="text-xs text-foreground/50">
            {reuniao.empresas.length === 0 ? "Escolha a empresa para aprovar." : "Itens e sinais descartados não entram. O parecer fica salvo à parte."}
          </span>
          <Erro texto={erro} />
        </div>
      )}
      {aviso && <p className="rounded-lg bg-success-soft px-3 py-2 text-sm text-success">{aviso}</p>}
      {!editavel && erro && <Erro texto={erro} />}
    </div>
  );
}
