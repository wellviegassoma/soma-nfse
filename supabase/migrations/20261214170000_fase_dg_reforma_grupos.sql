-- Reforma Tributária: grupo de decisão — clientes que precisam ser decididos
-- juntos (ex.: clínica + sócios médicos na pessoa física). Cada empresa está
-- em no máximo um grupo. Grupo com menos de 2 membros é apagado pela ação.

create table if not exists public.reforma_grupos (
  id uuid primary key default gen_random_uuid(),
  nome text not null,
  criado_por uuid references public.profiles(id) on delete set null,
  criado_em timestamptz not null default now()
);

create table if not exists public.reforma_grupo_membros (
  company_id uuid primary key references public.companies(id) on delete cascade,
  grupo_id uuid not null references public.reforma_grupos(id) on delete cascade,
  adicionado_por uuid references public.profiles(id) on delete set null,
  adicionado_em timestamptz not null default now()
);
create index if not exists reforma_grupo_membros_grupo_idx on public.reforma_grupo_membros (grupo_id);

alter table public.reforma_grupos enable row level security;
alter table public.reforma_grupo_membros enable row level security;
drop policy if exists reforma_grupos_staff on public.reforma_grupos;
create policy reforma_grupos_staff on public.reforma_grupos
  for all using ((select public.is_soma_staff())) with check ((select public.is_soma_staff()));
drop policy if exists reforma_grupo_membros_staff on public.reforma_grupo_membros;
create policy reforma_grupo_membros_staff on public.reforma_grupo_membros
  for all using ((select public.is_soma_staff())) with check ((select public.is_soma_staff()));
