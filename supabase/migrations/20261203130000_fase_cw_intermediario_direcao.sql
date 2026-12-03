-- Fase CW (complemento): notas marcadas com o cliente no campo
-- "intermediário" que ainda estão com direção indefinida (as de empresas com
-- CNPJ não passaram pela correção das notas de CPF) passam a nota tomada do
-- cliente, como a sincronização já faz daqui para a frente. Nota tomada não
-- entra no faturamento. Só mexe nas indefinidas.
update public.notas_distribuidas n
set direcao = 'entrada',
    tomador_cnpj = regexp_replace(coalesce(c.cpf, c.cnpj), '\D', '', 'g')
from public.companies c
where c.id = n.company_id
  and n.tomador_no_intermediario
  and n.direcao = 'indefinida'
  and n.tomador_cnpj is null
  and coalesce(c.cpf, c.cnpj) is not null;
