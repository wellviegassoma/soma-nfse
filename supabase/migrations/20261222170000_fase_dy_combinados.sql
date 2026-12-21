-- Relacionamento — Combinados (docs/relacionamento.md, 21/12/2026).
--
-- O que sai da reunião deixa de virar tarefa no Módulo de Tarefas: o item
-- aprovado da reunião (reuniao_itens.status = APROVADO) É o combinado, com
-- dono, prazo e situação, acompanhado no Relacionamento.

alter table public.reuniao_itens
  add column if not exists situacao text default 'ABERTO' check (situacao in ('ABERTO', 'CONCLUIDO', 'CANCELADO')),
  add column if not exists acompanhamento text check (acompanhamento in ('COBRAR', 'ACOMPANHAR')),
  add column if not exists concluido_em timestamptz,
  add column if not exists concluido_por uuid references public.profiles(id) on delete set null,
  add column if not exists ultima_cobranca_em timestamptz,
  add column if not exists cobrancas int not null default 0;

update public.reuniao_itens set acompanhamento = 'COBRAR' where tipo = 'PENDENCIA_CLIENTE' and acompanhamento is null;
update public.reuniao_itens set situacao = null where tipo = 'DECISAO';

create index if not exists reuniao_itens_combinados_idx
  on public.reuniao_itens(situacao, prazo) where status = 'APROVADO' and tipo <> 'DECISAO';
create index if not exists reuniao_itens_responsavel_idx
  on public.reuniao_itens(responsavel_id) where status = 'APROVADO';

create table if not exists public.combinado_eventos (
  id uuid primary key default gen_random_uuid(),
  item_id uuid not null references public.reuniao_itens(id) on delete cascade,
  tipo text not null check (tipo in ('COBRANCA', 'ADIAMENTO', 'CONCLUIDO', 'CANCELADO', 'REABERTO', 'NOTA')),
  canal text check (canal in ('WHATSAPP', 'EMAIL', 'TELEFONE', 'REUNIAO', 'OUTRO')),
  nota text,
  prazo_anterior date,
  prazo_novo date,
  user_id uuid references public.profiles(id) on delete set null default auth.uid(),
  created_at timestamptz not null default now()
);
create index if not exists combinado_eventos_item_idx on public.combinado_eventos(item_id, created_at desc);

-- ---------------------------------------------------------------------- RLS
-- O dono do combinado (mesmo sem ver a ficha) atualiza o próprio combinado.
drop policy if exists reuniao_itens_dono on public.reuniao_itens;
create policy reuniao_itens_dono on public.reuniao_itens for update
  using (status = 'APROVADO' and responsavel_id = (select auth.uid()))
  with check ((select public.tem_permissao('relacionamento.ver')));

alter table public.combinado_eventos enable row level security;
drop policy if exists combinado_eventos_ler on public.combinado_eventos;
drop policy if exists combinado_eventos_inserir on public.combinado_eventos;
create policy combinado_eventos_ler on public.combinado_eventos for select
  using ((select public.tem_permissao('relacionamento.ver')));
create policy combinado_eventos_inserir on public.combinado_eventos for insert
  with check (
    user_id = (select auth.uid())
    and exists (
      select 1 from public.reuniao_itens i
      where i.id = item_id
        and (i.responsavel_id = (select auth.uid()) or public.pode_ver_ficha_reuniao(i.reuniao_id))
    )
  );

-- ------------------------------------------- tarefas antigas → combinados
update public.reuniao_itens i
set responsavel_id = coalesce(i.responsavel_id, t.responsavel_id, r.revisada_por),
    prazo = coalesce(i.prazo, t.prazo_meta),
    situacao = case t.status when 'CONCLUIDA' then 'CONCLUIDO' when 'NAO_SE_APLICA' then 'CANCELADO' else 'ABERTO' end,
    concluido_em = case when t.status in ('CONCLUIDA', 'NAO_SE_APLICA') then t.updated_at end
from public.tarefas t, public.reunioes r
where t.id = i.tarefa_id and r.id = i.reuniao_id;

delete from public.tarefas where reuniao_id is not null;
