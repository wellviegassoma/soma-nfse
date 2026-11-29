-- Fase CQ — Estatísticas do módulo Atendimento (docs/atendimento-supervisao.md, seção 3).
--
-- Uma função só, que devolve tudo o que a tela /atendimento/estatisticas mostra
-- num jsonb. Calcular aqui evita trazer milhares de mensagens pela rede só pra
-- achar a primeira resposta de cada chamado.
--
-- security invoker: roda com a RLS de quem chama (is_soma_staff() ou
-- is_atendimento_analista(), mesmas policies das tabelas atendimento_*).
--
-- Regras:
-- - "Abertos" contam pelo aberto_em dentro do período; "fechados" pelo fechado_em.
-- - Primeira resposta = da 1ª mensagem do cliente até a 1ª mensagem de
--   ATENDENTE depois dela que não seja nota interna (inclui resposta dada pelo
--   celular, sem atendente_id). Vale para chamados abertos no período; chamado
--   começado pela equipe, sem mensagem do cliente, fica de fora.
-- - Tempo de atendimento = fechado_em - aberto_em, dos chamados fechados no período.
-- - Tempos em minutos, com média e mediana (um chamado esquecido aberto
--   distorce a média).
-- - Dias e períodos no fuso de São Paulo.
-- - Filtros de departamento e atendente valem para o chamado (departamento e
--   atendente atuais dele).

create or replace function public.atendimento_estatisticas(
  p_de date,
  p_ate date,
  p_departamento uuid default null,
  p_atendente uuid default null
)
returns jsonb
language sql
stable
security invoker
set search_path = public
as $$
with
limites as (
  select
    (p_de::timestamp at time zone 'America/Sao_Paulo') as ini,
    ((p_ate + 1)::timestamp at time zone 'America/Sao_Paulo') as fim
),
chamados as (
  select t.*
  from atendimento_tickets t
  where (p_departamento is null or t.departamento_id = p_departamento)
    and (p_atendente is null or t.atendente_id = p_atendente)
),
abertos_contato as (
  select c.*,
    (
      select min(m.created_at)
      from atendimento_mensagens m
      where m.ticket_id = c.id and m.remetente_tipo = 'CONTATO'
    ) as primeira_msg_contato_em
  from chamados c, limites l
  where c.aberto_em >= l.ini and c.aberto_em < l.fim
),
abertos as (
  select a.*,
    (
      select min(m.created_at)
      from atendimento_mensagens m
      where m.ticket_id = a.id
        and m.remetente_tipo = 'ATENDENTE'
        and not m.interno
        and m.created_at >= a.primeira_msg_contato_em
    ) as primeira_resposta_em
  from abertos_contato a
),
-- Chamado que a própria equipe começou (Nova conversa, mensagem pelo celular)
-- não tem mensagem do cliente antes: fica fora do tempo de primeira resposta
-- e do "sem resposta", senão contaria como resposta instantânea.
abertos_min as (
  select a.*,
    extract(epoch from (a.primeira_resposta_em - a.primeira_msg_contato_em)) / 60.0 as min_primeira_resposta
  from abertos a
),
fechados as (
  select c.*,
    extract(epoch from (c.fechado_em - c.aberto_em)) / 60.0 as min_atendimento
  from chamados c, limites l
  where c.status = 'FECHADO' and c.fechado_em >= l.ini and c.fechado_em < l.fim
),
transferencias as (
  select tr.*
  from atendimento_transferencias tr
  join chamados c on c.id = tr.ticket_id, limites l
  where tr.created_at >= l.ini and tr.created_at < l.fim
),
fila as (
  select c.* from chamados c where c.status = 'FILA'
),
dias as (
  select d::date as dia
  from generate_series(p_de, p_ate, interval '1 day') d
),
por_dia as (
  select coalesce(jsonb_agg(jsonb_build_object(
      'dia', dias.dia,
      'abertos', (select count(*) from abertos a where (a.aberto_em at time zone 'America/Sao_Paulo')::date = dias.dia),
      'fechados', (select count(*) from fechados f where (f.fechado_em at time zone 'America/Sao_Paulo')::date = dias.dia)
    ) order by dias.dia), '[]'::jsonb) as v
  from dias
),
-- Uma linha por departamento ou atendente que aparece em qualquer métrica.
grupos as (
  select 'departamento' as tipo, departamento_id as chave from abertos
  union select 'departamento', departamento_id from fechados
  union select 'atendente', atendente_id from abertos where atendente_id is not null
  union select 'atendente', atendente_id from fechados where atendente_id is not null
),
linhas as (
  select g.tipo, g.chave,
    case when g.tipo = 'departamento'
      then (select nome from atendimento_departamentos d where d.id = g.chave)
      else (select full_name from profiles p where p.id = g.chave)
    end as nome,
    (select count(*) from abertos_min a where (case when g.tipo = 'departamento' then a.departamento_id else a.atendente_id end) = g.chave) as abertos,
    (select count(*) from fechados f where (case when g.tipo = 'departamento' then f.departamento_id else f.atendente_id end) = g.chave) as fechados,
    (select round(avg(a.min_primeira_resposta)::numeric, 1) from abertos_min a
      where (case when g.tipo = 'departamento' then a.departamento_id else a.atendente_id end) = g.chave) as primeira_resposta_media,
    (select round((percentile_cont(0.5) within group (order by a.min_primeira_resposta))::numeric, 1) from abertos_min a
      where a.min_primeira_resposta is not null
        and (case when g.tipo = 'departamento' then a.departamento_id else a.atendente_id end) = g.chave) as primeira_resposta_mediana,
    (select round(avg(f.min_atendimento)::numeric, 1) from fechados f
      where (case when g.tipo = 'departamento' then f.departamento_id else f.atendente_id end) = g.chave) as atendimento_medio,
    (select round((percentile_cont(0.5) within group (order by f.min_atendimento))::numeric, 1) from fechados f
      where (case when g.tipo = 'departamento' then f.departamento_id else f.atendente_id end) = g.chave) as atendimento_mediana,
    (select count(*) from transferencias tr
      where (case when g.tipo = 'departamento' then tr.de_departamento_id else tr.de_atendente_id end) = g.chave) as transferencias_enviadas
  from grupos g
)
select jsonb_build_object(
  'resumo', jsonb_build_object(
    'abertos', (select count(*) from abertos),
    'fechados', (select count(*) from fechados),
    'transferencias', (select count(*) from transferencias),
    'sem_resposta', (select count(*) from abertos_min
                     where primeira_msg_contato_em is not null and primeira_resposta_em is null),
    'primeira_resposta_media', (select round(avg(min_primeira_resposta)::numeric, 1) from abertos_min),
    'primeira_resposta_mediana', (select round((percentile_cont(0.5) within group (order by min_primeira_resposta))::numeric, 1)
                                  from abertos_min where min_primeira_resposta is not null),
    'atendimento_medio', (select round(avg(min_atendimento)::numeric, 1) from fechados),
    'atendimento_mediana', (select round((percentile_cont(0.5) within group (order by min_atendimento))::numeric, 1) from fechados),
    'na_fila_agora', (select count(*) from fila),
    'maior_espera_fila_min', (select round((extract(epoch from (now() - min(aberto_em))) / 60.0)::numeric, 0) from fila)
  ),
  'por_dia', (select v from por_dia),
  'por_departamento', coalesce((
    select jsonb_agg(to_jsonb(l) - 'tipo' order by l.abertos desc, l.nome)
    from linhas l where l.tipo = 'departamento'), '[]'::jsonb),
  'por_atendente', coalesce((
    select jsonb_agg(to_jsonb(l) - 'tipo' order by l.abertos desc, l.nome)
    from linhas l where l.tipo = 'atendente'), '[]'::jsonb)
);
$$;

revoke all on function public.atendimento_estatisticas(date, date, uuid, uuid) from public, anon;
grant execute on function public.atendimento_estatisticas(date, date, uuid, uuid) to authenticated;
