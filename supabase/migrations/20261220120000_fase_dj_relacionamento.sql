-- Módulo de Relacionamento — Fase 1 (docs/relacionamento.md, aprovado em 20/12/2026).
--
-- O cliente do relacionamento é um GRUPO (uma pessoa/família com uma ou mais
-- empresas), não um CNPJ: a mesma conversa vale para todas as empresas dele.
--
-- Acesso:
--   relacionamento.ver    → carteira, empresas do grupo, pessoas, linha do tempo
--   relacionamento.editar → criar clientes, montar grupos, editar pessoas
--   relacionamento.ficha  → ficha estratégica (classe, contexto, particularidades)
-- O RESPONSÁVEL do cliente (clientes.responsavel_id) também vê e edita a ficha
-- daquele cliente, mesmo sem relacionamento.ficha (decisão de 19/12/2026).

insert into public.permissoes_catalogo (chave, modulo, escopo, irreversivel, ordem)
values
  ('relacionamento.ver', 'relacionamento', 'GLOBAL', false, 200),
  ('relacionamento.editar', 'relacionamento', 'GLOBAL', false, 201),
  ('relacionamento.ficha', 'relacionamento', 'GLOBAL', false, 202)
on conflict (chave) do nothing;

-- ------------------------------------------------------------------ clientes
create table if not exists public.clientes (
  id uuid primary key default gen_random_uuid(),
  nome text not null check (length(trim(nome)) > 1),
  responsavel_id uuid references public.profiles(id) on delete set null,
  cliente_desde date,
  created_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists clientes_responsavel_idx on public.clientes(responsavel_id);
create trigger clientes_set_updated_at before update on public.clientes
  for each row execute function public.set_updated_at();

-- Cada empresa pertence a no máximo um cliente.
create table if not exists public.cliente_empresas (
  cliente_id uuid not null references public.clientes(id) on delete cascade,
  company_id uuid not null unique references public.companies(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (cliente_id, company_id)
);

-- Pessoas da relação (não só do contrato social): quem decide, quem manda as
-- notas, família. Sócio da Receita entra aqui quando alguém o adiciona.
create table if not exists public.cliente_pessoas (
  id uuid primary key default gen_random_uuid(),
  cliente_id uuid not null references public.clientes(id) on delete cascade,
  nome text not null check (length(trim(nome)) > 1),
  papel_relacao text,
  canal_preferido text check (canal_preferido in ('WHATSAPP', 'EMAIL', 'TELEFONE')),
  telefone text,
  email text,
  principal boolean not null default false,
  origem text not null default 'MANUAL' check (origem in ('RECEITA', 'REUNIAO', 'WHATSAPP', 'MANUAL')),
  ordem int not null default 0,
  created_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists cliente_pessoas_cliente_idx on public.cliente_pessoas(cliente_id, ordem);
create trigger cliente_pessoas_set_updated_at before update on public.cliente_pessoas
  for each row execute function public.set_updated_at();

-- Ficha estratégica (1 linha por cliente, criada sob demanda).
create table if not exists public.cliente_ficha (
  cliente_id uuid primary key references public.clientes(id) on delete cascade,
  classe text check (classe in ('A', 'B', 'C')),
  contexto text,
  updated_by uuid references public.profiles(id) on delete set null,
  updated_at timestamptz not null default now()
);
create trigger cliente_ficha_set_updated_at before update on public.cliente_ficha
  for each row execute function public.set_updated_at();

-- Particularidades: etiquetas curtas e notas livres, sempre com a origem.
create table if not exists public.cliente_particularidades (
  id uuid primary key default gen_random_uuid(),
  cliente_id uuid not null references public.clientes(id) on delete cascade,
  tipo text not null check (tipo in ('ETIQUETA', 'NOTA')),
  texto text not null check (length(trim(texto)) > 0),
  origem text not null default 'MANUAL' check (origem in ('REUNIAO', 'MANUAL')),
  created_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now()
);
create index if not exists cliente_particularidades_cliente_idx
  on public.cliente_particularidades(cliente_id, tipo, created_at);

-- Quadro societário público da Receita (BrasilAPI / Minha Receita), guardado
-- por empresa. Separado de public.socios, que é o cadastro manual do módulo
-- Societário (com documentos) e não deve receber dado automático.
create table if not exists public.receita_qsa (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies(id) on delete cascade,
  nome text not null,
  qualificacao text,
  data_entrada date,
  atualizado_em timestamptz not null default now()
);
create index if not exists receita_qsa_company_idx on public.receita_qsa(company_id);
create index if not exists receita_qsa_nome_idx on public.receita_qsa(upper(nome));

-- --------------------------------------------------------------------- acesso
create or replace function public.pode_ver_ficha_cliente(p_cliente_id uuid)
returns boolean
language sql
security definer
set search_path = public
stable
as $$
  select public.tem_permissao('relacionamento.ficha')
    or (
      public.tem_permissao('relacionamento.ver')
      and exists (select 1 from public.clientes c where c.id = p_cliente_id and c.responsavel_id = auth.uid())
    );
$$;
comment on function public.pode_ver_ficha_cliente(uuid) is
  'Ficha estratégica: quem tem relacionamento.ficha, ou o responsável daquele cliente.';

do $$
declare t text;
begin
  foreach t in array array['clientes', 'cliente_empresas', 'cliente_pessoas'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('drop policy if exists %I on public.%I', t || '_ler', t);
    execute format('drop policy if exists %I on public.%I', t || '_escrever', t);
    execute format(
      'create policy %I on public.%I for select using ((select public.tem_permissao(''relacionamento.ver'')))',
      t || '_ler', t
    );
    execute format(
      'create policy %I on public.%I for all using ((select public.tem_permissao(''relacionamento.editar''))) with check ((select public.tem_permissao(''relacionamento.editar'')))',
      t || '_escrever', t
    );
  end loop;

  foreach t in array array['cliente_ficha', 'cliente_particularidades'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('drop policy if exists %I on public.%I', t || '_all', t);
    execute format(
      'create policy %I on public.%I for all using (public.pode_ver_ficha_cliente(cliente_id)) with check (public.pode_ver_ficha_cliente(cliente_id))',
      t || '_all', t
    );
  end loop;
end $$;

-- O responsável também edita as pessoas do próprio cliente.
drop policy if exists cliente_pessoas_responsavel on public.cliente_pessoas;
create policy cliente_pessoas_responsavel on public.cliente_pessoas for all
  using (public.pode_ver_ficha_cliente(cliente_id))
  with check (public.pode_ver_ficha_cliente(cliente_id));

alter table public.receita_qsa enable row level security;
drop policy if exists receita_qsa_ler on public.receita_qsa;
create policy receita_qsa_ler on public.receita_qsa for select
  using ((select public.tem_permissao('empresas.ver')));
-- Escrita só pelo servidor (service role), a partir da consulta à Receita.

-- ----------------------------------------------------------------- concessões
-- Sócios (configuracoes.editar) recebem as três; o resto da equipe
-- (empresas.ver) recebe só relacionamento.ver. Ajustável na tela de Usuários.
insert into public.usuario_permissoes (user_id, company_id, permissao)
select distinct up.user_id, null::uuid, p.permissao
from public.usuario_permissoes up
cross join (values ('relacionamento.ver'), ('relacionamento.editar'), ('relacionamento.ficha')) as p(permissao)
where up.permissao = 'configuracoes.editar' and up.company_id is null
on conflict do nothing;

insert into public.usuario_permissoes (user_id, company_id, permissao)
select distinct up.user_id, null::uuid, 'relacionamento.ver'
from public.usuario_permissoes up
where up.permissao = 'empresas.ver' and up.company_id is null
on conflict do nothing;
