# NF-e de compra (mercadoria) — briefing

Status: **implementado, aguardando publicação** (14/12/2026). Decisões do Wellington em
14/12: ciência da operação em **todas** as notas; etiqueta colorida por tipo de compra;
controle da busca visível (painel por empresa + histórico + interruptor da rotina).

## O que foi construído

- `backend/nfe_distribuicao.py` + rotas `/nfe/distribuicao` e `/nfe/ciencia` (SOAP com o A1
  da empresa; leitura testada em produção com 3 clientes em 14/12).
- Migration `fase_de_nfe_compras`: `nfe_compras`, `nfe_compras_itens`, `nfe_sync_empresas`,
  `nfe_sync_execucoes`, `nfe_compras_config` (interruptor, nasce **desligado**).
- Rotina `/api/cron/nfe-compras` a cada 5 min (`lib/nfe-compras/sync.ts`): consulta as
  empresas da vez, grava resumos/notas/itens/cancelamentos, dá ciência, registra cada consulta.
  Fila em dia → volta em 4 h; depois de dar ciência → volta em ~1 h para pegar o XML completo;
  cStat 656 → espera 65 min; erro → espera crescente (30 min × falhas, até 6 h).
- Central `/admin/fechamento/nfe-compras`: abas **Compras do mês**, **Buscas por empresa**
  (situação de cada uma, próxima consulta, NSU, botão Buscar, atualização automática) e
  **Histórico de consultas**.
- Fechamento da empresa: seção roxa própria "Compras de mercadoria (NF-e)".
- Planilha do fechamento: aba própria "Compras NF-e" (uma linha por item, com etiqueta).

## Etiquetas (lib/nfe-compras/classificar.ts)

O CFOP da NF-e é o do fornecedor (5102 = venda) e não diz o destino da compra; por isso a
regra usa NCM + valor unitário:

- **Ativo imobilizado** (roxo): NCM de bem durável e valor unitário ≥ R$ 1.200.
- **Verificar (valor alto)** (âmbar): valor unitário ≥ R$ 1.200 com NCM não típico de bem durável.
- **Consumo / mercadoria** (azul): o resto das compras.
- **Remessa / outros** (cinza): CFOP de devolução, remessa, comodato, bonificação.
- **Aguardando XML** (branco): só chegou o resumo.

A equipe pode trocar a etiqueta de cada item; a da nota é recalculada.


## O que é

Hoje o sistema só conhece **serviço** (NFS-e, pelo ADN). Este módulo traz as **notas de
compra de mercadoria (NF-e modelo 55)** em que o cliente é o **destinatário**, usando o
certificado A1 que já está cadastrado na empresa.

Escopo desta fase: **só compras**, para **todos os clientes com certificado A1 válido**.
Vendas de mercadoria (cliente emitente) e NFC-e ficam fora.

Objetivo principal: enxergar compras que hoje passam batido na contabilidade,
**principalmente ativo imobilizado** (equipamento, móvel, computador) e material de uso e
consumo comprados no CNPJ.

## Regra de ouro: compra de mercadoria nunca vai para o bolo

- Tabela própria (`nfe_compras`), **não** `notas_distribuidas`. Assim nenhuma soma,
  Serena/Newton, Reinf, ISS, carnê-leão ou faturamento que já lê `notas_distribuidas`
  passa a contar mercadoria por engano.
- Em toda tela e relatório ela aparece em **bloco separado, com nome próprio**:
  **"Compras de mercadoria (NF-e)"**, com cor/ícone próprios (ex.: caixa âmbar com ícone de
  pacote), nunca misturada com "Notas de entrada (serviços tomados)".
- O rótulo das notas atuais muda para deixar o contraste claro:
  "Saída — serviços prestados (NFS-e)" / "Entrada — serviços tomados (NFS-e)" /
  "Compras de mercadoria (NF-e)".

## De onde vêm as notas

Serviço **NFeDistribuicaoDFe** do Ambiente Nacional da SEFAZ (SOAP, mTLS com o A1 do cliente).

1. **Busca por NSU** (igual à lógica das NFS-e): devolve tudo em que o CNPJ é destinatário,
   de qualquer UF. No começo vem o **resumo** (`resNFe`): emitente, CNPJ, valor, chave, data,
   situação.
2. **XML completo só depois de uma manifestação.** Sem nenhum evento do destinatário a SEFAZ
   entrega apenas o resumo: emitente, CNPJ, valor total, data, chave e situação, **sem itens,
   NCM ou CFOP**. O evento mais leve é a **Ciência da Operação** (210210): diz só "tomei
   conhecimento", não confirma nem recusa a compra. O emitente consegue ver que houve
   ciência. Ver "Ciência: modo escolhido" abaixo.
3. **Eventos** da nota (cancelamento, carta de correção) chegam pelo mesmo canal e atualizam
   a situação.

Limites da SEFAZ que o desenho respeita:

- Só ficam disponíveis os **últimos ~90 dias** → rotina **diária**; o histórico mais antigo
  não volta por aqui (para o passado: importação manual de XML, abaixo).
- **Consumo indevido** (cStat 656): se perguntar quando não há nada novo, bloqueia por 1 h.
  A rotina guarda o `ultNSU`/`maxNSU` por empresa e só volta quando faz sentido.
- O certificado tem que ser **da própria empresa** (mesma raiz de CNPJ). Procuração não
  serve aqui. Empresa sem A1 válido aparece como "sem certificado" na tela.

Onde roda: chamada SOAP no `backend/` (Python, que já assina e fala mTLS para o ADN),
disparada pelo cron do frontend, no mesmo padrão de `src/lib/sync-notas.ts`.

## Quais empresas

**Todas** as empresas ativas com A1 válido. A consulta à SEFAZ é gratuita; o único custo é
respeitar o limite de frequência por CNPJ. Empresa sem certificado aparece como "sem
certificado". Para ela, só a importação manual de XML.

Começar logo importa: a SEFAZ só guarda ~90 dias. A primeira busca já traz as compras desde
meados de setembro/2026. O que for mais antigo que isso não vem mais por esse canal.

## Ciência: modo escolhido

Sem ciência não dá para saber se a compra é imobilizado, porque o resumo não tem itens
nem CFOP. Então o desenho é **em duas etapas, sem ciência cega**:

1. **Resumo de tudo, sem manifestar nada.** Toda nota aparece no Fechamento já com fornecedor,
   valor e data, marcada como "resumo".
2. **Ciência só por regra ou por clique**, para trazer o XML completo:
   - regra automática configurável, por exemplo **valor ≥ R$ 1.200** (o limite para o bem ir
     ao imobilizado) ou fornecedor já conhecido como de equipamento;
   - ou botão **"Trazer nota completa"**, na nota ou em lote, para a equipe decidir.

Se preferir o caminho mais simples, dá para ligar "ciência automática em tudo" por empresa.
É o que as ferramentas de mercado (Qive/Arquivei etc.) fazem por padrão.

Cuidado registrado: em alguns casos (combustíveis, por exemplo) a legislação pede depois
uma manifestação conclusiva (confirmação ou desconhecimento). O sistema avisa quando a nota
cair nessa regra, mas não envia confirmação nem desconhecimento sozinho.

## Detecção de imobilizado e uso e consumo

Com o XML completo, cada item é classificado automaticamente:

- **Possível ativo imobilizado**: CFOP 1.551/2.551 (compra para o ativo), 1.406/2.406, ou item
  com valor unitário ≥ R$ 1.200 e NCM típico de máquina, equipamento, móvel ou informática.
- **Uso e consumo**: CFOP 1.556/2.556, 1.407/2.407.
- **Mercadoria para revenda / insumo**: CFOP 1.102/2.102, 1.101/2.101 etc.
- **Outros**: bonificação, comodato, remessa, devolução. Aparecem, mas não somam como compra.

No Fechamento, o bloco de compras abre com um destaque **"Possível imobilizado este mês"**.
A equipe marca cada item como "Lançar no imobilizado", "Despesa" ou "Ignorar", e essa
marcação sai na planilha para a contabilidade.

## O que guardar de cada nota

Cabeçalho: chave, número/série, data de emissão, **competência** (mês da emissão, editável
como nas NFS-e), emitente (CNPJ, nome, UF), natureza da operação, CFOP predominante,
valor dos produtos, frete, desconto, **ICMS, ICMS-ST, IPI**, valor total, situação
(autorizada / cancelada / só resumo, aguardando XML), XML completo.

Itens (tabela filha `nfe_compras_itens`): descrição, NCM, CFOP, quantidade, unidade, valor,
CST/CSOSN, ICMS/ST/IPI do item. Serve para análise de estoque/custo e para conferir
classificação depois.

Conferência pelo escritório (não é a manifestação na SEFAZ): **Conferida / Não reconhecida
pelo cliente / Pendente**, com observação.

## Como aparece

### Fechamento da empresa (`/admin/empresas/[id]/fechamento`)

- Cartões do topo ganham um quarto cartão, separado: **"Compras de mercadoria (NF-e)"**,
  quantidade + total.
- Abaixo das notas de serviço, seção própria **"Compras de mercadoria (NF-e) — 11/2026"**
  com tabela: data, número, fornecedor (nome + CNPJ + UF), CFOP, produtos, ICMS-ST, IPI,
  total, situação, conferência. Clique abre o detalhe com os itens e o DANFE.
- Notas "só resumo" aparecem com selo "aguardando XML" em vez de sumir.
- Botão "Buscar compras agora" separado do "Buscar agora" das NFS-e.

### Relação de notas / exportações

- **Planilha do fechamento**: aba nova **"Compras NF-e"** (e, se quiser, "Itens NF-e"),
  nunca linhas misturadas na aba "Notas".
- **ZIP do fechamento**: pasta própria `NF-e compras/` com os XMLs e DANFEs.
- **Relatório PDF do mês**: bloco próprio "Compras de mercadoria", depois de serviços,
  com subtotal próprio. O total geral de serviço não muda.

### Painel geral (`/admin/fechamento`)

Coluna nova "Compras NF-e" (qtd · total) e o status da última busca de NF-e, separado do
status da busca de NFS-e.

## Importação manual (reserva)

Upload de XML de NF-e (um ou vários, ou ZIP) na mesma seção. Serve para histórico além de
90 dias e para empresa sem certificado. Deduplica pela chave.

## Fases

1. Tabela + busca por NSU (resumos) para todos + seção no Fechamento + ciência por regra
   ou por clique + XML completo.
2. Itens + classificação imobilizado / uso e consumo / revenda + DANFE + planilha, ZIP e PDF
   com o bloco separado + painel geral.
3. Importação manual de XML e conferência pelo escritório.

## Pontos para você decidir

1. Regra da ciência: valor mínimo (R$ 1.200?) + clique, ou ciência em tudo?
2. Qual cliente usar no primeiro teste real.
3. O cliente (usuário da empresa) também vê essa seção, ou é só a equipe?

## Fora de escopo (por enquanto)

Vendas de mercadoria (NF-e emitida pelo cliente: não vem pela distribuição; caminho seria
o CNPJ da SOMA no `autXML` ou importação de XML), NFC-e, CT-e, escrituração/SPED,
apuração de ICMS.

## A confirmar na documentação antes de codar

- NT vigente da NFeDistribuicaoDFe (janela de 90 dias, regra do consumo indevido,
  tamanho do lote).
- Que o emitente não recebe as próprias notas pela distribuição (afeta só a fase futura de
  vendas).
