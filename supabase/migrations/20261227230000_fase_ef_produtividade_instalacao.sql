-- Produtividade, fase 4 (docs/produtividade.md): instalação por código.
--
-- Em vez de copiar um config.json com o token, o sócio gera no painel um
-- código curto (8 caracteres, 30 minutos, uso único). O instalador troca o
-- código pelo token em /api/produtividade/parear. O banco guarda só o
-- SHA-256 do código, como já faz com o token.
--
-- Aplicar com: npx supabase db query --remote --yes -f <este arquivo> (dentro de begin/commit).

alter table public.produtividade_dispositivos
  add column if not exists codigo_hash text,
  add column if not exists codigo_expira timestamptz;

create unique index if not exists produtividade_dispositivos_codigo_idx
  on public.produtividade_dispositivos(codigo_hash) where codigo_hash is not null;
