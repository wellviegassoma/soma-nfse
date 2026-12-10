-- Fase CZ — Personalização: relatórios sob medida por empresa.
--
-- Cada empresa pode ter (ou não) relatórios feitos em código só para ela
-- (registro em frontend/src/lib/personalizacao/registro.ts). Esta tabela
-- guarda o preenchimento de cada mês: um registro por empresa + relatório +
-- competência, com os dados num jsonb livre — cada relatório define o
-- formato do seu. Assim, cliente novo na Personalização não precisa de
-- migration, só de código. Spec em docs/personalizacao.md.
--
-- Só a equipe SOMA lê e grava (o relatório vai ao cliente em PDF).

create table if not exists public.relatorios_personalizados (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies(id) on delete cascade,
  relatorio text not null,
  competencia text not null check (competencia ~ '^\d{4}-\d{2}$'),
  dados jsonb not null default '{}'::jsonb,
  status text not null default 'RASCUNHO' check (status in ('RASCUNHO', 'PRONTO')),
  criado_por uuid references public.profiles(id),
  atualizado_por uuid references public.profiles(id),
  criado_em timestamptz not null default now(),
  atualizado_em timestamptz not null default now(),
  unique (company_id, relatorio, competencia)
);

create index if not exists relatorios_personalizados_empresa_idx
  on public.relatorios_personalizados (company_id, relatorio, competencia desc);

alter table public.relatorios_personalizados enable row level security;

drop policy if exists relatorios_personalizados_staff on public.relatorios_personalizados;
create policy relatorios_personalizados_staff on public.relatorios_personalizados
  for all
  using (public.is_soma_staff())
  with check (public.is_soma_staff());

comment on table public.relatorios_personalizados is
  'Personalização: preenchimento mensal dos relatórios sob medida de cada empresa (dados em jsonb, formato definido pelo relatório).';
