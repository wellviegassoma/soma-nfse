-- Fase DT: Norma — revisão cadastral (21/12/2026, docs/norma.md).
--
-- 1. empresa_receita_cnpj passa a guardar também o que a BrasilAPI já devolve
--    e era descartado: opção pelo Simples/MEI, endereço com IBGE e data de
--    abertura (lib/agentes/norma.ts renova o que tiver mais de 30 dias).
-- 2. norma_julgar() aplica as regras N1–N12 e P1 no banco e devolve os
--    achados: por empresa (poucos e graves) ou consolidados por regra.

alter table public.empresa_receita_cnpj
  add column if not exists opcao_simples boolean,
  add column if not exists opcao_mei boolean,
  add column if not exists data_opcao_simples date,
  add column if not exists data_exclusao_simples date,
  add column if not exists data_abertura date,
  add column if not exists municipio_ibge text,
  add column if not exists municipio_nome text,
  add column if not exists uf text,
  add column if not exists cep text,
  add column if not exists logradouro text,
  add column if not exists numero text,
  add column if not exists complemento text,
  add column if not exists bairro text,
  add column if not exists dados_cadastrais_em timestamptz;

comment on column public.empresa_receita_cnpj.dados_cadastrais_em is
  'Quando a Norma gravou opção Simples/MEI, endereço e abertura (BrasilAPI).';

create or replace function public.norma_julgar()
returns table (
  regra text,
  chave text,
  company_id uuid,
  qtd integer,
  empresas jsonb,
  extra jsonb
)
language sql
security definer
set search_path = public, pg_catalog
stable
as $$
with emp as (
  select c.*, regexp_replace(coalesce(c.cnae, ''), '\D', '', 'g') as cnae_d,
         jsonb_build_object('id', c.id, 'codigo', c.codigo_cliente,
                            'nome', coalesce(nullif(c.trade_name, ''), c.legal_name)) as j
  from public.companies c
  where c.ativa
),
pj as (select * from emp where coalesce(person_type, 'PJ') <> 'PF'),
pf as (select * from emp where person_type = 'PF'),
rec as (
  select r.*, regexp_replace(coalesce(r.cnae_principal, ''), '\D', '', 'g') as cnae_r
  from public.empresa_receita_cnpj r
  where r.erro is null
)
-- N1 PJ sem regime (por empresa)
select 'N1', 'N1:' || p.id, p.id, 1, jsonb_build_array(p.j), '{}'::jsonb
from pj p where p.tax_regime is null

union all  -- N2 regime × Receita (por empresa; nunca corrigido por botão)
select 'N2', 'N2:' || p.id || ':' || p.tax_regime, p.id, 1, jsonb_build_array(p.j),
       jsonb_build_object('cadastro', p.tax_regime, 'opcao_simples', r.opcao_simples, 'opcao_mei', r.opcao_mei,
                          'data_opcao_simples', r.data_opcao_simples, 'data_exclusao_simples', r.data_exclusao_simples)
from pj p join rec r on r.company_id = p.id
where (p.tax_regime = 'SIMPLES_NACIONAL' and r.opcao_simples = false and coalesce(r.opcao_mei, false) = false)
   or (p.tax_regime in ('LUCRO_PRESUMIDO', 'LUCRO_REAL') and (r.opcao_simples = true or r.opcao_mei = true))

union all  -- N3 município × Receita (por empresa, com dado para aplicar)
select 'N3', 'N3:' || p.id || ':' || r.municipio_ibge, p.id, 1, jsonb_build_array(p.j),
       jsonb_build_object('cadastro', jsonb_build_object('ibge', p.municipality_ibge_code, 'municipio', p.municipality_name, 'uf', p.state),
                          'receita', jsonb_build_object('ibge', r.municipio_ibge, 'municipio', r.municipio_nome, 'uf', r.uf),
                          'aplicar', jsonb_build_object('tipo', 'ENDERECO', 'itens', jsonb_build_array(jsonb_build_object(
                             'company_id', p.id, 'valores', jsonb_build_object(
                               'municipality_ibge_code', r.municipio_ibge, 'municipality_name', r.municipio_nome, 'state', r.uf,
                               'address_zip', r.cep, 'address_street', r.logradouro, 'address_number', r.numero,
                               'address_complement', r.complemento, 'address_neighborhood', r.bairro)))))
from pj p join rec r on r.company_id = p.id
where r.municipio_ibge is not null and coalesce(p.municipality_ibge_code, '') <> r.municipio_ibge

union all  -- N4 CNAE vazio ou diferente do principal da Receita (por empresa, com dado para aplicar)
select 'N4', 'N4:' || p.id || ':' || r.cnae_r, p.id, 1, jsonb_build_array(p.j),
       jsonb_build_object('cadastro', p.cnae, 'receita', r.cnae_r, 'descricao_receita', r.cnae_principal_descricao,
                          'aplicar', jsonb_build_object('tipo', 'CNAE', 'itens', jsonb_build_array(jsonb_build_object(
                             'company_id', p.id, 'valores', jsonb_build_object('cnae', r.cnae_r)))))
from pj p join rec r on r.company_id = p.id
where r.cnae_r <> '' and p.cnae_d <> r.cnae_r

union all  -- N5 certificado vencido (por empresa)
select 'N5', 'N5:' || e.id || ':' || to_char(ct.expires_at, 'YYYY-MM-DD'), e.id, 1, jsonb_build_array(e.j),
       jsonb_build_object('venceu_em', ct.expires_at::date)
from emp e join public.certificates ct on ct.company_id = e.id
where ct.expires_at < now()

union all  -- N6 busca de notas sem procuração (E2245) (por empresa)
select 'N6', 'N6:' || p.id, p.id, 1, jsonb_build_array(p.j),
       jsonb_build_object('erro', left(p.ultima_sincronizacao_erro, 300), 'em', p.ultima_sincronizacao_em)
from pj p where p.ultima_sincronizacao_erro ~ 'E2245'

union all  -- N7 Petrópolis sem CMC (consolidado)
select 'N7', 'N7', null, count(*)::int, jsonb_agg(p.j order by p.codigo_cliente), '{}'::jsonb
from pj p where p.municipality_ibge_code = '3303906' and coalesce(p.petropolis_cmc::text, '') = ''
having count(*) > 0

union all  -- N8 Presumido sem configuração de ISS (consolidado)
select 'N8', 'N8', null, count(*)::int, jsonb_agg(p.j order by p.codigo_cliente), '{}'::jsonb
from pj p
where p.tax_regime = 'LUCRO_PRESUMIDO'
  and ((coalesce(p.iss_tipo, 'PERCENTUAL') = 'PERCENTUAL' and p.iss_aliquota_padrao is null)
    or (p.iss_tipo = 'FIXO' and (p.iss_valor_fixo_profissional is null or p.iss_quantidade_profissionais is null)))
having count(*) > 0

union all  -- N9 Simples sem data de abertura (consolidado, aplica o que a Receita tiver)
select 'N9', 'N9', null, count(*)::int, jsonb_agg(p.j order by p.codigo_cliente),
       jsonb_build_object('aplicar', jsonb_build_object('tipo', 'DATA_ABERTURA', 'itens',
         coalesce(jsonb_agg(jsonb_build_object('company_id', p.id, 'valores', jsonb_build_object('data_abertura', r.data_abertura)))
                  filter (where r.data_abertura is not null), '[]'::jsonb)))
from pj p left join rec r on r.company_id = p.id
where p.tax_regime = 'SIMPLES_NACIONAL' and p.data_abertura is null
having count(*) > 0

union all  -- N11 sócio no QSA da Receita e cadastro de sócios vazio (consolidado)
select 'N11', 'N11', null, count(*)::int, jsonb_agg(p.j order by p.codigo_cliente), '{}'::jsonb
from pj p join rec r on r.company_id = p.id
where jsonb_array_length(coalesce(r.qsa, '[]'::jsonb)) > 0
  and not exists (select 1 from public.socios s where s.company_id = p.id)
having count(*) > 0

union all  -- N12 responsáveis vazios (um consolidado por responsável, PJ e PF)
select 'N12', 'N12:' || x.campo, null, count(*)::int, jsonb_agg(x.j order by x.codigo_cliente), jsonb_build_object('responsavel', x.campo)
from (
  select e.j, e.codigo_cliente, v.campo
  from emp e
  cross join lateral (values
    ('contabil', e.responsavel_contabil_id), ('fiscal', e.responsavel_fiscal_id),
    ('dp', e.responsavel_dp_id), ('legalizacao', e.responsavel_legalizacao_id)) as v(campo, valor)
  where v.valor is null
) x
group by x.campo

union all  -- P1 pessoa física sem endereço/município ou com CPF inválido (consolidado)
select 'P1', 'P1', null, count(*)::int, jsonb_agg(f.j order by f.codigo_cliente), '{}'::jsonb
from pf f
where coalesce(f.municipality_ibge_code, '') = '' or coalesce(f.address_zip, '') = ''
   or length(regexp_replace(coalesce(f.cpf, ''), '\D', '', 'g')) <> 11
   or regexp_replace(coalesce(f.cpf, ''), '\D', '', 'g') ~ '^(\d)\1{10}$'
having count(*) > 0;
$$;

revoke all on function public.norma_julgar() from public, anon, authenticated;
grant execute on function public.norma_julgar() to service_role;

update public.agentes
   set status_carreira = 'ESTAGIO',
       intervalo_esperado_min = 1440,
       crons = '{/api/cron/norma}',
       orcamento_mensal_usd = 0,
       missao = 'Revisão cadastral (PJ e PF): regime e município × Receita, CNAE, certificado, procuração, CMC, ISS, data de abertura, sócios, responsáveis. Corrige com o dado da Receita pelo botão.',
       atualizado_em = now()
 where chave = 'norma';
