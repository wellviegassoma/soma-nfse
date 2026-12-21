-- Fase DW: Rui — caixa postal, intimações e Situação Fiscal (22/12/2026, docs/rui.md).
--
-- 1. rui_classificacoes: tipo, prioridade e prazo estimado de cada mensagem da
--    central (e-CAC, DeC, alerta de CNPJ). Regras pelo assunto; o que não casa
--    vai para a IA (lib/agentes/rui.ts).
-- 2. sitfis_relatorios: a Situação Fiscal de cada empresa, uma vez por mês
--    (Integra Contador, pago), já lida em seções e itens.
-- 3. rui_julgar(): mensagens em aberto por empresa × tipo + saúde das fontes
--    (DeC bloqueado, sem procuração, leitura atrasada, SITFIS que falhou).

create table if not exists public.rui_classificacoes (
  mensagem_id uuid primary key references public.caixa_postal_mensagens(id) on delete cascade,
  tipo text not null,
  prioridade text not null check (prioridade in ('BAIXA', 'MEDIA', 'ALTA', 'CRITICA')),
  prazo_dias integer,
  prazo_em date,
  fonte text not null check (fonte in ('REGRA', 'IA')),
  motivo text,
  classificado_em timestamptz not null default now()
);

alter table public.rui_classificacoes enable row level security;
drop policy if exists rui_classificacoes_staff on public.rui_classificacoes;
create policy rui_classificacoes_staff on public.rui_classificacoes
  for select using ((select public.is_soma_staff()));
drop policy if exists rui_classificacoes_super on public.rui_classificacoes;
create policy rui_classificacoes_super on public.rui_classificacoes
  for all using ((select public.is_super_admin())) with check ((select public.is_super_admin()));

create table if not exists public.sitfis_relatorios (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies(id) on delete cascade,
  competencia text not null check (competencia ~ '^\d{4}-\d{2}$'),
  obtido_em timestamptz not null default now(),
  ok boolean not null,
  erro text,
  tentativas integer not null default 1,
  certidao text,
  -- [{ orgao, categoria, cobravel, itens: [texto] }]
  pendencias jsonb not null default '[]'::jsonb,
  unique (company_id, competencia)
);

comment on table public.sitfis_relatorios is
  'Situação Fiscal (SITFIS) de cada empresa no mês, lida em seções/itens pelo Rui (lib/agentes/sitfis-leitura.ts).';

alter table public.sitfis_relatorios enable row level security;
drop policy if exists sitfis_relatorios_staff on public.sitfis_relatorios;
create policy sitfis_relatorios_staff on public.sitfis_relatorios
  for select using ((select public.is_soma_staff()));
drop policy if exists sitfis_relatorios_super on public.sitfis_relatorios;
create policy sitfis_relatorios_super on public.sitfis_relatorios
  for all using ((select public.is_super_admin())) with check ((select public.is_super_admin()));

create or replace function public.rui_julgar()
returns table (regra text, chave text, company_id uuid, qtd integer, empresas jsonb, extra jsonb)
language sql
security definer
set search_path = public, pg_catalog
stable
as $$
with emp as (
  select c.id, c.codigo_cliente, c.person_type, c.cnpj,
         jsonb_build_object('id', c.id, 'codigo', c.codigo_cliente,
                            'nome', coalesce(nullif(c.trade_name, ''), c.legal_name)) as j
  from public.companies c
  where c.ativa
),
msg as (
  select m.id, m.company_id, m.assunto, m.enviada_em, m.status, m.isn,
         k.tipo, k.prioridade, k.prazo_em, k.motivo
  from public.caixa_postal_mensagens m
  join public.rui_classificacoes k on k.mensagem_id = m.id
  join emp e on e.id = m.company_id
  where m.status in ('nova', 'em_tratamento')
    and m.excluida_em is null
    and k.prioridade in ('MEDIA', 'ALTA', 'CRITICA')
)
-- Mensagens em aberto: um achado por empresa × tipo
select 'M', 'M:' || g.company_id || ':' || g.tipo, g.company_id, g.qtd::int, jsonb_build_array(e.j),
       jsonb_build_object('tipo', g.tipo, 'prioridade', g.prioridade, 'novas', g.novas, 'em_tratamento', g.em_tratamento,
                          'mais_antiga', g.mais_antiga, 'prazo_mais_proximo', g.prazo_min, 'vencidas', g.vencidas,
                          'mensagens', g.mensagens)
from (
  select m.company_id, m.tipo, (array_agg(m.prioridade))[1] as prioridade, count(*) as qtd,
         count(*) filter (where m.status = 'nova') as novas,
         count(*) filter (where m.status = 'em_tratamento') as em_tratamento,
         min(m.enviada_em)::date as mais_antiga, min(m.prazo_em) as prazo_min,
         count(*) filter (where m.prazo_em < current_date) as vencidas,
         jsonb_agg(jsonb_build_object('id', m.id, 'assunto', left(m.assunto, 200), 'enviada_em', m.enviada_em::date,
                                      'status', m.status, 'prazo_em', m.prazo_em, 'motivo', m.motivo)
                   order by m.prazo_em nulls last, m.enviada_em) as mensagens
  from msg m
  group by m.company_id, m.tipo
) g
join emp e on e.id = g.company_id

union all  -- F1 DeC-RJ ativo e sem leitura boa (bloqueio da SEFAZ, erro da Infosimples)
select 'F1', 'F1', null, count(*)::int, jsonb_agg(e.j order by e.codigo_cliente),
       jsonb_build_object('erros', jsonb_agg(distinct left(d.erro, 90)))
from public.dec_rj_leituras d join emp e on e.id = d.company_id
where d.ativo and not d.ok and coalesce(d.erro, '') !~* 'sem certificado'
having count(*) > 0

union all  -- F2 DeC-RJ sem certificado da própria empresa
select 'F2', 'F2', null, count(*)::int, jsonb_agg(e.j order by e.codigo_cliente), '{}'::jsonb
from public.dec_rj_leituras d join emp e on e.id = d.company_id
where d.ativo and not d.ok and d.erro ~* 'sem certificado'
having count(*) > 0

union all  -- F3 Caixa Postal do e-CAC sem procuração (00006)
select 'F3', 'F3', null, count(*)::int, jsonb_agg(e.j order by e.codigo_cliente), '{}'::jsonb
from public.caixa_postal_leituras l join emp e on e.id = l.company_id
where not l.ok and l.erro ~ '00006'
having count(*) > 0

union all  -- F4 Caixa Postal do e-CAC com outro erro na última leitura
select 'F4', 'F4', null, count(*)::int, jsonb_agg(e.j order by e.codigo_cliente),
       jsonb_build_object('erros', jsonb_agg(distinct left(l.erro, 90)))
from public.caixa_postal_leituras l join emp e on e.id = l.company_id
where not l.ok and coalesce(l.erro, '') !~ '00006'
having count(*) > 0

union all  -- F5 PJ sem leitura do e-CAC há mais de 9 dias (a rotina é semanal)
select 'F5', 'F5', null, count(*)::int, jsonb_agg(e.j order by e.codigo_cliente), '{}'::jsonb
from emp e
left join public.caixa_postal_leituras l on l.company_id = e.id
where coalesce(e.person_type, 'PJ') <> 'PF' and length(regexp_replace(coalesce(e.cnpj, ''), '\D', '', 'g')) = 14
  and (l.company_id is null or l.lida_em < now() - interval '9 days')
having count(*) > 0

union all  -- F6 Situação Fiscal do mês que falhou
select 'F6', 'F6:' || s.competencia, null, count(*)::int, jsonb_agg(e.j order by e.codigo_cliente),
       jsonb_build_object('competencia', s.competencia, 'erros', jsonb_agg(distinct left(s.erro, 90)))
from public.sitfis_relatorios s join emp e on e.id = s.company_id
where not s.ok and s.competencia = to_char(now() at time zone 'America/Sao_Paulo', 'YYYY-MM')
group by s.competencia;
$$;

revoke all on function public.rui_julgar() from public, anon, authenticated;
grant execute on function public.rui_julgar() to service_role;

update public.agentes
   set status_carreira = 'ESTAGIO',
       intervalo_esperado_min = 1440,
       crons = '{/api/cron/rui}',
       orcamento_mensal_usd = 5,
       missao = 'Caixa postal, intimações e Situação Fiscal: classifica cada mensagem (tipo, prioridade, prazo), aponta o que está em aberto por empresa, lê a SITFIS do mês e vigia as fontes (DeC, procuração, leituras).',
       atualizado_em = now()
 where chave = 'rui';
