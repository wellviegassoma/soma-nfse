-- Fase DS: fábrica de agentes do Alfred (20/12/2026) — docs/alfred-poderes.md, C.
--
-- Agente "só configuração": nasce de uma ficha que o Alfred propõe pelo
-- WhatsApp e o Wellington confirma. Roda com as instruções e o conjunto de
-- ferramentas da ficha (só leitura/pesquisa; nunca nível 2/3 nem Serpro),
-- sob demanda ou por agenda. O código dele é um só (lib/agentes/fabrica.ts).

alter table public.agentes
  add column if not exists configuravel boolean not null default false,     -- criado pela fábrica
  add column if not exists instrucoes text,                                 -- o "prompt" do agente
  add column if not exists ferramentas text[] not null default '{}',        -- grupos permitidos (ver fabrica.ts)
  add column if not exists gatilho text not null default 'SOB_DEMANDA'
    check (gatilho in ('SOB_DEMANDA', 'DIARIO', 'SEMANAL')),
  add column if not exists hora_execucao smallint check (hora_execucao between 0 and 23),   -- hora de Brasília
  add column if not exists dia_semana smallint check (dia_semana between 0 and 6),          -- 0 = domingo
  add column if not exists criterio_desligar text,
  add column if not exists modelo text,
  add column if not exists criado_por uuid references public.profiles(id) on delete set null,
  add column if not exists proxima_execucao timestamptz;

create index if not exists agentes_agenda_idx on public.agentes (proxima_execucao)
  where configuravel and gatilho <> 'SOB_DEMANDA';

comment on column public.agentes.configuravel is
  'true = agente da fábrica do Alfred (só configuração, roda em lib/agentes/fabrica.ts).';
