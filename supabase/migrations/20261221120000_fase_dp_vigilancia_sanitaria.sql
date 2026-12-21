-- Fase DP: Vigilância Sanitária (pedido de 21/12/2026, briefing em docs/vigilancia-sanitaria.md).
--
-- Mesmo chassi do Conselho de Classe (legalizacao_ciclos, tipo VIGILANCIA):
-- campanha anual com TODOS os clientes ativos (PJ e PF), a equipe dispensa
-- quem não precisa. Passos:
--   Análise → Documentos → Taxa (só se o município tiver) → Protocolo →
--   Licença (aguardando o órgão; Exigência entra no meio se o órgão pedir)
-- Concluído só com a licença anexada.
--
-- O vencimento depende do município (legalizacao_regras_vencimento do tipo
-- "Vigilância Sanitária"): data fixa (Rio, 30/04) ou meses após a emissão
-- (Petrópolis, 12) — neste caso cada cliente tem o próprio vencimento, por
-- isso a obrigação guarda vence_em.

-- 1) Tipo e passos novos ----------------------------------------------------------
alter table public.legalizacao_ciclos drop constraint if exists legalizacao_ciclos_tipo_check;
alter table public.legalizacao_ciclos
  add constraint legalizacao_ciclos_tipo_check check (tipo in ('CONSELHO', 'VIGILANCIA'));

alter table public.legalizacao_ciclos drop constraint if exists legalizacao_ciclos_passo_check;
alter table public.legalizacao_ciclos
  add constraint legalizacao_ciclos_passo_check check (passo in (
    'ANALISE', 'REDUCAO', 'BOLETO', 'ENVIO', 'PAGAMENTO', 'CERTIFICADO',   -- Conselho
    'DOCUMENTOS', 'TAXA', 'PROTOCOLO', 'EXIGENCIA', 'LICENCA',             -- Vigilância
    'CONCLUIDO', 'DISPENSADO'));

-- 2) Campos da Vigilância -----------------------------------------------------------
alter table public.legalizacao_ciclos
  add column if not exists vence_em date,
  add column if not exists vencimento_origem text,          -- "regra do município", "licença anterior", "alvará do CNES"…
  add column if not exists municipio_ibge text,
  add column if not exists municipio_nome text,
  add column if not exists docs_pedidos_em date,
  add column if not exists docs_recebidos_em date,
  add column if not exists taxa_aplica boolean not null default false,
  add column if not exists processo_numero text,
  add column if not exists protocolado_em date,
  add column if not exists sei_processo_id uuid references public.sei_processos(id) on delete set null,
  add column if not exists exigencia_aplica boolean not null default false,
  add column if not exists exigencia_descricao text,
  add column if not exists exigencia_respondida_em date,
  add column if not exists licenca_numero text,
  add column if not exists licenca_emissao date,
  add column if not exists licenca_validade date,
  add column if not exists licenca_blob_url text,
  add column if not exists licenca_blob_pathname text,
  add column if not exists licenca_nome_arquivo text;

comment on column public.legalizacao_ciclos.vence_em is 'Vigilância: vencimento desta obrigação (data fixa do município ou licença anterior + meses).';
comment on column public.legalizacao_ciclos.sei_processo_id is 'Vigilância (Petrópolis): processo do SEI que move o passo sozinho.';

-- Concluir exige o documento do tipo: certificado (Conselho) ou licença (Vigilância).
alter table public.legalizacao_ciclos drop constraint if exists legalizacao_ciclos_concluido_tem_certificado;
alter table public.legalizacao_ciclos
  add constraint legalizacao_ciclos_concluido_tem_documento check (
    passo <> 'CONCLUIDO'
    or (tipo = 'CONSELHO' and certificado_blob_pathname is not null)
    or (tipo = 'VIGILANCIA' and licenca_blob_pathname is not null)
  );

create index if not exists legalizacao_ciclos_vigilancia_idx
  on public.legalizacao_ciclos(periodo, municipio_ibge) where tipo = 'VIGILANCIA';

-- 3) Regra do município: tem taxa? -------------------------------------------------
alter table public.legalizacao_regras_vencimento
  add column if not exists tem_taxa boolean not null default false;

comment on column public.legalizacao_regras_vencimento.tem_taxa is 'Vigilância: o município cobra taxa que a SOMA emite e acompanha (passo Taxa). Sem taxa, o passo é pulado.';
