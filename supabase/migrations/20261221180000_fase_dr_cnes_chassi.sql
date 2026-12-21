-- Fase DR: CNES no chassi das abas (pedido de 21/12/2026, briefing em docs/cnes-v2.md).
--
-- Uma obrigação por cliente no ano (PJ e PF) que GIRA: Em dia → (30 dias
-- antes de vencer) Dados do cliente → Atualização enviada → Aguardando
-- DataSUS → Em dia de novo quando a consulta diária mostrar a atualização.
-- Reaproveita os passos da Vigilância: DOCUMENTOS = dados do cliente,
-- PROTOCOLO = atualização enviada, LICENCA = aguardando DataSUS.

alter table public.legalizacao_ciclos drop constraint if exists legalizacao_ciclos_tipo_check;
alter table public.legalizacao_ciclos
  add constraint legalizacao_ciclos_tipo_check check (tipo in ('CONSELHO', 'VIGILANCIA', 'ALVARA', 'CNES'));

alter table public.legalizacao_ciclos
  -- Última atualização no DataSUS quando a renovação começou: a renovação
  -- está feita quando o DataSUS mostrar uma data maior que esta.
  add column if not exists cnes_base date,
  -- Quem faz a atualização no CNES: a própria SOMA ou uma empresa parceira.
  add column if not exists cnes_executor text check (cnes_executor is null or cnes_executor in ('SOMA', 'PARCEIRO')),
  add column if not exists cnes_parceiro text;

comment on column public.legalizacao_ciclos.cnes_base is 'CNES: data da última atualização no DataSUS quando a renovação começou.';
comment on column public.legalizacao_ciclos.cnes_executor is 'CNES: quem atualiza — SOMA ou PARCEIRO (empresa que só faz CNES).';
