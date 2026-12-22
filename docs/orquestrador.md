# Orquestrador da SOMA — base agêntica dentro do soma-nfse

Briefing de 18/12/2026. **Nada implementado ainda.** Inspirado no desenho "Sócio Digital" (IT Pro),
mas construído sobre o que o SOMA Gestão já tem, sem fornecedor de fora.

## Ideia em uma frase

A equipe fala com **um só** (o Orquestrador, pelo WhatsApp e pelo chat interno). Ele chama o
agente certo (Serena, Newton, Aslan, Pedido de nota…). Cada agente tem **crachá** (o que pode
fazer), toda ação que sai do escritório passa por **uma trava em código** e tudo fica num
**registro único**, com custo e com quem aprovou. Os agentes também **trabalham sem que ninguém
peça**: agenda, eventos e prazos disparam o trabalho.

## O que já existe e vira peça

| Peça do desenho | O que já temos | Onde |
|---|---|---|
| Porta de entrada (WhatsApp, texto ou áudio) | Assistente interno, Cloud API, áudio transcrito | `lib/whatsapp-assistente/`, docs/assistente-whatsapp.md |
| Orquestrador | Ainda é um só modelo com todas as ferramentas juntas | `responder.ts` |
| Agentes de domínio | Serena (Simples), Newton (Presumido), Aslan (Carnê-Leão), extração do pedido de nota | `serena-*.ts`, `newton-*.ts`, `carne-leao/`, `pedido-nota/` |
| Trava fora da IA | O "emitir" tratado por código (30 min, lista de alertas liberados) | `whatsapp-assistente/nota.ts` |
| Alçadas | Só o número do dono pode pedir o que é pago (Integra) | `integra.ts`, `acoes-dono.ts` |
| Crachá | Catálogo de permissões por pessoa (`usuario_permissoes`) — mas agente roda com cliente de serviço | `lib/permissoes/catalogo.ts`, `ai/db-contexto.ts` |
| Cofre | `cofre_senhas.*`; senhas/certificados já ficam fora do WhatsApp | — |
| Memória da empresa | Manual SOMA da Serena, decisões aprendidas (equiparação, motivos aceitos) — cada uma num lugar | `serena-conhecimento.ts`, `newton_equiparacao_decisoes`… |
| Gatilhos | Crons das rotinas da Serena/Newton, caixa postal, CNES, tarefas, agenda | `vercel.json` |
| Histórico | `audit_logs` (ações com nomes diferentes por módulo) + custo em `chat_ia_mensagens.tool_calls` | — |
| Motor trocável | AI SDK (`ai` + `@ai-sdk/anthropic`), modelo por variável | — |

**Conclusão:** as peças existem, mas estão soltas. O trabalho é dar uma estrutura comum a elas
(registro de agentes, crachá, trava única, registro único) e só depois aumentar o que os agentes fazem.

## Os 7 componentes

### 1. Registro de agentes (`agentes`)
Uma linha por agente: chave (`serena`, `newton`, `aslan`, `pedido_nota`, `orquestrador`), nome,
**dono humano** (quem responde por ele), descrição de quando chamar, modelo, orçamento mensal
em US$, ativo/inativo. O código de cada agente continua em `lib/`; a tabela é o "RH" dele.

### 2. Crachá (`agente_permissoes`)
O agente tem permissões do **mesmo catálogo** das pessoas (`impostos.ver`, `notas.emitir`…),
por empresa ou global. Regra: **uma ação só acontece se o crachá do agente E a pessoa que pediu
permitirem** (interseção). No trabalho sem pedido (cron), vale só o crachá, e a aprovação fica com
o dono humano do agente.
Hoje o agente usa o cliente de serviço depois de checar a pessoa; isso continua, mas toda
ferramenta que escreve passa a perguntar `podeFazer(agente, pessoa, permissao, empresa)`.

### 3. Trava e alçadas (`acoes_pendentes` + um único `executarAcao()`)
Toda ferramenta que muda algo é classificada:

| Nível | Exemplo | Regra |
|---|---|---|
| 0 Leitura | consultas, relatórios | livre |
| 1 Interna reversível | criar tarefa, rodar conferência, salvar rascunho | livre, registrada |
| 2 Sai do escritório, dentro da regra | emitir nota sem alerta, guia de competência declarada | palavra de confirmação no WhatsApp **ou** botão no sistema |
| 3 Irreversível / declaração / dinheiro | transmitir PGDAS-D, DCTFWeb, MIT; cancelar nota; mensagem a cliente | só aprovação **no sistema**, por quem tem a permissão |

O modelo nunca executa nível 2 ou 3: ele cria uma **ação pendente** (o que, para quem, valor,
quem pediu, validade). Quem executa é o código, depois do "sim" de uma pessoa. O "emitir" de hoje
vira o primeiro caso desse fluxo (mesmo comportamento, código genérico).
Alçadas configuráveis (`alcadas`): por ação, quem pode aprovar e até que valor.

### 4. Orquestrador
Em vez de um modelo com 60 ferramentas, o Orquestrador recebe **um agente como ferramenta**
(`perguntar_serena`, `perguntar_newton`…). Cada agente roda o próprio ciclo, com as próprias
ferramentas e o próprio crachá, e devolve a resposta. Ganhos: prompt menor (mais barato), cada
agente evolui sozinho e a paridade Serena/Newton fica mais simples.
Primeira versão: o roteamento é o próprio modelo do Orquestrador (Sonnet). Ferramentas gerais
(buscar empresa, certificados, legalização) continuam diretas.

### 5. Gatilhos (`agente_eventos`)
Fila de coisas que acontecem: nota nova com alerta, mensagem nova na caixa postal/DEC, certificado
vencendo, prazo da agenda chegando, ESCALAR da Serena/Newton, busca de notas concluída. Os crons
existentes **publicam** eventos; um cron do Orquestrador lê a fila e decide: resolver sozinho
(nível 0–1), criar ação pendente ou avisar a pessoa certa.
Aviso espontâneo no WhatsApp exige **modelo de mensagem aprovado pela Meta** (fase 3 do assistente).

### 6. Memória da empresa (`agente_memoria`)
Um lugar só para o que a empresa ensinou: regras do manual, decisões ("147 tem equiparação",
"folha paga, não competência"), preferências. Cada item tem origem (quem ensinou, quando), escopo
(empresa, regime, geral) e **aprovação humana** antes de valer. Serena/Newton/Aslan leem dali.
As tabelas de decisão que já funcionam (equiparação nota a nota) continuam; a memória serve para o
que hoje está espalhado em código e prompts.

### 7. Registro único (`agente_execucoes`)
Cada vez que um agente roda: quem pediu (pessoa, cron ou evento), agente, ferramentas, ações
criadas/executadas, custo, duração, resultado, erro. É a base do painel `/admin/agentes`:
- execuções e custo por agente no mês × orçamento (estourou → para e avisa o dono);
- **taxa de exceção** (quanto chegou a uma pessoa) — o indicador de que a empresa ficou mais agêntica;
- fila de aprovações pendentes;
- **evals**: casos reais já resolvidos (ex.: a prova de outubro da Serena) rodados de novo a cada
  mudança de prompt/modelo.

## Equipe de agentes (decidida em 20/12/2026)

Já existem e entram no Alfred com boletim desde o 1º dia: **Serena** (Simples), **Newton** (Presumido),
**Aslan** (Carnê-Leão) e o agente de **Pedido de nota** (ainda sem nome).

Agentes novos, nesta ordem:

| # | Agente | Missão |
|---|---|---|
| 1 | **Heimdall** — saúde do sistema e segurança | Erros de produção, crons parados, filas travadas, revisão dos commits novos **e** segurança: RLS, permissões, acessos estranhos, segredos no código, certificados expostos, LGPD. No boletim, segurança aparece como seção própria. |
| 2 | **Sherlock** — revisão de notas | cTribNac × CNAE, alíquota, município do ISS, retenções, CBS/IBS, nota fora do padrão do cliente |
| 3 | **Norma** — revisão cadastral | Regime, CNAE, situação do CNPJ, CMC, certificado, procuração, responsável, campos faltando |
| 4 | **Rui** — caixa postal e intimações | e-CAC, DEC-RJ, SITFIS: classifica e prioriza intimações, malha, débitos novos |

**Fora por enquanto** (ideias guardadas para o Alfred reavaliar): prazos/agenda, legalização,
oportunidades/Reforma, financeiro da SOMA, DP (folha está no Alterdata), atendimento (roda no Digisac).

**Alfred cria agentes, mas não sozinho:** toda semana lê `agente_execucoes`, exceções e tarefas repetidas e
propõe uma **ficha** (nome, missão, dono humano, gatilho, crachá, métrica, critério de desligar). O
Wellington aprova. Só configuração (prompt + ferramentas existentes) → o agente nasce em **estágio**;
precisa de código → vira briefing/tarefa. Nenhum agente concede permissão a si mesmo ou a outro.

## Como garantir que os agentes estão trabalhando (e como ver)

Cinco perguntas, uma camada para cada. Um agente só "está trabalhando" se passa nas cinco.

### 1. Rodou? — prova de vida
- Cada agente tem na ficha a **agenda esperada** (ex.: Heimdall de hora em hora, Sherlock a cada nota nova + 1x/dia).
- Toda execução grava início e fim em `agente_execucoes`, **inclusive quando falha** (try/finally).
- O Alfred confere a cada hora: agente que deveria ter rodado e não rodou → alerta **"sem sinal"**.
- **Quem vigia o vigia:** o Heimdall confere o Alfred, o Alfred confere o Heimdall, e um cron simples
  (sem IA, só SQL) confere os dois. Se os três calarem, o resumo das 8h não chega — e a ausência já é o aviso.

### 2. Olhou tudo? — cobertura
Rodar não basta. Cada execução registra o **universo** e o **verificado**:
"6.712 notas emitidas ontem · 6.712 conferidas · 0 puladas". Cobertura abaixo de 100% mostra o motivo
(timeout, empresa sem certificado, erro da API). É o indicador que pega o agente que roda mas pula metade.

### 3. Acertou? — qualidade
- **Evidência obrigatória:** todo achado traz a prova (link da nota/empresa, o dado, a regra aplicada).
  Achado sem evidência não conta.
- **Feedback em um clique** em cada achado: *Procede* / *Não procede* / *Já sabia*. Daí sai a
  **precisão** (quanto do que ele aponta é verdade).
- **Gabarito (evals):** cada agente tem casos de prova com resposta conhecida (ex.: notas com erro
  plantado, a prova de outubro da Serena). Roda toda semana e a cada mudança de prompt/modelo; caiu
  abaixo da nota mínima → não publica / volta ao estágio.
- **Amostragem do que ele disse que está OK:** toda semana o Alfred sorteia 5 itens "sem problema" de
  cada agente para uma pessoa conferir. Mede o que a precisão não mede: **o que ele deixou passar**.

### 4. Deixou escapar? — escapes
Quando a equipe, o cliente ou o governo encontra um erro que um agente deveria ter pego (nota rejeitada,
multa, intimação, cliente reclamando), registra-se um **escape** ligado ao agente. Todo escape vira caso
novo no gabarito — assim o mesmo erro não escapa duas vezes. É o indicador mais importante.

### 5. Valeu a pena? — custo e resultado
Custo de IA no mês × orçamento (estourou → pausa e avisa o dono), achados que viraram correção,
tempo médio até resolver, horas da equipe poupadas (estimativa por tipo de achado).

### Boletim de cada agente (semáforo)

| Indicador | Verde | Amarelo | Vermelho |
|---|---|---|---|
| Pontualidade (rodou quando devia) | ≥ 99% | 95–99% | < 95% ou "sem sinal" |
| Cobertura | 100% | 95–99% | < 95% |
| Precisão (procede ÷ avaliados) | ≥ 85% | 70–85% | < 70% |
| Escapes no mês | 0 | 1 leve | qualquer grave |
| Nota no gabarito | ≥ mínima | — | < mínima |
| Custo × orçamento | ≤ 80% | 80–100% | > 100% (pausado) |

**Carreira do agente:** *estágio* (só observa, 2 semanas, compara com a equipe) → *efetivo* (precisão
≥ 85% e nenhum escape grave) → pode ganhar nível de ação maior. Vermelho por 2 semanas → volta ao
estágio. Ninguém usa os achados por 30 dias → o Alfred propõe desligar.

### Onde ver
1. **Painel `/admin/agentes`** — um cartão por agente (rosto, semáforo, última execução, cobertura,
   achados abertos, custo do mês) + fila de aprovações + escapes do mês.
2. **Página de cada agente** — ficha, linha do tempo das execuções (cada uma abre o que olhou, o que
   achou e quanto custou), achados com o botão de feedback, gráfico de precisão e custo, resultado do gabarito.
3. **Alfred no WhatsApp, 8h** — "Bom dia. Ontem 7 de 7 agentes rodaram; Sherlock conferiu 6.712 notas
   (100%) e achou 9 (2 urgentes); Heimdall: 1 cron com erro. Norma está amarela (precisão 72%)."
   Exige modelo de mensagem aprovado pela Meta.
4. **Boletim semanal** (segunda cedo) — o Alfred escreve: quem subiu/caiu no semáforo, escapes e o que
   virou gabarito, proposta de agente novo ou de desligar algum.

### Tabelas a mais (entram na F0/F4)
- `agentes.agenda_esperada`, `agentes.status_carreira` (estagio/efetivo/pausado/desligado)
- `agente_execucoes`: + `universo`, `verificados`, `pulados`, `motivo_pulo`
- `agente_achados` (agente, execução, gravidade, evidência, status, feedback, quem avaliou)
- `agente_escapes` (agente, descrição, gravidade, origem, caso de gabarito criado)
- `agente_evals` + `agente_eval_resultados` (caso, resposta esperada, resposta obtida, nota)

## Avisos: os agentes procuram o dono (21/12/2026, etapa 1)

`lib/agentes/avisos.ts`, tabela `agente_avisos` (fase_dz). Só para o dono.

- **Resumo das 8h** (dias úteis, na mesma mensagem dos combinados): o que mudou desde o último e até 3 achados
  altos/críticos para decidir. Novos antes; faltando, completa com o estoque, sem repetir o mesmo por 7 dias.
- **Urgente** (`/api/cron/agentes-avisos`, 8h50–20h50, de hora em hora): intimação fiscal nova, CNPJ fora de
  ATIVA, fila travada, pico de erro de emissão, ação travada, segurança alta/crítica. Uma vez por problema; a
  intimação é contada por mensagem, porque o achado do Rui é por empresa × tipo.
- **Resposta por número** ("1 procede"): os itens vão como nota interna junto da mensagem da pessoa (48 h). O aviso
  **não** entra no histórico: a última mensagem do Alfred é o que "emitir"/"confirmar" aprovam.
- **Janela de 24 h**: conferida antes de enviar, porque a Meta aceita e descarta depois. Fechada: modelo aprovado
  (`alfred_resumo_diario`, `alfred_alerta_urgente`) com botão "Ver…", que entrega o texto. Situação e envio dos
  modelos em `/admin/agentes/alfred`. Último recurso: e-mail (falta SMTP_USER/SMTP_PASS na Vercel).

### Etapa 2: a equipe recebe (21/12/2026)

`lib/agentes/distribuir.ts`, tabela `agente_tarefas` (fase_ea), dentro do cron `agentes-avisos`.

- **Quem**: `agentes.dono_id`, trocável em `/admin/agentes/<agente>`. Hoje Douglas Camara em Sherlock, Rui e Norma.
- **O quê**: achado alto ou crítico, com empresa, surgido depois de `distribuir_desde`. Decisão do Wellington: **só o
  que for novo**; o estoque fica no painel e no resumo dele.
- **Rui**: a tarefa nasce da mensagem (o achado é por empresa × tipo). **SITFIS**: só pendência nova em relação ao
  mês anterior, então o primeiro relatório da carteira não vira tarefa.
- **Prazo**: crítica 2 dias úteis, alta 5. Teto de 15 por dia; crítica não espera.
- **Fecha sozinha** quando o problema some. "Não se aplica" = "Não procede" no achado (menos no Rui).
- **Volta para o dono** no resumo das 8h se atrasar, ou se foi concluída há 3 dias e o problema continua.
- Limite conhecido: achado agrupado por empresa × mês que já estava no estoque não abre tarefa se só crescer.
- Heimdall (:45) e Rui (7h40) passaram a rodar antes do resumo das 8h.

## Fora do escopo (decisão já tomada em 10/12)
Revelar senhas, certificados, usuários/permissões e apagar dados não passam por agente nenhum.
Atendimento a cliente continua humano no Digisac (pedido de nota segue como está).

## Fases

| Fase | Entrega | Muda algo para a equipe? |
|---|---|---|
| **F0 Fundação** | Tabelas `agentes`, `agente_permissoes`, `acoes_pendentes`, `agente_execucoes`; `executarAcao()`; o "emitir" passa por ele; registro de cada resposta do WhatsApp | Não (mesmo comportamento) |
| **F1 Orquestrador** | Agentes como ferramentas; Serena, Newton, Aslan e Pedido de nota registrados com crachá; WhatsApp liberado para mais gente da equipe com interseção de permissões | Sim: mais gente usa |
| **F2 Ações internas** | Nível 1 e 2 (tarefas, conferências, aprovação de ESCALAR, guias) — é a fase 2 do assistente | Sim |
| **F3 Gatilhos e avisos** | `agente_eventos`, crons publicando, resumo das 8h, intimação nova, exceções do dia; modelo Meta aprovado | Sim: o sistema puxa a conversa |
| **F4 Painel e evals** | `/admin/agentes`: custo, exceções, aprovações, memória para aprovar, evals | Sim (gestão) |
| **F5 Nível 3** | Transmitir, cancelar, falar com cliente — com aprovação no sistema | Só depois de semanas de F2–F4 |
| **Depois** | "Fábrica de agentes": modelo de ficha (dono, processo, crachá, métrica, critério de desligar) para criar agente novo com checklist — não geração automática | — |

## Decisões tomadas

- **19/12/2026 — Porta de entrada:** o Orquestrador usa o número que já existe do assistente interno
  (+55 24 99279-0477, Cloud API oficial, `WHATSAPP_ASSISTENTE_PHONE_NUMBER_ID`). Não haverá número novo;
  o assistente atual vira o Orquestrador.
- **19/12/2026 — Nome:** o Orquestrador se chama **Alfred** (o mordomo do Batman: cuida de tudo
  nos bastidores, coordena a equipe e chama o dono só quando precisa).
- **20/12/2026 — Equipe:** Heimdall (sistema + segurança, unificados), Sherlock (notas), Norma (cadastro),
  Rui (caixa postal), nessa ordem; o resto fica para depois. Heimdall é o primeiro, já gravando em
  `agentes`/`agente_execucoes`.

## Decisões em aberto (do Wellington)

2. **Quem da equipe** entra no WhatsApp na F1, e se cada um fala só com o Orquestrador ou também
   direto com um agente ("Serena, …").
3. **Nível 2 no WhatsApp**: aceitar a palavra de confirmação para tudo do nível 2, ou só para nota?
4. **Orçamento** mensal por agente (referência: Serena ~US$ 0,065/empresa por auditoria; WhatsApp
   R$ 0,20–0,50 por pedido).
5. **Avisos proativos (F3)**: o que justifica interromper alguém no WhatsApp e o que fica só no painel.

## Riscos

- **Pasta compartilhada**: várias sessões mexem no soma-nfse; commits só com `git commit -- <caminhos>`.
- Migrations aplicadas à mão (histórico do Supabase defasado): nunca `db push` sem conferir.
- O Orquestrador mal roteado responde com o agente errado → evals de roteamento já na F1.
- Custo: agentes chamando agentes multiplicam tokens → orçamento e cache de prompt desde a F0.
