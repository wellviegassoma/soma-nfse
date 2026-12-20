-- Fase DM: memória do Alfred (20/12/2026) — docs/alfred-memoria.md.
--
-- O que o Wellington ensina ao Alfred (preferências, decisões, regras, fatos),
-- com aprovação. Só o Wellington ensina; o "anota" dele vale na hora; as
-- sementes entram como PROPOSTA. Só super admin vê e mexe (RLS); o WhatsApp
-- usa a service role.

create table if not exists public.agente_memoria (
  id uuid primary key default gen_random_uuid(),
  conteudo text not null check (char_length(conteudo) between 3 and 500),
  tipo text not null default 'PREFERENCIA'
    check (tipo in ('PREFERENCIA', 'DECISAO', 'REGRA', 'FATO')),
  escopo text not null default 'WELLINGTON'
    check (escopo in ('WELLINGTON', 'GERAL', 'REGIME', 'EMPRESA')),
  regime text,                                    -- escopo REGIME: 'SIMPLES', 'PRESUMIDO'…
  company_id uuid references public.companies(id) on delete cascade,  -- escopo EMPRESA
  agentes text[] not null default '{alfred}',     -- quem lê
  status text not null default 'PROPOSTA'
    check (status in ('PROPOSTA', 'ATIVA', 'ARQUIVADA')),
  origem text not null default 'PAINEL' check (origem in ('WHATSAPP', 'PAINEL', 'SEMENTE')),
  origem_ref jsonb not null default '{}'::jsonb,  -- conversa/mensagem de onde veio
  proposta_por uuid references public.profiles(id) on delete set null,
  aprovada_por uuid references public.profiles(id) on delete set null,
  aprovada_em timestamptz,
  arquivada_em timestamptz,
  vezes_usada integer not null default 0,
  ultima_vez_usada timestamptz,
  criada_em timestamptz not null default now(),
  atualizada_em timestamptz not null default now(),
  constraint agente_memoria_empresa check (escopo <> 'EMPRESA' or company_id is not null)
);

create index if not exists agente_memoria_status_idx on public.agente_memoria (status, escopo);
create index if not exists agente_memoria_company_idx on public.agente_memoria (company_id) where company_id is not null;

comment on table public.agente_memoria is
  'Memória do Alfred e dos agentes (docs/alfred-memoria.md): o que o Wellington ensinou, com aprovação.';

alter table public.agente_memoria enable row level security;
drop policy if exists agente_memoria_super on public.agente_memoria;
create policy agente_memoria_super on public.agente_memoria
  for all using ((select public.is_super_admin())) with check ((select public.is_super_admin()));

-- Sementes: o que o Alfred já sabe do Wellington, para aprovar no painel.
insert into public.agente_memoria (conteudo, tipo, escopo, status, origem)
select v.conteudo, v.tipo, v.escopo, 'PROPOSTA', 'SEMENTE'
from (values
  ('Antes de construir algo novo, prefiro um briefing/plano para aprovar.', 'PREFERENCIA', 'WELLINGTON'),
  ('Solução prática e barata: reaproveitar o que já existe no sistema antes de criar do zero.', 'PREFERENCIA', 'WELLINGTON'),
  ('Consulta paga (Serpro/Integra Contador) só quando eu pedir, uma empresa por vez.', 'REGRA', 'WELLINGTON'),
  ('A meta é a equipe só aprovar exceções: traga o que precisa de atenção e resuma o que está em ordem numa linha.', 'PREFERENCIA', 'WELLINGTON'),
  ('Ajuste pedido para a Serena vale para o Newton, e vice-versa (salvo o que é só de um regime).', 'REGRA', 'GERAL'),
  ('Documentos ao cliente vão pelo eContador/e-mail, não pelo WhatsApp.', 'REGRA', 'GERAL'),
  ('A SOMA atende PJ da saúde em todo o Brasil; profissão regulamentada da saúde não pode ser MEI.', 'FATO', 'GERAL')
) as v(conteudo, tipo, escopo)
where not exists (select 1 from public.agente_memoria m where m.origem = 'SEMENTE');
