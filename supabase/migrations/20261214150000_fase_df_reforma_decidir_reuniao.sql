-- Reforma Tributária: novo status DECIDIR_REUNIAO — o contador ainda não
-- sabe se haverá mudança e precisa de reunião com o cliente para decidir.
-- Usa as mesmas colunas de reunião (reuniao_status: A_MARCAR / AGENDADA).
-- Depois da reunião, o status passa para SEM_MUDANCA ou COM_MUDANCA.

alter table public.reforma_analises drop constraint if exists reforma_analises_status_check;
alter table public.reforma_analises
  add constraint reforma_analises_status_check
  check (status in ('PENDENTE', 'DECIDIR_REUNIAO', 'SEM_MUDANCA', 'COM_MUDANCA'));
