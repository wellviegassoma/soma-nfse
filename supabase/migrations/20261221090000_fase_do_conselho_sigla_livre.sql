-- Fase DO: conselho de classe com sigla livre (pedido de 21/12/2026).
--
-- A lista de conselhos era fixa (CRM, CRO, CREFITO… + "OUTRO" com nome
-- digitado). Conselho criado como "Outro" (CRC, CAU, CRECI…) ficava gravado
-- como OUTRO e não voltava como opção para as outras empresas, nem dava para
-- ter calendário dele. Agora a sigla é o próprio conselho, e a lista na tela
-- é a dos conhecidos + toda sigla já usada.

alter table public.empresa_conselhos drop constraint if exists empresa_conselhos_sigla_check;
alter table public.empresa_conselhos drop constraint if exists empresa_conselhos_outro;

-- Os "Outro" já criados viram a sigla digitada (CAU, CORE, CRECI, CRC…).
update public.empresa_conselhos
set sigla = upper(regexp_replace(nome_outro, '[^A-Za-z]', '', 'g')),
    nome_outro = null
where sigla = 'OUTRO'
  and length(regexp_replace(coalesce(nome_outro, ''), '[^A-Za-z]', '', 'g')) between 2 and 10;

alter table public.empresa_conselhos
  add constraint empresa_conselhos_sigla_formato check (sigla ~ '^[A-Z]{2,10}$');

comment on column public.empresa_conselhos.sigla is 'Sigla do conselho (CRM, CRO, CRC, CAU…), só letras maiúsculas. A lista da tela = conhecidos + siglas já usadas.';
comment on column public.empresa_conselhos.nome_outro is 'Legado: nome do conselho quando a sigla era OUTRO. Não é mais preenchido.';
