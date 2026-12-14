-- Fase DH: Serena — PGDAS-D transmitido por fora do sistema (pedido do
-- Wellington, 14/12/2026). A equipe marca à mão ("Transmitida por fora") ou a
-- Serena confirma na Receita (PGDASD.CONSULTIMADECREC14, consulta cobrada).
-- Marcada, a empresa vai para "Concluídas" na competência.
alter table public.serena_fechamentos add column if not exists pgdas_fora_em timestamptz;
alter table public.serena_fechamentos add column if not exists pgdas_fora_por uuid references public.profiles(id) on delete set null;
alter table public.serena_fechamentos add column if not exists pgdas_fora_numero text;
alter table public.serena_fechamentos add column if not exists pgdas_fora_origem text check (pgdas_fora_origem in ('MANUAL', 'RECEITA'));
