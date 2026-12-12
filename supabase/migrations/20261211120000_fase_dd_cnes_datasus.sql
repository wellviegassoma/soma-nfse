-- Fase DD: CNES automático pelo DataSUS (pedido de 11/12/2026).
--
-- A equipe entrava em cnes.datasus.gov.br empresa por empresa para ver se o
-- CNES estava em dia. O site busca os dados num serviço público em JSON
-- (sem login nem captcha): /services/estabelecimentos?cnpj=… (ou ?cpf=…)
-- e /services/estabelecimentos/{ibge6+cnes}. A rotina diária consulta a
-- carteira e grava aqui.
--
-- Vencimento (decisão do Wellington, 11/12/2026): data da última
-- atualização do cadastro no CNES + 6 meses. Fica como regra padrão do tipo
-- CNES em legalizacao_regras_vencimento (MESES_APOS_EMISSAO = 6), então dá
-- para mudar na tela de regras sem deploy; a rotina grava a última
-- atualização em data_emissao e calcula o vencimento pela regra.

-- 1) Resultado da última consulta, uma linha por empresa ----------------------
create table if not exists public.cnes_consultas (
  company_id uuid primary key references public.companies(id) on delete cascade,
  verificado_em timestamptz not null default now(),
  ok boolean not null,                 -- false = DataSUS falhou; os dados abaixo são da última consulta boa
  erro text,
  encontrado boolean,                  -- null enquanto nunca houve consulta boa
  buscado_por text check (buscado_por in ('CNPJ', 'CPF')),
  -- [{ cnes, id, nome, municipio, uf, ultima_atualizacao, desativado, motivo_desativacao,
  --    alvara_numero, alvara_emissao, tipo_unidade }]
  estabelecimentos jsonb not null default '[]'::jsonb,
  data_carga_datasus date              -- "dtCarga": quando o DataSUS atualizou a base
);

comment on table public.cnes_consultas is
  'Última consulta do CNES da empresa no DataSUS (rotina /api/cron/cnes). A licença CNES em legalizacao_documentos é derivada daqui.';

alter table public.cnes_consultas enable row level security;

drop policy if exists cnes_consultas_all on public.cnes_consultas;
create policy cnes_consultas_all on public.cnes_consultas
  for all using ((select public.is_soma_staff()) or (select public.is_legalizacao_analista()))
  with check ((select public.is_soma_staff()) or (select public.is_legalizacao_analista()));

-- 2) Licença sem arquivo -------------------------------------------------------
-- A licença CNES gerada pela rotina não tem PDF (a fonte é a ficha no
-- DataSUS). Arquivo continua obrigatório no formulário de upload.
alter table public.legalizacao_documentos
  alter column blob_url drop not null,
  alter column blob_pathname drop not null,
  alter column nome_arquivo drop not null,
  add column if not exists origem text not null default 'MANUAL' check (origem in ('MANUAL', 'DATASUS'));

comment on column public.legalizacao_documentos.origem is
  'MANUAL = cadastrada pela equipe; DATASUS = preenchida pela rotina do CNES (sem arquivo).';

-- 3) Regra padrão do CNES: 6 meses após a última atualização -------------------
insert into public.legalizacao_regras_vencimento
  (tipo_id, municipality_ibge_code, modo, meses, antecedencia_dias, observacao)
select t.id, null, 'MESES_APOS_EMISSAO', 6, 30,
       'CNES: a "emissão" é a data da última atualização do cadastro no DataSUS.'
from public.legalizacao_tipos_documento t
where t.nome = 'CNES'
on conflict do nothing;
