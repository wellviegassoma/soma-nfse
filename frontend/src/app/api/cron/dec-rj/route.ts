import { NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { autorizarChamadaInterna } from "@/lib/internal-auth";
import { empresasParaLer } from "@/lib/caixa-postal";
import { lerDecRjEmpresa } from "@/lib/dec-rj";
import { comBatimento } from "@/lib/agentes/batimento";

export const maxDuration = 300;

// DeC da SEFAZ-RJ pela Infosimples — sem abrir mensagem não lida (não dá
// ciência; ver lib/dec-rj.ts). Uma consulta paga por empresa. Empresa que
// respondeu "sem DeC" (sem ICMS-RJ ou sem e-Procuração) fica com ativo=false
// e sai das próximas rodadas.
//
// Ritmo (21/12/2026, conserto do Rui — docs/rui.md): em dez/26, 158 de 238
// leituras falhavam com "Tentativas de consultar o site ... excedidas"
// (Infosimples 609): a SEFAZ-RJ bloqueia consultas em sequência. Agora:
// cada empresa é lida 1x por semana (pula quem leu com sucesso há < 6 dias),
// as rodadas são espalhadas pelos dias úteis (vercel.json, de 2 em 2 horas),
// há pausa entre consultas e a rodada PARA no primeiro 609 (insistir só gasta
// consulta) — o resto fica para a próxima rodada.
const PULAR_SE_LIDA_HA_MENOS_DE_MS = 6 * 24 * 60 * 60 * 1000;
const PAUSA_ENTRE_CONSULTAS_MS = 15_000;
const ORCAMENTO_MS = 250_000;

async function executar(request: Request) {
  if (!autorizarChamadaInterna(request)) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }
  const inicio = Date.now();
  const admin = createAdminClient();
  const params = new URL(request.url).searchParams;
  const so = params.get("empresa");
  const ie = so ? (params.get("ie") ?? "").replace(/\D/g, "") || null : null;

  const empresas = (await empresasParaLer(admin)).filter((e) => !so || e.id === so);
  const [{ data: leituras }, { data: isentas }] = await Promise.all([
    admin.from("dec_rj_leituras").select("company_id, lida_em, ativo, ok"),
    admin.from("companies").select("id").eq("inscricao_estadual", "ISENTO"),
  ]);
  // Sem inscrição estadual (ISENTO) não tem DeC: não gasta consulta.
  const semIe = new Set((isentas ?? []).map((c) => c.id as string));
  const porEmpresa = new Map((leituras ?? []).map((l) => [l.company_id as string, l]));
  const fila = empresas.filter((e) => {
    if (semIe.has(e.id) && !so) return false;
    const l = porEmpresa.get(e.id);
    if (!l) return true;
    if (l.ativo === false && !so) return false;
    // Só pula quem foi lido com sucesso há pouco — falha (609, timeout) tenta de novo.
    return so || !l.ok || Date.now() - new Date(l.lida_em as string).getTime() > PULAR_SE_LIDA_HA_MENOS_DE_MS;
  });

  // Nunca lidas primeiro, depois da leitura mais antiga para a mais recente:
  // quem acabou de falhar (609) vai para o fim e a rodada sempre avança.
  fila.sort((a, b) => (porEmpresa.get(a.id)?.lida_em ?? "").localeCompare(porEmpresa.get(b.id)?.lida_em ?? ""));

  let lidas = 0;
  let novas = 0;
  let semDec = 0;
  let semCertificado = 0;
  let bloqueada = false;
  const falhas: { empresa: string; erro: string }[] = [];
  let consultou = false;
  for (const e of fila) {
    if (Date.now() - inicio > ORCAMENTO_MS) break;
    // Pausa só entre consultas de verdade (sem certificado não consulta).
    if (consultou) await new Promise((res) => setTimeout(res, PAUSA_ENTRE_CONSULTAS_MS));
    if (Date.now() - inicio > ORCAMENTO_MS) break;
    const r = await lerDecRjEmpresa(admin, { ...e, ie });
    consultou = r.ok || !/sem certificado digital/i.test(r.erro);
    if (r.ok) {
      lidas += 1;
      novas += r.novas;
    } else if (r.semDec) semDec += 1;
    else if (!consultou) semCertificado += 1;
    else {
      falhas.push({ empresa: e.nome, erro: r.erro });
      if (/Infosimples 609/.test(r.erro)) {
        bloqueada = true;
        break;
      }
    }
  }

  return NextResponse.json({
    carteira: empresas.length,
    naFila: fila.length,
    lidas,
    novas,
    semDec,
    semCertificado,
    bloqueadaPelaSefaz: bloqueada,
    falhas: falhas.length,
    restantes: Math.max(0, fila.length - lidas - semDec - semCertificado - falhas.length),
    detalheFalhas: falhas.slice(0, 50),
  });
}

// Prova de vida para o Heimdall (cron_batimentos).
export const GET = comBatimento(executar);
