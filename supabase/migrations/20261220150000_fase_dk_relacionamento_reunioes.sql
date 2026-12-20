-- Módulo de Relacionamento — Fase 2: reuniões do Gemini (docs/relacionamento.md).
--
-- Cada "Anotações do Gemini" do Google Drive chega por /api/relacionamento/gemini
-- (Apps Script no Google do Wellington), a IA identifica o cliente e propõe
-- ata, itens (viram tarefas) e sinais (viram ficha). Nada vira tarefa nem
-- ficha sem a revisão de alguém. Aulas e eventos coletivos ficam IGNORADA.
--
-- Leitura: ata e itens para quem tem relacionamento.ver; os SINAIS (elogio,
-- reclamação, info estratégica) só para quem pode ver a ficha do cliente.
-- Revisão: relacionamento.ficha, ou o responsável do cliente.

create table if not exists public.reunioes (
  id uuid primary key default gen_random_uuid(),
  cliente_id uuid references public.clientes(id) on delete set null,
  company_sugerida_id uuid references public.companies(id) on delete set null,
  nome_cliente_sugerido text,
  confianca text check (confianca in ('ALTA', 'MEDIA', 'BAIXA')),
  motivo_cliente text,
  origem text not null default 'GEMINI' check (origem in ('GEMINI', 'PRESENCIAL', 'EXTENSAO_CHROME')),
  drive_file_id text unique,
  link text,
  titulo_original text,
  titulo text,
  realizada_em timestamptz,
  duracao_min int,
  participantes jsonb not null default '[]'::jsonb,
  texto text,
  resumo text,
  decisoes jsonb not null default '[]'::jsonb,
  tipo text check (tipo in ('CLIENTE', 'INTERNA', 'EVENTO', 'OUTRO')),
  status text not null default 'PROCESSANDO'
    check (status in ('PROCESSANDO', 'PARA_REVISAR', 'APROVADA', 'DESCARTADA', 'IGNORADA', 'ERRO')),
  erro text,
  modelo text,
  custo_usd numeric(10, 5),
  revisada_por uuid references public.profiles(id) on delete set null,
  revisada_em timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists reunioes_cliente_idx on public.reunioes(cliente_id, realizada_em desc);
create index if not exists reunioes_status_idx on public.reunioes(status, realizada_em desc);
create trigger reunioes_set_updated_at before update on public.reunioes
  for each row execute function public.set_updated_at();

create table if not exists public.reuniao_itens (
  id uuid primary key default gen_random_uuid(),
  reuniao_id uuid not null references public.reunioes(id) on delete cascade,
  tipo text not null check (tipo in ('TAREFA_EQUIPE', 'PENDENCIA_CLIENTE', 'COMPROMISSO_SOCIO', 'DECISAO')),
  texto text not null,
  quem text,
  company_id uuid references public.companies(id) on delete set null,
  departamento_id uuid references public.atendimento_departamentos(id) on delete set null,
  responsavel_id uuid references public.profiles(id) on delete set null,
  prazo date,
  trecho text,
  minuto text,
  status text not null default 'PROPOSTO' check (status in ('PROPOSTO', 'APROVADO', 'DESCARTADO')),
  tarefa_id uuid references public.tarefas(id) on delete set null,
  ordem int not null default 0,
  created_at timestamptz not null default now()
);
create index if not exists reuniao_itens_reuniao_idx on public.reuniao_itens(reuniao_id, ordem);

create table if not exists public.reuniao_sinais (
  id uuid primary key default gen_random_uuid(),
  reuniao_id uuid not null references public.reunioes(id) on delete cascade,
  tipo text not null check (tipo in ('ELOGIO', 'RECLAMACAO', 'OPORTUNIDADE', 'RISCO', 'INFO_ESTRATEGICA', 'PREFERENCIA', 'PAPEL_PESSOA')),
  texto text not null,
  etiqueta text,
  pessoa_nome text,
  trecho text,
  minuto text,
  status text not null default 'PROPOSTO' check (status in ('PROPOSTO', 'APROVADO', 'DESCARTADO', 'RESOLVIDO')),
  ordem int not null default 0,
  created_at timestamptz not null default now()
);
create index if not exists reuniao_sinais_reuniao_idx on public.reuniao_sinais(reuniao_id, ordem);

alter table public.tarefas add column if not exists reuniao_id uuid references public.reunioes(id) on delete set null;
create index if not exists tarefas_reuniao_idx on public.tarefas(reuniao_id) where reuniao_id is not null;

alter table public.cliente_particularidades
  add column if not exists reuniao_id uuid references public.reunioes(id) on delete set null,
  add column if not exists minuto text;

-- ---------------------------------------------------------------------- RLS
create or replace function public.pode_revisar_reuniao(p_reuniao_id uuid)
returns boolean
language sql
security definer
set search_path = public
stable
as $$
  select public.tem_permissao('relacionamento.ficha')
    or exists (
      select 1 from public.reunioes r
      where r.id = p_reuniao_id and r.cliente_id is not null and public.pode_ver_ficha_cliente(r.cliente_id)
    );
$$;

alter table public.reunioes enable row level security;
drop policy if exists reunioes_ler on public.reunioes;
drop policy if exists reunioes_escrever on public.reunioes;
create policy reunioes_ler on public.reunioes for select using ((select public.tem_permissao('relacionamento.ver')));
create policy reunioes_escrever on public.reunioes for update
  using (public.pode_revisar_reuniao(id)) with check (public.tem_permissao('relacionamento.ver'));

alter table public.reuniao_itens enable row level security;
drop policy if exists reuniao_itens_ler on public.reuniao_itens;
drop policy if exists reuniao_itens_escrever on public.reuniao_itens;
create policy reuniao_itens_ler on public.reuniao_itens for select using ((select public.tem_permissao('relacionamento.ver')));
create policy reuniao_itens_escrever on public.reuniao_itens for all
  using (public.pode_revisar_reuniao(reuniao_id)) with check (public.pode_revisar_reuniao(reuniao_id));

alter table public.reuniao_sinais enable row level security;
drop policy if exists reuniao_sinais_all on public.reuniao_sinais;
create policy reuniao_sinais_all on public.reuniao_sinais for all
  using (public.pode_revisar_reuniao(reuniao_id)) with check (public.pode_revisar_reuniao(reuniao_id));
-- Inserção de reuniões, itens e sinais novos: só o servidor (service role), na importação.
