# Legalização — aba Conselho de Classe

Status: **construído e em produção no banco** (20/12/2026): migration fase_dn aplicada, campanha 2027 gerada (256 obrigações). Telas em /legalizacao/conselho.
Substitui, para o conselho, as telas "Alvarás e licenças" / "Renovações". É a Fase 2 do
`docs/legalizacao-v2.md`, puxada para a frente a pedido do Wellington.

## 1. O problema

- Hoje nenhuma empresa tem conselho marcado (os 3 tipos "Conselho de Classe – …" têm 0 registros).
- A renovação genérica não pegou: o trabalho do conselho é **anual e por campanha** (todo ano, todos os
  clientes), não "um documento que vence".
- São ~170 obrigações por ano, com prazos diferentes por conselho e uma etapa de redução no meio. Sem
  um fluxo guiado, a equipe se perde: não sabe o que fazer hoje, nem onde cada empresa parou.

## 2. O que a carteira mostra (varredura de 20/12/2026, CNAE principal + secundários da Receita)

235 PJ ativas (233 consultadas):

| Conselho sugerido pelo CNAE | Empresas |
|---|---|
| CRM | 93 |
| CRO | 51 |
| CREFITO | 9 |
| COREN | 7 |
| CRP | 4 |
| CRN | 3 |
| CRMV | 2 |
| **Nenhum CNAE de saúde** | **83** (19 delas com 8599-6/04 "treinamento", 6 consultoria, 5 holding…) |

- **15 empresas precisam de mais de um conselho** (ex.: 6 com CRM + CRO; clínicas multi com até 5).
- **9 empresas só aparecem pelo CNAE secundário.** Olhar só o principal (o que o sistema guarda hoje)
  erraria essas.
- CNAEs ambíguos que pedem decisão humana: 8630-5/99 (34 empresas), 8650-0/99 (11), 8690-9/01 (8),
  8640-2/02 laboratório (6: CRF, CRBM ou CRM conforme o RT).

## 3. Decisões (20/12/2026)

1. **Concluído = certificado de regularidade do ano anexado.** Pago não basta.
2. **Cada conselho tem o seu calendário** (vencimento da anuidade e, quando houver, janela de pedido de
   redução). CREMERJ: vence em janeiro e tem período de pedido de redução.
3. **Pessoa física fora.** A SOMA só controla a anuidade da empresa.
4. **As 83 sem CNAE de saúde entram na análise do ano e são dispensadas em lote.** A análise é feita;
   a dispensa é rápida.

## 4. O desenho

### 4.1 Cadastro: conselhos da empresa

Bloco **"Conselho de classe"** na ficha da empresa (Legalização). Uma empresa pode ter vários.

Para cada conselho: sigla (CRM, CRO, CREFITO, COREN, CRN, CRP, CRFa, CRF, CRBM, CRMV ou Outro + nome),
UF, nº de inscrição da PJ, responsável técnico (nome e registro), acesso ao portal (link para a senha
no **Cofre de senhas** da empresa, que já existe — o sistema não guarda senha nova), origem
(sugerido pelo CNAE / manual) e **dados para a redução** (ver 4.4).

A sugestão vem do CNAE principal **e dos secundários** (BrasilAPI). A equipe confirma.

### 4.2 Calendário de cada conselho (engrenagem da aba)

Uma ficha por conselho + UF (CRM-RJ = CREMERJ, CRO-RJ, CREFITO-2…):

| Campo | Exemplo CREMERJ |
|---|---|
| Vencimento da anuidade PJ | 31/01 (2027: 31/01/2027) |
| Tem pedido de redução? | Sim (é o único conselho com redução hoje) |
| Janela do pedido de redução | 2027: de 18/12/2026 a 20/01/2027 |
| Emitir boletos a partir de | depois do resultado da redução |
| Link do portal | portal do conselho |

Conselho sem ficha preenchida aparece com aviso "calendário não definido" na aba, para ninguém
trabalhar no escuro.

### 4.3 O fluxo: seis passos, sempre na mesma ordem

Cada obrigação (empresa × conselho × ano) anda por **seis passos fixos**. Na tela, cada linha mostra
os seis como uma régua de pontos, então se vê de longe onde ela parou.

```
1 Análise ─► 2 Redução ─► 3 Boleto ─► 4 Envio ─► 5 Pagamento ─► 6 Certificado = CONCLUÍDO
```

| Passo | O que a equipe faz | Para passar ao próximo | Saídas possíveis |
|---|---|---|---|
| **1 Análise** | Confere se o conselho ainda vale (CNAE, mudança no ano) | Confirmar ou dispensar | Confirmar · Dispensar (motivo; em lote para as sem saúde) |
| **2 Redução** | Só existe se o conselho tem janela. Vê se a empresa é apta e pede | Resultado registrado | Não apta · Apta, pedido feito (protocolo, data) → Deferido / Indeferido · Apta, não pedir (motivo) |
| **3 Boleto** | Emite no portal com o acesso do cliente | Boleto anexado, valor, vencimento | — |
| **4 Envio** | Envia ao cliente (eContador/e-mail) | Data do envio | — |
| **5 Pagamento** | Confirma o pagamento | Comprovante ou "cliente confirmou" | — |
| **6 Certificado** | Emite o certificado de regularidade do ano | **Certificado anexado** | Concluído |

- Conselho sem redução pula o passo 2 sozinho (o ponto aparece riscado).
- **Pendência** pode ser marcada em qualquer passo, com motivo (sem acesso ao portal, débito de ano
  anterior, aguardando cliente, inscrição irregular). Ao resolver, volta ao mesmo passo.
- Cada ação grava evento (quem, quando, observação). Sem responsável (decisão de 12/12).
- O sistema impede pular passo: não dá para marcar pago sem boleto, nem concluir sem certificado.

### 4.4 Redução: o sistema ajuda a separar quem é apto

Só o CREMERJ tem redução hoje. Os quatro requisitos, e de onde o sistema tira cada um:

| Requisito do CREMERJ | Como o sistema verifica | Se não der para saber |
|---|---|---|
| **Sócios**: no máximo dois, pelo menos um médico | Quadro de sócios da Receita (BrasilAPI) + cadastro de sócios | "Sócio médico" fica para a equipe confirmar |
| **Atividade**: só atividade médica, sem exames complementares | CNAEs: todos médicos e nenhum de exame (8630-5/02, 8640-2/xx). CNAE não médico (ex.: treinamento) → verificar | — |
| **Estrutura**: sem filial e sem contratar serviço médico de terceiros | Filial: outros CNPJs com a mesma raiz. Terceiros: notas de **entrada** de serviço médico (cTribNac 04.xx) no ano | — |
| **Regularidade**: empresa e sócios médicos sem débito de anos anteriores | Histórico do ciclo do ano anterior (pago? pendência de débito?) | Equipe confere no portal |

Resultado por empresa: **"provável apta"** (passou em tudo o que dá para checar), **"não apta"** (falhou
em algum requisito, com o motivo escrito) ou **"verificar"** (faltou dado). A equipe confirma no
passo 2, onde os quatro requisitos aparecem como checklist com a evidência ao lado. O resultado
(deferido/indeferido e o valor) fica no histórico, e no ano seguinte quem foi deferido aparece
primeiro como provável apta.

### 4.5 A campanha anual

Botão **"Gerar obrigações de 2027"**. Antes de gravar mostra a prévia: quantas empresas, quantas por
conselho, quais mudaram de CNAE desde o ano anterior.

Gera **uma linha para cada PJ ativa** do ano:

| Situação na geração | Começa em |
|---|---|
| Conselho confirmado e o CNAE continua batendo | Passo 1 já marcado como "sugerido: confirmar" (confirma em lote) |
| CNAE novo, conselho novo ou ambíguo | Passo 1 com alerta do que mudou |
| Nenhum CNAE de saúde | Passo 1 com sugestão "dispensar" (dispensa em lote) |

Uma linha = empresa × conselho × ano. Gerar de novo não duplica: só acrescenta empresa nova.

### 4.6 Histórico

Cada ano é uma campanha fechada que nunca se apaga. Seletor de ano no topo (2025 · 2026 · **2027**).
Na ficha da empresa, linha do tempo por ano: conselho, redução (pedida? deferida?), valor pago,
boleto e certificado.

## 5. A tela: organizada pelo que fazer agora

O princípio: **a pessoa abre a aba e a tela diz o que fazer hoje**, em vez de mostrar 300 linhas.

1. **Cabeçalho**: "Conselho de Classe", seletor de ano, engrenagem (calendários) e "Gerar obrigações".
2. **Linha do tempo da campanha**, por conselho: Análise → Janela de redução → Emissão dos boletos →
   Vencimento → Certificados, com o marcador "hoje". Mostra em que fase cada conselho está e quantos
   dias faltam para o próximo prazo.
3. **Funil dos seis passos**: um bloco por passo com quantas linhas estão paradas nele e quantas
   estão atrasadas em relação ao calendário. Clicar filtra a tabela naquele passo. Pendência e
   atrasados em cor de alerta.
4. **"Trabalhar esta fila"**: abre o primeiro item do passo escolhido num painel lateral com só o que
   aquele passo pede (ex.: no passo 3, link do portal, acesso no cofre, campo do boleto, valor,
   vencimento). Salvou → vai para o próximo item da fila automaticamente. A pessoa trabalha um por um
   sem procurar nada.
5. **Chips por conselho** e busca.
6. **Tabela**: cliente · conselho (sigla, UF, nº) · régua dos seis pontos · prazo (dias até o
   vencimento) · última movimentação · botão da próxima ação. Alertas na linha: CNAE mudou, sem acesso
   ao portal, sem nº de inscrição, calendário não definido.
7. **Ações em lote**: confirmar análise, dispensar, marcar enviados.

## 6. Banco (uma migration)

- `empresa_conselhos`: company_id, sigla, nome_outro, uf, inscricao, rt_nome, rt_registro,
  senha_cofre_id, origem, ativo.
- `conselho_calendarios`: sigla + UF, vencimento (dia/mês), tem_reducao, reducao_inicio/fim,
  boletos_a_partir_de, criterios_reducao, link_portal.
- `legalizacao_ciclos`: company_id, tipo (`CONSELHO`), periodo (ano), chave (conselho da empresa;
  nulo = "sem conselho"), passo, pendencia (motivo, passo de origem), dispensa_motivo, reducao
  (situação, protocolo, data, resultado, valor), boleto (valor, vencimento, arquivo), enviado_em,
  pago_em, comprovante, certificado (documento_id), alertas. Único por empresa × tipo × período ×
  chave. **Já nasce genérica** para a Vigilância usar depois (chassi da v2).
- `legalizacao_ciclo_eventos`: ciclo, de, para, observação, quem, quando.
- `companies.cnaes_secundarios` (text[]), atualizado na varredura e no cadastro.

## 7. Ordem de construção

1. **Planilha de revisão** das sugestões (233 empresas, conselho sugerido e CNAE que justifica) → sua
   conferência → gravação em `empresa_conselhos`.
2. Migration + bloco na ficha da empresa + engrenagem dos calendários.
3. Aba: campanha 2027, seis passos, funil, "Trabalhar esta fila", lote.
4. Histórico e linha do tempo na ficha da empresa.
5. Depois: envio do boleto pelo eContador/e-mail, consulta pública de regularidade por conselho.

## 8. Pendente para começar

1. ~~Critérios e datas do CREMERJ~~ — recebidos em 20/12 (vence 31/01/2027; redução de 18/12/2026 a
   20/01/2027). Nenhum outro conselho tem redução hoje.
2. **Urgência:** a janela de redução de 2027 fecha em 20/01/2027, antes de a aba estar pronta. Por
   isso a planilha de revisão já traz a pré-classificação da redução, para a equipe pedir agora:
   `scripts/conselho-classe/revisao-conselho-classe-2027.xlsx` (20/12: 82 empresas CRM-RJ → 4 prováveis
   aptas, 46 verificar — quase todas por CNAE de exame no cadastro —, 32 não aptas: mais de 2 sócios,
   filial ou notas de serviço médico tomado em 2026). Conselhos: 148 confirmar, 83 dispensar, 2 verificar.
3. **Vencimento dos outros conselhos** (CRO-RJ, CREFITO-2, COREN-RJ…): pode ser preenchido depois na
   engrenagem; até lá ficam com o aviso "calendário não definido".
