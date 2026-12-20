"use client";

import { useState } from "react";
import { nomeSigla, normalizarSigla } from "@/lib/conselho-classe-regras";

const NOVO = "__novo__";

/**
 * Escolha do conselho: lista (conhecidos + siglas já usadas no sistema) ou
 * "Outro — digitar a sigla". O que for digitado vira opção para todas as
 * empresas depois de salvo. Em formulário, manda o valor em `name`.
 */
export function SeletorSigla({
  siglas,
  inicial = "CRM",
  name,
  onChange,
  className,
}: {
  siglas: string[];
  inicial?: string;
  name?: string;
  onChange?: (sigla: string) => void;
  className?: string;
}) {
  // inicial "" = nada escolhido (mostra "Escolha o conselho…").
  const lista = !inicial || siglas.includes(inicial) ? siglas : [...siglas, inicial];
  const [escolha, setEscolha] = useState(inicial);
  const [digitada, setDigitada] = useState("");
  const valor = escolha === NOVO ? (normalizarSigla(digitada) ?? "") : escolha;

  return (
    <div className="flex flex-col gap-1">
      {name && <input type="hidden" name={name} value={valor} />}
      <select
        className={className}
        value={escolha}
        onChange={(e) => {
          setEscolha(e.target.value);
          onChange?.(e.target.value === NOVO ? (normalizarSigla(digitada) ?? "") : e.target.value);
        }}
      >
        {!inicial && (
          <option value="" disabled>
            Escolha o conselho…
          </option>
        )}
        {lista.map((s) => (
          <option key={s} value={s}>
            {nomeSigla(s)}
          </option>
        ))}
        <option value={NOVO}>Outro — digitar a sigla…</option>
      </select>
      {escolha === NOVO && (
        <input
          className={className}
          autoFocus
          placeholder="Sigla, ex.: CRESS"
          value={digitada}
          maxLength={12}
          onChange={(e) => {
            setDigitada(e.target.value.toUpperCase());
            onChange?.(normalizarSigla(e.target.value) ?? "");
          }}
        />
      )}
    </div>
  );
}
