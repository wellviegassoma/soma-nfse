-- Fase EC — Produtividade, fase 1 (docs/produtividade.md).
--
-- O agente instalado em cada máquina manda blocos de uso ("Domínio, 09:02 às
-- 09:05") para /api/produtividade/ingest, que grava com a service role depois
-- de validar o token do dispositivo. Ninguém escreve nessas tabelas pela
-- sessão de usuário, e só lê quem tem produtividade.ver (os sócios).
--
-- Dado de monitoramento de funcionário: NÃO reaproveitar políticas de outros
-- módulos aqui (empresas.ver, tem_acesso_empresa etc.). Cliente e equipe comum
-- nunca enxergam estas tabelas.

insert into public.permissoes_catalogo (chave, modulo, escopo, irreversivel, ordem)
values ('produtividade.ver', 'produtividade', 'GLOBAL', false, 210)
on conflict (chave) do nothing;

-- ------------------------------------------------------------- configuração
-- Linha única. O agente recebe ocioso_segundos e envio_segundos a cada envio.
create table if not exists public.produtividade_configuracao (
  id boolean primary key default true check (id),
  expediente_inicio time not null default '08:00',
  expediente_fim time not null default '18:00',
  -- isodow: 1 = segunda … 7 = domingo.
  expediente_dias smallint[] not null default '{1,2,3,4,5}',
  almoco_minutos smallint not null default 60 check (almoco_minutos between 0 and 240),
  ocioso_segundos smallint not null default 180 check (ocioso_segundos between 30 and 3600),
  envio_segundos smallint not null default 300 check (envio_segundos between 60 and 3600),
  updated_at timestamptz not null default now()
);
insert into public.produtividade_configuracao (id) values (true) on conflict do nothing;

-- -------------------------------------------------------------- dispositivos
create table if not exists public.produtividade_dispositivos (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  apelido text not null check (length(trim(apelido)) > 0),
  -- SHA-256 (hex) do token. O token em si só aparece uma vez, na criação.
  token_hash text not null unique,
  ativo boolean not null default true,
  -- Preenchidos pelo agente a cada envio.
  nome_maquina text,
  usuario_windows text,
  agente_versao text,
  ultima_comunicacao timestamptz,
  created_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  revogado_em timestamptz
);
create index if not exists produtividade_dispositivos_user_idx on public.produtividade_dispositivos(user_id);

-- -------------------------------------------------------------------- blocos
-- O agente corta todo bloco nos múltiplos de 5 minutos do relógio, então um
-- bloco nunca atravessa as 8h nem as 18h: basta olhar o início para saber se
-- está no expediente. Retenção de 90 dias (limpeza entra na fase 2).
create table if not exists public.produtividade_blocos (
  id bigint generated always as identity primary key,
  dispositivo_id uuid not null references public.produtividade_dispositivos(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  inicio timestamptz not null,
  fim timestamptz not null,
  tipo text not null check (tipo in ('ativo', 'ocioso')),
  programa text,
  titulo text,
  dominio text,
  url text,
  created_at timestamptz not null default now(),
  check (fim > inicio),
  -- Reenvio do mesmo lote (resposta perdida) não duplica.
  unique (dispositivo_id, inicio)
);
create index if not exists produtividade_blocos_user_inicio_idx on public.produtividade_blocos(user_id, inicio);

-- ----------------------------------------------------------------------- RLS
alter table public.produtividade_configuracao enable row level security;
alter table public.produtividade_dispositivos enable row level security;
alter table public.produtividade_blocos enable row level security;

create policy produtividade_configuracao_select on public.produtividade_configuracao
  for select to authenticated using ((select public.tem_permissao('produtividade.ver')));
create policy produtividade_configuracao_update on public.produtividade_configuracao
  for update to authenticated
  using ((select public.tem_permissao('produtividade.ver')))
  with check ((select public.tem_permissao('produtividade.ver')));

-- Dispositivos: sócios leem, criam e revogam. O token_hash não serve para
-- nada sem o token, mas a tela nunca o seleciona.
create policy produtividade_dispositivos_select on public.produtividade_dispositivos
  for select to authenticated using ((select public.tem_permissao('produtividade.ver')));
create policy produtividade_dispositivos_insert on public.produtividade_dispositivos
  for insert to authenticated with check ((select public.tem_permissao('produtividade.ver')));
create policy produtividade_dispositivos_update on public.produtividade_dispositivos
  for update to authenticated
  using ((select public.tem_permissao('produtividade.ver')))
  with check ((select public.tem_permissao('produtividade.ver')));

-- Blocos: só leitura, só sócios. Escrita exclusiva da service role (ingestão).
create policy produtividade_blocos_select on public.produtividade_blocos
  for select to authenticated using ((select public.tem_permissao('produtividade.ver')));

-- ------------------------------------------------------------------- resumos
-- security invoker: a RLS acima vale dentro das funções.

-- Um registro por pessoa e dia (horário de Brasília) no período.
create or replace function public.produtividade_resumo_dias(p_inicio date, p_fim date)
returns table (
  user_id uuid,
  dia date,
  ativo_expediente_s bigint,
  ocioso_expediente_s bigint,
  ativo_fora_s bigint,
  primeiro_uso timestamptz,
  ultimo_uso timestamptz
)
language sql
stable
security invoker
set search_path = public
as $$
  with cfg as (select * from public.produtividade_configuracao limit 1),
  b as (
    select
      bl.user_id,
      bl.tipo,
      bl.inicio,
      bl.fim,
      (bl.inicio at time zone 'America/Sao_Paulo') as ini_local,
      extract(epoch from (bl.fim - bl.inicio))::bigint as seg
    from public.produtividade_blocos bl
    where bl.inicio >= (p_inicio::timestamp at time zone 'America/Sao_Paulo')
      and bl.inicio < ((p_fim + 1)::timestamp at time zone 'America/Sao_Paulo')
  ),
  m as (
    select
      b.*,
      b.ini_local::date as dia,
      (
        extract(isodow from b.ini_local)::smallint = any (cfg.expediente_dias)
        and b.ini_local::time >= cfg.expediente_inicio
        and b.ini_local::time < cfg.expediente_fim
      ) as no_expediente
    from b cross join cfg
  )
  select
    m.user_id,
    m.dia,
    coalesce(sum(m.seg) filter (where m.tipo = 'ativo' and m.no_expediente), 0)::bigint,
    coalesce(sum(m.seg) filter (where m.tipo = 'ocioso' and m.no_expediente), 0)::bigint,
    coalesce(sum(m.seg) filter (where m.tipo = 'ativo' and not m.no_expediente), 0)::bigint,
    min(m.inicio) filter (where m.tipo = 'ativo'),
    max(m.fim) filter (where m.tipo = 'ativo')
  from m
  group by m.user_id, m.dia;
$$;

revoke all on function public.produtividade_resumo_dias(date, date) from public, anon;
grant execute on function public.produtividade_resumo_dias(date, date) to authenticated;

-- ---------------------------------------------------------------- concessões
-- Só os sócios (configuracoes.editar). Ajustável na tela de Usuários.
insert into public.usuario_permissoes (user_id, company_id, permissao)
select distinct up.user_id, null::uuid, 'produtividade.ver'
from public.usuario_permissoes up
where up.permissao = 'configuracoes.editar' and up.company_id is null
on conflict do nothing;
