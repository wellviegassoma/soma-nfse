-- Reforma Tributária: marca que a análise (imagem + texto) já foi enviada ao
-- cliente. Vale para qualquer análise salva (com ou sem mudança). Null = ainda
-- não enviada. Separa na carteira quem falta comunicar de quem já recebeu.

alter table public.reforma_analises
  add column if not exists comunicado_enviado_em timestamptz,
  add column if not exists comunicado_enviado_por uuid references public.profiles(id) on delete set null;

comment on column public.reforma_analises.comunicado_enviado_em is
  'Quando a análise (imagem + texto) foi enviada ao cliente. Null = ainda não enviada.';
