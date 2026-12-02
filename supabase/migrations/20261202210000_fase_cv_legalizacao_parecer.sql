-- Parecer atual do processo de legalização: texto curto justificando a
-- situação (ex.: por que está parado). Cada versão também vai pra
-- legalizacao_processo_atividade; aqui fica só a mais recente.
alter table public.legalizacao_processos
  add column if not exists parecer text,
  add column if not exists parecer_em timestamptz,
  add column if not exists parecer_por uuid references public.profiles(id) on delete set null;
