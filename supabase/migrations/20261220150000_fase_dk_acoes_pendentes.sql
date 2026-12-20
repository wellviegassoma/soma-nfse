-- Fase DK: Orquestrador F0 (parte 2) — trava única de ações (20/12/2026).
--
-- docs/orquestrador.md, componente 3. Toda ação de agente que sai do
-- escritório vira uma linha aqui ANTES de acontecer: o que é, nível (0–3),
-- quem pediu, até quando vale. Quem executa é o código (lib/agentes/acoes.ts,
-- executarAcao), depois da aprovação de uma pessoa — nunca o modelo.
--
-- Primeiro caso: o "emitir" do assistente do WhatsApp (nível 2: a palavra de
-- confirmação vale como aprovação). Nível 3 só aprova pelo sistema.
--
-- A troca de status PENDENTE → EXECUTANDO é condicional (só um ganha), o que
-- também impede dois "emitir" seguidos de emitirem a mesma nota duas vezes.

create table if not exists public.acoes_pendentes (
  id uuid primary key default gen_random_uuid(),
  agente text not null references public.agentes(chave) on update cascade,
  tipo text not null,                            -- 'NOTA_EMITIR', …
  nivel smallint not null check (nivel between 0 and 3),
  descricao text not null,
  entidade text,                                 -- 'pedido_nota', …
  entidade_id uuid,
  company_id uuid references public.companies(id) on delete set null,
  payload jsonb not null default '{}'::jsonb,
  canal text,                                    -- 'WHATSAPP', 'SISTEMA', 'CRON'
  pedido_por uuid references public.profiles(id) on delete set null,
  status text not null default 'PENDENTE'
    check (status in ('PENDENTE', 'EXECUTANDO', 'EXECUTADA', 'FALHOU', 'RECUSADA', 'CANCELADA')),
  expira_em timestamptz,
  aprovado_por uuid references public.profiles(id) on delete set null,
  aprovado_via text check (aprovado_via in ('WHATSAPP_PALAVRA', 'SISTEMA')),
  aprovado_em timestamptz,
  executado_em timestamptz,
  resultado jsonb,
  erro text,
  criado_em timestamptz not null default now()
);

create index if not exists acoes_pendentes_entidade_idx on public.acoes_pendentes (tipo, entidade_id, criado_em desc);
create index if not exists acoes_pendentes_agente_idx on public.acoes_pendentes (agente, criado_em desc);

comment on table public.acoes_pendentes is
  'Trava única das ações dos agentes (docs/orquestrador.md). Criada antes, executada por código depois da aprovação.';

alter table public.acoes_pendentes enable row level security;
drop policy if exists acoes_pendentes_super on public.acoes_pendentes;
create policy acoes_pendentes_super on public.acoes_pendentes
  for all using ((select public.is_super_admin())) with check ((select public.is_super_admin()));

-- O assistente do WhatsApp passa a ser o Alfred: cada resposta é registrada.
update public.agentes
   set status_carreira = 'ESTAGIO',
       missao = 'Orquestrador: atende a equipe no WhatsApp, coordena os agentes, cuida do boletim e propõe agentes novos.',
       atualizado_em = now()
 where chave = 'alfred' and status_carreira = 'PLANEJADO';
