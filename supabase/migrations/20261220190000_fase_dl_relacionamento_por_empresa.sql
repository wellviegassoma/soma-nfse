-- Relacionamento: o cliente passa a ser a EMPRESA cadastrada (decisão do
-- Wellington em 20/12/2026), não um "cliente-grupo" com nome de pessoa.
--
-- - Pessoas são únicas (rel_pessoas) e se ligam a uma ou mais empresas
--   (rel_pessoa_empresas): o mesmo sócio aparece em todas as empresas dele.
-- - Ficha (classe, contexto, responsável) é por empresa (rel_empresa_ficha).
-- - Reunião se liga a VÁRIAS empresas (reuniao_empresas): a conversa com um
--   sócio vale para todas as empresas dele.
-- - Particularidades ficam na empresa, na pessoa ou na reunião (rel_particularidades);
--   a página de uma empresa mostra as três.
--
-- Migra os dados de teste da fase_dj/dk (1 cliente, 3 empresas, 2 pessoas,
-- 1 reunião) e remove as tabelas clientes/cliente_*.

-- ------------------------------------------------------------------ tabelas
create table if not exists public.rel_pessoas (
  id uuid primary key default gen_random_uuid(),
  nome text not null check (length(trim(nome)) > 1),
  telefone text,
  email text,
  canal_preferido text check (canal_preferido in ('WHATSAPP', 'EMAIL', 'TELEFONE')),
  origem text not null default 'MANUAL' check (origem in ('RECEITA', 'REUNIAO', 'WHATSAPP', 'MANUAL')),
  created_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists rel_pessoas_nome_idx on public.rel_pessoas(upper(nome));
create trigger rel_pessoas_set_updated_at before update on public.rel_pessoas
  for each row execute function public.set_updated_at();

create table if not exists public.rel_pessoa_empresas (
  pessoa_id uuid not null references public.rel_pessoas(id) on delete cascade,
  company_id uuid not null references public.companies(id) on delete cascade,
  papel text,
  principal boolean not null default false,
  created_at timestamptz not null default now(),
  primary key (pessoa_id, company_id)
);
create index if not exists rel_pessoa_empresas_company_idx on public.rel_pessoa_empresas(company_id);

create table if not exists public.rel_empresa_ficha (
  company_id uuid primary key references public.companies(id) on delete cascade,
  classe text check (classe in ('A', 'B', 'C')),
  contexto text,
  responsavel_id uuid references public.profiles(id) on delete set null,
  updated_by uuid references public.profiles(id) on delete set null,
  updated_at timestamptz not null default now()
);
create index if not exists rel_empresa_ficha_responsavel_idx on public.rel_empresa_ficha(responsavel_id);
create trigger rel_empresa_ficha_set_updated_at before update on public.rel_empresa_ficha
  for each row execute function public.set_updated_at();

create table if not exists public.reuniao_empresas (
  reuniao_id uuid not null references public.reunioes(id) on delete cascade,
  company_id uuid not null references public.companies(id) on delete cascade,
  principal boolean not null default false,
  primary key (reuniao_id, company_id)
);
create index if not exists reuniao_empresas_company_idx on public.reuniao_empresas(company_id);

create table if not exists public.rel_particularidades (
  id uuid primary key default gen_random_uuid(),
  company_id uuid references public.companies(id) on delete cascade,
  pessoa_id uuid references public.rel_pessoas(id) on delete cascade,
  reuniao_id uuid references public.reunioes(id) on delete cascade,
  tipo text not null check (tipo in ('ETIQUETA', 'NOTA')),
  texto text not null check (length(trim(texto)) > 0),
  origem text not null default 'MANUAL' check (origem in ('REUNIAO', 'MANUAL')),
  minuto text,
  created_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  check (company_id is not null or pessoa_id is not null or reuniao_id is not null)
);
create index if not exists rel_particularidades_company_idx on public.rel_particularidades(company_id);
create index if not exists rel_particularidades_pessoa_idx on public.rel_particularidades(pessoa_id);
create index if not exists rel_particularidades_reuniao_idx on public.rel_particularidades(reuniao_id);

alter table public.reunioes rename column company_sugerida_id to company_principal_id;

-- ------------------------------------------------------- migração dos testes
insert into public.rel_pessoas (id, nome, telefone, email, canal_preferido, origem, created_by, created_at)
select p.id, p.nome, p.telefone, p.email, p.canal_preferido, p.origem, p.created_by, p.created_at
from public.cliente_pessoas p
on conflict (id) do nothing;

insert into public.rel_pessoa_empresas (pessoa_id, company_id, papel, principal)
select p.id, ce.company_id, p.papel_relacao, p.principal
from public.cliente_pessoas p
join public.cliente_empresas ce on ce.cliente_id = p.cliente_id
on conflict do nothing;

insert into public.rel_empresa_ficha (company_id, classe, contexto, responsavel_id, updated_by)
select ce.company_id, f.classe, f.contexto, c.responsavel_id, f.updated_by
from public.cliente_empresas ce
join public.clientes c on c.id = ce.cliente_id
left join public.cliente_ficha f on f.cliente_id = ce.cliente_id
on conflict (company_id) do nothing;

-- Particularidades do "cliente" eram da família: ficam na pessoa principal.
insert into public.rel_particularidades (id, pessoa_id, reuniao_id, tipo, texto, origem, minuto, created_by, created_at)
select cp.id,
       (select p.id from public.cliente_pessoas p where p.cliente_id = cp.cliente_id order by p.principal desc, p.created_at limit 1),
       cp.reuniao_id, cp.tipo, cp.texto, cp.origem, cp.minuto, cp.created_by, cp.created_at
from public.cliente_particularidades cp
on conflict (id) do nothing;

insert into public.reuniao_empresas (reuniao_id, company_id, principal)
select r.id, ce.company_id, ce.company_id = r.company_principal_id
from public.reunioes r
join public.cliente_empresas ce on ce.cliente_id = r.cliente_id
on conflict do nothing;

-- ---------------------------------------------------- sai o modelo antigo
drop policy if exists reunioes_escrever on public.reunioes;
drop policy if exists reuniao_itens_escrever on public.reuniao_itens;
drop policy if exists reuniao_sinais_all on public.reuniao_sinais;
drop function if exists public.pode_revisar_reuniao(uuid);
alter table public.reunioes drop column if exists cliente_id;
drop table if exists public.cliente_particularidades;
drop table if exists public.cliente_ficha;
drop table if exists public.cliente_pessoas;
drop table if exists public.cliente_empresas;
drop table if exists public.clientes;
drop function if exists public.pode_ver_ficha_cliente(uuid);

-- --------------------------------------------------------------------- acesso
-- Ficha estratégica: relacionamento.ficha, ou o responsável de relacionamento da empresa.
create or replace function public.pode_ver_ficha_empresa(p_company_id uuid)
returns boolean
language sql
security definer
set search_path = public
stable
as $$
  select public.tem_permissao('relacionamento.ficha')
    or (
      public.tem_permissao('relacionamento.ver')
      and exists (select 1 from public.rel_empresa_ficha f where f.company_id = p_company_id and f.responsavel_id = auth.uid())
    );
$$;

-- Algo ligado a várias empresas (pessoa, reunião) é visível se for de alguma que a pessoa pode ver.
create or replace function public.pode_ver_ficha_reuniao(p_reuniao_id uuid)
returns boolean
language sql
security definer
set search_path = public
stable
as $$
  select public.tem_permissao('relacionamento.ficha')
    or exists (select 1 from public.reuniao_empresas re where re.reuniao_id = p_reuniao_id and public.pode_ver_ficha_empresa(re.company_id));
$$;

create or replace function public.pode_ver_ficha_pessoa(p_pessoa_id uuid)
returns boolean
language sql
security definer
set search_path = public
stable
as $$
  select public.tem_permissao('relacionamento.ficha')
    or exists (select 1 from public.rel_pessoa_empresas pe where pe.pessoa_id = p_pessoa_id and public.pode_ver_ficha_empresa(pe.company_id));
$$;

-- Pessoas e vínculos: a equipe vê; sócios (editar) ou o responsável mudam.
alter table public.rel_pessoas enable row level security;
create policy rel_pessoas_ler on public.rel_pessoas for select using ((select public.tem_permissao('relacionamento.ver')));
create policy rel_pessoas_escrever on public.rel_pessoas for all
  using ((select public.tem_permissao('relacionamento.editar')) or public.pode_ver_ficha_pessoa(id))
  with check ((select public.tem_permissao('relacionamento.ver')));

alter table public.rel_pessoa_empresas enable row level security;
create policy rel_pessoa_empresas_ler on public.rel_pessoa_empresas for select using ((select public.tem_permissao('relacionamento.ver')));
create policy rel_pessoa_empresas_escrever on public.rel_pessoa_empresas for all
  using ((select public.tem_permissao('relacionamento.editar')) or public.pode_ver_ficha_empresa(company_id))
  with check ((select public.tem_permissao('relacionamento.editar')) or public.pode_ver_ficha_empresa(company_id));

-- Ficha: a linha (com o responsável) é lida por toda a equipe — a página mostra
-- quem é o responsável —, mas classe e contexto só aparecem na tela para quem
-- pode_ver_ficha_empresa (a leitura no servidor confere). Escrita: ficha ou editar.
alter table public.rel_empresa_ficha enable row level security;
create policy rel_empresa_ficha_ler on public.rel_empresa_ficha for select using ((select public.tem_permissao('relacionamento.ver')));
create policy rel_empresa_ficha_escrever on public.rel_empresa_ficha for all
  using ((select public.tem_permissao('relacionamento.editar')) or public.pode_ver_ficha_empresa(company_id))
  with check ((select public.tem_permissao('relacionamento.editar')) or public.pode_ver_ficha_empresa(company_id));

alter table public.rel_particularidades enable row level security;
create policy rel_particularidades_all on public.rel_particularidades for all
  using (
    (company_id is not null and public.pode_ver_ficha_empresa(company_id))
    or (pessoa_id is not null and public.pode_ver_ficha_pessoa(pessoa_id))
    or (reuniao_id is not null and public.pode_ver_ficha_reuniao(reuniao_id))
  )
  with check (
    (company_id is not null and public.pode_ver_ficha_empresa(company_id))
    or (pessoa_id is not null and public.pode_ver_ficha_pessoa(pessoa_id))
    or (reuniao_id is not null and public.pode_ver_ficha_reuniao(reuniao_id))
  );

-- Reuniões: leitura pela equipe; revisão por relacionamento.ficha ou responsável de alguma empresa ligada.
alter table public.reuniao_empresas enable row level security;
create policy reuniao_empresas_ler on public.reuniao_empresas for select using ((select public.tem_permissao('relacionamento.ver')));
create policy reuniao_empresas_escrever on public.reuniao_empresas for all
  using (public.pode_ver_ficha_reuniao(reuniao_id) or (select public.tem_permissao('relacionamento.ficha')))
  with check (public.pode_ver_ficha_empresa(company_id));

create policy reunioes_escrever on public.reunioes for update
  using (public.pode_ver_ficha_reuniao(id)) with check ((select public.tem_permissao('relacionamento.ver')));
create policy reuniao_itens_escrever on public.reuniao_itens for all
  using (public.pode_ver_ficha_reuniao(reuniao_id)) with check (public.pode_ver_ficha_reuniao(reuniao_id));
create policy reuniao_sinais_all on public.reuniao_sinais for all
  using (public.pode_ver_ficha_reuniao(reuniao_id)) with check (public.pode_ver_ficha_reuniao(reuniao_id));
