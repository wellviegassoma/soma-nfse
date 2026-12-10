-- Módulo Carnê-Leão (docs/carne-leao.md, aprovado em 10/12/2026).
--
-- Livro-caixa mensal dos clientes PF (companies.person_type = 'PF'): a equipe
-- anexa os documentos do mês, o Aslan (analista de IA) lê, classifica no
-- plano de contas SOMA e confere o mês; o sistema gera o CSV do bloco
-- Pagamentos do Carnê-Leão Web (eCAC). Rendimento NÃO é lançado aqui (vem do
-- Receita Saúde no eCAC) — só exibido a partir das notas emitidas.
--
-- Acesso por permissão própria (carne_leao.ver / carne_leao.editar), como o
-- IRPF: dado pessoal sensível (CPF, despesas pessoais).

insert into public.permissoes_catalogo (chave, modulo, escopo, irreversivel, ordem)
values
  ('carne_leao.ver', 'carne_leao', 'GLOBAL', false, 190),
  ('carne_leao.editar', 'carne_leao', 'GLOBAL', false, 191)
on conflict (chave) do nothing;

-- ---------------------------------------------------------------- clientes
-- Configuração por cliente PF. Sem linha = participa com o padrão.
create table if not exists public.carne_leao_clientes (
  company_id uuid primary key references public.companies(id) on delete cascade,
  participa boolean not null default true,
  codigo_ocupacao text check (codigo_ocupacao ~ '^\d{3}$'),
  responsavel_id uuid references public.profiles(id) on delete set null,
  observacoes text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create trigger carne_leao_clientes_set_updated_at before update on public.carne_leao_clientes
  for each row execute function public.set_updated_at();

-- ---------------------------------------------------------- plano de contas
-- Plano ÚNICO da SOMA: as contas oficiais da Receita (P10/P11), as contas
-- próprias SOMA (criadas no eCAC de cada cliente sempre na mesma ordem, a
-- partir de 01.00015), "Fora do livro-caixa" (pessoal, não exporta) e as
-- contas 99 de dúvida. A IA classifica sempre aqui; o código do eCAC de cada
-- cliente sai do de-para (ou do padrão).
create table if not exists public.carne_leao_contas (
  id uuid primary key default gen_random_uuid(),
  chave text not null unique,
  descricao text not null,
  lista text not null check (lista in ('P10', 'P11', 'FORA')),
  codigo_ecac text check (codigo_ecac ~ '^\d{2}\.\d{5}$'),
  oficial boolean not null default false,
  ordem int not null default 0,
  dica text, -- exemplos para a IA ("Caçula, papelaria"; "Drogaria: insumo clínico")
  ativa boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check ((lista = 'FORA') = (codigo_ecac is null))
);
create trigger carne_leao_contas_set_updated_at before update on public.carne_leao_contas
  for each row execute function public.set_updated_at();

create table if not exists public.carne_leao_depara (
  company_id uuid not null references public.companies(id) on delete cascade,
  conta_id uuid not null references public.carne_leao_contas(id) on delete cascade,
  -- null = a conta NÃO existe no eCAC desse cliente (precisa criar).
  codigo_ecac text check (codigo_ecac ~ '^\d{2}\.\d{5}$'),
  origem text not null default 'MANUAL' check (origem in ('MANUAL', 'PRINT_IA')),
  updated_by uuid references public.profiles(id) on delete set null,
  updated_at timestamptz not null default now(),
  primary key (company_id, conta_id)
);

-- ------------------------------------------------------------- competências
create table if not exists public.carne_leao_competencias (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies(id) on delete cascade,
  competencia text not null check (competencia ~ '^\d{4}-(0[1-9]|1[0-2])$'),
  origem text not null default 'SISTEMA' check (origem in ('SISTEMA', 'HISTORICO')),
  sem_movimento boolean not null default false,
  notas_puxadas_em timestamptz,
  aslan_conferido_em timestamptz,
  aslan_modelo text,
  aslan_custo_usd numeric(10,5),
  aslan_resumo jsonb, -- { resumo, faltando: [...], ajustes: n }
  analisado_por uuid references public.profiles(id) on delete set null,
  analisado_em timestamptz,
  exportado_por uuid references public.profiles(id) on delete set null,
  exportado_em timestamptz,
  lancado_por uuid references public.profiles(id) on delete set null,
  lancado_em timestamptz,
  -- Muda a cada arquivo/lançamento: a rotina só reconfere o que mudou.
  alterado_em timestamptz not null default now(),
  observacoes text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (company_id, competencia)
);
create index if not exists carne_leao_competencias_comp_idx on public.carne_leao_competencias(competencia);
create trigger carne_leao_competencias_set_updated_at before update on public.carne_leao_competencias
  for each row execute function public.set_updated_at();

-- ----------------------------------------------------------------- arquivos
create table if not exists public.carne_leao_arquivos (
  id uuid primary key default gen_random_uuid(),
  competencia_id uuid not null references public.carne_leao_competencias(id) on delete cascade,
  origem text not null default 'UPLOAD' check (origem in ('UPLOAD', 'BUSCA_NOTAS', 'WHATSAPP', 'HISTORICO')),
  -- Pathname no Blob nunca leva CPF nem nome (carne-leao/<uuid>.<ext>).
  blob_pathname text,
  nota_distribuida_id uuid references public.notas_distribuidas(id) on delete set null,
  nome_arquivo text not null,
  mime text,
  tamanho int,
  sha256 text,
  status text not null default 'ENVIADO' check (status in ('ENVIADO', 'LENDO', 'LIDO', 'ERRO', 'IGNORADO')),
  tipo_documento text,
  observacao_ia text,
  ia_modelo text,
  ia_custo_usd numeric(10,5),
  ia_resposta jsonb,
  erro text,
  uploaded_by uuid references public.profiles(id) on delete set null,
  lido_em timestamptz,
  created_at timestamptz not null default now(),
  check (blob_pathname is not null or nota_distribuida_id is not null or origem = 'HISTORICO')
);
create index if not exists carne_leao_arquivos_comp_idx on public.carne_leao_arquivos(competencia_id, created_at);
create index if not exists carne_leao_arquivos_status_idx on public.carne_leao_arquivos(status) where status in ('ENVIADO', 'LENDO');
create unique index if not exists carne_leao_arquivos_sha_idx on public.carne_leao_arquivos(competencia_id, sha256) where sha256 is not null;
create unique index if not exists carne_leao_arquivos_nota_idx on public.carne_leao_arquivos(competencia_id, nota_distribuida_id) where nota_distribuida_id is not null;

-- -------------------------------------------------------------- lançamentos
create table if not exists public.carne_leao_lancamentos (
  id uuid primary key default gen_random_uuid(),
  competencia_id uuid not null references public.carne_leao_competencias(id) on delete cascade,
  arquivo_id uuid references public.carne_leao_arquivos(id) on delete set null,
  data date not null,
  valor numeric(14,2) not null check (valor > 0),
  multa numeric(14,2),
  juros numeric(14,2),
  descricao text not null,
  contraparte_nome text,
  contraparte_documento text, -- só dígitos
  em_nome_de text check (em_nome_de in ('CPF_CLIENTE', 'CNPJ_CLIENTE', 'TERCEIRO', 'NAO_IDENTIFICADO')),
  conta_id uuid references public.carne_leao_contas(id) on delete set null,
  -- Código já gravado (histórico importado do eCAC), quando não há conta SOMA equivalente.
  codigo_ecac_historico text,
  origem text not null default 'IA' check (origem in ('IA', 'REGRA', 'MANUAL', 'HISTORICO')),
  confianca text check (confianca in ('ALTA', 'MEDIA', 'BAIXA')),
  justificativa text,
  alertas jsonb not null default '[]'::jsonb, -- [{ codigo, mensagem }]
  situacao text not null default 'PENDENTE' check (situacao in (
    'PENDENTE', 'CONFIRMADO_REGRA', 'CONFIRMADO_IA', 'CONFIRMADO_EQUIPE', 'DESCARTADO', 'HISTORICO'
  )),
  sugestao jsonb, -- o que o Aslan propõe numa pendência: { conta_chave, motivo }
  regra_id uuid,
  confirmado_por uuid references public.profiles(id) on delete set null,
  confirmado_em timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists carne_leao_lancamentos_comp_idx on public.carne_leao_lancamentos(competencia_id, data);
create index if not exists carne_leao_lancamentos_arquivo_idx on public.carne_leao_lancamentos(arquivo_id);
create trigger carne_leao_lancamentos_set_updated_at before update on public.carne_leao_lancamentos
  for each row execute function public.set_updated_at();

-- ------------------------------------------------------------------- regras
-- O que a equipe ensina: aplicada antes da IA, sem custo.
create table if not exists public.carne_leao_regras (
  id uuid primary key default gen_random_uuid(),
  company_id uuid references public.companies(id) on delete cascade, -- null = todos os clientes
  contraparte_documento text,
  nome_contem text,
  valor numeric(14,2),
  conta_id uuid not null references public.carne_leao_contas(id) on delete cascade,
  descricao text,
  usos int not null default 0,
  ativa boolean not null default true,
  criada_por uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  check (contraparte_documento is not null or nome_contem is not null)
);
create index if not exists carne_leao_regras_company_idx on public.carne_leao_regras(company_id) where ativa;

alter table public.carne_leao_lancamentos
  add constraint carne_leao_lancamentos_regra_fk foreign key (regra_id) references public.carne_leao_regras(id) on delete set null;

-- ------------------------------------------------------------------ eventos
create table if not exists public.carne_leao_eventos (
  id uuid primary key default gen_random_uuid(),
  competencia_id uuid not null references public.carne_leao_competencias(id) on delete cascade,
  user_id uuid references public.profiles(id) on delete set null,
  tipo text not null, -- UPLOAD, LEITURA, NOTAS, ASLAN, CORRECAO, REGRA, EXPORTACAO, LANCADO, HISTORICO, ANALISADO
  descricao text not null,
  dados jsonb,
  created_at timestamptz not null default now()
);
create index if not exists carne_leao_eventos_comp_idx on public.carne_leao_eventos(competencia_id, created_at);

-- -------------------------------------------------------------------- RLS
do $$
declare t text;
begin
  foreach t in array array[
    'carne_leao_clientes', 'carne_leao_contas', 'carne_leao_depara', 'carne_leao_competencias',
    'carne_leao_arquivos', 'carne_leao_lancamentos', 'carne_leao_regras', 'carne_leao_eventos'
  ] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('drop policy if exists %I on public.%I', t || '_ler', t);
    execute format('drop policy if exists %I on public.%I', t || '_escrever', t);
    execute format(
      'create policy %I on public.%I for select using ((select public.tem_permissao(''carne_leao.ver'')))',
      t || '_ler', t
    );
    execute format(
      'create policy %I on public.%I for all using ((select public.tem_permissao(''carne_leao.editar''))) with check ((select public.tem_permissao(''carne_leao.editar'')))',
      t || '_escrever', t
    );
  end loop;
end $$;

-- ---------------------------------------------------------- plano SOMA (seed)
-- Oficiais: manual do Carnê-Leão (gov.br/receitafederal, "Códigos de
-- pagamentos no plano de contas"). SOMA 01.00015–30: as contas próprias já
-- usadas no Projeto "Carnê-Leão" (ago/2026), mesma ordem.
insert into public.carne_leao_contas (chave, descricao, lista, codigo_ecac, oficial, ordem, dica) values
  ('agua', 'Água do escritório/consultório', 'P10', '01.00001', true, 1, null),
  ('aluguel', 'Aluguel do escritório/consultório', 'P10', '01.00002', true, 2, 'Recibo de aluguel da sala/consultório, imobiliária'),
  ('condominio', 'Condomínio do escritório/consultório', 'P10', '01.00003', true, 3, null),
  ('conselho', 'Contribuições obrigatórias a entidades de classe', 'P10', '01.00004', true, 4, 'Anuidade CRM, CRO, CREFITO, CRP, CRFa'),
  ('copias', 'Cópia e autenticação de documentos', 'P10', '01.00005', true, 5, 'Cartório: cópia, autenticação'),
  ('emolumentos', 'Emolumentos pagos a terceiros', 'P10', '01.00006', true, 6, null),
  ('energia', 'Energia do escritório/consultório', 'P10', '01.00007', true, 7, 'Enel, Light, Energisa'),
  ('gas', 'Gás do escritório/consultório', 'P10', '01.00008', true, 8, null),
  ('iptu_consultorio', 'IPTU do escritório/consultório quando pago pelo contribuinte', 'P10', '01.00009', true, 9, null),
  ('iss', 'ISS', 'P10', '01.00010', true, 10, 'ISS da atividade, taxa de ISS fixo do autônomo'),
  ('limpeza', 'Material de conservação e limpeza do escritório/consultório', 'P10', '01.00011', true, 11, 'Produtos e serviço de limpeza do consultório'),
  ('material_escritorio', 'Material de escritório', 'P10', '01.00012', true, 12, 'Papelaria, Caçula, Kalunga'),
  ('folha', 'Remuneração paga a terceiros, com vínculo empregatício, INSS e FGTS', 'P10', '01.00013', true, 13, 'Salário de secretária/assistente com carteira, guia INSS/FGTS do empregado'),
  ('telefone', 'Telefone do escritório/consultório', 'P10', '01.00014', true, 14, null),
  ('soma_material_odonto', 'Material de uso e consumo - Odonto', 'P10', '01.00015', false, 15, 'Distribuidoras com "Dental" no nome, material odontológico'),
  ('soma_servicos', 'Serviços prestados', 'P10', '01.00016', false, 16, 'Serviço de terceiro (PF ou PJ) ligado à atividade, sem conta mais específica'),
  ('soma_internet', 'Internet', 'P10', '01.00017', false, 17, 'Provedor de internet do consultório'),
  ('soma_uso_consumo', 'Uso e Consumo', 'P10', '01.00018', false, 18, 'Itens de consumo do consultório (copa, descartáveis gerais)'),
  ('soma_laboratorio', 'Laboratório de prótese', 'P10', '01.00019', false, 19, 'Laboratório de prótese dentária'),
  ('soma_software', 'Sistemas/Software', 'P10', '01.00020', false, 20, 'Sistema de agenda/prontuário, assinatura de software'),
  ('soma_marketing', 'Marketing', 'P10', '01.00021', false, 21, 'Anúncios, agência, site'),
  ('soma_contador', 'Contador', 'P10', '01.00022', false, 22, 'Honorários contábeis (SOMA)'),
  ('soma_associacao', 'Associação', 'P10', '01.00023', false, 23, 'Associação/sociedade profissional não obrigatória'),
  ('soma_residuos', 'Coleta de resíduos', 'P10', '01.00024', false, 24, 'Coleta de lixo hospitalar/infectante'),
  ('soma_alvara', 'Alvará', 'P10', '01.00025', false, 25, 'Taxa de alvará da prefeitura'),
  ('soma_vigilancia', 'Vigilância sanitária', 'P10', '01.00026', false, 26, 'Taxa/licença da vigilância sanitária'),
  ('soma_locacao_equip', 'Locação de máquinas e equipamentos', 'P10', '01.00027', false, 27, 'Locação de equipamento por procedimento/mês (não é compra nem leasing)'),
  ('soma_assistente', 'Assistente administrativo', 'P10', '01.00028', false, 28, 'Assistente sem vínculo (autônomo)'),
  ('soma_seguro', 'Seguro', 'P10', '01.00029', false, 29, 'Seguro de responsabilidade civil profissional, seguro do consultório'),
  ('soma_material_clinico', 'Material de uso e consumo (genérico)', 'P10', '01.00030', false, 30, 'Insumo clínico consumível: luva, agulha, seringa, gaze, medicamento usado em paciente (drogaria)'),
  ('duvida_p10', 'Dedutível — conta a definir no eCAC', 'P10', '01.00099', false, 99, 'Só quando é dedutível mas nenhuma conta serve'),
  ('aplicacao_capital', 'Aplicação de capital', 'P11', '01.00001', true, 101, null),
  ('aquisicao_computador', 'Aquisição de computador', 'P11', '01.00002', true, 102, null),
  ('aquisicao_telefone', 'Aquisição de linha telefônica/aparelho telefônico', 'P11', '01.00003', true, 103, 'Celular novo, parcela de aparelho'),
  ('aquisicao_equipamento', 'Aquisição de máquina e equipamento', 'P11', '01.00004', true, 104, 'Equipamento/bem durável, mobiliário'),
  ('leasing', 'Arrendamento mercantil (leasing)', 'P11', '01.00005', true, 105, null),
  ('carne_leao_pago', 'Carnê-leão pago', 'P11', '01.00006', true, 106, 'DARF 0190'),
  ('combustivel', 'Combustível', 'P11', '01.00007', true, 107, null),
  ('reforma', 'Conservação e reforma do imóvel do contribuinte', 'P11', '01.00008', true, 108, 'Obra, pintura, espelho, reparo no imóvel'),
  ('depreciacao', 'Depreciação de instalações e equipamentos', 'P11', '01.00009', true, 109, null),
  ('locomocao', 'Despesas de locomoção e transporte', 'P11', '01.00010', true, 110, 'Uber, táxi, passagem'),
  ('livros', 'Enciclopédia/livros/revistas', 'P11', '01.00011', true, 111, null),
  ('estacionamento', 'Estacionamento', 'P11', '01.00012', true, 112, null),
  ('iptu_residencial', 'IPTU de imóvel residencial', 'P11', '01.00013', true, 113, null),
  ('manutencao_veiculo', 'Manutenção do veículo', 'P11', '01.00014', true, 114, null),
  ('imposto_complementar', 'Imposto complementar pago', 'P11', '01.00015', true, 115, 'DARF de IRPF pago na DRF'),
  ('seguro_vida', 'Seguro de vida', 'P11', '01.00016', true, 116, null),
  ('seguro_residencial', 'Seguro de imóvel residencial', 'P11', '01.00017', true, 117, null),
  ('seguro_carro', 'Seguro de carro', 'P11', '01.00018', true, 118, null),
  ('duvida_p11', 'Não dedutível — conta a definir no eCAC', 'P11', '01.00099', false, 199, 'Só quando é não dedutível mas nenhuma conta serve'),
  ('fora', 'Fora do livro-caixa (despesa pessoal)', 'FORA', null, false, 900, 'Mercado, padaria, filhos, cosmético, uso pessoal: não vai para o eCAC')
on conflict (chave) do nothing;
