# Norma — revisão cadastral

Briefing de 20/12/2026. Agente da equipe do Alfred (docs/orquestrador.md). **Implementada em 21/12/2026** (`lib/agentes/norma.ts`, `norma_julgar` na migration fase_dt, botão em `lib/actions/norma.ts`).

## Por que ela importa

Todo agente depende do cadastro: a Serena só pega quem está com regime SIMPLES e município certo,
o Newton precisa da configuração de ISS, a busca de notas precisa de certificado ou procuração, o
Sherlock compara a nota com o CNAE e os serviços cadastrados. **Cadastro errado = agente errado.**

## Retrato do cadastro hoje (medido em 20/12/2026, 305 empresas ativas)

| Ponto | Quantas | Observação |
|---|---|---|
| Pessoa física (Carnê-Leão/IRPF) | 70 | entram com regras próprias (P1 + responsáveis) |
| PJ sem regime tributário | 2 | fora da Serena e do Newton |
| PJ sem CNAE | ~5 | |
| CNAE diferente da Receita | 1 | de 233 com dados da Receita (`empresa_receita_cnpj`) |
| Sem data de abertura | 87 | Serena usa para RBT12 proporcional |
| Petrópolis sem CMC | 75 de 142 | ISS retido de Petrópolis quebra sem ele |
| Presumido sem configuração de ISS | 9 | Newton calcula errado |
| Certificado vencido | 4 | |
| Certificado vencendo em 45 dias | 15 | já acompanhado no módulo Certificados |
| Sem certificado | 79 | inclui PF; PJ depende da procuração para a SOMA |
| Busca de notas falhando por procuração (E2245) | 5 | |
| Sem serviço cadastrado | 128 | só importa para quem emite pelo SOMA |
| Sem responsável contábil | 230 | os outros 3 responsáveis (fiscal, DP, legalização) estão vazios em todas |
| PJ sem sócio cadastrado | 234 | o QSA da Receita já está gravado (`empresa_receita_cnpj.qsa`) |
| Contatos por setor | 0 empresas | recurso sem uso |
| Situação do CNPJ fora de ATIVA | 0 | já vigiado todo dia (`situacao-cnpj`) |

## As regras

Gravidade pelo que **quebra** se estiver errado.

| # | Regra | Gravidade | Fonte |
|---|---|---|---|
| N1 | PJ sem regime tributário | ALTA | companies |
| N2 | **Regime × Receita**: cadastro Simples e Receita diz não optante (ou o contrário) | ALTA | BrasilAPI (grátis) |
| N3 | **Município × Receita**: IBGE do cadastro diferente do endereço da Receita | ALTA | BrasilAPI |
| N4 | CNAE vazio ou diferente do principal da Receita | MÉDIA | empresa_receita_cnpj |
| N5 | Certificado vencido em empresa que busca/emite notas com ele | ALTA | certificates |
| N6 | Busca de notas falhando por falta de procuração (E2245) | ALTA | companies.ultima_sincronizacao_erro |
| N7 | Petrópolis sem CMC | MÉDIA | companies |
| N8 | Presumido sem configuração de ISS (tipo/alíquota) | MÉDIA | companies |
| N9 | Simples sem data de abertura | MÉDIA | companies (+ Receita para sugerir) |
| N10 | Emite pelo SOMA e não tem serviço cadastrado | MÉDIA | services × notas emitidas |
| N11 | Sócio no QSA da Receita que não está no cadastro de sócios | BAIXA | receita_qsa × socios |
| N12 | Sem responsável contábil, fiscal, DP ou legalização (um consolidado por responsável) | BAIXA | companies |
| P1 | PF sem município/endereço ou com CPF inválido | MÉDIA | companies |

**Pendência em massa** (N11, N12 e as de muitas empresas): um achado **consolidado por regra**
("230 empresas sem responsável contábil", com a lista), não 230 achados — some quando a lista zera.

## Dados da Receita sem custo

A BrasilAPI já é consultada pelo sistema (situação do CNPJ todo dia; CNAEs e QSA pelo módulo Conselho).
A mesma resposta traz **opção pelo Simples/MEI, endereço com IBGE e data de abertura** — hoje
descartados. A Norma passa a guardar esses campos em `empresa_receita_cnpj` (renovando o que tiver
mais de 30 dias, poucas por rodada para não ser bloqueada). Procuração e-CAC pela API paga do Integra
(OBTERPROCURACAO41) fica de fora: o erro E2245 da busca de notas já denuncia a falta.

## Quando roda

Uma vez por dia (6h). Cadastro muda pouco; não precisa de hora em hora.
Cobertura: empresas ativas × empresas revisadas.

## Estágio e gabarito

Estágio de 2 semanas só no painel. Gabarito: as divergências que a equipe já corrigiu à mão
(`audit_logs` de alteração de regime, CNAE e município) — a Norma rodada antes deveria ter apontado.

## Decisões (Wellington, 20/12/2026)

1. **Corrigir com o dado da Receita**: o achado traz o botão **"Aplicar dado da Receita"** (data de
   abertura, CNAE, endereço/município) — ação de nível 1 pela trava, registrada com quem aplicou.
   Regime tributário **nunca** é corrigido por botão (só aponta).
2. **Pendência em massa**: **um achado consolidado por regra**, com a lista de empresas; some quando zera.
3. **Pessoa física entra já**, com regras próprias: município/endereço, CPF válido, responsáveis
   (as de regime, CNAE, CMC, ISS e sócios não se aplicam a PF).
4. **Cobrar os quatro responsáveis** (contábil, fiscal, DP e legalização) — um consolidado por responsável.

## Primeira medição (21/12/2026)

Receita renovada de 233 PJ em 192 s (BrasilAPI, 0 falhas). 20 achados:
2 sem regime (uma é a empresa de teste "Test2" ativa), 4 CNAE vazio/diferente (com botão), 4 certificados
vencidos, 1 sem procuração (E2245), 37 de Petrópolis sem CMC, 9 Presumido sem ISS, 11 Simples sem data de
abertura (todas com a data da Receita para aplicar de uma vez), 220 sem sócios cadastrados, os 4 consolidados
de responsáveis e 69 PF sem CEP/município ou CPF inválido. **Regime × Receita e município × Receita: nenhuma
divergência.**
