# Módulo Carnê-Leão (10/12/2026)

Objetivo: trazer para o SOMA Gestão o trabalho mensal de Carnê-Leão dos clientes pessoa física
(cerca de 55). A equipe anexa os documentos, a IA lê, classifica e confere sozinha, e a equipe só
resolve o que a IA não conseguiu. No fim, o sistema gera o CSV que se importa no **Carnê-Leão Web
(eCAC)**. O imposto continua sendo calculado e emitido no próprio eCAC.

Status: **construído (fases 1 a 3) em 10/12/2026, não commitado; migration `fase_db_carne_leao` APLICADA em produção em 10/12/2026 (via `npx supabase db query --remote`).**
Permissão concedida ao Wellington (os demais pela tela de Usuários). Telas testadas no navegador em
10/12/2026 com um cliente real (notas recebidas → leitura → conferência → trava do CSV). Falta: importar um CSV real no eCAC (decisão do Wellington: "quando fizer tudo, testamos no eCAC").
Fase 4 (WhatsApp/Digisac automático) não foi feita; a cobrança de documentos faltando é por mensagem
copiada no painel. O protótipo visual está em [`docs/carne-leao-prototipo.html`](carne-leao-prototipo.html).

### Onde está o código

- Migration: `supabase/migrations/20261210230000_fase_db_carne_leao.sql` (tabelas, RLS, permissões, plano SOMA).
- `lib/carne-leao/comum.ts`: regras puras (CSV do eCAC, regras aprendidas, duplicidade, decisão automática).
- `lib/carne-leao/leitura-core.ts`: chamadas de IA (leitura, conferência do mês, print do plano, escrituração).
- `lib/carne-leao/processar.ts`: leitura de arquivo, notas recebidas, conferência, exportação, histórico.
- `lib/carne-leao/painel.ts` e `rotina.ts`; `lib/actions/carne-leao.ts`.
- Telas em `app/carne-leao/` (painel, mês do cliente, clientes + de-para, plano, regras, histórico).
- Rotas `app/api/carne-leao/{upload,arquivos/[id],csv}` e o cron `app/api/cron/carne-leao` (8h50 e 12h50).
- Testado: leitura de CSV e geração ida e volta com os 3 CSVs reais já aceitos pelo eCAC; regras,
  duplicidade e decisão; leitura real com Sonnet de 2 documentos (US$ 0,027 o primeiro, US$ 0,014 com cache).

## Decisões do Wellington (10/12/2026)

- Analista: **Aslan**. Despesa pessoal acima de **R$ 100** (suspeita, ou mandada para "fora do livro") vai para a equipe.

1. **Todo PF ativo entra automaticamente.** Por cliente dá para marcar "não fazer".
2. **Rendimento não é lançado aqui**: no eCAC ele vem do Receita Saúde. Mas a apuração **mostra o
   faturamento das notas emitidas** que a busca de notas trouxe, deixando claro que a informação
   vem da nota. A partir de 2027 o PF precisa do CNPJ técnico e passa a emitir nota.
3. **Plano de contas:** pensar entre importar o plano de cada cliente e criar um plano fixo da SOMA
   (ver a seção 3).
4. **Exportar só o que foi confirmado, mas quem confirma é a IA.** A equipe não deve ficar
   confirmando item por item: a IA resolve, e o ajuste fino acontece com o tempo.
5. **Painel no estilo da Serena**, com a esteira do fechamento do Carnê-Leão por cliente: notas
   importadas e valor, despesas calculadas e valor, conferido pela IA, analisado.
6. **Permissão própria**, como no IRPF.
7. **Sonnet 5.5 para ler e Opus 5.5 para reler e revisar.**
8. **Importar os meses de 2026** para ter o ano completo.

---

## 1. As telas (ver o protótipo)

### Painel do mês: `/carne-leao?competencia=2026-11`

O mesmo desenho da Serena. Um analista de IA próprio (**Aslan**) assina
o trabalho.

- **Resumo:** clientes no mês; documentos (lidos, na fila, custo da IA); **notas emitidas (busca)**,
  com o valor e quantos clientes têm nota; despesas do livro-caixa (dedutível e não dedutível).
- **Fluxo do mês, na ordem**, com ações em lote:
  1. buscar notas de todos;
  2. ler documentos na fila;
  3. Aslan conferir;
  4. resolver pendências;
  5. gerar os CSVs do eCAC (ZIP);
  6. marcar como lançados no eCAC;
  7. cobrar os documentos que faltam.
- **Filtros:** Precisa de você · Com o Aslan · Prontos para o eCAC · Lançados · Todos. O padrão é
  "Precisa de você", para que a equipe veja só as exceções.
- **Uma linha por cliente** com a esteira **Documentos → Notas → Leitura → Aslan → Pendências →
  CSV → eCAC**. Cada etapa tem estado (✓ … ! –) e um detalhe curto ("22 docs", "12 NFS-e",
  "aluguel faltando"), e o clique executa a etapa, como na Serena.
- **Régua do mês** em cada linha: barra das **notas emitidas** em cima e, embaixo, a barra do
  **livro-caixa** dividida em dedutível, não dedutível e fora do livro. Dá para ver de relance
  despesa desproporcional ao faturamento ou mês sem nenhum documento.
- Exportação do painel em Excel e PDF, como na Serena.

### Mês do cliente: `/carne-leao/[companyId]/[competencia]`

- **Linha do ano** (jan…dez) com o status de cada mês: feito no sistema, histórico importado,
  pendente.
- **Resumo:**
  - rendimento do mês **com o selo "vindo das notas emitidas (n NFS-e)"** e o aviso de que no eCAC
    ele entra pelo Receita Saúde;
  - dedutível (vai para o CSV como P10);
  - não dedutível (vai como P11);
  - **fora do livro-caixa** (despesa pessoal: fica registrada, mas não vai para o eCAC).
- **Área para soltar os arquivos:** PDF, foto do WhatsApp, print do Pix, vários de uma vez. A
  leitura começa sozinha.
- **Livro-caixa em dois blocos:**
  - **Precisa de você**: só as exceções. Cada uma traz a **sugestão do Aslan** e os botões
    *Aceitar sugestão*, *Mudar conta* e *Fora do livro*;
  - **Resolvido pelo Aslan**: o resto, agrupado por conta, recolhido.
- **Documento ao lado:** clicar num lançamento abre o arquivo de origem com os valores que a IA usou
  **marcados** (valor, data, CPF/CNPJ), e embaixo a explicação do Aslan em uma frase.
- Botões: lançamento manual, **"Pedir revisão ao Opus"** e **"Gerar CSV do eCAC"**.

### Plano de contas SOMA e de-para (seção 3)

### Histórico 2026 (seção 6)

---

## 2. Quanto a IA resolve sozinha

A meta é a equipe olhar só uma minoria dos lançamentos. Em vez de "tudo nasce sugerido e um humano
confirma", há **três camadas**:

1. **Regras (sem IA, sem custo):** o que a equipe já decidiu vira regra ("Pix de R$ 236,90 para
   Fulano = limpeza do consultório"; "Drogaria X = material clínico"). A regra é aplicada antes de
   tudo e vale como confirmada. **Cada correção da equipe pergunta "virar regra?"**, e é assim que o
   sistema melhora com o tempo.
2. **Leitura (Sonnet 5.5, por arquivo):** extrai e classifica. Lançamento com confiança **alta** e
   sem nenhum alerta já sai **confirmado pela IA**.
3. **Conferência do mês (o Aslan, uma vez por cliente e mês):** olha o mês inteiro e compara com os
   meses anteriores do cliente. Procura:
   - duplicidade (o boleto e o Pix do mesmo pagamento);
   - **recorrentes que faltaram** (o aluguel veio de janeiro a outubro e não veio em novembro, o que
     vira item para cobrar do cliente);
   - valor fora do padrão;
   - despesa possivelmente pessoal;
   - nota recebida sem o pagamento correspondente.

   Ele resolve o que der e marca **"Conferido pelo Aslan"**. Só sobra para a equipe o que ele
   escalar.

**O que vai para "Precisa de você":** confiança baixa; suspeita de despesa pessoal acima de um
valor (configurável); duplicidade que ela não conseguiu decidir; conta sem correspondência no eCAC
do cliente; documento ilegível.

**O CSV só leva o que está confirmado** (por regra, pela IA ou pela equipe). Isso preserva a
cautela que já foi decidida no Projeto do Claude (multa de 75% sobre despesa pessoal deduzida), sem
obrigar ninguém a clicar em tudo.

**Rotina automática**, como a da Serena: a leitura roda a cada upload e a conferência do Aslan roda
em horários fixos (sugestão: 8h30 e 12h30).

### Fontes de despesa além do upload

- **Notas recebidas pela busca de notas** (`notas_distribuidas`, direção `entrada`, com o PF como
  tomador): entram sozinhas como lançamento, sem precisar subir arquivo. Exemplos são a NFS-e dos
  honorários da própria SOMA e o aluguel via imobiliária que emite nota.
- **WhatsApp (fase 4):** os documentos do grupo do cliente no Digisac entram sozinhos, como já
  acontece com os extratos.

### Rendimento (só exibição)

O resumo do mês e a régua do painel usam a mesma fonte do faturamento da Visão geral
(`dps` + `notas_distribuidas` de saída, sem contar a mesma nota duas vezes:
`lib/faturamento-mes-empresas.ts`), sempre com o selo **"vindo das notas emitidas"**. Nada disso vai
para o CSV.

---

## 3. Plano de contas: recomendação

**Plano fixo da SOMA mais um de-para por cliente.** Na prática, é o que já começou a ser feito: o
Projeto "Carnê-Leão" do Claude já tem as contas próprias **01.00015 a 01.00030** (Material de uso e
consumo, Serviços prestados, Internet, Uso e consumo, Laboratório de prótese, Sistemas/Software,
Marketing, Contador, Associação, Coleta de resíduos, Alvará, Vigilância sanitária, Locação de
máquinas, Assistente administrativo, Seguro, Material genérico).

- **Um único plano SOMA** no sistema: as 14 contas oficiais P10, as 18 P11, as contas SOMA, uma
  conta **"Fora do livro-caixa"** (pessoal, não exporta) e a **99 de dúvida**. **A IA classifica
  sempre neste plano.** Assim ela aprende uma vez só e as regras valem para todos os clientes.
- **No eCAC de cada cliente**, as contas SOMA são criadas **uma vez e sempre na mesma ordem**.
  Como o Carnê-Leão Web numera as contas novas em sequência depois das 14 oficiais, elas ficam com o
  mesmo código em todos (01.00015, 01.00016…). O sistema mostra a lista "criar estas contas nesta
  ordem" para o cliente novo. ⚠ **Isso precisa ser conferido no primeiro cliente** (criar as
  contas e importar um CSV pequeno).
- **Cliente que já tem contas próprias diferentes:** a equipe sobe um **print ou PDF do plano de
  contas do cliente no eCAC**, e a IA lê e monta o **de-para** (conta SOMA → código no eCAC dele),
  indicando o que falta criar. Na exportação, o CSV sai no código do cliente.
- **Trava na exportação:** não gera o CSV se algum lançamento cair numa conta SOMA sem código no
  eCAC daquele cliente, e diz exatamente qual conta criar.

**Por que não só importar o plano de cada cliente:** cada cliente teria contas diferentes, a IA
teria de classificar em 55 planos diferentes e as regras não se reaproveitariam. Além disso, não
existe API da Receita para ler o plano, então seria print a print de qualquer forma.

**Por que não só criar códigos SOMA "inventados":** o eCAC só aceita os códigos que existem no plano
de contas daquele contribuinte, então o código precisa ser o do eCAC. O código SOMA é interno.

---

## 4. Modelo de dados

RLS: `tem_permissao('carne_leao.ver')` para leitura e `carne_leao.editar` para escrita. Valores em
`numeric(14,2)`.

| Tabela | O que guarda |
|---|---|
| `carne_leao_clientes` | Config. por `company_id` (PF): `participa` (padrão sim), `codigo_ocupacao`, `responsavel_id` (vazio = responsável contábil), `limite_alerta_pessoal`, observações. Sem linha = participa com o padrão. |
| `carne_leao_contas` | Plano SOMA: `chave`, `descricao`, `lista` (`P10`/`P11`/`FORA`), `codigo_ecac_padrao` (`01.00015`…), `oficial`, `ordem_criacao`, `ativa`. |
| `carne_leao_depara` | `company_id`, `conta_id`, `codigo_ecac` (quando difere do padrão), `origem` (`PADRAO`/`PRINT_IA`/`MANUAL`), `conferido_em`. |
| `carne_leao_competencias` | `company_id` × `competencia` (`YYYY-MM`). Esteira: `status`, `leona_conferido_em`, `leona_resumo jsonb`, `analisado_por/em`, `exportado_em`, `lancado_em`, `origem` (`SISTEMA`/`HISTORICO`), totais em cache. |
| `carne_leao_arquivos` | Blob privado (`carne-leao/<uuid>/…`, sem CPF), `sha256` (recusa duplicado), `origem` (`UPLOAD`/`BUSCA_NOTAS`/`WHATSAPP`/`HISTORICO`), status da leitura, `tipo_documento`, `ia_modelo`, `ia_custo_usd`, `ia_resposta jsonb`. |
| `carne_leao_lancamentos` | `competencia_id`, `arquivo_id`, `nota_distribuida_id` (quando veio da busca), `data`, `valor`, `multa`, `juros`, `descricao`, `contraparte_nome/documento`, `em_nome_de` (CPF/CNPJ), `conta_id`, `confianca`, `justificativa`, `alertas jsonb`, `situacao` (`CONFIRMADO_REGRA`/`CONFIRMADO_IA`/`PENDENTE`/`CONFIRMADO_EQUIPE`/`DESCARTADO`), `sugestao jsonb` (o que o Aslan propõe nas pendências). |
| `carne_leao_regras` | `company_id` (nulo = todos), padrão (documento, nome ou valor), `conta_id`, `criada_por`, `usos`. |
| `carne_leao_eventos` | Histórico: upload, leitura, conferência, correção, exportação (linhas e total), lançado no eCAC. |

Fora das tabelas: `companies` (PF, CPF, CNPJ técnico), `notas_distribuidas` e `dps` (notas),
`profiles` (responsáveis).

---

## 5. IA: modelos e custo

| Uso | Modelo | Custo estimado |
|---|---|---|
| Leitura e classificação de cada arquivo | **Sonnet 5.5** | ≈ US$ 0,015 por documento |
| Conferência do mês (Aslan) | **Sonnet 5.5** (tudo em texto, sem imagem) | ≈ US$ 0,01 por cliente e mês |
| "Reler com Opus" (arquivo) e "Pedir revisão ao Opus" (mês) | **Opus 5.5** | ≈ US$ 0,03 por documento e ≈ US$ 0,03 por mês |
| Ler o print do plano de contas (de-para) | Sonnet 5.5 | centavos, uma vez por cliente |

Estimativa mensal com cerca de 55 clientes e 15 a 20 documentos cada: **≈ US$ 15 a 20 por mês**,
com o custo real gravado em cada arquivo e somado no painel. Os modelos são trocáveis por variável
de ambiente (`CARNE_LEAO_MODELO`, `CARNE_LEAO_MODELO_REVISAO`), como na Serena e no Newton. As
chamadas seguem o padrão de `lib/extratos-leitura-core.ts` (`generateText` + `Output.object` +
zod, um arquivo por requisição) e as instruções levam o critério da skill `carne-leao` com *cache*
de prompt.

---

## 6. Histórico de 2026

O que já foi lançado no eCAC entra com `origem = HISTORICO` e status **Lançado**. Não gera CSV de
novo e só serve para o ano ficar completo (linha do ano do cliente, totais anuais, base para o Aslan
comparar meses e para o IRPF).

Três caminhos, que podem ser usados juntos:

1. **Escrituração do eCAC (recomendado):** para cada cliente, o PDF ou print da escrituração do ano
   tirado do Carnê-Leão Web. A IA lê os lançamentos já com o código da conta. Custa poucos centavos
   por cliente e cobre todo mundo, inclusive quem foi lançado à mão.
2. **Arquivos que já temos, lidos sem IA:**
   - os CSVs de Pagamentos que geramos este ano;
   - as planilhas dos clientes no formato da skill `livro-caixa-ecac`;
   - os dados do Projeto "Carnê-Leão" do Claude (`build_data.py` + `classificacao.py`: hoje há 3
     clientes, de jan a fev e parte de ago).
3. **Documentos originais**, reprocessados no fluxo normal. É o caminho mais completo (fica com o
   documento junto), mas também o mais caro: cerca de US$ 0,015 por documento. Só vale para quem
   quiser o documento anexado.

Tela "Histórico 2026": uma grade cliente × mês mostrando o que já está no sistema e o que falta
trazer.

---

## 7. Permissões

- Novas chaves `carne_leao.ver` e `carne_leao.editar` no `permissoes_catalogo` e em
  `lib/permissoes/catalogo.ts`. São concedidas pela tela de Usuários, como no IRPF.
- O link "Carnê-Leão" no cabeçalho do admin só aparece para quem tem `carne_leao.ver`.
- Nenhum CPF ou nome no caminho do Blob, e o download passa por rota autenticada.

---

## 8. Fases de entrega

**Fase 1: base e primeiro CSV real.**
- Migration (tabelas, RLS, permissões, plano SOMA com as contas 01.00015–30 e as oficiais).
- `/carne-leao` com painel, esteira e filtros.
- Tela do mês com upload, lançamento manual e despesas puxadas das notas recebidas.
- Rendimento exibido a partir das notas emitidas.
- Plano SOMA e de-para manual.
- CSV de Pagamentos.

Pronto quando um mês de um cliente real importar sem erro no eCAC, com as contas SOMA criadas
na ordem.

**Fase 2: Aslan lendo e classificando.**
- Leitura automática por arquivo.
- Regras e "virar regra?".
- Confirmação automática de confiança alta.
- Bloco "Precisa de você" com sugestão e documento ao lado, com os valores marcados.
- Reler com Opus.
- De-para lido do print.

Pronto quando um mês real de um cliente passar com a equipe vendo só as exceções.

**Fase 3: conferência do mês e histórico.**
- Conferência do Aslan: duplicidade, recorrentes faltando, valor fora do padrão.
- Rotina automática e "Pedir revisão ao Opus".
- CSVs em lote (ZIP) e "marcar lançado".
- Importação do histórico de 2026 (os três caminhos) e linha do ano.
- Exportação do painel em Excel e PDF.

**Fase 4: WhatsApp e cobrança.**
- Documentos do grupo do Digisac entrando sozinhos.
- Mensagem "faltam estes documentos" a partir dos recorrentes que não vieram.

---

## 9. Ainda em aberto

1. **Nome do analista:** Aslan (decidido em 10/12/2026). Terá avatar próprio, como a Serena.
2. **Limite para "suspeita de despesa pessoal" ir para a equipe:** R$ 100, decidido (abaixo disso
   o Aslan decide sozinho e registra o porquê).
3. **Teste da numeração no eCAC:** criar as contas SOMA na ordem num cliente real e importar um CSV
   pequeno, antes de padronizar para todos.

---

## 10. Resumo anual do cliente (construído 11/12/2026, migration `fase_dc` a aplicar)

Pedido do Wellington: o "Demonstrativo de apuração do Carnê-Leão" do ano inteiro dentro do sistema,
mais bonito e clicável. Protótipo: [`docs/carne-leao-resumo-anual-prototipo.html`](carne-leao-resumo-anual-prototipo.html).

**Tela** `/carne-leao/[companyId]/ano/2026` (botão "Ver o ano" no mês do cliente e no painel):
- 5 números do ano: rendimento, livro-caixa dedutível, imposto devido (alíquota efetiva), pago (DARF 0190), em aberto.
- **O ano mês a mês**: 12 colunas (rendimento, livro-caixa + dependentes, imposto) com o saldo de cada mês
  ("✓ pago", "pagar", "compensar") e pontinhos de alerta. Clicar no mês abre uma **gaveta ao lado** com a
  apuração eCAC × SOMA, o livro-caixa por conta (abre os lançamentos) e o botão "Abrir o mês".
- **Demonstrativo** no mesmo formato do eCAC, com a origem de cada número e três visões: eCAC,
  Cálculo SOMA, Só diferenças.
- **Alertas do Aslan no ano**: livro-caixa do eCAC ≠ sistema (com o lançamento que falta), imposto em aberto
  ou pago a menor/maior, notas emitidas × Receita Saúde, excedente de livro-caixa.
- "Baixar PDF para o cliente".

**De onde vem cada número**
- Rendimento: notas emitidas (busca) já temos; o oficial (Receita Saúde) vem do demonstrativo do eCAC.
- Livro-caixa: o do sistema (lançamentos confirmados); o do eCAC vem do demonstrativo.
- Dependentes: quantidade no cadastro do cliente × R$ 189,59 (ou lida do demonstrativo).
- Imposto: **cálculo SOMA** com a tabela mensal 2026 (conferido com um demonstrativo real: jan
  12.518,37 × 27,5% − 908,73 = 2.533,82) e o redutor da Lei 15.270/2025 para rendimento até R$ 7.350;
  o oficial vem do demonstrativo.
- Pago: do demonstrativo; depois, opcional, consulta de DARF 0190 pelo Integra Contador (é cobrada).

**Novo no banco**: `carne_leao_apuracoes` (cliente × ano × mês: rendimento, dependentes, livro-caixa,
dedução considerada, base, imposto devido, pago, saldo, origem ECAC, lido em) e
`carne_leao_clientes.dependentes`. O Aslan lê o PDF/print do demonstrativo (um por ano, centavos).

---

## 11. CBS/IBS do profissional PF a partir de 2027 (fase (a) construída 11/12/2026)

**O que a lei diz** (LC 214/2025, já resumido em `lib/reforma-tributaria/pessoa-fisica.ts`):
- art. 21, I, "c": quem presta serviço "de forma profissional" é contribuinte de IBS/CBS, mesmo no CPF;
- art. 26, IV: **não** é contribuinte o nanoempreendedor (PF com receita < 50% do teto do MEI, ≈ R$ 40.500/ano);
- art. 130: serviços de saúde do Anexo III com **redução de 60%** (art. 127: 30% para profissões intelectuais);
- 2027: CBS cheia (PIS/COFINS acabam), IBS 0,1% de teste; apuração assistida da Receita a partir de jan/2027;
  split payment ainda sem data firme (B2B primeiro). Alíquota oficial da CBS 2027 ainda não publicada
  (o simulador usa 8,4% como estimativa).
- Débito = CBS/IBS das notas que o cliente **emite**; crédito = CBS/IBS das notas que ele **recebe** para a
  atividade (crédito financeiro; fornecedor do Simples dá crédito do que pagou no DAS; PF não contribuinte não dá
  crédito; despesa pessoal não dá crédito).

**O que o sistema já tem (conferido em 10/12/2026, nov/2026):**
- Notas **recebidas** pelos PF (`notas_distribuidas`, entrada): 149 de 200 já vêm com o grupo `<IBSCBS>`
  (`vCBS`, `vIBSUF`, `vIBSMun`, `cClassTrib`), 143 com CBS > 0. **O crédito já dá para ler do XML.**
- Notas **emitidas** pelos PF (saída): 0 de 200 com o grupo. Em 2027 a nota terá de sair com CNPJ técnico e
  `cClassTrib`; até lá o débito é estimado (base × alíquota × redução).

**Proposta: o Carnê-Leão vira também a apuração de CBS/IBS do PF**
1. Cadastro do cliente: "contribuinte de IBS/CBS" (automático pela receita dos últimos 12 meses ≥ R$ 40.500,
   com opção de marcar nanoempreendedor) e a redução aplicável (60% saúde / 30% / nenhuma), sugerida pelo
   `cClassTrib` dos serviços.
2. Lançamento do livro-caixa ganha `cbs_credito` e `ibs_credito`: do XML quando a despesa veio de nota recebida,
   lido pelo Aslan quando veio de documento (NF-e/NFS-e de 2027 destacam), zero para PF e despesa fora do livro.
3. **Apuração mensal de CBS/IBS** no mês do cliente: débitos (notas emitidas) − créditos (notas recebidas da
   atividade) = a recolher ou saldo credor para o mês seguinte. Depois, conferência com a apuração assistida da
   Receita (mesmo modelo do demonstrativo do eCAC).
4. Resumo anual e painel ganham as linhas/etapa "CBS".
5. CBS paga como despesa do livro-caixa: depende de a Receita criar código no plano de contas (hoje só há ISS).

**Fases**: (a) até jan/2027 — créditos do XML, débito estimado, cadastro contribuinte/redução, apuração mensal;
(b) quando a Receita publicar — conferência com a apuração assistida, guia de pagamento, split payment.

### Implementação (11/12/2026)
- Migration `20261211090000_fase_dc_carne_leao_anual_cbs.sql`: `carne_leao_apuracoes`, `carne_leao_clientes.dependentes/cbs_situacao/cbs_reducao`, `carne_leao_lancamentos.cbs_credito/ibs_credito`.
- `lib/carne-leao/anual.ts` (cálculo puro: IRPF com `irpfMensal` do simulador de reforma, excedente de livro-caixa, CBS/IBS, alertas) e `anual-dados.ts` (carregador).
- Tela `app/carne-leao/[companyId]/ano/[ano]`; "Ver o ano" no mês do cliente e no painel; "Ler demonstrativo do eCAC" (Aslan) e "Imprimir / PDF".
- Créditos de CBS/IBS: do XML da nota recebida (`creditoDoXml`, rateado pelos lançamentos) e, nos documentos, lidos pelo Aslan (`cbs_destacado`).
- Testado: imposto SOMA = eCAC em 11 de 11 meses de um demonstrativo real de 2026 (5 dependentes).
