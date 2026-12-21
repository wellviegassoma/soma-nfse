# Legalização — aba Alvará de Funcionamento

Status: **construído e em produção no banco** (21/12/2026): migration fase_dq aplicada, campanha 2027 gerada (305), Rio marcado indeterminado (44 em dia). Tela em /legalizacao/alvara. Decisões 21/12: itens = endereço, atividade, denominação; PF entra; em dia aparece.
Mesmo chassi do Conselho de Classe e da Vigilância (`legalizacao_ciclos`), com uma diferença de
fundo: **o alvará não é de todo ano**. Em muitos municípios (Rio, por exemplo) ele não vence. O que
faz o trabalho voltar é **vencimento** (onde vence) ou **alteração contratual** (em qualquer
município).

## 1. O que já existe

| O quê | Situação em 21/12/2026 |
|---|---|
| Clientes ativos | 305 (235 PJ + 70 PF) em 22 municípios (os mesmos da Vigilância) |
| Alvarás anexados | 105: Petrópolis 54, Rio 44, Niterói 4, São Paulo 2, Sapucaia 1. **Nenhum com data de emissão**; só 12 com vencimento |
| Regra de vencimento do alvará | Nenhuma (a tela antiga tratava tudo como "documento que vence") |
| Alterações contratuais | Módulo Processos já guarda **o que mudou** em cada alteração: sócios, cessão de cotas, administração, denominação, atividade, endereço, capital social, outro |
| Varredura das pastas | 1.896 arquivos de legalização, parte deles alvarás (carga inicial possível) |

## 2. O desenho

### 2.1 Calendário por município (a base de tudo)

A tela **Calendários** já traz os 22 municípios da carteira. Para cada um, a equipe marca:

| Modo | Exemplo | O que acontece com o alvará anexado |
|---|---|---|
| **Indeterminado** | Rio de Janeiro | Vale para sempre. Só volta a ter trabalho se houver **alteração contratual** que exija alvará novo |
| **Renovação anual** (data fixa ou meses após a emissão) | Município que cobra todo ano | Vira obrigação todo ano, como a Vigilância |
| **Validade própria** | Cada alvará sai com uma validade diferente | Vence na data escrita no próprio alvará; sem validade escrita, é tratado como indeterminado |
| **A definir** | Hoje, todos | Aviso "calendário a definir" |

Cada município guarda também **quais mudanças contratuais pedem alvará novo** ali (padrão:
endereço, atividade e denominação — ver decisões).

### 2.2 Situação do cliente: o alvará vigente

Diferente do Conselho e da Vigilância, aqui o centro é **o alvará que o cliente tem hoje**, que
resolve os anos seguintes sozinho:

| Situação | Quando |
|---|---|
| **Em dia — indeterminado** | Município indeterminado (ou validade própria sem validade escrita) e alvará anexado, sem alteração contratual depois dele |
| **Em dia — vence em X** | Município com vencimento e alvará válido |
| **Vencendo / vencido** | Pela data de vencimento e a antecedência do município |
| **Sem alvará** | Nenhum alvará anexado |
| **Desatualizado** | Houve **alteração contratual** (endereço, atividade…) concluída **depois** do alvará |
| **Dispensado** | Não precisa (ex.: atende só em hospital, sem estabelecimento próprio), com motivo |

### 2.3 A campanha anual (mesmo controle do Conselho e da Vigilância)

Todo ano, **"Gerar obrigações de 2027"** cria uma linha para cada cliente ativo, para que todo
mundo seja olhado uma vez por ano, mas **já nasce no lugar certo**:

| Situação do cliente | A obrigação do ano nasce como |
|---|---|
| Em dia — indeterminado | **Em dia** (sem trabalho). Fica na lista, fora da fila |
| Em dia, mas vence no ano | **A renovar** (entra na fila na antecedência do município) |
| Sem alvará, vencido ou desatualizado | **Análise** (precisa de alvará? confirmar ou dispensar) |
| Município a definir | **Análise**, com o aviso |

Passos de quem tem trabalho (os mesmos da Vigilância, já prontos):
`Análise → Documentos → Taxa (se o município cobra) → Protocolo → Exigência (se houver) → Alvará`.
**Concluir exige o alvará anexado**, que passa a ser o alvará vigente do cliente.

Com isso, no Rio, quem já tem o alvará anexado aparece "Em dia — indeterminado" todo ano, sem
ninguém precisar mexer.

### 2.4 Alteração contratual (a sua dúvida)

Proposta:

1. **Automático pelo módulo Processos:** quando uma **alteração contratual é concluída** com um
   item que o município marca como "pede alvará novo" (padrão: **endereço, atividade ou
   denominação**), o sistema:
   - marca o alvará do cliente como **Desatualizado**;
   - **reabre a obrigação do ano** (se estava "Em dia", volta para a Análise) com o motivo "Alteração
     contratual de dd/mm — endereço". Vale **também em município indeterminado**: no Rio, mudar de
     endereço exige alvará novo mesmo o anterior não vencendo.
2. **Mudança de município** (endereço em outra cidade): a obrigação passa a seguir a regra do
   município novo.
3. **À mão:** botão **"Reabrir por alteração"** na linha, para quando a alteração foi feita fora do
   sistema.
4. Quando o alvará novo é anexado, a situação volta a "Em dia".
5. (Depois) O próprio processo de alteração pode ganhar a etapa "Alvará" e mostrar o andamento
   dele na tela do processo.

### 2.5 Carga inicial

Os 105 alvarás anexados não têm data de emissão. Para o "Desatualizado" funcionar (comparar a data
da alteração com a do alvará), a equipe informa a emissão na primeira vez que olhar cada cliente;
até lá, o sistema usa a data em que o arquivo foi anexado. A varredura das pastas pode completar os
que faltam, com planilha de revisão antes de gravar.

## 3. A tela

Igual às outras duas abas: cobertura, barras (análise feita, alvarás em dia), **linha do tempo por
município** (Rio: "indeterminado · 44 em dia · 35 sem alvará"; município anual: "vencem em 30/60/90
dias"), funil dos passos, filtros por município e **por situação** (Em dia, A renovar, Sem alvará,
Desatualizado, Dispensado), ordem por código, "Trabalhar esta fila", lote, histórico por ano.

## 4. Banco

- `legalizacao_ciclos` ganha o tipo `ALVARA` e o motivo de abertura (`RENOVACAO`, `SEM_ALVARA`,
  `ALTERACAO`, `ANALISE`) + a referência ao processo de alteração.
- Regras: `legalizacao_regras_vencimento` do tipo "Alvará de Funcionamento" (mesma tela de
  calendários da Vigilância), com o modo **Validade própria** e a lista de itens de alteração que
  pedem alvará novo.
- O alvará anexado continua sendo a licença vigente em `legalizacao_documentos` (com histórico).

## 5. Decisões pendentes

1. **Quais mudanças pedem alvará novo?** Proposta: endereço, atividade e denominação (sim); sócios,
   cessão de cotas, administração e capital social (não). É igual para todos os municípios ou varia?
2. **Pessoa física entra?** O SEI de Petrópolis tem "ALVARÁ / INSCRIÇÃO DE AUTÔNOMOS": o autônomo PF
   também tem alvará lá. Entram todos os 305, como na Vigilância, ou só PJ?
3. **Campanha anual com os indeterminados aparecendo "Em dia"** (todos olhados uma vez por ano) está
   bom, ou prefere que quem está em dia nem apareça?
