-- Fase BY: "Regularizado, tirar alerta" no alerta de CNPJ fora de ATIVA
-- (pedido de 01/12/2026). A BrasilAPI espelha os dados abertos do CNPJ, que
-- levam semanas para mostrar uma regularização (ORAN: regularizada e ainda
-- SUSPENSA na BrasilAPI). A equipe confirma com o que foi feito; o alerta some
-- enquanto a BrasilAPI mostrar a MESMA situação e data. Se aparecer outra
-- situação ou outra data, o alerta volta.
alter table public.cnpj_situacoes
  add column if not exists alerta_dispensado_em timestamptz,
  add column if not exists alerta_dispensado_por uuid references public.profiles(id) on delete set null,
  add column if not exists alerta_dispensado_obs text,
  add column if not exists alerta_dispensado_situacao text,
  add column if not exists alerta_dispensado_data date;
