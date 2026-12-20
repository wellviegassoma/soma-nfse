"use client";

import { useMemo, useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Building2, Mail, MessageCircle, Pencil, Phone, Plus, RefreshCw, Star, Trash2, Users } from "lucide-react";
import { cn } from "@/lib/cn";
import { atualizarQsaDaEmpresa, salvarPessoa, tirarPessoaDaEmpresa } from "@/lib/actions/relacionamento";
import type { EmpresaCompleta, PessoaEmpresa } from "@/lib/relacionamento";
import { normalizarNomeCliente } from "./normalizar";
import { BotaoTexto, campo, Erro, iniciais, Secao, tituloNome } from "./ui";

type Rascunho = {
  pessoaId?: string;
  nome: string;
  papel: string;
  canal: "" | "WHATSAPP" | "EMAIL" | "TELEFONE";
  telefone: string;
  email: string;
  principal: boolean;
};

const VAZIO: Rascunho = { nome: "", papel: "", canal: "", telefone: "", email: "", principal: false };

function FormPessoa({
  inicial,
  onSalvar,
  onCancelar,
  pendente,
}: {
  inicial: Rascunho;
  onSalvar: (r: Rascunho) => void;
  onCancelar: () => void;
  pendente: boolean;
}) {
  const [r, setR] = useState(inicial);
  const set = <K extends keyof Rascunho>(k: K, v: Rascunho[K]) => setR((x) => ({ ...x, [k]: v }));
  return (
    <div className="flex flex-col gap-2 rounded-lg border border-brand/30 bg-brand-soft/40 p-3">
      <input className={campo()} value={r.nome} onChange={(e) => set("nome", e.target.value)} placeholder="Nome" autoFocus />
      <input className={campo()} value={r.papel} onChange={(e) => set("papel", e.target.value)} placeholder="Papel nesta empresa (ex.: quem decide, manda as notas)" />
      <div className="grid grid-cols-2 gap-2">
        <input className={campo()} value={r.telefone} onChange={(e) => set("telefone", e.target.value)} placeholder="Telefone" />
        <input className={campo()} value={r.email} onChange={(e) => set("email", e.target.value)} placeholder="E-mail" />
      </div>
      <div className="flex flex-wrap items-center gap-3">
        <select className={campo("w-auto")} value={r.canal} onChange={(e) => set("canal", e.target.value as Rascunho["canal"])}>
          <option value="">Canal preferido</option>
          <option value="WHATSAPP">WhatsApp</option>
          <option value="EMAIL">E-mail</option>
          <option value="TELEFONE">Telefone</option>
        </select>
        <label className="flex cursor-pointer items-center gap-1.5 text-xs text-foreground/70">
          <input type="checkbox" checked={r.principal} onChange={(e) => set("principal", e.target.checked)} />
          Contato principal desta empresa
        </label>
      </div>
      <p className="text-[11px] text-foreground/45">Telefone, e-mail e canal valem em todas as empresas da pessoa; o papel é só desta.</p>
      <div className="flex gap-2">
        <button type="button" disabled={pendente} onClick={() => onSalvar(r)} className="h-8 cursor-pointer rounded-lg bg-brand px-3 text-xs font-medium text-brand-foreground hover:bg-brand-hover disabled:opacity-60">
          Salvar
        </button>
        <button type="button" onClick={onCancelar} className="h-8 cursor-pointer rounded-lg border border-border bg-surface px-3 text-xs font-medium text-foreground/70 hover:bg-surface-muted">
          Cancelar
        </button>
      </div>
    </div>
  );
}

const CANAL_ICONE = { WHATSAPP: MessageCircle, EMAIL: Mail, TELEFONE: Phone } as const;

export function Pessoas({ empresa, modoReuniao }: { empresa: EmpresaCompleta; modoReuniao: boolean }) {
  const router = useRouter();
  const [editando, setEditando] = useState<string | "nova" | null>(null);
  const [verTodosSocios, setVerTodosSocios] = useState(false);
  const [erro, setErro] = useState<string | null>(null);
  const [pendente, startTransition] = useTransition();
  const podeEditar = empresa.podeEditar;

  // Sócios da Receita que ainda não estão nas pessoas, administradores primeiro.
  const sociosSugeridos = useMemo(() => {
    const ja = new Set(empresa.pessoas.map((p) => normalizarNomeCliente(p.nome)));
    return empresa.qsa.filter((s) => !ja.has(normalizarNomeCliente(s.nome)));
  }, [empresa]);

  function salvar(r: Rascunho, origem?: "RECEITA") {
    setErro(null);
    startTransition(async () => {
      const res = await salvarPessoa({
        companyId: empresa.id,
        pessoaId: r.pessoaId,
        nome: r.nome,
        papel: r.papel,
        canal: r.canal || null,
        telefone: r.telefone,
        email: r.email,
        principal: r.principal,
        origem,
      });
      if (res.error) return setErro(res.error);
      setEditando(null);
      router.refresh();
    });
  }

  function remover(p: PessoaEmpresa) {
    if (!confirm(`Tirar ${tituloNome(p.nome)} das pessoas desta empresa? Nas outras empresas dela, continua.`)) return;
    startTransition(async () => {
      const res = await tirarPessoaDaEmpresa(empresa.id, p.id);
      if (res.error) setErro(res.error);
      router.refresh();
    });
  }

  function atualizarReceita() {
    setErro(null);
    startTransition(async () => {
      const r = await atualizarQsaDaEmpresa(empresa.id);
      if (r.error) setErro(r.error);
      router.refresh();
    });
  }

  const visiveis = verTodosSocios ? sociosSugeridos : sociosSugeridos.slice(0, 4);

  return (
    <Secao
      titulo="Pessoas"
      icone={Users}
      acao={
        podeEditar && !modoReuniao && editando === null ? (
          <BotaoTexto onClick={() => setEditando("nova")}>
            <Plus className="h-3.5 w-3.5" /> Adicionar
          </BotaoTexto>
        ) : null
      }
    >
      <ul className="flex flex-col gap-3">
        {editando === "nova" && (
          <li>
            <FormPessoa inicial={VAZIO} pendente={pendente} onCancelar={() => setEditando(null)} onSalvar={(r) => salvar(r)} />
          </li>
        )}
        {empresa.pessoas.map((p) =>
          editando === p.id ? (
            <li key={p.id}>
              <FormPessoa
                pendente={pendente}
                onCancelar={() => setEditando(null)}
                onSalvar={(r) => salvar(r)}
                inicial={{
                  pessoaId: p.id,
                  nome: p.nome,
                  papel: p.papel ?? "",
                  canal: p.canal ?? "",
                  telefone: p.telefone ?? "",
                  email: p.email ?? "",
                  principal: p.principal,
                }}
              />
            </li>
          ) : (
            <li key={p.id} className="group flex items-start gap-3">
              <span
                className={cn(
                  "flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-xs font-semibold",
                  p.principal ? "bg-brand-soft text-brand" : "bg-surface-muted text-foreground/60",
                )}
              >
                {iniciais(p.nome)}
              </span>
              <div className="min-w-0 flex-1">
                <p className="flex items-center gap-1 truncate text-sm font-medium text-foreground">
                  {tituloNome(p.nome)}
                  {p.principal && <Star className="h-3 w-3 shrink-0 fill-brand text-brand" aria-label="Contato principal" />}
                </p>
                <p className="text-xs text-foreground/60">
                  {[p.socioAqui ? tituloNome(p.socioAqui.toLowerCase()) : null, !modoReuniao ? p.papel : null].filter(Boolean).join(" · ")}
                </p>
                {(p.telefone || p.email) && (
                  <p className="mt-0.5 flex flex-wrap gap-x-3 text-xs text-foreground/55">
                    {p.telefone && <span>{p.telefone}</span>}
                    {p.email && (
                      <a href={`mailto:${p.email}`} className="hover:text-brand hover:underline">
                        {p.email}
                      </a>
                    )}
                  </p>
                )}
                {p.outrasEmpresas.length > 0 && (
                  <div className="mt-1 flex flex-wrap items-center gap-1">
                    <span className="text-[11px] text-foreground/40">também em</span>
                    {p.outrasEmpresas.map((e) => (
                      <Link
                        key={e.id}
                        href={`/admin/relacionamento/${e.id}`}
                        title={e.nome}
                        className="rounded bg-surface-muted px-1.5 py-0.5 text-[11px] text-foreground/60 hover:bg-brand-soft hover:text-brand"
                      >
                        {e.codigo ? `#${e.codigo}` : e.nome}
                      </Link>
                    ))}
                  </div>
                )}
              </div>
              <div className="flex items-center gap-1">
                {p.canal &&
                  (() => {
                    const Icone = CANAL_ICONE[p.canal];
                    return <Icone className="h-4 w-4 text-brand" aria-label={`Prefere ${p.canal.toLowerCase()}`} />;
                  })()}
                {podeEditar && !modoReuniao && (
                  <span className="flex opacity-0 transition-opacity group-hover:opacity-100">
                    <button type="button" onClick={() => setEditando(p.id)} className="cursor-pointer rounded p-1 text-foreground/40 hover:bg-surface-muted hover:text-foreground" aria-label="Editar">
                      <Pencil className="h-3.5 w-3.5" />
                    </button>
                    <button type="button" onClick={() => remover(p)} className="cursor-pointer rounded p-1 text-foreground/40 hover:bg-danger-soft hover:text-danger" aria-label="Tirar desta empresa">
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </span>
                )}
              </div>
            </li>
          ),
        )}
        {empresa.pessoas.length === 0 && editando !== "nova" && (
          <li className="rounded-lg bg-surface-muted px-3 py-2 text-xs text-foreground/55">
            Ninguém cadastrado ainda. Comece pelos sócios da Receita abaixo ou adicione quem conversa com a SOMA.
          </li>
        )}
      </ul>

      {!modoReuniao && (
        <div className="mt-4 border-t border-border pt-3">
          <div className="mb-2 flex items-center justify-between">
            <p className="flex items-center gap-1.5 text-[11px] font-medium text-foreground/50">
              <Building2 className="h-3 w-3" /> Sócios na Receita
              {empresa.qsaAtualizadoEm && <span className="font-normal">· {new Date(empresa.qsaAtualizadoEm).toLocaleDateString("pt-BR")}</span>}
            </p>
            {empresa.cnpj && empresa.cnpj.length === 14 && (
              <BotaoTexto onClick={atualizarReceita} disabled={pendente} title="Buscar o quadro societário atual na Receita" className="text-foreground/50">
                <RefreshCw className={cn("h-3 w-3", pendente && "animate-spin")} /> Atualizar
              </BotaoTexto>
            )}
          </div>
          {empresa.qsa.length === 0 ? (
            <p className="text-xs text-foreground/45">{empresa.cnpj?.length === 14 ? "Ainda não buscado. Clique em Atualizar." : "Pessoa física: sem quadro societário."}</p>
          ) : sociosSugeridos.length === 0 ? (
            <p className="text-xs text-foreground/45">Todos os sócios já estão nas pessoas.</p>
          ) : (
            <>
              <ul className="flex flex-col gap-1">
                {visiveis.map((s) => (
                  <li key={s.nome} className="flex items-center gap-2 text-xs">
                    <span className="min-w-0 flex-1 truncate text-foreground/75">
                      {tituloNome(s.nome)}
                      <span className="ml-1 text-foreground/40">{s.qualificacao?.toLowerCase().includes("administrador") ? "adm." : ""}</span>
                    </span>
                    {podeEditar && (
                      <BotaoTexto
                        disabled={pendente}
                        onClick={() => salvar({ ...VAZIO, nome: tituloNome(s.nome), principal: empresa.pessoas.length === 0 }, "RECEITA")}
                      >
                        <Plus className="h-3 w-3" /> Adicionar
                      </BotaoTexto>
                    )}
                  </li>
                ))}
              </ul>
              {sociosSugeridos.length > 4 && (
                <BotaoTexto className="mt-1 text-foreground/50" onClick={() => setVerTodosSocios((v) => !v)}>
                  {verTodosSocios ? "Ver menos" : `Ver todos (${sociosSugeridos.length})`}
                </BotaoTexto>
              )}
            </>
          )}
        </div>
      )}
      <Erro texto={erro} />
    </Secao>
  );
}
