-- Fase EG — Produtividade, fase 5: painel de gestão e oportunidades de automação
-- (docs/produtividade.md, seção 15).
--
-- 1. O agente 0.5.0 passa a contar QUANTAS teclas, cliques e cópias houve em
--    cada bloco (nunca o conteúdo). Nulo = bloco de agente antigo, sem medição.
-- 2. Funções de leitura para as telas Gestão e Automação. Todas security
--    invoker: quem não tem produtividade.ver não enxerga linha nenhuma (RLS).

alter table public.produtividade_blocos
  add column if not exists teclas integer check (teclas is null or teclas >= 0),
  add column if not exists cliques integer check (cliques is null or cliques >= 0),
  add column if not exists copias integer check (copias is null or copias >= 0);

alter table public.produtividade_resumo_diario
  add column if not exists teclas integer,
  add column if not exists cliques integer,
  add column if not exists copias integer;

-- ---------------------------------------------------------------- trechos
-- Um trecho = tempo ativo seguido no mesmo programa ou site (os blocos são
-- cortados a cada 5 min; aqui eles voltam a ser uma linha só). `troca` diz se o
-- trecho começou por uma troca de janela (e não pela volta de uma pausa).
create or replace function public.produtividade_trechos(p_inicio date, p_fim date)
returns table (
  user_id uuid,
  dia date,
  rotulo text,
  inicio timestamptz,
  fim timestamptz,
  seg integer,
  troca boolean,
  no_expediente boolean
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
      (bl.inicio at time zone 'America/Sao_Paulo')::date as dia,
      coalesce(nullif(bl.dominio, ''), bl.programa, '') as rotulo,
      bl.inicio,
      bl.fim,
      lag(bl.fim) over w as fim_ant,
      lag(coalesce(nullif(bl.dominio, ''), bl.programa, '')) over w as rotulo_ant
    from public.produtividade_blocos bl
    where bl.tipo = 'ativo'
      and bl.inicio >= (p_inicio::timestamp at time zone 'America/Sao_Paulo')
      and bl.inicio < ((p_fim + 1)::timestamp at time zone 'America/Sao_Paulo')
    window w as (partition by bl.user_id, (bl.inicio at time zone 'America/Sao_Paulo')::date order by bl.inicio)
  ),
  m as (
    select
      b.*,
      (b.fim_ant is null or b.inicio - b.fim_ant > interval '5 seconds') as pausa,
      (b.rotulo_ant is distinct from b.rotulo) as mudou
    from b
  ),
  n as (
    select
      m.*,
      sum(case when m.pausa or m.mudou then 1 else 0 end) over (partition by m.user_id, m.dia order by m.inicio) as grupo
    from m
  ),
  t as (
    select
      n.user_id,
      n.dia,
      min(n.rotulo) as rotulo,
      min(n.inicio) as inicio,
      max(n.fim) as fim,
      sum(extract(epoch from (n.fim - n.inicio)))::integer as seg,
      bool_or(n.mudou and not n.pausa) as troca
    from n
    group by n.user_id, n.dia, n.grupo
  )
  select
    t.user_id,
    t.dia,
    t.rotulo,
    t.inicio,
    t.fim,
    t.seg,
    t.troca,
    (
      extract(isodow from (t.inicio at time zone 'America/Sao_Paulo'))::smallint = any (cfg.expediente_dias)
      and (t.inicio at time zone 'America/Sao_Paulo')::time >= cfg.expediente_inicio
      and (t.inicio at time zone 'America/Sao_Paulo')::time < cfg.expediente_fim
    )
  from t cross join cfg;
$$;

-- ------------------------------------------------------------ gestão por dia
-- Complementa produtividade_resumo_dias: por pessoa e dia, trocas de janela e
-- concentração (trechos de 15 min ou mais) no expediente, a pausa do almoço
-- (maior intervalo sem uso ativo entre 11h e 15h, entre dois usos — mesma regra
-- de deduzirAlmoco em lib/produtividade.ts) e as contagens de entrada.
create or replace function public.produtividade_gestao_dias(p_inicio date, p_fim date)
returns table (
  user_id uuid,
  dia date,
  trocas integer,
  foco_s integer,
  almoco_min integer,
  usou_antes boolean,
  usou_durante boolean,
  usou_depois boolean,
  teclas bigint,
  cliques bigint,
  copias bigint,
  medido_s bigint
)
language sql
stable
security invoker
set search_path = public
as $$
  with a as (
    select
      bl.user_id,
      (bl.inicio at time zone 'America/Sao_Paulo')::date as dia,
      bl.inicio,
      bl.fim,
      bl.teclas,
      bl.cliques,
      bl.copias,
      lag(bl.fim) over (partition by bl.user_id, (bl.inicio at time zone 'America/Sao_Paulo')::date order by bl.inicio) as fim_ant
    from public.produtividade_blocos bl
    where bl.tipo = 'ativo'
      and bl.inicio >= (p_inicio::timestamp at time zone 'America/Sao_Paulo')
      and bl.inicio < ((p_fim + 1)::timestamp at time zone 'America/Sao_Paulo')
  ),
  j as (
    select
      a.*,
      ((a.dia::timestamp + interval '11 hours') at time zone 'America/Sao_Paulo') as jan_ini,
      ((a.dia::timestamp + interval '15 hours') at time zone 'America/Sao_Paulo') as jan_fim
    from a
  ),
  d as (
    select
      j.user_id,
      j.dia,
      floor(extract(epoch from max(least(j.inicio, j.jan_fim) - greatest(j.fim_ant, j.jan_ini))
        filter (where j.fim_ant is not null)) / 60)::integer as almoco_min,
      bool_or(j.inicio < j.jan_ini) as usou_antes,
      bool_or(j.fim > j.jan_ini and j.inicio < j.jan_fim) as usou_durante,
      bool_or(j.fim > j.jan_fim) as usou_depois,
      coalesce(sum(j.teclas), 0)::bigint as teclas,
      coalesce(sum(j.cliques), 0)::bigint as cliques,
      coalesce(sum(j.copias), 0)::bigint as copias,
      coalesce(sum(extract(epoch from (j.fim - j.inicio))) filter (where j.teclas is not null), 0)::bigint as medido_s
    from j
    group by j.user_id, j.dia
  ),
  t as (
    select
      tr.user_id,
      tr.dia,
      count(*) filter (where tr.troca and tr.no_expediente)::integer as trocas,
      coalesce(sum(tr.seg) filter (where tr.seg >= 900 and tr.no_expediente), 0)::integer as foco_s
    from public.produtividade_trechos(p_inicio, p_fim) tr
    group by tr.user_id, tr.dia
  )
  select
    d.user_id,
    d.dia,
    coalesce(t.trocas, 0),
    coalesce(t.foco_s, 0),
    greatest(coalesce(d.almoco_min, 0), 0),
    d.usou_antes,
    d.usou_durante,
    d.usou_depois,
    d.teclas,
    d.cliques,
    d.copias,
    d.medido_s
  from d
  left join t on t.user_id = d.user_id and t.dia = d.dia;
$$;

-- ---------------------------------------------------------------- atividades
-- Tempo ativo da equipe por programa/site, com a classe, quantas pessoas, em
-- quantos dias, quantas telas (títulos) diferentes e a intensidade de entrada.
-- É a base do ranking de automação.
create or replace function public.produtividade_atividades(p_inicio date, p_fim date)
returns table (
  programa text,
  dominio text,
  classe text,
  segundos bigint,
  pessoas bigint,
  dias_pessoa bigint,
  titulos bigint,
  teclas bigint,
  cliques bigint,
  copias bigint,
  medido_s bigint
)
language sql
stable
security invoker
set search_path = public
as $$
  with g as (
    select
      bl.user_id,
      case when coalesce(bl.dominio, '') <> '' then null else bl.programa end as programa,
      nullif(bl.dominio, '') as dominio,
      min(bl.programa) as programa_real,
      sum(extract(epoch from (bl.fim - bl.inicio)))::bigint as seg,
      count(distinct (bl.inicio at time zone 'America/Sao_Paulo')::date) as dias,
      count(distinct bl.titulo) as titulos,
      coalesce(sum(bl.teclas), 0)::bigint as teclas,
      coalesce(sum(bl.cliques), 0)::bigint as cliques,
      coalesce(sum(bl.copias), 0)::bigint as copias,
      coalesce(sum(extract(epoch from (bl.fim - bl.inicio))) filter (where bl.teclas is not null), 0)::bigint as medido_s
    from public.produtividade_blocos bl
    where bl.tipo = 'ativo'
      and bl.inicio >= (p_inicio::timestamp at time zone 'America/Sao_Paulo')
      and bl.inicio < ((p_fim + 1)::timestamp at time zone 'America/Sao_Paulo')
    group by 1, 2, 3
  ),
  c as (
    select g.*, public.produtividade_classificar(g.user_id, g.programa_real, g.dominio) as classe
    from g
  )
  select
    c.programa,
    c.dominio,
    c.classe,
    sum(c.seg)::bigint,
    count(distinct c.user_id),
    sum(c.dias)::bigint,
    sum(c.titulos)::bigint,
    sum(c.teclas)::bigint,
    sum(c.cliques)::bigint,
    sum(c.copias)::bigint,
    sum(c.medido_s)::bigint
  from c
  group by 1, 2, 3
  order by 4 desc
  limit 300;
$$;

-- -------------------------------------------------------------- alternâncias
-- "Vai e volta": a pessoa sai de A, passa por B e volta para A, sem pausa.
-- Muitas vezes por dia entre os mesmos dois programas costuma ser dado
-- levado à mão de um lugar para o outro.
create or replace function public.produtividade_alternancias(p_inicio date, p_fim date)
returns table (a text, b text, vezes bigint, pessoas bigint, dias_pessoa bigint, segundos bigint)
language sql
stable
security invoker
set search_path = public
as $$
  with t as (
    select
      tr.*,
      lag(tr.rotulo, 1) over w as r1,
      lag(tr.rotulo, 2) over w as r2,
      lag(tr.troca, 1) over w as troca1
    from public.produtividade_trechos(p_inicio, p_fim) tr
    window w as (partition by tr.user_id, tr.dia order by tr.inicio)
  )
  select
    least(t.rotulo, t.r1),
    greatest(t.rotulo, t.r1),
    count(*),
    count(distinct t.user_id),
    count(distinct (t.user_id, t.dia)),
    sum(t.seg)::bigint
  from t
  where t.troca and t.troca1 and t.r2 = t.rotulo
    and t.rotulo not in ('', '(privado)') and t.r1 not in ('', '(privado)')
  group by 1, 2
  having count(*) >= 3
  order by 3 desc
  limit 100;
$$;

revoke all on function public.produtividade_trechos(date, date) from public, anon;
revoke all on function public.produtividade_gestao_dias(date, date) from public, anon;
revoke all on function public.produtividade_atividades(date, date) from public, anon;
revoke all on function public.produtividade_alternancias(date, date) from public, anon;
grant execute on function public.produtividade_trechos(date, date) to authenticated;
grant execute on function public.produtividade_gestao_dias(date, date) to authenticated;
grant execute on function public.produtividade_atividades(date, date) to authenticated;
grant execute on function public.produtividade_alternancias(date, date) to authenticated;

-- ------------------------------------------------------------- arquivamento
-- Igual ao da fase ED, agora levando as contagens para o resumo diário.
create or replace function public.produtividade_arquivar(p_antes timestamptz)
returns bigint
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_apagados bigint;
begin
  insert into public.produtividade_resumo_diario (user_id, dia, no_expediente, tipo, programa, dominio, segundos, teclas, cliques, copias)
  select
    bl.user_id,
    (bl.inicio at time zone 'America/Sao_Paulo')::date,
    (
      extract(isodow from (bl.inicio at time zone 'America/Sao_Paulo'))::smallint = any (cfg.expediente_dias)
      and (bl.inicio at time zone 'America/Sao_Paulo')::time >= cfg.expediente_inicio
      and (bl.inicio at time zone 'America/Sao_Paulo')::time < cfg.expediente_fim
    ),
    bl.tipo,
    coalesce(bl.programa, ''),
    coalesce(bl.dominio, ''),
    sum(extract(epoch from (bl.fim - bl.inicio)))::integer,
    sum(bl.teclas)::integer,
    sum(bl.cliques)::integer,
    sum(bl.copias)::integer
  from public.produtividade_blocos bl
  cross join (select * from public.produtividade_configuracao limit 1) cfg
  where bl.inicio < p_antes
  group by 1, 2, 3, 4, 5, 6
  on conflict (user_id, dia, no_expediente, tipo, programa, dominio)
  do update set
    segundos = public.produtividade_resumo_diario.segundos + excluded.segundos,
    teclas = case when public.produtividade_resumo_diario.teclas is null and excluded.teclas is null then null
      else coalesce(public.produtividade_resumo_diario.teclas, 0) + coalesce(excluded.teclas, 0) end,
    cliques = case when public.produtividade_resumo_diario.cliques is null and excluded.cliques is null then null
      else coalesce(public.produtividade_resumo_diario.cliques, 0) + coalesce(excluded.cliques, 0) end,
    copias = case when public.produtividade_resumo_diario.copias is null and excluded.copias is null then null
      else coalesce(public.produtividade_resumo_diario.copias, 0) + coalesce(excluded.copias, 0) end;

  delete from public.produtividade_blocos where inicio < p_antes;
  get diagnostics v_apagados = row_count;
  return v_apagados;
end;
$$;
revoke all on function public.produtividade_arquivar(timestamptz) from public, anon, authenticated;
grant execute on function public.produtividade_arquivar(timestamptz) to service_role;
