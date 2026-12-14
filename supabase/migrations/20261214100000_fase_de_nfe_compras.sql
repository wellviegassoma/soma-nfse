-- Fase DE — NF-e de compra (modelo 55) pela Distribuição DF-e da SEFAZ.
--
-- Pedido de 14/12/2026: buscar, para TODOS os clientes com certificado A1,
-- as NF-e de mercadoria em que a empresa é destinatária, para achar compras
-- que hoje não entram na contabilidade (principalmente ativo imobilizado).
-- Decisões: ciência da operação em tudo (libera o XML completo), etiqueta
-- colorida por tipo de compra, e as compras NUNCA misturadas com as NFS-e
-- (tabelas próprias, nada em notas_distribuidas). Briefing: docs/nfe-compras.md.
--
-- Escrita só pelo service role (rotina /api/cron/nfe-compras e ações do
-- servidor); a equipe só altera classificação manual e conferência.

-- 1) Notas -------------------------------------------------------------------
create table if not exists public.nfe_compras (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies(id) on delete cascade,
  chave text not null check (chave ~ '^\d{44}$'),
  numero text,
  serie text,
  data_emissao timestamptz,
  competencia date,                       -- 1º dia do mês da emissão (Brasília)
  emitente_cnpj text,
  emitente_nome text,
  emitente_uf text,
  natureza_operacao text,
  tipo_operacao text,                     -- tpNF do emitente: 1 saída (venda), 0 entrada
  valor_produtos numeric(14, 2),
  valor_frete numeric(14, 2),
  valor_desconto numeric(14, 2),
  valor_icms numeric(14, 2),
  valor_icms_st numeric(14, 2),
  valor_ipi numeric(14, 2),
  valor_total numeric(14, 2),
  situacao text not null default 'AUTORIZADA'
    check (situacao in ('AUTORIZADA', 'CANCELADA', 'DENEGADA')),
  protocolo text,
  completa boolean not null default false, -- true = temos o XML completo (com itens)
  xml_resumo text,
  xml text,
  nsu_resumo bigint,
  nsu_completa bigint,
  ciencia_estado text not null default 'PENDENTE'
    check (ciencia_estado in ('PENDENTE', 'ENVIADA', 'ERRO', 'NAO_SE_APLICA')),
  ciencia_em timestamptz,
  ciencia_erro text,
  ciencia_tentativas integer not null default 0,
  -- Etiqueta da nota = a mais relevante entre os itens:
  -- IMOBILIZADO > VERIFICAR > CONSUMO > OUTROS; SEM_ITENS enquanto só há resumo.
  classe text not null default 'SEM_ITENS'
    check (classe in ('IMOBILIZADO', 'VERIFICAR', 'CONSUMO', 'OUTROS', 'SEM_ITENS')),
  conferencia text not null default 'PENDENTE'
    check (conferencia in ('PENDENTE', 'CONFERIDA', 'NAO_RECONHECIDA')),
  observacao text,
  criado_em timestamptz not null default now(),
  atualizado_em timestamptz not null default now(),
  unique (company_id, chave)
);

create index if not exists nfe_compras_competencia_idx on public.nfe_compras (company_id, competencia);
create index if not exists nfe_compras_ciencia_pendente_idx on public.nfe_compras (company_id)
  where ciencia_estado = 'PENDENTE' and completa = false;

comment on table public.nfe_compras is
  'NF-e (modelo 55) em que a empresa é destinatária, vindas da Distribuição DF-e da SEFAZ. Separado de notas_distribuidas (NFS-e) de propósito.';

-- 2) Itens -------------------------------------------------------------------
create table if not exists public.nfe_compras_itens (
  id uuid primary key default gen_random_uuid(),
  nota_id uuid not null references public.nfe_compras(id) on delete cascade,
  company_id uuid not null references public.companies(id) on delete cascade,
  numero integer not null,
  codigo text,
  descricao text,
  ncm text,
  cfop text,
  unidade text,
  quantidade numeric(18, 4),
  valor_unitario numeric(18, 6),
  valor_total numeric(14, 2),
  cst text,
  valor_icms numeric(14, 2),
  valor_icms_st numeric(14, 2),
  valor_ipi numeric(14, 2),
  classe_auto text not null check (classe_auto in ('IMOBILIZADO', 'VERIFICAR', 'CONSUMO', 'OUTROS')),
  motivo_classe text,
  classe_manual text check (classe_manual in ('IMOBILIZADO', 'CONSUMO', 'OUTROS')),
  unique (nota_id, numero)
);

create index if not exists nfe_compras_itens_nota_idx on public.nfe_compras_itens (nota_id);

-- 3) Estado da busca por empresa ---------------------------------------------
create table if not exists public.nfe_sync_empresas (
  company_id uuid primary key references public.companies(id) on delete cascade,
  ult_nsu bigint not null default 0,
  max_nsu bigint,
  proxima_consulta_em timestamptz not null default now(),
  ultima_consulta_em timestamptz,
  ultimo_status text check (ultimo_status in ('OK', 'ERRO', 'SEM_CERTIFICADO', 'CERTIFICADO_VENCIDO', 'BLOQUEIO_SEFAZ')),
  ultimo_cstat text,
  ultima_mensagem text,
  falhas_seguidas integer not null default 0,
  em_execucao_desde timestamptz,          -- trava para não rodar a mesma empresa duas vezes
  atualizado_em timestamptz not null default now()
);

-- 4) Histórico de cada consulta (o "log" que faltava na busca das NFS-e) ------
create table if not exists public.nfe_sync_execucoes (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies(id) on delete cascade,
  origem text not null check (origem in ('ROTINA', 'MANUAL')),
  disparado_por uuid references public.profiles(id) on delete set null,
  iniciado_em timestamptz not null default now(),
  concluido_em timestamptz,
  ok boolean,
  status text,                            -- mesmo vocabulário de nfe_sync_empresas.ultimo_status
  cstat text,
  mensagem text,
  nsu_inicial bigint,
  nsu_final bigint,
  max_nsu bigint,
  chamadas integer,
  documentos integer not null default 0,
  notas_novas integer not null default 0,
  completas_novas integer not null default 0,
  canceladas integer not null default 0,
  ciencias_enviadas integer not null default 0,
  ciencias_erro integer not null default 0
);

create index if not exists nfe_sync_execucoes_empresa_idx on public.nfe_sync_execucoes (company_id, iniciado_em desc);
create index if not exists nfe_sync_execucoes_data_idx on public.nfe_sync_execucoes (iniciado_em desc);

-- RLS -------------------------------------------------------------------------
alter table public.nfe_compras enable row level security;
alter table public.nfe_compras_itens enable row level security;
alter table public.nfe_sync_empresas enable row level security;
alter table public.nfe_sync_execucoes enable row level security;

drop policy if exists nfe_compras_select on public.nfe_compras;
create policy nfe_compras_select on public.nfe_compras
  for select using ((select public.is_soma_staff()));
drop policy if exists nfe_compras_update on public.nfe_compras;
create policy nfe_compras_update on public.nfe_compras
  for update using ((select public.is_soma_staff())) with check ((select public.is_soma_staff()));

drop policy if exists nfe_compras_itens_select on public.nfe_compras_itens;
create policy nfe_compras_itens_select on public.nfe_compras_itens
  for select using ((select public.is_soma_staff()));
drop policy if exists nfe_compras_itens_update on public.nfe_compras_itens;
create policy nfe_compras_itens_update on public.nfe_compras_itens
  for update using ((select public.is_soma_staff())) with check ((select public.is_soma_staff()));

drop policy if exists nfe_sync_empresas_select on public.nfe_sync_empresas;
create policy nfe_sync_empresas_select on public.nfe_sync_empresas
  for select using ((select public.is_soma_staff()));

drop policy if exists nfe_sync_execucoes_select on public.nfe_sync_execucoes;
create policy nfe_sync_execucoes_select on public.nfe_sync_execucoes
  for select using ((select public.is_soma_staff()));

-- 5) Interruptor da rotina automática -----------------------------------------
-- Começa DESLIGADA: a rotina /api/cron/nfe-compras só consulta a SEFAZ
-- (e dá ciência) depois que a equipe ligar na Central de compras NF-e.
create table if not exists public.nfe_compras_config (
  id smallint primary key default 1 check (id = 1),
  rotina_ativa boolean not null default false,
  alterado_por uuid references public.profiles(id) on delete set null,
  alterado_em timestamptz not null default now()
);
insert into public.nfe_compras_config (id) values (1) on conflict do nothing;

alter table public.nfe_compras_config enable row level security;
drop policy if exists nfe_compras_config_select on public.nfe_compras_config;
create policy nfe_compras_config_select on public.nfe_compras_config
  for select using ((select public.is_soma_staff()));
