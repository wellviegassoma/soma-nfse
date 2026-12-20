-- Fase DI: Orquestrador F0 — registro de agentes + Heimdall (20/12/2026).
--
-- Briefing em docs/orquestrador.md. O Alfred (orquestrador) coordena agentes;
-- cada agente tem ficha (agentes), toda rodada fica em agente_execucoes e o
-- que ele encontra vira agente_achados, com feedback da equipe (procede /
-- não procede / já sabia). O primeiro agente a rodar é o Heimdall: saúde do
-- sistema + segurança.
--
-- cron_batimentos: cada cron da Vercel grava início/fim/status aqui
-- (lib/agentes/batimento.ts). É a "prova de vida" que o Heimdall confere
-- contra o vercel.json.
--
-- Só super admin vê e mexe (RLS); os crons usam a service role.

-- 1) Ficha dos agentes ----------------------------------------------------------
create table if not exists public.agentes (
  chave text primary key,                       -- 'alfred', 'heimdall', 'serena'…
  nome text not null,
  missao text not null,
  status_carreira text not null default 'PLANEJADO'
    check (status_carreira in ('PLANEJADO', 'ESTAGIO', 'EFETIVO', 'PAUSADO', 'DESLIGADO')),
  dono_id uuid references public.profiles(id) on delete set null,  -- humano que responde por ele
  intervalo_esperado_min integer,               -- de quanto em quanto tempo deve rodar (prova de vida)
  crons text[] not null default '{}',           -- rotas de cron do agente (sinal pelos batimentos)
  orcamento_mensal_usd numeric(10, 2),
  ordem integer not null default 100,
  criado_em timestamptz not null default now(),
  atualizado_em timestamptz not null default now()
);

comment on table public.agentes is
  'Ficha de cada agente de IA do SOMA Gestão (docs/orquestrador.md). O código fica em lib/; aqui é o "RH" dele.';

-- 2) Cada rodada de um agente ---------------------------------------------------
create table if not exists public.agente_execucoes (
  id uuid primary key default gen_random_uuid(),
  agente text not null references public.agentes(chave) on update cascade,
  origem text not null default 'CRON' check (origem in ('CRON', 'MANUAL', 'EVENTO', 'PEDIDO')),
  pedido_por uuid references public.profiles(id) on delete set null,
  iniciado_em timestamptz not null default now(),
  finalizado_em timestamptz,
  status text not null default 'RODANDO' check (status in ('RODANDO', 'OK', 'COM_FALHAS', 'ERRO')),
  universo integer,                              -- quanto havia para olhar
  verificados integer,                           -- quanto foi olhado
  pulados integer,                               -- quanto ficou de fora
  motivo_pulo text,
  achados_novos integer not null default 0,
  achados_resolvidos integer not null default 0,
  custo_usd numeric(10, 4) not null default 0,
  resumo jsonb not null default '{}'::jsonb,
  erro text
);

create index if not exists agente_execucoes_agente_idx on public.agente_execucoes (agente, iniciado_em desc);

-- 3) O que o agente encontrou ---------------------------------------------------
create table if not exists public.agente_achados (
  id uuid primary key default gen_random_uuid(),
  agente text not null references public.agentes(chave) on update cascade,
  execucao_id uuid references public.agente_execucoes(id) on delete set null,
  chave text not null,                           -- identifica o mesmo problema entre rodadas (dedupe)
  categoria text not null,                       -- 'cron', 'fila', 'emissao', 'rotina', 'seguranca'…
  gravidade text not null check (gravidade in ('BAIXA', 'MEDIA', 'ALTA', 'CRITICA')),
  titulo text not null,
  detalhe text,
  evidencia jsonb not null default '{}'::jsonb,  -- a prova: dados, links, consulta
  company_id uuid references public.companies(id) on delete set null,
  status text not null default 'ABERTO' check (status in ('ABERTO', 'RESOLVIDO', 'SILENCIADO')),
  resolvido_por text check (resolvido_por in ('AGENTE', 'PESSOA')),
  ocorrencias integer not null default 1,
  primeira_vez timestamptz not null default now(),
  ultima_vez timestamptz not null default now(),
  resolvido_em timestamptz,
  feedback text check (feedback in ('PROCEDE', 'NAO_PROCEDE', 'JA_SABIA')),
  feedback_por uuid references public.profiles(id) on delete set null,
  feedback_em timestamptz,
  feedback_nota text
);

-- Um achado aberto por problema; resolvido pode reabrir como linha nova.
create unique index if not exists agente_achados_aberto_uniq
  on public.agente_achados (agente, chave) where status = 'ABERTO';
create index if not exists agente_achados_agente_idx on public.agente_achados (agente, status, ultima_vez desc);

-- 4) Prova de vida dos crons ----------------------------------------------------
create table if not exists public.cron_batimentos (
  id uuid primary key default gen_random_uuid(),
  rota text not null,                            -- caminho como no vercel.json, com a query (ex.: /api/cron/cnes?rodada=2)
  iniciado_em timestamptz not null default now(),
  finalizado_em timestamptz,
  http_status integer,
  ok boolean,
  duracao_ms integer,
  erro text
);

create index if not exists cron_batimentos_rota_idx on public.cron_batimentos (rota, iniciado_em desc);

comment on table public.cron_batimentos is
  'Uma linha por chamada de cron (lib/agentes/batimento.ts). O Heimdall compara com o vercel.json. Limpa após 30 dias.';

-- 5) RLS: só super admin ---------------------------------------------------------
alter table public.agentes enable row level security;
alter table public.agente_execucoes enable row level security;
alter table public.agente_achados enable row level security;
alter table public.cron_batimentos enable row level security;

drop policy if exists agentes_super on public.agentes;
create policy agentes_super on public.agentes
  for all using ((select public.is_super_admin())) with check ((select public.is_super_admin()));
drop policy if exists agente_execucoes_super on public.agente_execucoes;
create policy agente_execucoes_super on public.agente_execucoes
  for all using ((select public.is_super_admin())) with check ((select public.is_super_admin()));
drop policy if exists agente_achados_super on public.agente_achados;
create policy agente_achados_super on public.agente_achados
  for all using ((select public.is_super_admin())) with check ((select public.is_super_admin()));
drop policy if exists cron_batimentos_super on public.cron_batimentos;
create policy cron_batimentos_super on public.cron_batimentos
  for all using ((select public.is_super_admin())) with check ((select public.is_super_admin()));

-- 6) Checagens de segurança do Heimdall -----------------------------------------
-- Leem o catálogo do Postgres; só a service role executa.

create or replace function public.heimdall_seguranca()
returns jsonb
language sql
security definer
set search_path = public, pg_catalog
stable
as $$
  select jsonb_build_object(
    -- Tabela do schema public sem RLS: qualquer usuário logado (inclusive cliente) lê tudo.
    'tabelas_sem_rls', coalesce((
      select jsonb_agg(c.relname order by c.relname)
      from pg_class c join pg_namespace n on n.oid = c.relnamespace
      where n.nspname = 'public' and c.relkind in ('r', 'p') and not c.relrowsecurity
    ), '[]'::jsonb),
    -- Política "using (true)"/"with check (true)" aberta a anon, public ou authenticated.
    'politicas_abertas', coalesce((
      select jsonb_agg(jsonb_build_object(
        'schema', p.schemaname, 'tabela', p.tablename, 'politica', p.policyname,
        'comando', p.cmd, 'papeis', p.roles, 'using', p.qual, 'with_check', p.with_check)
        order by p.schemaname, p.tablename, p.policyname)
      from pg_policies p
      where p.schemaname in ('public', 'storage')
        and (btrim(coalesce(p.qual, '')) = 'true' or btrim(coalesce(p.with_check, '')) = 'true')
        and p.roles && array['anon', 'public', 'authenticated']::name[]
    ), '[]'::jsonb),
    -- Função security definer sem search_path fixo (alvo clássico de sequestro de schema).
    'funcoes_definer_sem_search_path', coalesce((
      select jsonb_agg(p.proname order by p.proname)
      from pg_proc p join pg_namespace n on n.oid = p.pronamespace
      where n.nspname = 'public' and p.prosecdef
        and not exists (select 1 from unnest(coalesce(p.proconfig, '{}')) cfg where cfg like 'search_path=%')
    ), '[]'::jsonb),
    -- Bucket de arquivos público (qualquer um com o link baixa).
    'buckets_publicos', coalesce((
      select jsonb_agg(b.id order by b.id) from storage.buckets b where b.public
    ), '[]'::jsonb),
    -- Quem ganhou permissão de super admin ou de staff global nas últimas 24h.
    'permissoes_sensiveis_24h', coalesce((
      select jsonb_agg(jsonb_build_object(
        'usuario', coalesce(pr.full_name, up.user_id::text), 'permissao', up.permissao,
        'concedido_por', coalesce(cp.full_name, up.concedido_por::text), 'em', up.created_at)
        order by up.created_at desc)
      from public.usuario_permissoes up
      left join public.profiles pr on pr.id = up.user_id
      left join public.profiles cp on cp.id = up.concedido_por
      where up.company_id is null
        and up.permissao in ('configuracoes.editar', 'usuarios.gerenciar_equipe', 'empresas.ver')
        and up.created_at > now() - interval '24 hours'
    ), '[]'::jsonb)
  );
$$;

revoke all on function public.heimdall_seguranca() from public, anon, authenticated;
grant execute on function public.heimdall_seguranca() to service_role;

-- 7) Fichas iniciais (docs/orquestrador.md, decisão de 20/12/2026) -------------
insert into public.agentes (chave, nome, missao, status_carreira, intervalo_esperado_min, crons, orcamento_mensal_usd, ordem) values
  ('alfred',      'Alfred',      'Orquestrador: coordena os agentes, cuida do boletim e propõe agentes novos.', 'PLANEJADO', null, '{}', null, 0),
  ('heimdall',    'Heimdall',    'Saúde do sistema e segurança: crons sem sinal ou com falha, filas travadas, erros repetidos, brechas de acesso.', 'ESTAGIO', 60, '{/api/cron/heimdall}', 15, 10),
  ('sherlock',    'Sherlock',    'Revisão das notas emitidas: código de serviço, alíquota, ISS, retenções, CBS/IBS, nota fora do padrão.', 'PLANEJADO', null, '{}', null, 20),
  ('norma',       'Norma',       'Revisão cadastral: regime, CNAE, situação do CNPJ, inscrição municipal, certificado, procuração, campos faltando.', 'PLANEJADO', null, '{}', null, 30),
  ('rui',         'Rui',         'Caixa postal e intimações: e-CAC, DEC-RJ e Situação Fiscal, priorizando o que é urgente.', 'PLANEJADO', null, '{}', null, 40),
  ('serena',      'Serena',      'Carteira de IA do Simples Nacional.', 'EFETIVO', 1440, '{/api/cron/serena?etapa=motor,/api/cron/serena?etapa=ia}', null, 50),
  ('newton',      'Newton',      'Carteira de IA do Lucro Presumido.', 'EFETIVO', 1440, '{/api/cron/newton?etapa=motor,/api/cron/newton?etapa=ia}', null, 60),
  ('aslan',       'Aslan',       'Carnê-Leão.', 'EFETIVO', 1440, '{/api/cron/carne-leao}', null, 70),
  ('pedido_nota', 'Pedido de nota', 'Lê os pedidos de nota (Digisac e WhatsApp) e prepara a emissão.', 'EFETIVO', null, '{}', null, 80)
on conflict (chave) do nothing;
