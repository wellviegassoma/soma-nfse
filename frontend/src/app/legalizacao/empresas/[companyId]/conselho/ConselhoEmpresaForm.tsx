"use client";

import { useActionState, useState, useTransition } from "react";
import { Button } from "@/components/ui/Button";
import { inativarConselhoEmpresa, salvarConselhoEmpresa } from "@/lib/actions/conselho-classe";
import { NOME_SIGLA, SIGLAS_CONSELHO } from "@/lib/conselho-classe-regras";

const cls = "h-9 rounded-md border border-border bg-surface px-2 text-sm";

type Atual = {
  id: string;
  sigla: string;
  uf: string;
  nome_outro: string | null;
  inscricao: string | null;
  rt_nome: string | null;
  rt_registro: string | null;
  senha_cofre_id: string | null;
  observacao: string | null;
};

export function ConselhoEmpresaForm({
  companyId,
  cofre,
  atual,
  ufPadrao,
}: {
  companyId: string;
  cofre: { id: string; servico: string; usuario: string | null }[];
  atual?: Atual;
  ufPadrao?: string;
}) {
  const [estado, acao, salvando] = useActionState(salvarConselhoEmpresa, undefined);
  const [sigla, setSigla] = useState(atual?.sigla ?? "CRM");

  return (
    <form action={acao} className="grid grid-cols-2 gap-3 text-xs sm:grid-cols-4">
      <input type="hidden" name="companyId" value={companyId} />
      {atual && <input type="hidden" name="id" value={atual.id} />}
      <label className="flex flex-col gap-1">
        Conselho
        <select name="sigla" value={sigla} onChange={(e) => setSigla(e.target.value)} className={cls}>
          {SIGLAS_CONSELHO.map((s) => (
            <option key={s} value={s}>
              {NOME_SIGLA[s]}
            </option>
          ))}
        </select>
      </label>
      {sigla === "OUTRO" && (
        <label className="flex flex-col gap-1">
          Nome do conselho
          <input name="nomeOutro" defaultValue={atual?.nome_outro ?? ""} className={cls} />
        </label>
      )}
      <label className="flex flex-col gap-1">
        UF
        <input name="uf" maxLength={2} defaultValue={atual?.uf ?? ufPadrao ?? "RJ"} className={cls} />
      </label>
      <label className="flex flex-col gap-1">
        Nº de inscrição da PJ
        <input name="inscricao" defaultValue={atual?.inscricao ?? ""} className={cls} />
      </label>
      <label className="flex flex-col gap-1">
        Responsável técnico
        <input name="rtNome" defaultValue={atual?.rt_nome ?? ""} className={cls} />
      </label>
      <label className="flex flex-col gap-1">
        Registro do RT
        <input name="rtRegistro" defaultValue={atual?.rt_registro ?? ""} placeholder="CRM 52-12345-6" className={cls} />
      </label>
      <label className="flex flex-col gap-1">
        Acesso ao portal (cofre)
        <select name="senhaCofreId" defaultValue={atual?.senha_cofre_id ?? ""} className={cls}>
          <option value="">— sem acesso —</option>
          {cofre.map((c) => (
            <option key={c.id} value={c.id}>
              {c.servico}
              {c.usuario ? ` (${c.usuario})` : ""}
            </option>
          ))}
        </select>
      </label>
      <label className="col-span-2 flex flex-col gap-1">
        Observação
        <input name="observacao" defaultValue={atual?.observacao ?? ""} className={cls} />
      </label>
      <div className="col-span-2 flex items-center gap-3 sm:col-span-4">
        <Button type="submit" loading={salvando} className="h-9">
          {atual ? "Salvar (e marcar como conferido)" : "Adicionar conselho"}
        </Button>
        {estado && <span className={estado.ok ? "text-success" : "text-danger"}>{estado.ok ? estado.mensagem : estado.erro}</span>}
      </div>
    </form>
  );
}

export function InativarConselhoButton({ id, companyId }: { id: string; companyId: string }) {
  const [pendente, startTransition] = useTransition();
  return (
    <button
      type="button"
      disabled={pendente}
      className="self-start text-xs text-danger hover:underline"
      onClick={() => {
        const m = prompt("A empresa não precisa mais deste conselho. Motivo:");
        if (m) startTransition(async () => void (await inativarConselhoEmpresa(id, companyId, m)));
      }}
    >
      Tirar do cadastro
    </button>
  );
}
