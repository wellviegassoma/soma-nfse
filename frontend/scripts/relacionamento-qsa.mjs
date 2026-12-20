// Carga do quadro societário (QSA) da Receita para todas as empresas ativas
// com CNPJ — base da sugestão de grupos do Relacionamento
// (docs/relacionamento.md). Reexecutável: troca o QSA de cada empresa.
//
//   node scripts/relacionamento-qsa.mjs            (todas sem QSA guardado)
//   node scripts/relacionamento-qsa.mjs --todas    (refaz todas)
import { createClient } from "@supabase/supabase-js";
import fs from "node:fs";

const env = Object.fromEntries(
  fs
    .readFileSync(".env.local", "utf8")
    .split(/\r?\n/)
    .filter((l) => l.includes("=") && !l.startsWith("#"))
    .map((l) => {
      const i = l.indexOf("=");
      return [l.slice(0, i).trim(), l.slice(i + 1).trim().replace(/^"|"$/g, "")];
    }),
);
const s = createClient(env.NEXT_PUBLIC_SUPABASE_URL, env.SUPABASE_SERVICE_ROLE_KEY);
const todas = process.argv.includes("--todas");
const espera = (ms) => new Promise((r) => setTimeout(r, ms));

async function qsa(cnpj) {
  for (const url of [`https://brasilapi.com.br/api/cnpj/v1/${cnpj}`, `https://minhareceita.org/${cnpj}`]) {
    try {
      const r = await fetch(url, { headers: { "User-Agent": "soma-nfse/1.0" }, signal: AbortSignal.timeout(15000) });
      if (r.status === 404) return [];
      if (!r.ok) continue;
      const j = await r.json();
      return (j.qsa ?? []).filter((x) => x.nome_socio);
    } catch {
      continue;
    }
  }
  return null;
}

const { data: empresas, error } = await s.from("companies").select("id, cnpj, codigo_cliente").eq("ativa", true).not("cnpj", "is", null);
if (error) throw error;
const { data: feitas } = await s.from("receita_qsa").select("company_id");
const jaTem = new Set((feitas ?? []).map((f) => f.company_id));
const fila = empresas.filter((e) => /^\d{14}$/.test(e.cnpj) && (todas || !jaTem.has(e.id)));
console.log(`${fila.length} empresas para consultar`);

let ok = 0;
let falha = 0;
for (const [i, e] of fila.entries()) {
  const socios = await qsa(e.cnpj);
  if (socios === null) {
    falha++;
    console.log(`  falhou #${e.codigo_cliente ?? "?"} ${e.cnpj}`);
  } else {
    await s.from("receita_qsa").delete().eq("company_id", e.id);
    if (socios.length) {
      await s.from("receita_qsa").insert(
        socios.map((x) => ({
          company_id: e.id,
          nome: x.nome_socio.trim(),
          qualificacao: x.qualificacao_socio?.trim() || null,
          data_entrada: x.data_entrada_sociedade || null,
        })),
      );
    }
    ok++;
  }
  if ((i + 1) % 25 === 0) console.log(`  ${i + 1}/${fila.length}`);
  await espera(700);
}
console.log(`pronto: ${ok} ok, ${falha} falharam (rode de novo para tentar as que falharam)`);
