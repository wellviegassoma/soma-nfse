import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { soDigitos, variantesTelefone } from "@/lib/whatsapp-assistente/telefone";

// Resumo matinal do Alfred com os combinados (docs/relacionamento.md, 21/12/2026).
// Dias úteis às 8h: cada pessoa da equipe com número no Alfred recebe os
// combinados dela (atrasados, vencendo hoje, próximos 7 dias, quem cobrar);
// o dono recebe também o retrato do escritório. Só lê — não muda nada.

const SITE = process.env.WHATSAPP_ASSISTENTE_SITE_URL || "https://nfse.somaintegrada.com.br";
const MAX_ITENS = 10;

function curto(t: string, max: number) {
  if (t.length <= max) return t;
  const c = t.slice(0, max);
  return `${c.slice(0, Math.max(c.lastIndexOf(" "), max - 15)).trim()}…`;
}

type Item = {
  id: string;
  tipo: string;
  texto: string;
  acompanhamento: string | null;
  prazo: string | null;
  responsavel_id: string | null;
  cobrancas: number;
  ultima_cobranca_em: string | null;
  companies: { codigo_cliente: string | null; legal_name: string; trade_name: string | null } | null;
};

export type Destinatario = { telefone: string; email: string; profileId: string; nome: string; dono: boolean };

export type Resumo = Destinatario & { texto: string; html: string; vazio: boolean };

/** WHATSAPP_ASSISTENTE_AUTORIZADOS ("5524…:email,…") → perfis ativos da equipe. */
export async function destinatarios(db: SupabaseClient): Promise<Destinatario[]> {
  const lista = (process.env.WHATSAPP_ASSISTENTE_AUTORIZADOS || "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean)
    .map((s) => {
      const [tel, email] = s.split(":");
      return { tel: soDigitos(tel ?? ""), email: (email ?? "").trim().toLowerCase() };
    })
    .filter((a) => a.tel && a.email);
  const dono = new Set(variantesTelefone(process.env.WHATSAPP_ASSISTENTE_DONO ?? ""));
  if (lista.length === 0) return [];
  const { data } = await db.from("profiles").select("id, full_name, email, ativo").in("email", lista.map((a) => a.email));
  const perfis = new Map(((data ?? []) as { id: string; full_name: string | null; email: string; ativo: boolean }[]).map((p) => [p.email.toLowerCase(), p]));
  const saida: Destinatario[] = [];
  for (const a of lista) {
    const p = perfis.get(a.email);
    if (!p?.ativo) continue;
    saida.push({
      telefone: a.tel,
      email: a.email,
      profileId: p.id,
      nome: (p.full_name ?? "").split(" ")[0] || "",
      dono: variantesTelefone(a.tel).some((t) => dono.has(t)),
    });
  }
  return saida;
}

function dataBr(iso: string) {
  const [, m, d] = iso.slice(0, 10).split("-");
  return `${d}/${m}`;
}

function somaDias(iso: string, dias: number) {
  return new Date(new Date(`${iso}T12:00:00Z`).getTime() + dias * 86_400_000).toISOString().slice(0, 10);
}

function nomeEmpresa(i: Item, max = 32) {
  return i.companies ? `${i.companies.codigo_cliente ? `#${i.companies.codigo_cliente} ` : ""}${(i.companies.trade_name || i.companies.legal_name).slice(0, max).trim()}` : "Sem empresa";
}

/** Atrasados e de hoje: agrupados por cliente, cada combinado numa linha. */
function bloco(titulo: string, itens: Item[], hoje: string): string[] {
  if (itens.length === 0) return [];
  const grupos = new Map<string, Item[]>();
  for (const i of itens) grupos.set(nomeEmpresa(i), [...(grupos.get(nomeEmpresa(i)) ?? []), i]);
  const linhas: string[] = [`*${titulo} (${itens.length})*`];
  let mostrados = 0;
  for (const [empresa, lista] of grupos) {
    if (mostrados >= MAX_ITENS) break;
    linhas.push(`▸ *${empresa}*`);
    for (const i of lista) {
      if (mostrados >= MAX_ITENS) break;
      const lado = i.tipo === "PENDENCIA_CLIENTE" ? "cliente" : "nós";
      const prazo = i.prazo && i.prazo < hoje ? ` · venceu ${dataBr(i.prazo)}` : "";
      const cobr = i.tipo === "PENDENCIA_CLIENTE" && i.cobrancas > 0 ? ` · cobrado ${i.cobrancas}x` : "";
      linhas.push(`   – ${curto(i.texto, 110)} _(${lado}${prazo}${cobr})_`);
      mostrados++;
    }
  }
  if (itens.length > mostrados) linhas.push(`   … e mais ${itens.length - mostrados} na central`);
  return [...linhas, ""];
}

/** Próximos dias: um por cliente, com quanto é nosso e quanto é do cliente. */
function blocoPorCliente(titulo: string, itens: Item[]): string[] {
  if (itens.length === 0) return [];
  const grupos = new Map<string, { nome: string; nos: number; cliente: number; prazo: string }>();
  for (const i of itens) {
    const chave = i.companies ? `${i.companies.codigo_cliente ?? ""}|${i.companies.trade_name || i.companies.legal_name}` : "—";
    const g = grupos.get(chave) ?? {
      nome: i.companies ? `${i.companies.codigo_cliente ? `#${i.companies.codigo_cliente} ` : ""}${(i.companies.trade_name || i.companies.legal_name).slice(0, 32)}` : "—",
      nos: 0,
      cliente: 0,
      prazo: i.prazo ?? "",
    };
    if (i.tipo === "PENDENCIA_CLIENTE") g.cliente++;
    else g.nos++;
    if (i.prazo && i.prazo < g.prazo) g.prazo = i.prazo;
    grupos.set(chave, g);
  }
  const linhas = [...grupos.values()]
    .sort((a, b) => a.prazo.localeCompare(b.prazo))
    .slice(0, 8)
    .map((g) => {
      const partes = [g.nos ? `${g.nos} nosso${g.nos > 1 ? "s" : ""}` : "", g.cliente ? `${g.cliente} do cliente` : ""].filter(Boolean).join(", ");
      return `• ${g.nome} — ${partes} _(1º vence ${dataBr(g.prazo)})_`;
    });
  if (grupos.size > 8) linhas.push(`  … e mais ${grupos.size - 8} cliente(s)`);
  return [`*${titulo} (${itens.length})*`, ...linhas, ""];
}

/** Precisa cobrar hoje: do cliente, "cobrar", vencido ou vence hoje, sem cobrança nos últimos 2 dias. */
function cobrarHoje(i: Item, hoje: string) {
  if (i.tipo !== "PENDENCIA_CLIENTE" || i.acompanhamento === "ACOMPANHAR" || !i.prazo || i.prazo > hoje) return false;
  return !i.ultima_cobranca_em || i.ultima_cobranca_em.slice(0, 10) < somaDias(hoje, -2);
}

export function paraHtml(texto: string): string {
  const esc = texto.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  return `<div style="font-family:Arial,sans-serif;font-size:14px;line-height:1.5;color:#1f2937">${esc
    .replace(/\*(.+?)\*/g, "<b>$1</b>")
    .replace(/_(.+?)_/g, '<span style="color:#6b7280">$1</span>')
    .replace(/\n/g, "<br>")}</div>`;
}

export async function montarResumos(db: SupabaseClient, hoje: string): Promise<Resumo[]> {
  const pessoas = await destinatarios(db);
  if (pessoas.length === 0) return [];
  const { data } = await db
    .from("reuniao_itens")
    .select("id, tipo, texto, acompanhamento, prazo, responsavel_id, cobrancas, ultima_cobranca_em, companies!reuniao_itens_company_id_fkey(codigo_cliente, legal_name, trade_name)")
    .eq("status", "APROVADO")
    .eq("situacao", "ABERTO")
    .neq("tipo", "DECISAO")
    .order("prazo", { nullsFirst: false })
    .limit(3000);
  const abertos = (data ?? []) as unknown as Item[];
  const semana = somaDias(hoje, 7);

  return pessoas.map((p) => {
    const meus = abertos.filter((i) => i.responsavel_id === p.profileId);
    const atrasados = meus.filter((i) => i.prazo && i.prazo < hoje);
    const hojeItens = meus.filter((i) => i.prazo === hoje);
    const proximos = meus.filter((i) => i.prazo && i.prazo > hoje && i.prazo <= semana);
    const cobrar = meus.filter((i) => cobrarHoje(i, hoje));
    const saudacao = p.dono ? "Bom dia, Sr. Wellington." : `Bom dia, ${p.nome}.`;

    const partes: string[] = [`☀️ *${saudacao}* Seus combinados com os clientes:`, ""];
    if (atrasados.length + hojeItens.length + proximos.length === 0) {
      partes.push(meus.length ? `Nada atrasado nem vencendo nesta semana (${meus.length} em aberto mais adiante).` : "Nenhum combinado em aberto com você.", "");
    } else {
      partes.push(...bloco("⚠️ Atrasados", atrasados, hoje), ...bloco("📌 Vencem hoje", hojeItens, hoje), ...blocoPorCliente("🗓️ Próximos 7 dias", proximos));
    }
    if (cobrar.length) {
      const porCliente = new Map<string, number>();
      for (const i of cobrar) porCliente.set(nomeEmpresa(i, 24), (porCliente.get(nomeEmpresa(i, 24)) ?? 0) + 1);
      const lista = [...porCliente].map(([n, q]) => (q > 1 ? `${n} (${q})` : n)).join(" · ");
      partes.push(`📣 *Para cobrar hoje:* ${lista}`, "");
    }
    if (p.dono) {
      const outros = abertos.filter((i) => i.responsavel_id !== p.profileId);
      const atrasadosOutros = outros.filter((i) => i.prazo && i.prazo < hoje);
      if (outros.length) {
        partes.push(`*Escritório:* ${abertos.length} em aberto, ${abertos.filter((i) => i.prazo && i.prazo < hoje).length} atrasado(s)${atrasadosOutros.length ? ` — ${atrasadosOutros.length} com outras pessoas` : ""}.`, "");
      }
    }
    partes.push(`Para concluir, registrar cobrança ou mudar prazo: ${SITE}/admin/relacionamento/combinados`);
    const texto = partes.join("\n").replace(/\n{3,}/g, "\n\n").trim();
    const vazio = atrasados.length + hojeItens.length + proximos.length + cobrar.length === 0;
    return { ...p, texto, html: paraHtml(texto), vazio };
  });
}
