-- Fase EH: Drucker, o gestor de produtividade (28/12/2026).
--
-- Agente da equipe do Alfred (docs/orquestrador.md) que lê a Produtividade
-- (docs/produtividade.md, seção 16): todo dia útil aponta as exceções da
-- equipe, das máquinas e as candidatas a automação (agente_achados); toda
-- segunda escreve o parecer da semana (produtividade_pareceres), que aparece
-- nas telas da Produtividade e entra no resumo das 8h do Alfred, só do dono.
--
-- Os achados dele falam de pessoas: além de super admin, exigem a permissão
-- de sócio (produtividade.ver), e não viram tarefa de ninguém
-- (lib/agentes/distribuir.ts só distribui Sherlock, Rui e Norma).

insert into public.agentes (chave, nome, missao, status_carreira, intervalo_esperado_min, crons, orcamento_mensal_usd, ordem)
values (
  'drucker',
  'Drucker',
  'Gestor de produtividade: aponta queda, ociosidade, sobrecarga, uso improdutivo, máquinas lentas e trabalho manual que vale automatizar. Toda segunda escreve o parecer da semana. Só aponta, com a evidência; a conversa é do sócio.',
  'ESTAGIO',
  4320,
  '{/api/cron/drucker}',
  3,
  45
)
on conflict (chave) do update
  set nome = excluded.nome,
      missao = excluded.missao,
      intervalo_esperado_min = excluded.intervalo_esperado_min,
      crons = excluded.crons,
      orcamento_mensal_usd = excluded.orcamento_mensal_usd,
      atualizado_em = now();

-- Achados e execuções do Drucker: só quem é sócio na Produtividade.
drop policy if exists agente_achados_drucker_socios on public.agente_achados;
create policy agente_achados_drucker_socios on public.agente_achados
  as restrictive for all
  using (agente <> 'drucker' or (select public.tem_permissao('produtividade.ver')))
  with check (agente <> 'drucker' or (select public.tem_permissao('produtividade.ver')));

drop policy if exists agente_execucoes_drucker_socios on public.agente_execucoes;
create policy agente_execucoes_drucker_socios on public.agente_execucoes
  as restrictive for all
  using (agente <> 'drucker' or (select public.tem_permissao('produtividade.ver')))
  with check (agente <> 'drucker' or (select public.tem_permissao('produtividade.ver')));

-- O parecer: uma linha por análise escrita.
create table if not exists public.produtividade_pareceres (
  id uuid primary key default gen_random_uuid(),
  periodo_inicio date not null,
  periodo_fim date not null,
  origem text not null default 'CRON' check (origem in ('CRON', 'MANUAL')),
  manchete text not null,
  secoes jsonb not null default '{}'::jsonb,   -- equipe, pessoas, automacao, maquinas, proximos_passos
  dados jsonb not null default '{}'::jsonb,    -- os números que a IA recebeu (a prova do parecer)
  modelo text,
  custo_usd numeric(10, 4) not null default 0,
  execucao_id uuid references public.agente_execucoes(id) on delete set null,
  pedido_por uuid references public.profiles(id) on delete set null,
  criado_em timestamptz not null default now()
);

create index if not exists produtividade_pareceres_criado_idx on public.produtividade_pareceres (criado_em desc);

comment on table public.produtividade_pareceres is
  'Parecer do Drucker sobre a produtividade (lib/agentes/drucker.ts). Só sócios leem; quem grava é a service role.';

alter table public.produtividade_pareceres enable row level security;
drop policy if exists produtividade_pareceres_socios on public.produtividade_pareceres;
create policy produtividade_pareceres_socios on public.produtividade_pareceres
  for select using ((select public.tem_permissao('produtividade.ver')));
