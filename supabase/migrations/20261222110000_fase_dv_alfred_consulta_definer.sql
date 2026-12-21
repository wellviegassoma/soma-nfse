-- Fase DV: fecha a brecha da consulta livre do Alfred (21/12/2026).
--
-- Na fase_du a função trocava de papel com set_config('role', 'alfred_leitor').
-- Teste de fuga mostrou que a própria consulta podia chamar
-- set_config('role', 'service_role') e, via query_to_xml, ler o cofre (o
-- modo só leitura segurou; só a leitura vazava).
--
-- Correção: a função passa a ser SECURITY DEFINER com dono alfred_leitor. Ela
-- já roda como o papel de leitura, e o Postgres proíbe trocar de papel dentro
-- de função security definer ("cannot set parameter role within
-- security-definer function") — inclusive pela consulta que ela executa.

grant alfred_leitor to postgres;               -- para poder passar a função a ele
grant create on schema public to alfred_leitor; -- exigido para ser dono (tirado logo abaixo)

create or replace function public.alfred_consulta_livre(consulta text, limite integer default 200)
returns jsonb
language plpgsql
security definer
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

  execute format(E'select coalesce(jsonb_agg(t), ''[]''::jsonb) from (select * from (\n%s\n) q limit %s) t', q, lim)
    into r;
  return r;
end;
$$;

alter function public.alfred_consulta_livre(text, integer) owner to alfred_leitor;
revoke create on schema public from alfred_leitor;

revoke all on function public.alfred_consulta_livre(text, integer) from public, anon, authenticated;
grant execute on function public.alfred_consulta_livre(text, integer) to service_role;

-- O servidor não precisa mais "virar" o papel de leitura.
revoke alfred_leitor from service_role;

comment on function public.alfred_consulta_livre(text, integer) is
  'Consulta livre só leitura do Alfred (docs/alfred-poderes.md, B). SECURITY DEFINER com dono alfred_leitor (sem troca de papel), transação read-only, sem colunas de segredo.';
