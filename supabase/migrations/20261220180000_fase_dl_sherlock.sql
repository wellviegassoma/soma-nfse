-- Fase DL: Sherlock — revisão de todas as notas (20/12/2026, docs/sherlock.md).
--
-- Duas etapas:
--  1. LER (lib/agentes/sherlock.ts, de hora em hora): para cada nota nova de
--     notas_distribuidas, extrai do XML o que as colunas não têm (ambiente,
--     opção pelo Simples do prestador, município de incidência, retenções pela
--     regra da Central Reinf, grupo IBS/CBS) e, nas de saída, pergunta à IA se
--     a descrição combina com o código de serviço. Grava em sherlock_notas.
--  2. JULGAR (função sherlock_julgar, no banco): aplica as regras S1–S11
--     (saída) e E1–E4 (entrada) sobre a janela e devolve os achados já
--     agrupados — nada de puxar milhares de notas pela API.

-- 1) Fatos de cada nota ----------------------------------------------------------
create table if not exists public.sherlock_notas (
  nota_id uuid primary key references public.notas_distribuidas(id) on delete cascade,
  company_id uuid not null references public.companies(id) on delete cascade,
  tp_amb smallint,                 -- 1 produção, 2 homologação
  op_simp_nac smallint,            -- do prestador: 1 não optante, 2 MEI, 3 ME/EPP
  c_loc_incid text,                -- IBGE do município de incidência do ISS
  tem_ibscbs boolean,
  ret_irrf numeric(14, 2) not null default 0,
  ret_pis numeric(14, 2) not null default 0,
  ret_cofins numeric(14, 2) not null default 0,
  ret_csll numeric(14, 2) not null default 0,
  ret_cp numeric(14, 2) not null default 0,
  ret_iss numeric(14, 2) not null default 0,
  alertas_retencao text[] not null default '{}',
  precisa_ia boolean not null default false,  -- saída com código: entra na fila da IA
  ia_veredito text check (ia_veredito in ('COMBINA', 'NAO_COMBINA', 'DUVIDA')),
  ia_motivo text,
  ia_modelo text,
  lido_em timestamptz not null default now(),
  ia_em timestamptz
);

create index if not exists sherlock_notas_company_idx on public.sherlock_notas (company_id);
create index if not exists sherlock_notas_ia_fila_idx on public.sherlock_notas (lido_em) where precisa_ia and ia_veredito is null;

comment on table public.sherlock_notas is
  'O que o Sherlock leu de cada nota (XML + IA). Base das regras de sherlock_julgar. docs/sherlock.md.';

alter table public.sherlock_notas enable row level security;
drop policy if exists sherlock_notas_super on public.sherlock_notas;
create policy sherlock_notas_super on public.sherlock_notas
  for all using ((select public.is_super_admin())) with check ((select public.is_super_admin()));

-- Leitura incremental: notas novas por created_at.
create index if not exists notas_distribuidas_created_idx on public.notas_distribuidas (created_at);

-- 2) Itens da LC 116 em que o ISS é devido FORA do estabelecimento (art. 3º) --------
create or replace function public.sherlock_item_excecao_local(p_cod text)
returns boolean
language sql
immutable
set search_path = public, pg_catalog
as $$
  select left(coalesce(p_cod, ''), 4) = any (array[
      '0109','0304','0305','0422','0423','0509',
      '0702','0704','0705','0709','0710','0711','0712','0716','0717','0718','0719',
      '1004','1101','1102','1104','1501','1509','1601','1602','1705','1709','1710','2201'])
    or (left(coalesce(p_cod, ''), 2) = '12' and left(p_cod, 4) <> '1213')
    or left(coalesce(p_cod, ''), 2) = '20';
$$;

-- Serviços sujeitos a retenção de IRRF/CSRF quando o tomador é PJ (lista
-- simplificada: profissionais liberais, informática, saúde, engenharia,
-- limpeza/vigilância/manutenção, consultoria). Estágio calibra.
create or replace function public.sherlock_item_retencao_federal(p_cod text)
returns boolean
language sql
immutable
set search_path = public, pg_catalog
as $$
  select left(coalesce(p_cod, ''), 2) in ('01', '04', '05', '17')
    or left(coalesce(p_cod, ''), 4) in ('0701', '0702', '0703', '0710', '0711', '1102', '1401');
$$;

-- 3) Julgamento -------------------------------------------------------------------
-- Devolve uma linha por achado (já agrupado). nota_id só nas regras por nota.
create or replace function public.sherlock_julgar(p_desde date)
returns table (
  regra text,
  chave text,
  company_id uuid,
  nota_id uuid,
  competencia text,
  qtd integer,
  valor numeric,
  exemplos jsonb,
  extra jsonb
)
language sql
security definer
set search_path = public, pg_catalog
stable
as $$
with base as (
  select n.id, n.company_id, n.direcao, n.numero, n.competencia as comp, n.data_emissao,
         to_char(n.competencia, 'YYYY-MM') as mes,
         regexp_replace(coalesce(n.prestador_cnpj, ''), '\D', '', 'g') as prest,
         regexp_replace(coalesce(n.tomador_cnpj, ''), '\D', '', 'g') as toma,
         coalesce(n.descricao_servico, '') as descr,
         regexp_replace(coalesce(n.codigo_trib_nacional, ''), '\D', '', 'g') as cod,
         n.aliquota_issqn as aliq, coalesce(n.valor_servico, 0) as valor, n.tipo_retencao_issqn as tp_ret,
         coalesce(n.exportacao, false) as exportacao,
         c.cnae, c.tax_regime, c.municipality_ibge_code::text as ibge, c.iss_tipo, c.iss_aliquota_padrao,
         s.nota_id is not null as lida, s.tp_amb, s.op_simp_nac, s.c_loc_incid, s.tem_ibscbs,
         coalesce(s.ret_irrf, 0) as r_irrf,
         coalesce(s.ret_pis, 0) + coalesce(s.ret_cofins, 0) + coalesce(s.ret_csll, 0) as r_csrf,
         coalesce(s.ret_cp, 0) as r_cp, coalesce(s.ret_iss, 0) as r_iss,
         coalesce(s.alertas_retencao, '{}') as alertas_ret,
         s.ia_veredito, s.ia_motivo
  from public.notas_distribuidas n
  join public.companies c on c.id = n.company_id and c.ativa
  left join public.sherlock_notas s on s.nota_id = n.id
  where not n.cancelada
    and n.direcao in ('saida', 'entrada')
    and n.competencia >= p_desde
),
ex as (  -- exemplo resumido de uma nota para a evidência
  select b.*, jsonb_build_object('id', b.id, 'numero', b.numero, 'valor', b.valor, 'data', b.data_emissao::date,
           'competencia', b.mes, 'prestador', b.prest, 'tomador', b.toma, 'codigo', b.cod,
           'descricao', left(b.descr, 160)) as j
  from base b
),
servicos as (
  select sv.company_id, regexp_replace(coalesce(sv.national_tax_code, ''), '\D', '', 'g') as cod,
         max(sv.iss_rate) as iss_rate, bool_or(sv.ibscbs_cclasstrib is not null) as tem_cclass
  from public.services sv
  where coalesce(sv.active, true) and coalesce(sv.national_tax_code, '') <> ''
  group by 1, 2
),
pares as (  -- classe do CNAE (5 dígitos) × item da LC 116 (4 dígitos) na carteira (12 meses, saída)
  select left(c.cnae, 5) as classe, left(regexp_replace(coalesce(n.codigo_trib_nacional, ''), '\D', '', 'g'), 4) as item,
         count(distinct n.company_id) as empresas
  from public.notas_distribuidas n
  join public.companies c on c.id = n.company_id
  where n.direcao = 'saida' and not n.cancelada and n.competencia >= (current_date - interval '12 months')
  group by 1, 2
),
padrao as (  -- média de valor por empresa (saída, 12 meses antes da janela)
  select n.company_id, avg(n.valor_servico) as media, count(*) as qtd
  from public.notas_distribuidas n
  where n.direcao = 'saida' and not n.cancelada
    and n.competencia >= (p_desde - interval '12 months') and n.competencia < p_desde
  group by 1
  having count(*) >= 5
),
iguais as (  -- quantas notas idênticas (parte, valor, descrição) cada grupo tem na janela
  select e.company_id, e.direcao, case when e.direcao = 'saida' then e.toma else e.prest end as parte,
         e.valor, e.descr, count(*) as n
  from ex e group by 1, 2, 3, 4, 5
),
dup as (  -- exatamente 2 notas iguais, com até 30 min entre elas (lote/rotina de várias iguais não conta)
  select a.company_id, a.direcao, a.id as a_id, b.id as b_id, a.j as a_j, b.j as b_j, a.valor, a.mes
  from ex a join ex b
    on b.company_id = a.company_id and b.direcao = a.direcao and b.id > a.id
   and b.valor = a.valor and a.valor > 0
   and ((a.direcao = 'saida' and b.toma = a.toma) or (a.direcao = 'entrada' and b.prest = a.prest))
   and b.descr = a.descr
   and abs(extract(epoch from (b.data_emissao - a.data_emissao))) <= 1800
  join iguais g on g.company_id = a.company_id and g.direcao = a.direcao and g.valor = a.valor and g.descr = a.descr
   and g.parte = case when a.direcao = 'saida' then a.toma else a.prest end and g.n = 2
)
-- S1 nota de teste (por nota)
select 'S1', 'S1:' || e.id, e.company_id, e.id, e.mes, 1, e.valor, jsonb_build_array(e.j),
       jsonb_build_object('motivo', case when e.tp_amb = 2 then 'emitida em homologação'
                                         when e.prest <> '' and e.prest = e.toma then 'tomador igual ao prestador'
                                         when e.valor <= 1 then 'valor de até R$ 1'
                                         else 'descrição fala em teste' end)
from ex e
where e.direcao = 'saida'
  and (e.tp_amb = 2 or e.valor <= 1 or (e.prest <> '' and e.prest = e.toma)
       or e.descr ~* '\m(teste|testando|homologa\w*)\M')

union all  -- S2 / E3 duplicidade (pares agrupados por empresa × mês)
select case when d.direcao = 'saida' then 'S2' else 'E3' end,
       (case when d.direcao = 'saida' then 'S2:' else 'E3:' end) || d.company_id || ':' || d.mes,
       d.company_id, null, d.mes, count(*)::int, sum(d.valor),
       to_jsonb((array_agg(jsonb_build_array(d.a_j, d.b_j) order by d.valor desc))[1:10]), '{}'::jsonb
from dup d
group by d.company_id, d.direcao, d.mes

union all  -- S3 código fora do cadastro (empresa × código)
select 'S3', 'S3:' || e.company_id || ':' || e.cod, e.company_id, null, max(e.mes), count(*)::int, sum(e.valor),
       to_jsonb((array_agg(e.j order by e.valor desc))[1:10]), jsonb_build_object('codigo', e.cod)
from ex e
where e.direcao = 'saida' and e.cod <> ''
  and exists (select 1 from servicos sv where sv.company_id = e.company_id)
  and not exists (select 1 from servicos sv where sv.company_id = e.company_id and sv.cod = e.cod)
group by e.company_id, e.cod

union all  -- S4 código raro para a atividade (empresa × código)
select 'S4', 'S4:' || e.company_id || ':' || e.cod, e.company_id, null, max(e.mes), count(*)::int, sum(e.valor),
       to_jsonb((array_agg(e.j order by e.valor desc))[1:10]),
       jsonb_build_object('cnae', e.cnae, 'codigo', e.cod, 'empresas_com_o_par', max(p.empresas))
from ex e join pares p on p.classe = left(e.cnae, 5) and p.item = left(e.cod, 4)
where e.direcao = 'saida' and e.cod <> '' and e.cnae is not null and p.empresas < 3
group by e.company_id, e.cod, e.cnae

union all  -- S5 alíquota de ISS (empresa × código × alíquota)
select 'S5', 'S5:' || e.company_id || ':' || e.cod || ':' || e.aliq, e.company_id, null, max(e.mes), count(*)::int, sum(e.valor),
       to_jsonb((array_agg(e.j order by e.valor desc))[1:10]),
       jsonb_build_object('codigo', e.cod, 'aliquota_nota', e.aliq,
                          'esperada', max(coalesce(sv.iss_rate, e.iss_aliquota_padrao * 100)),
                          'iss_fixo', bool_or(e.iss_tipo = 'FIXO'))
from ex e
left join servicos sv on sv.company_id = e.company_id and sv.cod = e.cod
where e.direcao = 'saida' and e.aliq is not null and e.tax_regime <> 'SIMPLES_NACIONAL'
  and (e.iss_tipo = 'FIXO'
       or abs(e.aliq - coalesce(sv.iss_rate, e.iss_aliquota_padrao * 100)) > 0.01)
group by e.company_id, e.cod, e.aliq

union all  -- S6 município do ISS fora do estabelecimento (empresa × município)
select 'S6', 'S6:' || e.company_id || ':' || e.c_loc_incid, e.company_id, null, max(e.mes), count(*)::int, sum(e.valor),
       to_jsonb((array_agg(e.j order by e.valor desc))[1:10]),
       jsonb_build_object('municipio_incidencia', e.c_loc_incid, 'municipio_empresa', max(e.ibge))
from ex e
where e.direcao = 'saida' and not e.exportacao and e.c_loc_incid is not null and e.ibge is not null
  and e.c_loc_incid <> e.ibge and not public.sherlock_item_excecao_local(e.cod)
group by e.company_id, e.c_loc_incid

union all  -- S7a Simples com retenção federal na saída (empresa × mês)
select 'S7a', 'S7a:' || e.company_id || ':' || e.mes, e.company_id, null, e.mes, count(*)::int, sum(e.valor),
       to_jsonb((array_agg(e.j order by e.valor desc))[1:10]), '{}'::jsonb
from ex e
where e.direcao = 'saida' and e.tax_regime = 'SIMPLES_NACIONAL' and (e.r_irrf + e.r_csrf) > 0
group by e.company_id, e.mes

union all  -- S7b ISS retido com tomador pessoa física (por nota)
select 'S7b', 'S7b:' || e.id, e.company_id, e.id, e.mes, 1, e.valor, jsonb_build_array(e.j), '{}'::jsonb
from ex e
where e.direcao = 'saida' and e.tp_ret = 2 and length(e.toma) = 11

union all  -- S7c IRRF/CSRF fora das alíquotas de 1%/1,5% e 4,65% (empresa × mês)
select 'S7c', 'S7c:' || e.company_id || ':' || e.mes, e.company_id, null, e.mes, count(*)::int, sum(e.valor),
       to_jsonb((array_agg(e.j || jsonb_build_object('irrf', e.r_irrf, 'csrf', e.r_csrf) order by e.valor desc))[1:10]), '{}'::jsonb
from ex e
where e.direcao = 'saida' and e.valor > 0
  and ((e.r_irrf > 0 and abs(e.r_irrf - 0.015 * e.valor) > 0.05 and abs(e.r_irrf - 0.01 * e.valor) > 0.05)
    or (e.r_csrf > 0 and abs(e.r_csrf - 0.0465 * e.valor) > 0.05 and abs(e.r_csrf - 0.0365 * e.valor) > 0.05
        and abs(e.r_csrf - 0.01 * e.valor) > 0.05))
group by e.company_id, e.mes

union all  -- S7d total retido da nota não bate (regra da Central Reinf) (empresa × mês)
select 'S7d', 'S7d:' || e.company_id || ':' || e.mes, e.company_id, null, e.mes, count(*)::int, sum(e.valor),
       to_jsonb((array_agg(e.j || jsonb_build_object('alertas', e.alertas_ret) order by e.valor desc))[1:10]), '{}'::jsonb
from ex e
where e.direcao = 'saida' and exists (select 1 from unnest(e.alertas_ret) a where a like 'Total retido%')
group by e.company_id, e.mes

union all  -- S8 serviço com cClassTrib cadastrado e nota sem grupo IBS/CBS (empresa × código)
select 'S8', 'S8:' || e.company_id || ':' || e.cod, e.company_id, null, max(e.mes), count(*)::int, sum(e.valor),
       to_jsonb((array_agg(e.j order by e.valor desc))[1:10]), jsonb_build_object('codigo', e.cod)
from ex e join servicos sv on sv.company_id = e.company_id and sv.cod = e.cod and sv.tem_cclass
where e.direcao = 'saida' and e.tem_ibscbs = false
group by e.company_id, e.cod

union all  -- S9 valor fora do padrão da empresa (empresa × mês)
select 'S9', 'S9:' || e.company_id || ':' || e.mes, e.company_id, null, e.mes, count(*)::int, sum(e.valor),
       to_jsonb((array_agg(e.j order by e.valor desc))[1:10]),
       jsonb_build_object('media_12m', round(max(pd.media), 2), 'notas_12m', max(pd.qtd))
from ex e join padrao pd on pd.company_id = e.company_id
where e.direcao = 'saida' and e.valor > 10 * pd.media and e.valor >= 5000
group by e.company_id, e.mes

union all  -- S10 competência longe da emissão (empresa × mês)
select 'S10', 'S10:' || e.company_id || ':' || e.mes, e.company_id, null, e.mes, count(*)::int, sum(e.valor),
       to_jsonb((array_agg(e.j order by e.valor desc))[1:10]), '{}'::jsonb
from ex e
where e.direcao = 'saida' and e.data_emissao is not null
  and abs(e.data_emissao::date - e.comp) > 45
group by e.company_id, e.mes

union all  -- S11 IA: descrição não combina com o código (empresa × código)
select 'S11', 'S11:' || e.company_id || ':' || e.cod, e.company_id, null, max(e.mes), count(*)::int, sum(e.valor),
       to_jsonb((array_agg(e.j || jsonb_build_object('motivo_ia', e.ia_motivo) order by e.valor desc))[1:10]),
       jsonb_build_object('codigo', e.cod)
from ex e
where e.direcao = 'saida' and e.ia_veredito = 'NAO_COMBINA'
group by e.company_id, e.cod

union all  -- E1 retenção que o cliente devia ter feito (empresa × mês)
select 'E1', 'E1:' || e.company_id || ':' || e.mes, e.company_id, null, e.mes, count(*)::int, sum(e.valor),
       to_jsonb((array_agg(e.j order by e.valor desc))[1:10]), '{}'::jsonb
from ex e
where e.direcao = 'entrada' and e.tax_regime in ('LUCRO_PRESUMIDO', 'LUCRO_REAL')
  and e.op_simp_nac = 1 and length(e.prest) = 14 and e.valor > 215.05
  and public.sherlock_item_retencao_federal(e.cod)
  and e.r_irrf = 0 and e.r_csrf = 0
group by e.company_id, e.mes

union all  -- E2 prestador do Simples com retenção federal (empresa × mês)
select 'E2', 'E2:' || e.company_id || ':' || e.mes, e.company_id, null, e.mes, count(*)::int, sum(e.valor),
       to_jsonb((array_agg(e.j order by e.valor desc))[1:10]), '{}'::jsonb
from ex e
where e.direcao = 'entrada' and e.op_simp_nac in (2, 3) and (e.r_irrf + e.r_csrf) > 0
group by e.company_id, e.mes

union all  -- E4 ISS retido em município diferente do tomador (empresa × município)
select 'E4', 'E4:' || e.company_id || ':' || e.c_loc_incid, e.company_id, null, max(e.mes), count(*)::int, sum(e.valor),
       to_jsonb((array_agg(e.j order by e.valor desc))[1:10]),
       jsonb_build_object('municipio_incidencia', e.c_loc_incid, 'municipio_empresa', max(e.ibge))
from ex e
where e.direcao = 'entrada' and e.tp_ret = 2 and e.c_loc_incid is not null and e.ibge is not null
  and e.c_loc_incid <> e.ibge and not public.sherlock_item_excecao_local(e.cod)
group by e.company_id, e.c_loc_incid;
$$;

revoke all on function public.sherlock_julgar(date) from public, anon, authenticated;
grant execute on function public.sherlock_julgar(date) to service_role;

-- Cobertura: notas da janela × notas já lidas.
create or replace function public.sherlock_cobertura(p_desde date)
returns table (universo bigint, lidas bigint)
language sql
security definer
set search_path = public, pg_catalog
stable
as $$
  select count(*), count(s.nota_id)
  from public.notas_distribuidas n
  join public.companies c on c.id = n.company_id and c.ativa
  left join public.sherlock_notas s on s.nota_id = n.id
  where not n.cancelada and n.direcao in ('saida', 'entrada') and n.competencia >= p_desde;
$$;

revoke all on function public.sherlock_cobertura(date) from public, anon, authenticated;
grant execute on function public.sherlock_cobertura(date) to service_role;

-- 4) Sherlock entra em estágio -------------------------------------------------------
update public.agentes
   set status_carreira = 'ESTAGIO',
       intervalo_esperado_min = 60,
       crons = '{/api/cron/sherlock}',
       orcamento_mensal_usd = 5,
       missao = 'Revisão de todas as notas (saída e entrada): teste, duplicidade, código × atividade, alíquota, município do ISS, retenções, CBS/IBS, fora do padrão, descrição × código (IA).',
       atualizado_em = now()
 where chave = 'sherlock';
