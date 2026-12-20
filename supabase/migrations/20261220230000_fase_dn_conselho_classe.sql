-- Fase DN: Conselho de Classe (pedido de 20/12/2026, briefing em docs/conselho-de-classe.md).
--
-- A renovação genérica ("Renovações") não pegou para o conselho: o trabalho é
-- uma campanha anual — todo ano, todas as PJ são analisadas e as que têm
-- conselho passam por seis passos fixos:
--   Análise → Redução (só CREMERJ) → Boleto → Envio → Pagamento → Certificado.
-- Só fica CONCLUÍDO com o certificado de regularidade do ano anexado.
--
-- 1) empresa_receita_cnpj: CNAEs (principal + secundários), quadro de sócios
--    e matriz/filial da Receita (BrasilAPI). Base da sugestão de conselho e da
--    pré-classificação da redução.
-- 2) empresa_conselhos: conselho(s) da PJ — uma empresa pode ter vários.
-- 3) conselho_calendarios: vencimento da anuidade e janela de redução por
--    conselho + UF + ano (as datas mudam todo ano).
-- 4) legalizacao_ciclos: a obrigação do período (empresa × conselho × ano).
--    Genérica (tipo + período) para a Vigilância usar depois.
-- 5) legalizacao_ciclo_eventos: tudo o que acontece no ciclo (quem, quando).

-- 1) Dados da Receita ----------------------------------------------------------
create table if not exists public.empresa_receita_cnpj (
  company_id uuid primary key references public.companies(id) on delete cascade,
  cnae_principal text,
  cnae_principal_descricao text,
  cnaes_secundarios jsonb not null default '[]'::jsonb,   -- [{ codigo, descricao }]
  qsa jsonb not null default '[]'::jsonb,                 -- [{ nome, qualificacao }]
  matriz_filial text,                                     -- MATRIZ | FILIAL
  consultado_em timestamptz not null default now(),
  erro text
);

comment on table public.empresa_receita_cnpj is
  'Última leitura do CNPJ na Receita (BrasilAPI): CNAEs, sócios e matriz/filial. Usada pelo Conselho de Classe.';

alter table public.empresa_receita_cnpj enable row level security;
drop policy if exists empresa_receita_cnpj_all on public.empresa_receita_cnpj;
create policy empresa_receita_cnpj_all on public.empresa_receita_cnpj
  for all using ((select public.is_soma_staff()) or (select public.is_legalizacao_analista()))
  with check ((select public.is_soma_staff()) or (select public.is_legalizacao_analista()));

-- 2) Conselhos da empresa -------------------------------------------------------
create table if not exists public.empresa_conselhos (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies(id) on delete cascade,
  sigla text not null check (sigla in ('CRM', 'CRO', 'CREFITO', 'COREN', 'CRN', 'CRP', 'CRFA', 'CRF', 'CRBM', 'CRMV', 'OUTRO')),
  nome_outro text,
  uf text not null check (uf ~ '^[A-Z]{2}$'),
  inscricao text,
  rt_nome text,
  rt_registro text,
  senha_cofre_id uuid references public.senhas_cofre(id) on delete set null,
  origem text not null default 'MANUAL' check (origem in ('CNAE', 'MANUAL')),
  justificativa_cnae text,             -- "8630-5/03" etc. quando sugerido
  confirmado_em timestamptz,           -- null = sugerido pelo CNAE, ainda não conferido
  confirmado_por uuid references public.profiles(id) on delete set null,
  ativo boolean not null default true,
  motivo_inativo text,
  observacao text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint empresa_conselhos_outro check (sigla <> 'OUTRO' or nullif(trim(nome_outro), '') is not null)
);

create unique index if not exists empresa_conselhos_um_por_sigla_uf
  on public.empresa_conselhos(company_id, sigla, uf, coalesce(nome_outro, ''));
create index if not exists empresa_conselhos_company_idx on public.empresa_conselhos(company_id);

drop trigger if exists empresa_conselhos_set_updated_at on public.empresa_conselhos;
create trigger empresa_conselhos_set_updated_at before update on public.empresa_conselhos
  for each row execute function public.set_updated_at();

alter table public.empresa_conselhos enable row level security;
drop policy if exists empresa_conselhos_all on public.empresa_conselhos;
create policy empresa_conselhos_all on public.empresa_conselhos
  for all using ((select public.is_soma_staff()) or (select public.is_legalizacao_analista()))
  with check ((select public.is_soma_staff()) or (select public.is_legalizacao_analista()));

-- 3) Calendário por conselho + UF + ano ----------------------------------------
create table if not exists public.conselho_calendarios (
  id uuid primary key default gen_random_uuid(),
  sigla text not null,
  uf text not null check (uf ~ '^[A-Z]{2}$'),
  ano smallint not null check (ano between 2020 and 2100),
  nome text,                           -- "CREMERJ"
  vencimento date not null,            -- vencimento da anuidade PJ
  reducao_inicio date,
  reducao_fim date,
  link_portal text,
  observacao text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint conselho_calendarios_reducao check (
    (reducao_inicio is null and reducao_fim is null)
    or (reducao_inicio is not null and reducao_fim is not null and reducao_fim >= reducao_inicio)
  )
);

create unique index if not exists conselho_calendarios_key on public.conselho_calendarios(sigla, uf, ano);

drop trigger if exists conselho_calendarios_set_updated_at on public.conselho_calendarios;
create trigger conselho_calendarios_set_updated_at before update on public.conselho_calendarios
  for each row execute function public.set_updated_at();

alter table public.conselho_calendarios enable row level security;
drop policy if exists conselho_calendarios_all on public.conselho_calendarios;
create policy conselho_calendarios_all on public.conselho_calendarios
  for all using ((select public.is_soma_staff()) or (select public.is_legalizacao_analista()))
  with check ((select public.is_soma_staff()) or (select public.is_legalizacao_analista()));

-- CREMERJ 2027 (informado em 20/12/2026): vence 31/01/2027; pedido de redução
-- de 18/12/2026 a 20/01/2027. Nenhum outro conselho tem redução.
insert into public.conselho_calendarios (sigla, uf, ano, nome, vencimento, reducao_inicio, reducao_fim, link_portal)
values ('CRM', 'RJ', 2027, 'CREMERJ', '2027-01-31', '2026-12-18', '2027-01-20', 'https://www.cremerj.org.br')
on conflict do nothing;

-- 4) Ciclos ---------------------------------------------------------------------
create table if not exists public.legalizacao_ciclos (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies(id) on delete cascade,
  tipo text not null check (tipo in ('CONSELHO')),
  periodo smallint not null check (periodo between 2020 and 2100),
  -- Conselho da empresa; null = linha "sem conselho" (analisar e dispensar).
  empresa_conselho_id uuid references public.empresa_conselhos(id) on delete restrict,
  passo text not null default 'ANALISE'
    check (passo in ('ANALISE', 'REDUCAO', 'BOLETO', 'ENVIO', 'PAGAMENTO', 'CERTIFICADO', 'CONCLUIDO', 'DISPENSADO')),

  -- Análise
  analise_sugestao text check (analise_sugestao in ('CONFIRMAR', 'DISPENSAR', 'VERIFICAR')),
  analise_alertas text[] not null default '{}',
  dispensa_motivo text,

  -- Pendência (pode existir em qualquer passo; ao resolver, segue do mesmo passo)
  pendencia_motivo text,
  pendencia_desde timestamptz,

  -- Redução (só quando o calendário do conselho tem janela)
  reducao_aplica boolean not null default false,
  reducao_previa text check (reducao_previa in ('PROVAVEL_APTA', 'NAO_APTA', 'VERIFICAR')),
  reducao_previa_motivos text[] not null default '{}',
  reducao_situacao text check (reducao_situacao in ('NAO_APTA', 'NAO_PEDIR', 'PEDIDO', 'DEFERIDO', 'INDEFERIDO')),
  reducao_protocolo text,
  reducao_pedido_em date,

  -- Boleto
  boleto_valor numeric(12, 2),
  boleto_vencimento date,
  boleto_blob_url text,
  boleto_blob_pathname text,
  boleto_nome_arquivo text,

  -- Envio
  enviado_em date,
  envio_meio text check (envio_meio in ('ECONTADOR', 'EMAIL', 'WHATSAPP', 'OUTRO')),

  -- Pagamento
  pago_em date,
  comprovante_blob_url text,
  comprovante_blob_pathname text,
  comprovante_nome_arquivo text,

  -- Certificado de regularidade (obrigatório para concluir)
  certificado_blob_url text,
  certificado_blob_pathname text,
  certificado_nome_arquivo text,
  certificado_validade date,
  concluido_em timestamptz,

  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),

  constraint legalizacao_ciclos_concluido_tem_certificado
    check (passo <> 'CONCLUIDO' or certificado_blob_pathname is not null),
  constraint legalizacao_ciclos_dispensa_tem_motivo
    check (passo <> 'DISPENSADO' or nullif(trim(dispensa_motivo), '') is not null)
);

create unique index if not exists legalizacao_ciclos_unico
  on public.legalizacao_ciclos(company_id, tipo, periodo, coalesce(empresa_conselho_id, '00000000-0000-0000-0000-000000000000'::uuid));
create index if not exists legalizacao_ciclos_tipo_periodo_idx on public.legalizacao_ciclos(tipo, periodo, passo);

drop trigger if exists legalizacao_ciclos_set_updated_at on public.legalizacao_ciclos;
create trigger legalizacao_ciclos_set_updated_at before update on public.legalizacao_ciclos
  for each row execute function public.set_updated_at();

alter table public.legalizacao_ciclos enable row level security;
drop policy if exists legalizacao_ciclos_all on public.legalizacao_ciclos;
create policy legalizacao_ciclos_all on public.legalizacao_ciclos
  for all using ((select public.is_soma_staff()) or (select public.is_legalizacao_analista()))
  with check ((select public.is_soma_staff()) or (select public.is_legalizacao_analista()));

-- 5) Eventos --------------------------------------------------------------------
create table if not exists public.legalizacao_ciclo_eventos (
  id uuid primary key default gen_random_uuid(),
  ciclo_id uuid not null references public.legalizacao_ciclos(id) on delete cascade,
  acao text not null,                  -- GERADO, CONFIRMADO, DISPENSADO, REDUCAO, BOLETO, ENVIADO, PAGO, CONCLUIDO, PENDENCIA, PENDENCIA_RESOLVIDA, VOLTOU, ...
  passo_de text,
  passo_para text,
  detalhe text,
  autor uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now()
);

create index if not exists legalizacao_ciclo_eventos_ciclo_idx on public.legalizacao_ciclo_eventos(ciclo_id, created_at desc);

alter table public.legalizacao_ciclo_eventos enable row level security;
drop policy if exists legalizacao_ciclo_eventos_all on public.legalizacao_ciclo_eventos;
create policy legalizacao_ciclo_eventos_all on public.legalizacao_ciclo_eventos
  for all using ((select public.is_soma_staff()) or (select public.is_legalizacao_analista()))
  with check ((select public.is_soma_staff()) or (select public.is_legalizacao_analista()));
