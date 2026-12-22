-- Conselho de Classe, passo Redução: nova situação A_FAZER ("Apta — ainda
-- não feito"): a equipe já conferiu que a empresa é apta, mas o pedido de
-- redução ainda não foi protocolado. A obrigação continua no passo Redução.
alter table public.legalizacao_ciclos
  drop constraint if exists legalizacao_ciclos_reducao_situacao_check;
alter table public.legalizacao_ciclos
  add constraint legalizacao_ciclos_reducao_situacao_check
  check (reducao_situacao in ('NAO_APTA', 'NAO_PEDIR', 'A_FAZER', 'PEDIDO', 'DEFERIDO', 'INDEFERIDO'));
