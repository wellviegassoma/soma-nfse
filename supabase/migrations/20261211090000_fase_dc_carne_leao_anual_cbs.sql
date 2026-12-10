-- Carnê-Leão: resumo anual do cliente e CBS/IBS do profissional PF
-- (docs/carne-leao.md, seções 10 e 11 — aprovadas em 10/12/2026).

-- Cadastro do cliente: dependentes (dedução mensal) e situação na CBS/IBS.
alter table public.carne_leao_clientes
  add column if not exists dependentes int not null default 0 check (dependentes between 0 and 20),
  -- AUTO = contribuinte se a receita dos últimos 12 meses ≥ limite do nanoempreendedor (LC 214, art. 26, IV)
  add column if not exists cbs_situacao text not null default 'AUTO' check (cbs_situacao in ('AUTO', 'CONTRIBUINTE', 'NANOEMPREENDEDOR')),
  -- Redução da alíquota (LC 214, art. 130: 60% saúde; art. 127: 30% profissões intelectuais).
  add column if not exists cbs_reducao numeric(4,3) not null default 0.6 check (cbs_reducao in (0, 0.3, 0.6));

-- Crédito de CBS/IBS de cada despesa (do XML da nota recebida ou lido do documento).
alter table public.carne_leao_lancamentos
  add column if not exists cbs_credito numeric(14,2),
  add column if not exists ibs_credito numeric(14,2);

-- Demonstrativo de apuração do Carnê-Leão Web (eCAC), lido pelo Aslan: os
-- números OFICIAIS de cada mês, para conferir com o cálculo da SOMA.
create table if not exists public.carne_leao_apuracoes (
  company_id uuid not null references public.companies(id) on delete cascade,
  ano int not null check (ano between 2020 and 2100),
  mes int not null check (mes between 1 and 12),
  rendimento numeric(14,2),
  dependentes numeric(14,2),
  livro_caixa numeric(14,2),
  deducao_considerada numeric(14,2),
  base_calculo numeric(14,2),
  imposto_devido numeric(14,2),
  imposto_pago numeric(14,2),
  saldo numeric(14,2),
  arquivo_nome text,
  lido_por uuid references public.profiles(id) on delete set null,
  lido_em timestamptz not null default now(),
  primary key (company_id, ano, mes)
);

alter table public.carne_leao_apuracoes enable row level security;
drop policy if exists carne_leao_apuracoes_ler on public.carne_leao_apuracoes;
drop policy if exists carne_leao_apuracoes_escrever on public.carne_leao_apuracoes;
create policy carne_leao_apuracoes_ler on public.carne_leao_apuracoes
  for select using ((select public.tem_permissao('carne_leao.ver')));
create policy carne_leao_apuracoes_escrever on public.carne_leao_apuracoes
  for all using ((select public.tem_permissao('carne_leao.editar'))) with check ((select public.tem_permissao('carne_leao.editar')));
