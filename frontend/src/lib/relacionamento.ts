// Leitura do Módulo de Relacionamento (docs/relacionamento.md). O cliente é a
// EMPRESA cadastrada (decisão de 20/12/2026); pessoas e reuniões se ligam a
// várias empresas. Tudo pela sessão do usuário (RLS decide o que ele vê); só a
// lista de nomes da equipe usa service role.
import "server-only";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { temPermissao, requireUser } from "@/lib/auth";

export type EmpresaResumo = { id: string; codigo: string | null; nome: string };

export type PessoaEmpresa = {
  id: string;
  nome: string;
  papel: string | null;
  principal: boolean;
  canal: "WHATSAPP" | "EMAIL" | "TELEFONE" | null;
  telefone: string | null;
  email: string | null;
  origem: "RECEITA" | "REUNIAO" | "WHATSAPP" | "MANUAL";
  /** Qualificação no QSA desta empresa, se for sócio. */
  socioAqui: string | null;
  outrasEmpresas: EmpresaResumo[];
};

export type Particularidade = {
  id: string;
  tipo: "ETIQUETA" | "NOTA";
  texto: string;
  origem: "REUNIAO" | "MANUAL";
  minuto: string | null;
  /** Só desta empresa, de uma pessoa (vale em todas as empresas dela) ou de uma reunião (vale nas empresas da reunião). */
  escopo: "EMPRESA" | "PESSOA" | "REUNIAO";
  escopoNome: string | null;
  reuniaoData: string | null;
  criadaPor: string | null;
  criadaEm: string;
};

export type TarefaAberta = {
  id: string;
  titulo: string;
  empresa: string;
  companyId: string;
  reuniaoId: string | null;
  prazo: string | null;
  status: string;
  responsavel: string | null;
  aguardandoCliente: boolean;
};

export type EmpresaCompleta = {
  id: string;
  codigo: string | null;
  nome: string;
  razaoSocial: string;
  cnpj: string | null;
  regime: string | null;
  municipio: string | null;
  ativa: boolean;
  responsavelId: string | null;
  responsavelNome: string | null;
  qsa: { nome: string; qualificacao: string | null; desde: string | null }[];
  qsaAtualizadoEm: string | null;
  pessoas: PessoaEmpresa[];
  /** Outras empresas da carteira dos mesmos sócios/pessoas. `ligada`: pela pessoa cadastrada (não só pelo QSA). */
  relacionadas: (EmpresaResumo & { via: string; ligada: boolean })[];
  tarefas: TarefaAberta[];
  /** null = o usuário não pode ver a ficha estratégica desta empresa. */
  ficha: { classe: "A" | "B" | "C" | null; contexto: string | null; particularidades: Particularidade[] } | null;
  /** Pode editar pessoas e a ficha (relacionamento.editar ou responsável). */
  podeEditar: boolean;
};

export const REGIME_LABEL: Record<string, string> = {
  SIMPLES_NACIONAL: "Simples Nacional",
  LUCRO_PRESUMIDO: "Lucro Presumido",
  LUCRO_REAL: "Lucro Real",
  MEI: "MEI",
};

export function normalizarNome(nome: string): string {
  return nome
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toUpperCase()
    .replace(/\s+/g, " ")
    .trim();
}

export function nomeEmpresa(c: { legal_name: string; trade_name: string | null }): string {
  return c.trade_name || c.legal_name;
}

export async function listarEquipeRelacionamento(): Promise<{ id: string; nome: string }[]> {
  const admin = createAdminClient();
  const { data } = await admin
    .from("usuario_permissoes")
    .select("user_id, profiles!usuario_permissoes_user_id_fkey(full_name, ativo)")
    .eq("permissao", "relacionamento.ver")
    .is("company_id", null);
  const rows = (data ?? []) as unknown as {
    user_id: string;
    profiles: { full_name: string | null; ativo: boolean } | null;
  }[];
  return rows
    .filter((r) => r.profiles?.ativo !== false && r.profiles?.full_name)
    .map((r) => ({ id: r.user_id, nome: r.profiles!.full_name! }))
    .sort((a, b) => a.nome.localeCompare(b.nome, "pt-BR"));
}

export async function carregarEmpresa(companyId: string): Promise<EmpresaCompleta | null> {
  const user = await requireUser();
  const supabase = await createClient();

  const { data: c } = await supabase
    .from("companies")
    .select("id, codigo_cliente, legal_name, trade_name, cnpj, cpf, tax_regime, municipality_name, ativa")
    .eq("id", companyId)
    .maybeSingle();
  if (!c) return null;

  const [{ data: fichaRow }, { data: qsaRows }, { data: vinculos }, { data: tarefasRows }, podeEditarGlobal, podeFichaGlobal] =
    await Promise.all([
      supabase
        .from("rel_empresa_ficha")
        .select("classe, contexto, responsavel_id, profiles!rel_empresa_ficha_responsavel_id_fkey(full_name)")
        .eq("company_id", companyId)
        .maybeSingle(),
      supabase.from("receita_qsa").select("nome, qualificacao, data_entrada, atualizado_em").eq("company_id", companyId),
      supabase
        .from("rel_pessoa_empresas")
        .select("papel, principal, rel_pessoas(id, nome, telefone, email, canal_preferido, origem)")
        .eq("company_id", companyId),
      supabase
        .from("tarefas")
        .select(
          "id, titulo, prazo_meta, status, aguardando_cliente, company_id, reuniao_id, tarefa_modelos(nome), profiles!tarefas_responsavel_id_fkey(full_name)",
        )
        .eq("company_id", companyId)
        .in("status", ["A_FAZER", "EM_ANDAMENTO"])
        // A rotina do mês (apurar, enviar guia…) não é assunto de reunião: só as avulsas
        // (de reunião ou criadas à mão) e o que está esperando o cliente.
        .or("modelo_id.is.null,aguardando_cliente.eq.true")
        .order("prazo_meta", { nullsFirst: false })
        .limit(30),
      temPermissao("relacionamento.editar"),
      temPermissao("relacionamento.ficha"),
    ]);

  const ficha = fichaRow as unknown as {
    classe: "A" | "B" | "C" | null;
    contexto: string | null;
    responsavel_id: string | null;
    profiles: { full_name: string | null } | null;
  } | null;

  const qsa = ((qsaRows ?? []) as { nome: string; qualificacao: string | null; data_entrada: string | null; atualizado_em: string }[])
    .map((s) => ({ nome: s.nome, qualificacao: s.qualificacao, desde: s.data_entrada, atualizadoEm: s.atualizado_em }))
    .sort((a, b) => {
      const adm = (x: string | null) => (x?.toLowerCase().includes("administrador") ? 0 : 1);
      return adm(a.qualificacao) - adm(b.qualificacao) || a.nome.localeCompare(b.nome);
    });

  type PessoaRow = {
    papel: string | null;
    principal: boolean;
    rel_pessoas: {
      id: string;
      nome: string;
      telefone: string | null;
      email: string | null;
      canal_preferido: PessoaEmpresa["canal"];
      origem: PessoaEmpresa["origem"];
    } | null;
  };
  const pessoasRows = ((vinculos ?? []) as unknown as PessoaRow[]).filter((v) => v.rel_pessoas);
  const pessoaIds = pessoasRows.map((p) => p.rel_pessoas!.id);
  const nomePessoa = new Map(
    [...pessoasRows].sort((a, b) => Number(b.principal) - Number(a.principal)).map((p) => [p.rel_pessoas!.id, p.rel_pessoas!.nome]),
  );

  // Outras empresas: das pessoas cadastradas aqui (vínculo ou QSA com o mesmo nome).
  // Sócio do QSA que ninguém cadastrou só conta em empresa pequena (até 4 sócios):
  // uma sociedade médica com 18 sócios listaria meia carteira.
  const nomesBusca = [
    ...new Set([...pessoasRows.map((p) => p.rel_pessoas!.nome.toUpperCase()), ...(qsa.length <= 4 ? qsa.map((s) => s.nome) : [])]),
  ];
  const [{ data: outrosVinculos }, { data: outrosQsa }] = await Promise.all([
    pessoaIds.length
      ? supabase.from("rel_pessoa_empresas").select("pessoa_id, company_id").in("pessoa_id", pessoaIds).neq("company_id", companyId)
      : Promise.resolve({ data: [] as never[] }),
    nomesBusca.length
      ? supabase.from("receita_qsa").select("company_id, nome").in("nome", nomesBusca).neq("company_id", companyId)
      : Promise.resolve({ data: [] as never[] }),
  ]);

  const viaPorEmpresa = new Map<string, { via: string; ligada: boolean }>();
  for (const v of (outrosVinculos ?? []) as { pessoa_id: string; company_id: string }[]) {
    const nome = nomePessoa.get(v.pessoa_id) ?? "";
    const atual = viaPorEmpresa.get(v.company_id);
    viaPorEmpresa.set(v.company_id, { via: atual ? `${atual.via}, ${nome}` : nome, ligada: true });
  }
  for (const q of (outrosQsa ?? []) as { company_id: string; nome: string }[]) {
    if (!viaPorEmpresa.has(q.company_id)) viaPorEmpresa.set(q.company_id, { via: q.nome, ligada: false });
  }
  const idsRelacionadas = [...viaPorEmpresa.keys()];
  const { data: relRows } = idsRelacionadas.length
    ? await supabase.from("companies").select("id, codigo_cliente, legal_name, trade_name").in("id", idsRelacionadas).eq("ativa", true)
    : { data: [] as never[] };
  const empresasRel = new Map(
    ((relRows ?? []) as { id: string; codigo_cliente: string | null; legal_name: string; trade_name: string | null }[]).map((e) => [
      e.id,
      { id: e.id, codigo: e.codigo_cliente, nome: nomeEmpresa(e) },
    ]),
  );
  const relacionadas = idsRelacionadas
    .filter((id) => empresasRel.has(id))
    .map((id) => ({ ...empresasRel.get(id)!, ...viaPorEmpresa.get(id)! }))
    .sort((a, b) => Number(b.ligada) - Number(a.ligada) || (a.codigo ?? "").localeCompare(b.codigo ?? ""));

  const outrasPorPessoa = new Map<string, EmpresaResumo[]>();
  for (const v of (outrosVinculos ?? []) as { pessoa_id: string; company_id: string }[]) {
    const e = empresasRel.get(v.company_id);
    if (e) outrasPorPessoa.set(v.pessoa_id, [...(outrasPorPessoa.get(v.pessoa_id) ?? []), e]);
  }

  const pessoas: PessoaEmpresa[] = pessoasRows
    .map((v) => {
      const p = v.rel_pessoas!;
      const socio = qsa.find((s) => normalizarNome(s.nome) === normalizarNome(p.nome));
      return {
        id: p.id,
        nome: p.nome,
        papel: v.papel,
        principal: v.principal,
        canal: p.canal_preferido,
        telefone: p.telefone,
        email: p.email,
        origem: p.origem,
        socioAqui: socio?.qualificacao ?? null,
        outrasEmpresas: (outrasPorPessoa.get(p.id) ?? []).sort((a, b) => (a.codigo ?? "").localeCompare(b.codigo ?? "")),
      };
    })
    .sort((a, b) => Number(b.principal) - Number(a.principal) || a.nome.localeCompare(b.nome));

  const rotulo = c.codigo_cliente ? `#${c.codigo_cliente}` : nomeEmpresa(c);
  const tarefas: TarefaAberta[] = ((tarefasRows ?? []) as unknown as {
    id: string;
    titulo: string | null;
    prazo_meta: string | null;
    status: string;
    aguardando_cliente: boolean | null;
    company_id: string;
    reuniao_id: string | null;
    tarefa_modelos: { nome: string } | null;
    profiles: { full_name: string | null } | null;
  }[]).map((t) => ({
    id: t.id,
    titulo: t.titulo || t.tarefa_modelos?.nome || "Tarefa",
    empresa: rotulo,
    companyId: t.company_id,
    reuniaoId: t.reuniao_id,
    prazo: t.prazo_meta,
    status: t.status,
    responsavel: t.profiles?.full_name ?? null,
    aguardandoCliente: !!t.aguardando_cliente,
  }));

  const ehResponsavel = !!ficha?.responsavel_id && ficha.responsavel_id === user.id;
  let fichaVisivel: EmpresaCompleta["ficha"] = null;
  if (podeFichaGlobal || ehResponsavel) {
    const { data: reunioesIds } = await supabase.from("reuniao_empresas").select("reuniao_id, reunioes(realizada_em)").eq("company_id", companyId);
    const dataReuniao = new Map(
      ((reunioesIds ?? []) as unknown as { reuniao_id: string; reunioes: { realizada_em: string | null } | null }[]).map((r) => [
        r.reuniao_id,
        r.reunioes?.realizada_em ?? null,
      ]),
    );
    const filtros = [`company_id.eq.${companyId}`];
    if (pessoaIds.length) filtros.push(`pessoa_id.in.(${pessoaIds.join(",")})`);
    if (dataReuniao.size) filtros.push(`reuniao_id.in.(${[...dataReuniao.keys()].join(",")})`);
    const { data: parts } = await supabase
      .from("rel_particularidades")
      .select("id, tipo, texto, origem, minuto, company_id, pessoa_id, reuniao_id, created_at, profiles!rel_particularidades_created_by_fkey(full_name)")
      .or(filtros.join(","))
      .order("created_at");
    fichaVisivel = {
      classe: ficha?.classe ?? null,
      contexto: ficha?.contexto ?? null,
      particularidades: ((parts ?? []) as unknown as {
        id: string;
        tipo: Particularidade["tipo"];
        texto: string;
        origem: Particularidade["origem"];
        minuto: string | null;
        company_id: string | null;
        pessoa_id: string | null;
        reuniao_id: string | null;
        created_at: string;
        profiles: { full_name: string | null } | null;
      }[]).map((p) => ({
        id: p.id,
        tipo: p.tipo,
        texto: p.texto,
        origem: p.origem,
        minuto: p.minuto,
        escopo: p.company_id ? ("EMPRESA" as const) : p.pessoa_id ? ("PESSOA" as const) : ("REUNIAO" as const),
        escopoNome: !p.company_id && p.pessoa_id ? (nomePessoa.get(p.pessoa_id) ?? null) : null,
        reuniaoData: p.reuniao_id ? (dataReuniao.get(p.reuniao_id) ?? null) : null,
        criadaPor: p.profiles?.full_name ?? null,
        criadaEm: p.created_at,
      })),
    };
  }

  return {
    id: c.id,
    codigo: c.codigo_cliente,
    nome: nomeEmpresa(c),
    razaoSocial: c.legal_name,
    cnpj: c.cnpj ?? c.cpf,
    regime: c.tax_regime ? (REGIME_LABEL[c.tax_regime] ?? c.tax_regime) : null,
    municipio: c.municipality_name,
    ativa: c.ativa,
    responsavelId: ficha?.responsavel_id ?? null,
    responsavelNome: ficha?.profiles?.full_name ?? null,
    qsa: qsa.map(({ nome, qualificacao, desde }) => ({ nome, qualificacao, desde })),
    qsaAtualizadoEm: qsa[0]?.atualizadoEm ?? null,
    pessoas,
    relacionadas,
    tarefas,
    ficha: fichaVisivel,
    podeEditar: podeEditarGlobal || ehResponsavel,
  };
}

export type LinhaCarteira = {
  id: string;
  codigo: string | null;
  nome: string;
  responsavel: string | null;
  responsavelId: string | null;
  classe: "A" | "B" | "C" | null;
  pessoas: number;
  ultimaReuniao: string | null;
  reunioes: number;
  tarefasAbertas: number;
};

/**
 * Carteira: empresas que já têm algo de relacionamento (ficha, pessoas ou
 * reuniões). Com `busca`, procura em todas as empresas ativas.
 */
export async function listarCarteira(busca: string): Promise<LinhaCarteira[]> {
  const supabase = await createClient();
  const [{ data: fichas }, { data: vinc }, { data: reun }] = await Promise.all([
    supabase.from("rel_empresa_ficha").select("company_id, classe, responsavel_id, profiles!rel_empresa_ficha_responsavel_id_fkey(full_name)"),
    supabase.from("rel_pessoa_empresas").select("company_id"),
    supabase.from("reuniao_empresas").select("company_id, reunioes!inner(realizada_em, status)").in("reunioes.status", ["APROVADA", "PARA_REVISAR"]),
  ]);

  const fichaPor = new Map(
    ((fichas ?? []) as unknown as {
      company_id: string;
      classe: LinhaCarteira["classe"];
      responsavel_id: string | null;
      profiles: { full_name: string | null } | null;
    }[]).map((f) => [f.company_id, f]),
  );
  const pessoasPor = new Map<string, number>();
  for (const v of (vinc ?? []) as { company_id: string }[]) pessoasPor.set(v.company_id, (pessoasPor.get(v.company_id) ?? 0) + 1);
  const reunPor = new Map<string, { n: number; ultima: string | null }>();
  for (const r of (reun ?? []) as unknown as { company_id: string; reunioes: { realizada_em: string | null } }[]) {
    const a = reunPor.get(r.company_id) ?? { n: 0, ultima: null };
    a.n++;
    if (r.reunioes.realizada_em && (!a.ultima || r.reunioes.realizada_em > a.ultima)) a.ultima = r.reunioes.realizada_em;
    reunPor.set(r.company_id, a);
  }

  const t = busca.trim().replace(/[%,()]/g, " ");
  let lista: { id: string; codigo_cliente: string | null; legal_name: string; trade_name: string | null }[];
  if (t) {
    const digits = t.replace(/\D/g, "");
    const { data } = await supabase
      .from("companies")
      .select("id, codigo_cliente, legal_name, trade_name")
      .eq("ativa", true)
      .or(
        digits.length >= 2 && digits.length === t.replace(/[.\-/\s]/g, "").length
          ? `codigo_cliente.ilike.${digits}%,cnpj.ilike.${digits}%`
          : `legal_name.ilike.%${t}%,trade_name.ilike.%${t}%`,
      )
      .order("legal_name")
      .limit(60);
    lista = data ?? [];
  } else {
    const ids = [...new Set([...fichaPor.keys(), ...pessoasPor.keys(), ...reunPor.keys()])];
    if (ids.length === 0) return [];
    const { data } = await supabase.from("companies").select("id, codigo_cliente, legal_name, trade_name").in("id", ids).limit(2000);
    lista = data ?? [];
  }

  const abertas = new Map<string, number>();
  if (lista.length) {
    const { data: tt } = await supabase
      .from("tarefas")
      .select("company_id")
      .in("company_id", lista.map((e) => e.id))
      .in("status", ["A_FAZER", "EM_ANDAMENTO"])
      .or("modelo_id.is.null,aguardando_cliente.eq.true");
    for (const row of (tt ?? []) as { company_id: string }[]) abertas.set(row.company_id, (abertas.get(row.company_id) ?? 0) + 1);
  }

  return lista
    .map((e) => {
      const f = fichaPor.get(e.id);
      const r = reunPor.get(e.id);
      return {
        id: e.id,
        codigo: e.codigo_cliente,
        nome: nomeEmpresa(e),
        responsavel: f?.profiles?.full_name ?? null,
        responsavelId: f?.responsavel_id ?? null,
        classe: f?.classe ?? null,
        pessoas: pessoasPor.get(e.id) ?? 0,
        ultimaReuniao: r?.ultima ?? null,
        reunioes: r?.n ?? 0,
        tarefasAbertas: abertas.get(e.id) ?? 0,
      };
    })
    .sort((a, b) => (b.ultimaReuniao ?? "").localeCompare(a.ultimaReuniao ?? "") || a.nome.localeCompare(b.nome));
}
