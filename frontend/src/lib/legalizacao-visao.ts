import "server-only";
import { createClient } from "@/lib/supabase/server";
import { hojeSaoPaulo } from "@/app/legalizacao/processos/status";
import { anoCampanhaPadrao } from "@/lib/conselho-classe";
import { diasAte } from "@/lib/conselho-classe-regras";
import { CFG } from "@/lib/vigilancia-regras";

// Visão geral da Legalização (21/12/2026): um resumo por aba (Conselho,
// Vigilância, Alvará, CNES) da campanha do ano, mais Processos e SEI, e a
// lista do que precisa de atenção hoje.

export type ResumoAba = {
  tipo: "CONSELHO" | "VIGILANCIA" | "ALVARA" | "CNES";
  nome: string;
  rota: string;
  total: number;
  analise: number;
  andamento: number;
  emDia: number; // concluídas + em dia
  dispensadas: number;
  pendencias: number;
  vencidas: number;
  vencendo30: number;
  aDefinir: number; // município sem calendário (Vigilância/Alvará)
  fora: number; // clientes ativos fora da campanha
};

export type Atencao = { texto: string; href: string; tom: "perigo" | "aviso" };

const PASSOS_TRABALHO = new Set(["REDUCAO", "BOLETO", "ENVIO", "PAGAMENTO", "CERTIFICADO", "DOCUMENTOS", "TAXA", "PROTOCOLO", "EXIGENCIA", "LICENCA"]);

export async function carregarVisaoGeral() {
  const db = await createClient();
  const ano = anoCampanhaPadrao();
  const hoje = hojeSaoPaulo();

  // Uma consulta por aba: juntas passam de 1.000 linhas (limite padrão do banco).
  const porTipo = (tipo: string) =>
    db
      .from("legalizacao_ciclos")
      .select("tipo, company_id, passo, pendencia_motivo, vence_em, municipio_ibge, boleto_vencimento")
      .eq("periodo", ano)
      .eq("tipo", tipo)
      .limit(1000);
  const [cConselho, cVig, cAlv, cCnes, { data: ativas }, { data: tipos }, { data: regras }, { data: calConselho }, { data: processos }, { data: sei }] =
    await Promise.all([
      porTipo("CONSELHO"),
      porTipo("VIGILANCIA"),
      porTipo("ALVARA"),
      porTipo("CNES"),
      db.from("companies").select("id, person_type").eq("ativa", true).limit(5000),
      db.from("legalizacao_tipos_documento").select("id, nome"),
      db.from("legalizacao_regras_vencimento").select("tipo_id, municipality_ibge_code"),
      db.from("conselho_calendarios").select("nome, sigla, uf, vencimento, reducao_inicio, reducao_fim").eq("ano", ano),
      db
        .from("legalizacao_processos")
        .select("id, tipo_processo, updated_at")
        .is("data_conclusao", null)
        .is("arquivado_em", null)
        .neq("tipo_processo", "RENOVACAO"),
      db.from("sei_processos").select("situacao, novidade_em, visto_em").is("arquivado_em", null),
    ]);

  const ciclos = [...(cConselho.data ?? []), ...(cVig.data ?? []), ...(cAlv.data ?? []), ...(cCnes.data ?? [])];
  const ativosIds = new Set((ativas ?? []).map((a) => a.id as string));
  // O Conselho é só da PJ (a anuidade do profissional PF não é da SOMA).
  const ativosPj = new Set((ativas ?? []).filter((a) => a.person_type === "PJ").map((a) => a.id as string));
  const tipoIdPorNome = new Map((tipos ?? []).map((t) => [t.nome as string, t.id as string]));
  const municipiosComRegra = (nomeTipo: string) => {
    const id = tipoIdPorNome.get(nomeTipo);
    return new Set((regras ?? []).filter((r) => r.tipo_id === id && r.municipality_ibge_code).map((r) => r.municipality_ibge_code as string));
  };

  const abas: ResumoAba[] = (
    [
      { tipo: "CONSELHO", nome: "Conselho de Classe", rota: "/legalizacao/conselho" },
      { tipo: "VIGILANCIA", nome: CFG.VIGILANCIA.nome, rota: CFG.VIGILANCIA.rota },
      { tipo: "ALVARA", nome: CFG.ALVARA.nome, rota: CFG.ALVARA.rota },
      { tipo: "CNES", nome: CFG.CNES.nome, rota: CFG.CNES.rota },
    ] as const
  ).map((a) => {
    const ls = ciclos.filter((c) => c.tipo === a.tipo);
    const abertas = ls.filter((c) => c.passo !== "CONCLUIDO" && c.passo !== "DISPENSADO" && c.passo !== "EM_DIA");
    const prazo = (c: (typeof ls)[number]) => (a.tipo === "CONSELHO" ? c.boleto_vencimento : c.vence_em);
    const comRegra = a.tipo === "VIGILANCIA" || a.tipo === "ALVARA" ? municipiosComRegra(CFG[a.tipo].tipoDocNome) : null;
    const empresas = new Set(ls.map((c) => c.company_id as string));
    return {
      ...a,
      total: ls.length,
      analise: ls.filter((c) => c.passo === "ANALISE").length,
      andamento: ls.filter((c) => PASSOS_TRABALHO.has(c.passo)).length,
      emDia: ls.filter((c) => c.passo === "CONCLUIDO" || c.passo === "EM_DIA").length,
      dispensadas: ls.filter((c) => c.passo === "DISPENSADO").length,
      pendencias: abertas.filter((c) => c.pendencia_motivo).length,
      vencidas: abertas.filter((c) => prazo(c) && diasAte(hoje, prazo(c)!) < 0).length,
      vencendo30: abertas.filter((c) => prazo(c) && diasAte(hoje, prazo(c)!) >= 0 && diasAte(hoje, prazo(c)!) <= 30).length,
      aDefinir: comRegra ? ls.filter((c) => c.passo !== "DISPENSADO" && (!c.municipio_ibge || !comRegra.has(c.municipio_ibge))).length : 0,
      fora: ls.length ? [...(a.tipo === "CONSELHO" ? ativosPj : ativosIds)].filter((id) => !empresas.has(id)).length : 0,
    };
  });

  // O que precisa de atenção hoje.
  const atencao: Atencao[] = [];
  for (const c of calConselho ?? []) {
    if (c.reducao_fim) {
      const d = diasAte(hoje, c.reducao_fim);
      const naReducao = ciclos.filter((x) => x.tipo === "CONSELHO" && x.passo === "REDUCAO").length;
      if (d >= 0 && d <= 45 && naReducao)
        atencao.push({
          texto: `${c.nome ?? c.sigla}: pedido de redução fecha em ${d} dia(s) — ${naReducao} empresa(s) no passo Redução`,
          href: "/legalizacao/conselho?p=reducao",
          tom: d <= 10 ? "perigo" : "aviso",
        });
    }
    const dv = diasAte(hoje, c.vencimento);
    if (dv >= 0 && dv <= 45)
      atencao.push({ texto: `${c.nome ?? c.sigla}: anuidade vence em ${dv} dia(s)`, href: "/legalizacao/conselho?p=boleto", tom: dv <= 10 ? "perigo" : "aviso" });
  }
  for (const a of abas) {
    if (!a.total) {
      atencao.push({ texto: `${a.nome}: obrigações de ${ano} ainda não geradas`, href: `${a.rota}/gerar?ano=${ano}`, tom: "aviso" });
      continue;
    }
    if (a.vencidas) atencao.push({ texto: `${a.nome}: ${a.vencidas} vencida(s) ainda em aberto`, href: `${a.rota}?p=todos`, tom: "perigo" });
    if (a.pendencias) atencao.push({ texto: `${a.nome}: ${a.pendencias} com pendência`, href: `${a.rota}?p=pendencia`, tom: "aviso" });
    if (a.fora) atencao.push({ texto: `${a.nome}: ${a.fora} cliente(s) ativo(s) fora da campanha`, href: `${a.rota}/gerar?ano=${ano}`, tom: "aviso" });
  }

  const parado = (u: string) => Date.now() - new Date(u).getTime() > 15 * 86_400_000;
  const procs = processos ?? [];
  const resumoProcessos = {
    abertos: procs.length,
    porTipo: {
      ABERTURA: procs.filter((p) => p.tipo_processo === "ABERTURA").length,
      ALTERACAO: procs.filter((p) => p.tipo_processo === "ALTERACAO").length,
      ENCERRAMENTO: procs.filter((p) => p.tipo_processo === "ENCERRAMENTO").length,
    },
    parados: procs.filter((p) => parado(p.updated_at as string)).length,
  };
  if (resumoProcessos.parados)
    atencao.push({ texto: `Processos: ${resumoProcessos.parados} parado(s) há mais de 15 dias`, href: "/legalizacao/processos", tom: "aviso" });

  const s = sei ?? [];
  const resumoSei = {
    total: s.length,
    exigencia: s.filter((x) => x.situacao === "EXIGENCIA").length,
    andamento: s.filter((x) => x.situacao === "EM_ANDAMENTO").length,
    novidades: s.filter((x) => x.novidade_em && (!x.visto_em || (x.novidade_em as string) > (x.visto_em as string))).length,
  };
  if (resumoSei.novidades) atencao.push({ texto: `SEI: ${resumoSei.novidades} processo(s) com novidade não vista`, href: "/legalizacao/sei", tom: "aviso" });

  atencao.sort((a, b) => (a.tom === b.tom ? 0 : a.tom === "perigo" ? -1 : 1));
  return { ano, hoje, abas, atencao, processos: resumoProcessos, sei: resumoSei };
}
