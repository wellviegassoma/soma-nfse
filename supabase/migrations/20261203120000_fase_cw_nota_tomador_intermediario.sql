-- Fase CW: alerta de nota com o tomador no campo "intermediário" (pedido de
-- 03/12/2026). Alguns prestadores emitem a NFS-e sem tomador e põem o
-- cliente (pessoa física de Livro Caixa/CEI) em infDPS > interm. O sistema
-- passa a contar como nota tomada do cliente, mas a nota está errada e o
-- prestador deveria corrigir: a nota fica marcada e aparece num alerta na
-- tela Fechamento até ser cancelada/substituída ou alguém dispensar.
alter table public.notas_distribuidas
  add column if not exists tomador_no_intermediario boolean not null default false,
  add column if not exists alerta_intermediario_dispensado_em timestamptz,
  add column if not exists alerta_intermediario_dispensado_por uuid references public.profiles(id) on delete set null;

-- Notas já gravadas: sem bloco <toma> e com o documento da empresa dentro de <interm>.
update public.notas_distribuidas n
set tomador_no_intermediario = true
from public.companies c
where c.id = n.company_id
  and n.xml is not null
  and n.xml !~ '<toma[ >]'
  and coalesce(c.cpf, c.cnpj) is not null
  and strpos(
        substring(n.xml from '<interm[ >].*?</interm>'),
        '>' || regexp_replace(coalesce(c.cpf, c.cnpj), '\D', '', 'g') || '<'
      ) > 0;

create index if not exists notas_distribuidas_tomador_intermediario_idx
  on public.notas_distribuidas (company_id)
  where tomador_no_intermediario and alerta_intermediario_dispensado_em is null;
