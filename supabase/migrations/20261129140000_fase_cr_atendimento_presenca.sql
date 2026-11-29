-- Fase CR — Presença do atendente, para o painel Agora
-- (docs/atendimento-supervisao.md, seção 1).
--
-- Uma linha por usuário com o último sinal de vida. Quem está com o
-- /atendimento aberto e visível manda um sinal por minuto (AtendimentoPresenca,
-- no layout do módulo). O painel considera "online" quem deu sinal nos últimos
-- 5 minutos — o mesmo tempo que o Digisac usa para marcar o operador como
-- ausente.
--
-- Leitura: mesma regra das outras tabelas atendimento_*. Escrita: cada um só
-- grava a própria linha.

create table if not exists public.atendimento_presenca (
  user_id uuid primary key references public.profiles(id) on delete cascade,
  ultimo_sinal timestamptz not null default now()
);

alter table public.atendimento_presenca enable row level security;

drop policy if exists atendimento_presenca_select on public.atendimento_presenca;
create policy atendimento_presenca_select on public.atendimento_presenca
  for select using (public.is_soma_staff() or public.is_atendimento_analista());

drop policy if exists atendimento_presenca_insert on public.atendimento_presenca;
create policy atendimento_presenca_insert on public.atendimento_presenca
  for insert with check (
    user_id = auth.uid() and (public.is_soma_staff() or public.is_atendimento_analista())
  );

drop policy if exists atendimento_presenca_update on public.atendimento_presenca;
create policy atendimento_presenca_update on public.atendimento_presenca
  for update using (user_id = auth.uid())
  with check (
    user_id = auth.uid() and (public.is_soma_staff() or public.is_atendimento_analista())
  );
