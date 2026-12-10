-- Fase DA — CNPJ técnico de cliente pessoa física.
--
-- Com a reforma tributária (EC 132 / LC 214), a pessoa física que vira
-- contribuinte de CBS/IBS recebe uma inscrição no CNPJ só para isso (não
-- vira empresa). Guardamos esse número ao lado do CPF, que continua sendo o
-- documento fiscal do cliente PF (NFS-e, buscas, auditoria).
--
-- Formato do CNPJ alfanumérico (IN RFB 2.229/2024): 12 posições [0-9A-Z] +
-- 2 dígitos verificadores, sem máscara e em maiúsculas. O DV é conferido no
-- app. Só pessoa física; PJ continua com o CNPJ em `cnpj`.

alter table public.companies
  add column if not exists cnpj_tecnico text;

alter table public.companies
  drop constraint if exists companies_cnpj_tecnico_key,
  add constraint companies_cnpj_tecnico_key unique (cnpj_tecnico);

alter table public.companies
  drop constraint if exists companies_cnpj_tecnico_formato,
  add constraint companies_cnpj_tecnico_formato check (
    cnpj_tecnico is null
    or (person_type = 'PF' and cnpj_tecnico ~ '^[0-9A-Z]{12}[0-9]{2}$')
  );

comment on column public.companies.cnpj_tecnico is
  'CNPJ técnico (reforma tributária) de cliente pessoa física, sem máscara. Só PF; o CPF segue como documento fiscal.';
