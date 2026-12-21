-- Fase DQ: Alvará de Funcionamento (pedido de 21/12/2026, briefing em docs/alvara-funcionamento.md).
--
-- Mesmo chassi da Vigilância (legalizacao_ciclos, tipo ALVARA, mesmos
-- passos), com duas diferenças:
--   - o alvará pode ser indeterminado (Rio): a obrigação do ano nasce EM_DIA
--     quando o cliente já tem alvará válido — aparece na lista, fora da fila;
--   - alteração contratual concluída com endereço, atividade ou denominação
--     reabre a obrigação (mesmo em município indeterminado).
-- Entram todos os clientes ativos, PJ e PF (autônomo também tem alvará).

alter table public.legalizacao_ciclos drop constraint if exists legalizacao_ciclos_tipo_check;
alter table public.legalizacao_ciclos
  add constraint legalizacao_ciclos_tipo_check check (tipo in ('CONSELHO', 'VIGILANCIA', 'ALVARA'));

alter table public.legalizacao_ciclos drop constraint if exists legalizacao_ciclos_passo_check;
alter table public.legalizacao_ciclos
  add constraint legalizacao_ciclos_passo_check check (passo in (
    'ANALISE', 'REDUCAO', 'BOLETO', 'ENVIO', 'PAGAMENTO', 'CERTIFICADO',   -- Conselho
    'DOCUMENTOS', 'TAXA', 'PROTOCOLO', 'EXIGENCIA', 'LICENCA',             -- Vigilância e Alvará
    'EM_DIA',                                                              -- Alvará: já tem alvará válido
    'CONCLUIDO', 'DISPENSADO'));

alter table public.legalizacao_ciclos drop constraint if exists legalizacao_ciclos_concluido_tem_documento;
alter table public.legalizacao_ciclos
  add constraint legalizacao_ciclos_concluido_tem_documento check (
    passo <> 'CONCLUIDO'
    or (tipo = 'CONSELHO' and certificado_blob_pathname is not null)
    or (tipo in ('VIGILANCIA', 'ALVARA') and licenca_blob_pathname is not null)
  );

alter table public.legalizacao_ciclos
  add column if not exists motivo_abertura text
    check (motivo_abertura is null or motivo_abertura in ('RENOVACAO', 'SEM_ALVARA', 'ALTERACAO', 'ANALISE', 'EM_DIA')),
  add column if not exists alteracao_processo_id uuid references public.legalizacao_processos(id) on delete set null;

comment on column public.legalizacao_ciclos.motivo_abertura is 'Alvará: por que a obrigação do ano tem trabalho (renovação, sem alvará, alteração contratual…).';
comment on column public.legalizacao_ciclos.alteracao_processo_id is 'Alvará: processo de alteração contratual que reabriu a obrigação.';

-- Regra do município: "validade própria" (cada alvará vence na data escrita nele).
alter table public.legalizacao_regras_vencimento drop constraint if exists legalizacao_regras_vencimento_modo_check;
alter table public.legalizacao_regras_vencimento
  add constraint legalizacao_regras_vencimento_modo_check
  check (modo in ('DATA_FIXA', 'MESES_APOS_EMISSAO', 'INDETERMINADO', 'VALIDADE_PROPRIA'));

alter table public.legalizacao_regras_vencimento drop constraint if exists legalizacao_regras_vencimento_campos;
alter table public.legalizacao_regras_vencimento
  add constraint legalizacao_regras_vencimento_campos check (
    (modo = 'DATA_FIXA' and dia is not null and mes is not null and meses is null)
    or (modo = 'MESES_APOS_EMISSAO' and meses is not null and dia is null and mes is null)
    or (modo in ('INDETERMINADO', 'VALIDADE_PROPRIA') and dia is null and mes is null and meses is null)
  );
