-- Fase CU — Auditoria: trava de competências fechadas.
--
-- Toda busca de notas (cron diário, "Buscar agora", "Buscar últimos 12
-- meses") gravava direto em notas_distribuidas, e uma nota retroativa
-- (emitida em dezembro com competência de outubro, por exemplo) mudava em
-- silêncio o faturamento, o RBT12, o Fator R e o DAS de meses já apurados.
--
-- A partir daqui existe uma data de fechamento ("tudo fechado até
-- 2026-11"), global e opcionalmente por empresa. Nota nova, cancelamento ou
-- importação manual de XML cuja competência esteja fechada NÃO entra em
-- notas_distribuidas: vai para auditoria_notas_pendentes, onde a equipe vê o
-- impacto (antes × depois) e aprova (aí sim grava) ou recusa (fica
-- registrada e não entra). Emissão pelo sistema, faturamento manual e
-- equiparação hospitalar de mês fechado são bloqueados no código.

-- ---------------------------------------------------------------------------
-- Data de fechamento. company_id nulo = regra global (uma linha só); linha
-- com company_id = exceção daquela empresa (substitui a global para ela).
-- Quem muda: só Super Admin (checado na server action). Histórico em
-- audit_logs (entity = 'competencias_fechadas').
-- ---------------------------------------------------------------------------
create table public.competencias_fechadas (
  id uuid primary key default gen_random_uuid(),
  company_id uuid references public.companies(id) on delete cascade,
  fechado_ate text not null check (fechado_ate ~ '^\d{4}-(0[1-9]|1[0-2])$'), -- "YYYY-MM", inclusive
  observacao text,
  atualizado_em timestamptz not null default now(),
  atualizado_por uuid references auth.users(id) on delete set null
);

-- Uma linha global e no máximo uma por empresa.
create unique index competencias_fechadas_escopo_uidx
  on public.competencias_fechadas ((coalesce(company_id, '00000000-0000-0000-0000-000000000000'::uuid)));

comment on table public.competencias_fechadas is
  'Trava de competências: tudo até fechado_ate (YYYY-MM, inclusive) está fechado. company_id nulo = global; com company_id = exceção da empresa.';

alter table public.competencias_fechadas enable row level security;

create policy competencias_fechadas_all on public.competencias_fechadas
  for all using (public.is_soma_staff()) with check (public.is_soma_staff());

-- ---------------------------------------------------------------------------
-- Notas (ou cancelamentos) de competência fechada esperando aprovação.
-- `dados` guarda a linha completa que iria para notas_distribuidas (com o
-- XML), para a aprovação gravar exatamente o que chegou do ADN.
-- unique (company_id, chave_acesso, tipo): o cron varre tudo todo dia — uma
-- nota já pendente, aprovada ou recusada nunca é enfileirada de novo.
-- ---------------------------------------------------------------------------
create table public.auditoria_notas_pendentes (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies(id) on delete cascade,
  tipo text not null check (tipo in ('nota', 'cancelamento')),
  chave_acesso text not null,
  competencia text not null check (competencia ~ '^\d{4}-(0[1-9]|1[0-2])$'),
  origem text not null check (origem in ('sincronizacao', 'importado_manual', 'emitido_sistema')),
  direcao text,
  numero text,
  data_emissao timestamptz,
  valor_servico numeric(14, 2),
  tomador_nome text,
  prestador_nome text,
  motivo_cancelamento text,
  dados jsonb not null default '{}'::jsonb,
  status text not null default 'pendente' check (status in ('pendente', 'aprovada', 'recusada')),
  detectada_em timestamptz not null default now(),
  decidido_em timestamptz,
  decidido_por uuid references auth.users(id) on delete set null,
  observacao text,
  unique (company_id, chave_acesso, tipo)
);

create index auditoria_notas_pendentes_status_idx
  on public.auditoria_notas_pendentes (status, detectada_em desc);

comment on table public.auditoria_notas_pendentes is
  'Notas/cancelamentos de competência fechada (ver competencias_fechadas) retidos para aprovação. Aprovar grava em notas_distribuidas; recusar só registra.';

alter table public.auditoria_notas_pendentes enable row level security;

create policy auditoria_notas_pendentes_all on public.auditoria_notas_pendentes
  for all using (public.is_soma_staff()) with check (public.is_soma_staff());
