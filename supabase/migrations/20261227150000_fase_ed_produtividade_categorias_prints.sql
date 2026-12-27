-- Fase ED — Produtividade, fase 2 (docs/produtividade.md): categorias, lista
-- de exclusão, prints e resumo permanente.
--
-- Mesma regra da fase EC: só lê quem tem produtividade.ver (sócios); escrita
-- de dados coletados só pela service role (ingestão). NÃO reaproveitar
-- políticas de outros módulos.

-- ------------------------------------------------------------- configuração
alter table public.produtividade_configuracao
  add column if not exists print_ativo boolean not null default true,
  -- 1º print quando o uso improdutivo contínuo chega a tantos segundos…
  add column if not exists print_primeiro_s smallint not null default 60 check (print_primeiro_s between 10 and 3600),
  -- …e depois a cada tantos, enquanto continuar.
  add column if not exists print_intervalo_s smallint not null default 300 check (print_intervalo_s between 30 and 3600),
  add column if not exists print_max_dia smallint not null default 30 check (print_max_dia between 0 and 500);

-- -------------------------------------------------------------------- regras
-- Classe de um programa (executável) ou site (domínio; vale para subdomínios).
-- user_id nulo = vale para todos; preenchido = exceção daquela pessoa, que
-- ganha da regra geral (ex.: WhatsApp Web produtivo para quem atende).
-- A classe NÃO é gravada no bloco: é aplicada na leitura, então mudar uma
-- regra reclassifica o histórico inteiro.
create table if not exists public.produtividade_regras (
  id uuid primary key default gen_random_uuid(),
  tipo text not null check (tipo in ('programa', 'dominio')),
  valor text not null check (valor = lower(trim(valor)) and length(valor) between 2 and 200),
  classe text not null check (classe in ('produtivo', 'improdutivo', 'neutro')),
  user_id uuid references public.profiles(id) on delete cascade,
  created_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now()
);
create unique index if not exists produtividade_regras_unica
  on public.produtividade_regras (tipo, valor, coalesce(user_id, '00000000-0000-0000-0000-000000000000'::uuid));

-- ----------------------------------------------------------------- exclusões
-- Trava acima de qualquer classe: o que bate aqui NUNCA gera print.
-- ocultar = true: além disso o agente nem envia programa, título ou endereço
-- (o bloco chega como "(privado)") — bancos, saúde, senhas.
-- ocultar = false: registra normalmente, só não captura (ex.: gov.br, que é
-- ferramenta de trabalho).
-- tipo 'titulo' = o título da janela contém o valor (ex.: "InPrivate").
create table if not exists public.produtividade_exclusoes (
  id uuid primary key default gen_random_uuid(),
  tipo text not null check (tipo in ('programa', 'dominio', 'titulo')),
  valor text not null check (valor = lower(trim(valor)) and length(valor) between 2 and 200),
  ocultar boolean not null default true,
  observacao text,
  created_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  unique (tipo, valor)
);

-- ------------------------------------------------------------------ capturas
-- A imagem fica no bucket privado produtividade-capturas (sem política: só a
-- service role lê e grava). Retenção de 30 dias (cron produtividade-limpeza).
create table if not exists public.produtividade_capturas (
  id uuid primary key default gen_random_uuid(),
  dispositivo_id uuid not null references public.produtividade_dispositivos(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  momento timestamptz not null,
  programa text,
  dominio text,
  titulo text,
  caminho text not null unique,
  tamanho integer not null,
  created_at timestamptz not null default now()
);
create index if not exists produtividade_capturas_user_momento_idx on public.produtividade_capturas(user_id, momento);

-- Quem abriu qual print. Sem FK para a captura: o registro de acesso fica
-- mesmo depois que o print expira.
create table if not exists public.produtividade_capturas_acessos (
  id bigint generated always as identity primary key,
  captura_id uuid not null,
  alvo_user_id uuid not null,
  visto_por uuid not null references public.profiles(id) on delete cascade,
  dia date not null default (now() at time zone 'America/Sao_Paulo')::date,
  visto_em timestamptz not null default now(),
  -- Uma linha por pessoa, print e dia: reabrir a galeria não infla o registro.
  unique (captura_id, visto_por, dia)
);

insert into storage.buckets (id, name, public)
values ('produtividade-capturas', 'produtividade-capturas', false)
on conflict (id) do nothing;

-- ------------------------------------------------------------ resumo diário
-- Guardado para sempre; os blocos somem com 90 dias. Preenchido pelo cron
-- produtividade-limpeza antes de apagar.
create table if not exists public.produtividade_resumo_diario (
  user_id uuid not null references public.profiles(id) on delete cascade,
  dia date not null,
  no_expediente boolean not null,
  tipo text not null check (tipo in ('ativo', 'ocioso')),
  programa text not null default '',
  dominio text not null default '',
  segundos integer not null,
  primary key (user_id, dia, no_expediente, tipo, programa, dominio)
);

-- ----------------------------------------------------------------------- RLS
alter table public.produtividade_regras enable row level security;
alter table public.produtividade_exclusoes enable row level security;
alter table public.produtividade_capturas enable row level security;
alter table public.produtividade_capturas_acessos enable row level security;
alter table public.produtividade_resumo_diario enable row level security;

-- Regras e exclusões: sócios leem e editam.
create policy produtividade_regras_tudo on public.produtividade_regras
  for all to authenticated
  using ((select public.tem_permissao('produtividade.ver')))
  with check ((select public.tem_permissao('produtividade.ver')));
create policy produtividade_exclusoes_tudo on public.produtividade_exclusoes
  for all to authenticated
  using ((select public.tem_permissao('produtividade.ver')))
  with check ((select public.tem_permissao('produtividade.ver')));

-- Capturas e resumo: só leitura, só sócios.
create policy produtividade_capturas_select on public.produtividade_capturas
  for select to authenticated using ((select public.tem_permissao('produtividade.ver')));
create policy produtividade_resumo_diario_select on public.produtividade_resumo_diario
  for select to authenticated using ((select public.tem_permissao('produtividade.ver')));

-- Acessos: sócio lê todos e só registra em nome próprio. Ninguém edita nem apaga.
create policy produtividade_capturas_acessos_select on public.produtividade_capturas_acessos
  for select to authenticated using ((select public.tem_permissao('produtividade.ver')));
create policy produtividade_capturas_acessos_insert on public.produtividade_capturas_acessos
  for insert to authenticated
  with check ((select public.tem_permissao('produtividade.ver')) and visto_por = (select auth.uid()));

-- -------------------------------------------------------------- classificação
-- Uma regra só, usada pelo resumo, pela tela da Pessoa e pela fila de não
-- classificados. O agente (C#) e a rota de captura (TS) repetem a mesma lógica:
--   • tem domínio → vale a regra de domínio mais específica (o próprio ou um
--     domínio-pai); sem regra de domínio = não classificado (a regra do
--     navegador NÃO entra, senão "chrome = neutro" esconderia tudo);
--   • sem domínio → vale a regra do programa;
--   • exceção da pessoa ganha da regra geral.
create or replace function public.produtividade_classificar(p_user_id uuid, p_programa text, p_dominio text)
returns text
language sql
stable
security invoker
set search_path = public
as $$
  select coalesce((
    select r.classe
    from public.produtividade_regras r
    where (r.user_id is null or r.user_id = p_user_id)
      and (
        (coalesce(p_dominio, '') <> '' and r.tipo = 'dominio'
          and (p_dominio = r.valor or p_dominio like '%.' || r.valor))
        or
        (coalesce(p_dominio, '') = '' and r.tipo = 'programa' and r.valor = p_programa)
      )
    order by (r.user_id is not null) desc, length(r.valor) desc
    limit 1
  ), 'nao_classificado');
$$;

-- Resumo por pessoa e dia, agora com as classes. Agrega primeiro por
-- programa/domínio e só então classifica: poucas centenas de chamadas, não
-- uma por bloco.
drop function if exists public.produtividade_resumo_dias(date, date);
create function public.produtividade_resumo_dias(p_inicio date, p_fim date)
returns table (
  user_id uuid,
  dia date,
  ativo_expediente_s bigint,
  ocioso_expediente_s bigint,
  ativo_fora_s bigint,
  produtivo_s bigint,
  improdutivo_s bigint,
  neutro_s bigint,
  nao_classificado_s bigint,
  primeiro_uso timestamptz,
  ultimo_uso timestamptz
)
language sql
stable
security invoker
set search_path = public
as $$
  with cfg as (select * from public.produtividade_configuracao limit 1),
  b as (
    select
      bl.user_id,
      bl.tipo,
      bl.programa,
      bl.dominio,
      bl.inicio,
      bl.fim,
      (bl.inicio at time zone 'America/Sao_Paulo') as ini_local,
      extract(epoch from (bl.fim - bl.inicio))::bigint as seg
    from public.produtividade_blocos bl
    where bl.inicio >= (p_inicio::timestamp at time zone 'America/Sao_Paulo')
      and bl.inicio < ((p_fim + 1)::timestamp at time zone 'America/Sao_Paulo')
  ),
  g as (
    select
      b.user_id,
      b.ini_local::date as dia,
      b.tipo,
      b.programa,
      b.dominio,
      (
        extract(isodow from b.ini_local)::smallint = any (cfg.expediente_dias)
        and b.ini_local::time >= cfg.expediente_inicio
        and b.ini_local::time < cfg.expediente_fim
      ) as no_expediente,
      sum(b.seg)::bigint as seg,
      min(b.inicio) as ini,
      max(b.fim) as fim
    from b cross join cfg
    group by 1, 2, 3, 4, 5, 6
  ),
  c as (
    select
      g.*,
      case when g.tipo = 'ativo' and g.no_expediente
        then public.produtividade_classificar(g.user_id, g.programa, g.dominio) end as classe
    from g
  )
  select
    c.user_id,
    c.dia,
    coalesce(sum(c.seg) filter (where c.tipo = 'ativo' and c.no_expediente), 0)::bigint,
    coalesce(sum(c.seg) filter (where c.tipo = 'ocioso' and c.no_expediente), 0)::bigint,
    coalesce(sum(c.seg) filter (where c.tipo = 'ativo' and not c.no_expediente), 0)::bigint,
    coalesce(sum(c.seg) filter (where c.classe = 'produtivo'), 0)::bigint,
    coalesce(sum(c.seg) filter (where c.classe = 'improdutivo'), 0)::bigint,
    coalesce(sum(c.seg) filter (where c.classe = 'neutro'), 0)::bigint,
    coalesce(sum(c.seg) filter (where c.classe = 'nao_classificado'), 0)::bigint,
    min(c.ini) filter (where c.tipo = 'ativo'),
    max(c.fim) filter (where c.tipo = 'ativo')
  from c
  group by c.user_id, c.dia;
$$;

-- Tempo ativo por programa/site no período, já com a classe. p_user_id nulo =
-- equipe inteira somada (fila de não classificados).
create or replace function public.produtividade_uso(p_inicio date, p_fim date, p_user_id uuid default null)
returns table (programa text, dominio text, classe text, segundos bigint, pessoas bigint)
language sql
stable
security invoker
set search_path = public
as $$
  with g as (
    select bl.user_id, bl.programa, bl.dominio, sum(extract(epoch from (bl.fim - bl.inicio)))::bigint as seg
    from public.produtividade_blocos bl
    where bl.tipo = 'ativo'
      and bl.inicio >= (p_inicio::timestamp at time zone 'America/Sao_Paulo')
      and bl.inicio < ((p_fim + 1)::timestamp at time zone 'America/Sao_Paulo')
      and (p_user_id is null or bl.user_id = p_user_id)
    group by 1, 2, 3
  ),
  c as (
    select
      -- Navegador com domínio aparece pelo site, não pelo executável.
      case when coalesce(g.dominio, '') <> '' then null else g.programa end as programa,
      nullif(g.dominio, '') as dominio,
      public.produtividade_classificar(g.user_id, g.programa, g.dominio) as classe,
      g.seg,
      g.user_id
    from g
  )
  select c.programa, c.dominio, c.classe, sum(c.seg)::bigint, count(distinct c.user_id)
  from c
  group by 1, 2, 3;
$$;

revoke all on function public.produtividade_classificar(uuid, text, text) from public, anon;
revoke all on function public.produtividade_resumo_dias(date, date) from public, anon;
revoke all on function public.produtividade_uso(date, date, uuid) from public, anon;
grant execute on function public.produtividade_classificar(uuid, text, text) to authenticated, service_role;
grant execute on function public.produtividade_resumo_dias(date, date) to authenticated;
grant execute on function public.produtividade_uso(date, date, uuid) to authenticated;

-- ------------------------------------------------------------- arquivamento
-- Chamado pelo cron produtividade-limpeza (service role): soma no resumo
-- diário os blocos anteriores a p_antes e os apaga, numa transação só.
-- p_antes é sempre a virada de um dia em Brasília, então um dia nunca é
-- arquivado pela metade.
create or replace function public.produtividade_arquivar(p_antes timestamptz)
returns bigint
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_apagados bigint;
begin
  insert into public.produtividade_resumo_diario (user_id, dia, no_expediente, tipo, programa, dominio, segundos)
  select
    bl.user_id,
    (bl.inicio at time zone 'America/Sao_Paulo')::date,
    (
      extract(isodow from (bl.inicio at time zone 'America/Sao_Paulo'))::smallint = any (cfg.expediente_dias)
      and (bl.inicio at time zone 'America/Sao_Paulo')::time >= cfg.expediente_inicio
      and (bl.inicio at time zone 'America/Sao_Paulo')::time < cfg.expediente_fim
    ),
    bl.tipo,
    coalesce(bl.programa, ''),
    coalesce(bl.dominio, ''),
    sum(extract(epoch from (bl.fim - bl.inicio)))::integer
  from public.produtividade_blocos bl
  cross join (select * from public.produtividade_configuracao limit 1) cfg
  where bl.inicio < p_antes
  group by 1, 2, 3, 4, 5, 6
  on conflict (user_id, dia, no_expediente, tipo, programa, dominio)
  do update set segundos = public.produtividade_resumo_diario.segundos + excluded.segundos;

  delete from public.produtividade_blocos where inicio < p_antes;
  get diagnostics v_apagados = row_count;
  return v_apagados;
end;
$$;
revoke all on function public.produtividade_arquivar(timestamptz) from public, anon, authenticated;
grant execute on function public.produtividade_arquivar(timestamptz) to service_role;

-- -------------------------------------------------------------- carga inicial
-- Ponto de partida; tudo editável em Produtividade → Categorias. O que não
-- está aqui cai na fila de não classificados (e não gera print).
insert into public.produtividade_regras (tipo, valor, classe) values
  ('dominio', 'somaintegrada.com.br', 'produtivo'),
  ('dominio', 'gov.br', 'produtivo'),
  ('dominio', 'prefeitura.rio', 'produtivo'),
  ('dominio', 'nibo.com.br', 'produtivo'),
  ('programa', 'excel', 'produtivo'),
  ('programa', 'winword', 'produtivo'),
  ('programa', 'outlook', 'produtivo'),
  ('programa', 'powerpnt', 'produtivo'),
  ('programa', 'acrobat', 'produtivo'),
  ('programa', 'acrord32', 'produtivo'),
  ('programa', 'explorer', 'neutro'),
  ('programa', 'searchhost', 'neutro'),
  ('programa', 'lockapp', 'neutro'),
  ('programa', '(sem janela)', 'neutro'),
  ('programa', '(privado)', 'neutro'),
  ('dominio', 'instagram.com', 'improdutivo'),
  ('dominio', 'facebook.com', 'improdutivo'),
  ('dominio', 'tiktok.com', 'improdutivo'),
  ('dominio', 'youtube.com', 'improdutivo'),
  ('dominio', 'x.com', 'improdutivo'),
  ('dominio', 'twitter.com', 'improdutivo'),
  ('dominio', 'twitch.tv', 'improdutivo'),
  ('dominio', 'kwai.com', 'improdutivo'),
  ('dominio', 'pinterest.com', 'improdutivo'),
  ('dominio', 'reddit.com', 'improdutivo'),
  ('dominio', 'netflix.com', 'improdutivo'),
  ('dominio', 'primevideo.com', 'improdutivo'),
  ('dominio', 'globoplay.globo.com', 'improdutivo'),
  ('dominio', 'disneyplus.com', 'improdutivo'),
  ('dominio', 'max.com', 'improdutivo'),
  ('dominio', 'mercadolivre.com.br', 'improdutivo'),
  ('dominio', 'shopee.com.br', 'improdutivo'),
  ('dominio', 'amazon.com.br', 'improdutivo'),
  ('dominio', 'aliexpress.com', 'improdutivo'),
  ('dominio', 'shein.com', 'improdutivo'),
  ('dominio', 'magazineluiza.com.br', 'improdutivo'),
  ('dominio', 'ge.globo.com', 'improdutivo'),
  ('dominio', 'bet365.com', 'improdutivo'),
  ('programa', 'robloxplayerbeta', 'improdutivo'),
  ('programa', 'steam', 'improdutivo'),
  ('programa', 'epicgameslauncher', 'improdutivo')
on conflict do nothing;

insert into public.produtividade_exclusoes (tipo, valor, ocultar, observacao) values
  -- Ferramenta de trabalho: registra normalmente, nunca captura.
  ('dominio', 'gov.br', false, 'e-CAC, Receita, eSocial, prefeituras'),
  -- Bancos e pagamentos: nem o endereço sai da máquina.
  ('dominio', 'itau.com.br', true, 'Banco'),
  ('dominio', 'bradesco.com.br', true, 'Banco'),
  ('dominio', 'bradesco', true, 'Banco (domínio próprio .bradesco)'),
  ('dominio', 'santander.com.br', true, 'Banco'),
  ('dominio', 'bb.com.br', true, 'Banco'),
  ('dominio', 'caixa.gov.br', true, 'Banco'),
  ('dominio', 'nubank.com.br', true, 'Banco'),
  ('dominio', 'bancointer.com.br', true, 'Banco'),
  ('dominio', 'inter.co', true, 'Banco'),
  ('dominio', 'c6bank.com.br', true, 'Banco'),
  ('dominio', 'sicoob.com.br', true, 'Banco'),
  ('dominio', 'sicredi.com.br', true, 'Banco'),
  ('dominio', 'btgpactual.com', true, 'Banco'),
  ('dominio', 'xpi.com.br', true, 'Corretora'),
  ('dominio', 'picpay.com', true, 'Pagamentos'),
  ('dominio', 'mercadopago.com.br', true, 'Pagamentos'),
  ('dominio', 'paypal.com', true, 'Pagamentos'),
  -- Saúde.
  ('dominio', 'unimed.coop.br', true, 'Saúde'),
  ('dominio', 'fleury.com.br', true, 'Saúde'),
  ('dominio', 'dasa.com.br', true, 'Saúde'),
  ('dominio', 'sulamerica.com.br', true, 'Saúde'),
  ('dominio', 'bradescosaude.com.br', true, 'Saúde'),
  ('dominio', 'amil.com.br', true, 'Saúde'),
  -- Senhas.
  ('dominio', 'bitwarden.com', true, 'Gerenciador de senhas'),
  ('dominio', '1password.com', true, 'Gerenciador de senhas'),
  ('dominio', 'lastpass.com', true, 'Gerenciador de senhas'),
  ('programa', 'bitwarden', true, 'Gerenciador de senhas'),
  ('programa', '1password', true, 'Gerenciador de senhas'),
  ('programa', 'keepass', true, 'Gerenciador de senhas'),
  ('programa', 'keepassxc', true, 'Gerenciador de senhas'),
  -- Janela anônima do Edge (o Chrome não marca o título; ver LEIAME do agente).
  ('titulo', 'inprivate', true, 'Janela anônima do Edge')
on conflict do nothing;
