-- Reforma Tributária: acompanhamento da conversa com o cliente depois que a
-- análise decidiu uma mudança (status COM_MUDANCA). Separa "decidido pelo
-- contador" de "comunicado ao cliente" e de "mudança feita".
--   A_MARCAR   — reunião ainda não marcada
--   AGENDADA   — reunião marcada (reuniao_data)
--   INFORMADO  — reunião feita / cliente informado, mudança ainda não feita
--   RESOLVIDO  — mudança feita (ou cliente decidiu não mudar), caso encerrado
-- Null = não se aplica (análise sem mudança ou não analisada).

alter table public.reforma_analises
  add column if not exists reuniao_status text
    check (reuniao_status is null or reuniao_status in ('A_MARCAR', 'AGENDADA', 'INFORMADO', 'RESOLVIDO')),
  add column if not exists reuniao_data date,
  add column if not exists reuniao_atualizado_por uuid references public.profiles(id) on delete set null,
  add column if not exists reuniao_atualizado_em timestamptz;

comment on column public.reforma_analises.reuniao_status is
  'Conversa com o cliente sobre a mudança: A_MARCAR, AGENDADA, INFORMADO, RESOLVIDO. Null fora de COM_MUDANCA.';
comment on column public.reforma_analises.reuniao_data is
  'Data da reunião (marcada ou realizada).';
