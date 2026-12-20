# Sherlock — revisão das notas emitidas

Briefing de 20/12/2026. Agente da equipe do Alfred (docs/orquestrador.md). **Nada implementado ainda.**

## O buraco que ele cobre

Hoje cada peça confere uma coisa, e ninguém confere a **nota depois de emitida**:

| Quem | Confere | Quando |
|---|---|---|
| Pedido de nota (`pedido-nota/extrair-core.ts`) | tomador novo/divergente, valor acima do padrão, duplicidade 7 dias | **antes** de emitir, só pedidos |
| Serena / Newton | a **empresa no mês**: receita variou, retenção, prefeitura, equiparação | fechamento |
| Auditoria (`competencias-fechadas.ts`) | nota caindo em competência já fechada | sincronização |
| Central Reinf | notas de **entrada** com retenção | tela |

Ninguém olha, nota a nota: código de serviço × atividade, alíquota, município do ISS, retenções,
CBS/IBS, nota de teste, duplicidade de nota já emitida — e isso vale também para as notas que o
cliente emite **fora** do sistema (portal nacional, prefeitura), que chegam pela busca no ADN.

## Universo

**Todas as notas** de `notas_distribuidas` (decisão de 20/12/2026): **saída e entrada**, não
cancelada, de empresa ativa da carteira — todas as origens (`emitido_sistema`, `distribuicao`,
`importado_manual`). As NF-e de compras (mercadoria, `nfe-compras`) entram numa segunda etapa,
com regras próprias (duplicidade, fornecedor, CFOP). O XML completo está guardado
(`xml`), então CBS/IBS e retenções saem dele (`lib/xml-nota.ts`, `lib/reinf-core.ts`).

## As regras (camada 1 — código, custo zero)

| # | Regra | Gravidade padrão | Dados |
|---|---|---|---|
| S1 | **Nota de teste** — descrição "teste", valor ≤ R$ 1, tomador = prestador | ALTA | descrição, valor, CNPJs |
| S2 | **Duplicidade** — mesmo prestador + tomador + valor (+ descrição parecida) em até 3 dias, nenhuma cancelada | ALTA | notas_distribuidas |
| S3 | **Código fora do cadastro** — cTribNac da nota não está nos serviços cadastrados da empresa | MÉDIA | services |
| S4 | **Código × atividade** — combinação CNAE da empresa × cTribNac rara/nunca vista na carteira | MÉDIA | correlação nova (abaixo) |
| S5 | **Alíquota de ISS** — diferente da do serviço/empresa; ISS fixo (sociedade de profissionais) com alíquota na nota | ALTA | services.iss_rate, companies.iss_tipo |
| S6 | **Município do ISS** — incidência fora do município do prestador em serviço que não está nas exceções do art. 3º da LC 116 | ALTA | local_incidencia, municipality_ibge_code |
| S7 | **Retenções** — Simples com IRRF/PIS/COFINS/CSLL retidos; ISS retido com tomador PF; IRRF ≠ 1,5%/1%; CSRF ≠ 4,65%; soma das retenções ≠ vTotalRet | ALTA/MÉDIA | colunas de retenção + XML |
| S8 | **CBS/IBS** — grupo ausente quando o serviço tem cClassTrib cadastrado; cClassTrib incompatível com a correlação do Anexo VIII | BAIXA (2026 é ano-teste) | XML, ibscbs-correlacao |
| S9 | **Fora do padrão do cliente** — valor > 3× a média do prestador (12 meses, ≥ 5 notas); tomador novo com valor alto | MÉDIA | histórico |
| S10 | **Competência** — competência a mais de 1 mês da emissão | BAIXA | bate_competencia |

### Regras das notas de entrada (o cliente é o tomador)

| # | Regra | Gravidade | Por quê |
|---|---|---|---|
| E1 | **Retenção que o cliente devia ter feito** — prestador PJ fora do Simples, serviço sujeito a retenção (IRRF/CSRF/INSS cessão de mão de obra) e a nota veio sem retenção | ALTA | vira débito do cliente na DCTFWeb/Reinf |
| E2 | **Prestador do Simples com retenção federal** destacada | MÉDIA | retenção indevida (complementa a Central Reinf) |
| E3 | **Duplicidade** de nota recebida (mesmo prestador + valor em até 3 dias) | MÉDIA | pagamento/lançamento em dobro |
| E4 | **ISS retido em município diferente** do tomador sem ser exceção do art. 3º | MÉDIA | guia de ISS no lugar errado |

A Central Reinf continua sendo a tela de trabalho das retenções; o Sherlock só aponta o que fugiu.

**Correlação CNAE × código** (não existe hoje): tabela `sherlock_cnae_servico` aprendida da própria
carteira (pares CNAE principal × cTribNac já emitidos, com contagem) + o que a equipe confirmar
nos achados. Par com ≥ 3 empresas usando = normal; par novo = achado S4 até alguém dizer "procede/não".

## A camada de IA (camada 2 — barata)

Uma leitura que regra não faz: **a descrição combina com o código?** ("sessão de psicoterapia"
com código de medicina; "aluguel de sala" numa clínica; descrição vazia ou "serviços prestados").
Modelo pequeno (Haiku), em lote de ~50 notas por chamada, só descrição + código + atividade.
Conta: ~6.700 notas/mês × ~150 tokens ≈ 1 M tokens → **menos de US$ 1/mês**.

## Como agrupa (para não afogar a equipe)

- S1, S2 e S5–S7 graves: **um achado por nota** (é para corrigir/cancelar aquela nota).
- S3, S4, S8, S9, S10 e IA: **um achado por empresa × regra × competência**
  ("Clínica X — 14 notas de out/26 com código fora do cadastro"), com as chaves na evidência.
- Dedupe pela `chave` do registro único; "não procede" silencia aquele padrão daquela empresa.

## Quando roda (implementado em 20/12/2026)

- **De hora em hora (:20)**, `/api/cron/sherlock`: lê as notas novas (cursor por `created_at` em
  `sherlock_notas`), avalia a fila da IA e **julga a janela inteira** (mês anterior + atual) com a
  função `sherlock_julgar` no banco (~0,5 s para ~10 mil notas). Achado que sumiu é resolvido sozinho.
- Cobertura no boletim: notas da janela × notas lidas (`sherlock_cobertura`).

## Calibração (20/12/2026, 9.572 notas de nov–dez)

| Regra | Primeira versão | Ajuste | Depois |
|---|---|---|---|
| S2 duplicidade | 2.490 pares (2 dias) | só quando há **exatamente 2** notas iguais na janela, com **até 30 min** entre elas; agrupado por empresa × mês | 45 achados (80 pares, todos emitidos fora do SOMA, a maioria com 0–10 min) |
| S9 fora do padrão | 143 (3× a média, ≥ R$ 1 mil) | **10×** a média e **≥ R$ 5 mil** | 38 |
| S4 código × atividade | 77 (CNAE × código exato) | **classe do CNAE** (5 dígitos) × **item** da LC 116 (4 dígitos) | 49 |
| Total | 2.835 | | **232** na primeira varredura |

IA (Haiku): 40 notas em 10 s por US$ 0,0017 → ~US$ 0,40/mês na carteira. Conservadora: em 40 notas
reais, 36 "combina" e 4 "dúvida" (descrição só com "pagamento de título"). Só "não combina" vira achado;
"dúvida" fica gravada para uma regra futura de descrição pobre.

## Como sabemos que ele acerta

- **Estágio de 2 semanas**: só registra; a equipe avalia (procede / não procede / já sabia).
- **Gabarito pronto de graça**: notas **canceladas** com motivo de erro e notas **substituídas** dos
  últimos 6 meses — o Sherlock rodado no passado deveria ter apontado cada uma. Vira o eval inicial.
- **Escape**: nota com erro que a Serena/Newton, a prefeitura ou o cliente acharem primeiro.

## Fora do escopo

Não cancela, não substitui, não fala com cliente. Corrigir é com a equipe (ou, no futuro, ação de
nível 3 pela trava). Notas de entrada continuam na Central Reinf.

## Decisões (Wellington, 20/12/2026)

1. **Escopo**: todas as notas — saída **e entrada**, de todas as origens.
2. **IA** na descrição × código: ligada desde o início (modelo pequeno, < US$ 1/mês na saída; entrada só regras).
3. **Quem vê**: só o painel do Sherlock no estágio (2 semanas); depois decidir tela da empresa / Serena / Newton.
4. **Correlação CNAE × código**: aprendida da carteira; a avaliação dos achados ensina os pares novos.
