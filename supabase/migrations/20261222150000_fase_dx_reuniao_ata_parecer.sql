-- Relacionamento — Fase 2b (docs/relacionamento.md, 21/12/2026):
-- reunião registrada à mão na página da empresa, com a ata anexada, e o
-- parecer do sócio (termômetro, leitura da conversa, próxima conversa).
--
-- O parecer é estratégico: fica numa tabela própria com a mesma regra da
-- ficha (pode_ver_ficha_reuniao) — a equipe continua vendo só a reunião.

alter table public.reunioes drop constraint if exists reunioes_origem_check;
alter table public.reunioes add constraint reunioes_origem_check
  check (origem in ('GEMINI', 'PRESENCIAL', 'EXTENSAO_CHROME', 'MANUAL'));

alter table public.reunioes
  add column if not exists formato text check (formato in ('PRESENCIAL', 'MEET', 'TELEFONE', 'VIDEO')),
  add column if not exists ata_blob_pathname text,
  add column if not exists ata_nome_arquivo text,
  add column if not exists criada_por uuid references public.profiles(id) on delete set null;

create table if not exists public.reuniao_pareceres (
  reuniao_id uuid primary key references public.reunioes(id) on delete cascade,
  termometro text check (termometro in ('SATISFEITO', 'NEUTRO', 'ATENCAO', 'RISCO')),
  parecer text,
  proxima_em date,
  proxima_pauta text,
  autor_id uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
drop trigger if exists reuniao_pareceres_set_updated_at on public.reuniao_pareceres;
create trigger reuniao_pareceres_set_updated_at before update on public.reuniao_pareceres
  for each row execute function public.set_updated_at();

alter table public.reuniao_pareceres enable row level security;
drop policy if exists reuniao_pareceres_all on public.reuniao_pareceres;
create policy reuniao_pareceres_all on public.reuniao_pareceres for all
  using (public.pode_ver_ficha_reuniao(reuniao_id))
  with check (public.pode_ver_ficha_reuniao(reuniao_id));
