-- Fase DU: consulta livre do Alfred (20/12/2026) — docs/alfred-poderes.md, B.
--
-- O Alfred (só pelo número do Wellington) escreve um SELECT e o banco roda:
--   • com o papel alfred_leitor, que só tem SELECT nas tabelas de public
--     liberadas e NUNCA nas colunas de segredo (senha, credencial, arquivo
--     cifrado, QR de pareamento) nem nas tabelas de cofre/credenciais/conexões;
--     auth, storage e vault ficam fora (sem USAGE);
--   • em transação SÓ LEITURA (nenhuma escrita passa, nem por função);
--   • uma consulta por vez, só SELECT/WITH, com limite de linhas.
-- Só o service_role (o servidor) chama a função.
--
-- Tabela nova não entra sozinha: rode de novo o bloco "Permissões" (é idempotente).

do $$
begin
  if not exists (select 1 from pg_roles where rolname = 'alfred_leitor') then
    create role alfred_leitor nologin noinherit;
  end if;
end $$;

grant alfred_leitor to service_role;
grant usage on schema public to alfred_leitor;

-- Permissões --------------------------------------------------------------------
do $$
declare
  t record;
  cols text;
  segredo text := '(senha|password|encrypted|cifrad|secret|token_acesso|chave_privada|qr_code|cookie)';
  fora text[] := array['senhas_cofre', 'petropolis_credenciais', 'atendimento_conexoes'];
begin
  for t in
    select c.relname, c.relrowsecurity
    from pg_class c join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public' and c.relkind in ('r', 'p')
  loop
    execute format('revoke all on public.%I from alfred_leitor', t.relname);
    execute format('drop policy if exists alfred_leitor_le on public.%I', t.relname);
    continue when t.relname = any (fora);

    select string_agg(format('%I', a.attname), ', ' order by a.attnum)
      into cols
      from pg_attribute a
      join pg_class c on c.oid = a.attrelid
      join pg_namespace n on n.oid = c.relnamespace
     where n.nspname = 'public' and c.relname = t.relname
       and a.attnum > 0 and not a.attisdropped
       and a.attname !~* segredo;
    continue when cols is null;

    execute format('grant select (%s) on public.%I to alfred_leitor', cols, t.relname);
    if t.relrowsecurity then
      execute format('create policy alfred_leitor_le on public.%I for select to alfred_leitor using (true)', t.relname);
    end if;
  end loop;
end $$;

-- A função ------------------------------------------------------------------------
create or replace function public.alfred_consulta_livre(consulta text, limite integer default 200)
returns jsonb
language plpgsql
security invoker
set search_path = public
as $$
declare
  q text := btrim(coalesce(consulta, ''));
  lim integer := least(greatest(coalesce(limite, 200), 1), 500);
  r jsonb;
begin
  q := regexp_replace(q, ';\s*$', '');
  if q = '' then raise exception 'Consulta vazia.'; end if;
  if position(';' in q) > 0 then raise exception 'Uma consulta por vez (sem ";").'; end if;
  if q !~* '^\s*(select|with)\s' then raise exception 'Só consultas de leitura (SELECT ou WITH).'; end if;

  perform set_config('transaction_read_only', 'on', true);
  perform set_config('statement_timeout', '8000', true);
  perform set_config('role', 'alfred_leitor', true);

  execute format(E'select coalesce(jsonb_agg(t), ''[]''::jsonb) from (select * from (\n%s\n) q limit %s) t', q, lim)
    into r;
  return r;
end;
$$;

revoke all on function public.alfred_consulta_livre(text, integer) from public, anon, authenticated;
grant execute on function public.alfred_consulta_livre(text, integer) to service_role;

comment on function public.alfred_consulta_livre(text, integer) is
  'Consulta livre só leitura do Alfred (docs/alfred-poderes.md, B). Papel alfred_leitor, transação read-only, sem colunas de segredo.';
