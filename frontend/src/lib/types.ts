export type UserRole =
  | "SUPER_ADMIN"
  | "ADMIN_SOMA"
  | "ADMIN_CLIENTE"
  | "EMISSOR"
  | "ANALISTA_LEGALIZACAO"
  | "ANALISTA_CONTABIL"
  | "ANALISTA_FINANCEIRO"
  | "ANALISTA_ATENDIMENTO";

export const ROLE_LABELS: Record<UserRole, string> = {
  SUPER_ADMIN: "Super Admin",
  ADMIN_SOMA: "Administrador SOMA",
  ADMIN_CLIENTE: "Administrador Cliente",
  EMISSOR: "Emissor",
  ANALISTA_LEGALIZACAO: "Analista de Legalização",
  ANALISTA_CONTABIL: "Analista Contábil",
  ANALISTA_FINANCEIRO: "Analista Financeiro",
  ANALISTA_ATENDIMENTO: "Analista de Atendimento",
};

export type TaxRegime = "SIMPLES_NACIONAL" | "LUCRO_PRESUMIDO" | "LUCRO_REAL" | "IMUNE_ISENTO";

export const TAX_REGIME_LABELS: Record<TaxRegime, string> = {
  SIMPLES_NACIONAL: "Simples Nacional",
  LUCRO_PRESUMIDO: "Lucro Presumido",
  LUCRO_REAL: "Lucro Real",
  IMUNE_ISENTO: "Imune/Isento",
};

export type NfseAmbiente = "HOMOLOGACAO" | "PRODUCAO";

export const AMBIENTE_LABELS: Record<NfseAmbiente, string> = {
  HOMOLOGACAO: "Homologação",
  PRODUCAO: "Produção",
};

// regEspTrib — domínio do layout NFS-e Nacional.
export const REGIME_ESPECIAL_LABELS: Record<number, string> = {
  0: "Nenhum",
  1: "Ato Cooperado (Cooperativa)",
  2: "Estimativa",
  3: "Microempresa Municipal",
  4: "Notário ou Registrador",
  5: "Profissional Autônomo",
  6: "Sociedade de Profissionais",
};

export type CustomerType = "PF" | "PJ";

export type IssTipo = "PERCENTUAL" | "FIXO";

export const ISS_TIPO_LABELS: Record<IssTipo, string> = {
  PERCENTUAL: "Percentual (% sobre a receita)",
  FIXO: "Fixo (sociedade uniprofissional)",
};

export type Company = {
  id: string;
  organization_id: string;
  person_type: CustomerType;
  cnpj: string | null;
  cpf: string | null;
  /** CNPJ técnico (reforma tributária) — só pessoa física, sem máscara. */
  cnpj_tecnico?: string | null;
  legal_name: string;
  trade_name: string | null;
  codigo_cliente: string | null;
  created_at: string;
  municipal_registration: string | null;
  inscricao_estadual?: string | null;
  data_abertura: string | null;
  tax_regime: TaxRegime | null;
  cnae: string | null;
  municipality_ibge_code: string | null;
  petropolis_cmc: string | null;
  municipality_name: string | null;
  state: string | null;
  address_street: string | null;
  address_number: string | null;
  address_complement: string | null;
  address_neighborhood: string | null;
  address_zip: string | null;
  nfse_ambiente: NfseAmbiente;
  dps_series: string;
  dps_next_number: number;
  regime_especial_tributacao: number;
  allow_retroactive_emission: boolean;
  sujeito_fator_r: boolean;
  irpj_csll_apuracao_mensal: boolean;
  equiparacao_hospitalar: boolean;
  responsavel_contabil_id?: string | null;
  responsavel_fiscal_id?: string | null;
  responsavel_dp_id?: string | null;
  responsavel_legalizacao_id?: string | null;
  iss_aliquota_padrao: number | null;
  iss_tipo: IssTipo;
  iss_valor_fixo_profissional: number | null;
  iss_quantidade_profissionais: number | null;
  ativa: boolean;
  data_encerramento_soma: string | null;
};

export type Organization = {
  id: string;
  name: string;
  created_at: string;
};

export type CompanyAccess = {
  company_id: string;
  permissoes: import("@/lib/permissoes/catalogo").Permissao[];
  company: Company;
};

export type Profile = {
  id: string;
  full_name: string | null;
  email: string | null;
};

export type CertificateMeta = {
  id: string;
  company_id: string;
  fingerprint: string;
  expires_at: string;
  created_at: string;
};

export type LegalizacaoTipoDocumento = {
  id: string;
  nome: string;
  ativo: boolean;
};

export type LegalizacaoDocumento = {
  id: string;
  company_id: string;
  tipo_id: string;
  data_vencimento: string | null; // null = validade indeterminada
  blob_url: string;
  blob_pathname: string;
  nome_arquivo: string;
  created_at: string;
};

export type ExtratoContaBancaria = {
  id: string;
  company_id: string;
  banco: string;
  agencia: string;
  conta: string;
  ativo: boolean;
};

export type ExtratoMensal = {
  id: string;
  conta_id: string;
  competencia: string;
  entregue: boolean;
  blob_url: string | null;
  blob_pathname: string | null;
  nome_arquivo: string | null;
};

export type Service = {
  id: string;
  company_id: string;
  name: string;
  description: string | null;
  national_tax_code: string | null;
  municipal_tax_code: string | null;
  nbs: string | null;
  iss_rate: number | null;
  percentual_total_tributos_federal: number | null;
  percentual_total_tributos_estadual: number | null;
  percentual_total_tributos_municipal: number | null;
  cst_pis_cofins: string | null;
  aliquota_pis: number | null;
  aliquota_cofins: number | null;
  retencao_pis_cofins_csll_aliquota: number | null;
  retencao_irrf_aliquota: number | null;
  tipo_retencao_issqn: number;
  active: boolean;
  atividade_simples_nacional: string | null;
  ibscbs_cst?: string | null;
  ibscbs_cclasstrib?: string | null;
  ibscbs_cind_op?: string | null;
};

// tpRetISSQN — domínio do layout NFS-e Nacional.
export const RETENCAO_ISSQN_LABELS: Record<number, string> = {
  1: "Não retido (prestador recolhe)",
  2: "Retido pelo tomador",
  3: "Retido pelo intermediário",
};

export type ServicePublic = {
  id: string;
  name: string;
  description: string | null;
  active: boolean;
};

export type DpsStatus = "ACCEPTED" | "REJECTED";

export type DpsListItem = {
  id: string;
  numero_dps: number;
  serie: string;
  valor: number;
  data_competencia: string;
  status: DpsStatus;
  created_at: string;
  customer: { name: string } | null;
  service: { name: string } | null;
  nfse:
    | { access_key: string | null; status: string }
    | { access_key: string | null; status: string }[]
    | null;
};

export type Customer = {
  id: string;
  company_id: string;
  type: CustomerType;
  cpf_cnpj: string | null;
  name: string;
  email: string | null;
  phone: string | null;
  municipal_registration: string | null;
  inscricao_estadual?: string | null;
  zip_code: string | null;
  address: string | null;
  number: string | null;
  complement: string | null;
  district: string | null;
  city: string | null;
  state: string | null;
};

export type PrecificacaoParametros = {
  id: string;
  company_id: string;
  carga_horaria_mensal: number;
  aliquota_imposto: number;
  taxa_cartao: number;
  desconto_padrao: number;
};

export type PrecificacaoCustoFixo = {
  id: string;
  company_id: string;
  descricao: string;
  valor_mensal: number;
  ativo: boolean;
};

export type PrecificacaoInsumo = {
  id: string;
  company_id: string;
  nome: string;
  unidade_compra: string | null;
  quantidade_por_compra: number;
  valor_compra: number;
  observacoes: string | null;
};

export type PrecificacaoProcedimentoInsumo = {
  id: string;
  procedimento_id: string;
  insumo_id: string;
  quantidade: number;
};

export type PrecificacaoProcedimento = {
  id: string;
  company_id: string;
  nome: string;
  especialidade: string | null;
  tempo_atendimento_horas: number;
  preco_venda: number;
  custo_laboratorio: number;
  honorario_profissional_fixo: number;
  percentual_retrabalho: number;
  ativo: boolean;
};

export type PrecificacaoProcedimentoComReceita = PrecificacaoProcedimento & {
  itens: (PrecificacaoProcedimentoInsumo & { insumo: PrecificacaoInsumo })[];
};

// Biblioteca de modelos ("SOMA Odontologia" etc.) — não são escopados por
// empresa; qualquer empresa pode importar uma cópia editável pro próprio
// catálogo (ver lib/actions/precificacao-modelos.ts: importarModelo).
export type PrecificacaoModelo = {
  id: string;
  nome: string;
  especialidade: string | null;
  descricao: string | null;
  ativo: boolean;
};

export type PrecificacaoModeloComContagem = PrecificacaoModelo & {
  totalInsumos: number;
  totalProcedimentos: number;
};

export type PrecificacaoModeloInsumo = {
  id: string;
  modelo_id: string;
  nome: string;
  unidade_compra: string | null;
  quantidade_por_compra: number;
  valor_compra: number;
  observacoes: string | null;
};

export type PrecificacaoModeloProcedimento = {
  id: string;
  modelo_id: string;
  nome: string;
  especialidade: string | null;
  tempo_atendimento_horas: number;
  preco_venda: number;
  custo_laboratorio: number;
  honorario_profissional_fixo: number;
  percentual_retrabalho: number;
  ativo: boolean;
};
