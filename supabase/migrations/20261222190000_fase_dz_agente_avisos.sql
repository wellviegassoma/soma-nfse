-- Fase DZ: os agentes avisam (docs/orquestrador.md, "Avisos").
--
-- Cada mensagem que o Alfred manda por conta própria com achados dos agentes:
-- RESUMO (8h, dias úteis) e URGENTE (na hora). Guarda os itens numerados, para
-- "1 procede" funcionar, e o que já foi avisado, para não repetir.
-- BASE = o que já existia quando os avisos foram ligados (nunca vira alerta).

create table if not exists public.agente_avisos (
  id uuid primary key default gen_random_uuid(),
  tipo text not null check (tipo in ('RESUMO', 'URGENTE', 'BASE')),
  destinatario_id uuid references public.profiles(id) on delete cascade,
  texto text not null default '',
  itens jsonb not null default '[]'::jsonb,      -- [{ n, chave, achado_id, titulo }]
  canal text check (canal in ('WHATSAPP', 'MODELO', 'EMAIL')),
  entregue boolean not null default false,       -- MODELO: vira true quando a pessoa toca em "Ver"
  criado_em timestamptz not null default now()
);

create index if not exists agente_avisos_dest_idx on public.agente_avisos (destinatario_id, criado_em desc);
create index if not exists agente_avisos_tipo_idx on public.agente_avisos (tipo, criado_em desc);

alter table public.agente_avisos enable row level security;
drop policy if exists agente_avisos_super on public.agente_avisos;
create policy agente_avisos_super on public.agente_avisos
  for all using ((select public.is_super_admin())) with check ((select public.is_super_admin()));

insert into public.agente_avisos (tipo, entregue, itens)
select 'BASE', true, coalesce(jsonb_agg(jsonb_build_object('chave', x.chave)), '[]'::jsonb)
from (
  select 'achado:' || a.id as chave
  from public.agente_achados a
  where a.status = 'ABERTO' and a.agente = 'heimdall'
  union all
  select 'msg:' || k.mensagem_id
  from public.rui_classificacoes k
  where k.tipo in ('INTIMACAO_FISCAL', 'CNPJ_SITUACAO')
) x
where not exists (select 1 from public.agente_avisos b where b.tipo = 'BASE');
