-- Fase EA: achado novo vira tarefa da equipe (docs/orquestrador.md, "Avisos",
-- etapa 2). agentes.dono_id = quem recebe; distribuir_desde = a partir de
-- quando (decisão do Wellington, 21/12/2026: só o que for novo; o estoque
-- fica no painel e no resumo das 8h dele).

alter table public.agentes add column if not exists distribuir_desde timestamptz;

create table if not exists public.agente_tarefas (
  chave text primary key,                        -- 'achado:<id>', 'msg:<id>', 'sitfis:<achado>:<mês>'
  agente text not null references public.agentes(chave) on update cascade,
  -- set null: tarefa apagada não é criada de novo
  tarefa_id uuid references public.tarefas(id) on delete set null,
  achado_id uuid references public.agente_achados(id) on delete set null,
  mensagem_id uuid references public.caixa_postal_mensagens(id) on delete set null,
  -- "Não se aplica" já levado para o achado: uma vez só, senão reabrir o
  -- achado no painel seria desfeito na hora seguinte
  silenciado_em timestamptz,
  criado_em timestamptz not null default now()
);

create index if not exists agente_tarefas_tarefa_idx on public.agente_tarefas (tarefa_id);
create index if not exists agente_tarefas_achado_idx on public.agente_tarefas (achado_id);

alter table public.agente_tarefas enable row level security;
drop policy if exists agente_tarefas_super on public.agente_tarefas;
create policy agente_tarefas_super on public.agente_tarefas
  for all using ((select public.is_super_admin())) with check ((select public.is_super_admin()));

-- Douglas Camara cuida de notas, intimações e cadastro.
update public.agentes
   set dono_id = '50f626f9-f0c1-419f-b78a-e41d83c79b13', distribuir_desde = now(), atualizado_em = now()
 where chave in ('sherlock', 'rui', 'norma') and distribuir_desde is null;
