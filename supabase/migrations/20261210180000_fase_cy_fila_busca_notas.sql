-- Fase CY — fila da busca de notas em lotes.
--
-- A busca de todas as empresas (305 ativas) não cabe numa chamada só
-- (maxDuration 300s), então roda em lotes de 20. Antes cada lote chamava o
-- próximo por HTTP (fetch para a própria rota dentro do after()); em produção
-- essa chamada às vezes nem sai — a busca do Assistente de 10/12/2026 parou
-- no 5º lote e o cron diário sync-notas só fazia o 1º lote desde o início de
-- dezembro. Agora o trabalho fica nesta tabela e o cron
-- /api/cron/busca-notas-fila (a cada minuto) pega um lote por vez.
--
-- Só o service role mexe aqui (RLS ligado, sem policy).

create table if not exists public.busca_notas_trabalhos (
  id uuid primary key default gen_random_uuid(),
  origem text not null check (origem in ('ASSISTENTE', 'CRON')),
  competencia text check (competencia ~ '^\d{4}-\d{2}$'),
  forcar_desde_zero boolean not null default false,
  company_id uuid references public.companies(id) on delete cascade,
  telefone text,
  conversa_id uuid,
  "offset" integer not null default 0,
  total_empresas integer,
  estado text not null default 'PENDENTE'
    check (estado in ('PENDENTE', 'RODANDO', 'CONCLUIDO', 'ERRO', 'CANCELADO')),
  tentativas integer not null default 0,
  acumulado jsonb not null default '{}'::jsonb,
  erro text,
  lote_iniciado_em timestamptz,
  criado_em timestamptz not null default now(),
  atualizado_em timestamptz not null default now(),
  concluido_em timestamptz
);

create index if not exists busca_notas_trabalhos_ativos_idx
  on public.busca_notas_trabalhos (criado_em)
  where estado in ('PENDENTE', 'RODANDO');

alter table public.busca_notas_trabalhos enable row level security;
