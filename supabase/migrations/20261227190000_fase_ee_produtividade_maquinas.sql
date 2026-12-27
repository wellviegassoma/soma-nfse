-- Fase EE — Produtividade, fase 3 (docs/produtividade.md): inventário e saúde
-- das máquinas, para decidir upgrades.
--
-- Mesma regra das fases EC e ED: leitura só para produtividade.ver (sócios),
-- escrita só pela service role (ingestão).

-- ---------------------------------------------------------------- inventário
-- Um retrato por dispositivo, sempre o mais recente (o agente manda no início
-- e uma vez por dia). O que é lista fica em jsonb:
--   memorias:  [{ "gb": 8, "mhz": 3200 }]
--   discos:    [{ "modelo": "…", "tipo": "SSD|HDD|NVMe|?", "gb": 512, "saude": "ok|alerta|falha|?", "sistema": true }]
--   volumes:   [{ "letra": "C:", "total_gb": 475, "livre_gb": 120 }]
--   programas: [{ "nome": "…", "versao": "…", "fabricante": "…" }]
create table if not exists public.produtividade_inventario (
  dispositivo_id uuid primary key references public.produtividade_dispositivos(id) on delete cascade,
  coletado_em timestamptz not null,
  fabricante text,
  modelo text,
  numero_serie text,
  cpu text,
  cpu_nucleos smallint,
  cpu_threads smallint,
  ram_mb integer,
  ram_slots smallint,
  memorias jsonb not null default '[]',
  so_nome text,
  so_versao text,
  so_instalado_em timestamptz,
  ultimo_boot timestamptz,
  -- Duração do último boot medida pelo Windows; nulo quando a máquina não deixa ler.
  boot_ms integer,
  -- Travamentos de programa e desligamentos inesperados nos últimos 7 dias.
  travamentos_app_7d smallint,
  travamentos_sistema_7d smallint,
  discos jsonb not null default '[]',
  volumes jsonb not null default '[]',
  programas jsonb not null default '[]',
  updated_at timestamptz not null default now()
);

-- -------------------------------------------------------------------- saúde
-- Uma linha por máquina e hora cheia em que ela esteve ligada com alguém
-- logado. Percentuais de 0 a 100. Retenção de 12 meses (cron produtividade-limpeza).
create table if not exists public.produtividade_saude_horaria (
  dispositivo_id uuid not null references public.produtividade_dispositivos(id) on delete cascade,
  hora timestamptz not null,
  amostras smallint not null,
  cpu_media smallint not null,
  cpu_pico smallint not null,
  mem_media smallint not null,
  mem_pico smallint not null,
  -- Livre no disco do sistema, no fim da hora.
  disco_livre_pct smallint,
  primary key (dispositivo_id, hora)
);

alter table public.produtividade_inventario enable row level security;
alter table public.produtividade_saude_horaria enable row level security;

create policy produtividade_inventario_select on public.produtividade_inventario
  for select to authenticated using ((select public.tem_permissao('produtividade.ver')));
create policy produtividade_saude_horaria_select on public.produtividade_saude_horaria
  for select to authenticated using ((select public.tem_permissao('produtividade.ver')));

-- Resumo da saúde por máquina no período, para a lista de candidatas a upgrade.
create or replace function public.produtividade_saude_resumo(p_inicio date, p_fim date)
returns table (
  dispositivo_id uuid,
  horas bigint,
  cpu_media numeric,
  mem_media numeric,
  -- Horas em que a média passou do limite.
  horas_mem_alta bigint,
  horas_cpu_alta bigint,
  disco_livre_pct smallint
)
language sql
stable
security invoker
set search_path = public
as $$
  select
    s.dispositivo_id,
    count(*),
    round(avg(s.cpu_media), 1),
    round(avg(s.mem_media), 1),
    count(*) filter (where s.mem_media >= 85),
    count(*) filter (where s.cpu_media >= 80),
    (array_agg(s.disco_livre_pct order by s.hora desc))[1]
  from public.produtividade_saude_horaria s
  where s.hora >= (p_inicio::timestamp at time zone 'America/Sao_Paulo')
    and s.hora < ((p_fim + 1)::timestamp at time zone 'America/Sao_Paulo')
  group by s.dispositivo_id;
$$;
revoke all on function public.produtividade_saude_resumo(date, date) from public, anon;
grant execute on function public.produtividade_saude_resumo(date, date) to authenticated;
