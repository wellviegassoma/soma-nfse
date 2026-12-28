# Produtividade — uso dos computadores, prints e saúde das máquinas

Status: **fase 1 publicada** (27/12/2026, commit 01893a7) e com a primeira máquina enviando dados.
**Fase 2 publicada** (27/12/2026, commit e56dd38, migration fase_ed aplicada); falta reinstalar o
agente nas máquinas. **Fase 3 publicada** (27/12/2026, commit 36174f6, fase_ee aplicada); agente 0.3.0 instalado e inventário gravando (correção 8d6a466). **Fase 4 publicada** (27/12/2026, fase_ef aplicada); agente 0.4.0 instalado pelo código na máquina do Wellington; falta as minutas passarem pelo advogado. **Fase 5 publicada** (28/12/2026, commit c36c70d, fase_eg aplicada; seção 15): telas Gestão e Automação e agente 0.5.0 com contagem de teclas, cliques e cópias; a máquina do Wellington se atualizou sozinha. **Drucker construído** (28/12/2026, seção 16); falta aplicar a fase_eh e publicar. Texto anterior: falta reinstalar o agente 0.3.0 e
conferir o inventário real. O que foi feito em cada fase está nas seções 11, 12 e 13. Decisões na seção 2; em aberto, seção 9.

## 1. O que é

Um módulo para os sócios acompanharem o desempenho da equipe e o estado do parque de máquinas:

1. **Uso**: o que cada pessoa usa no computador ao longo do expediente (programa, site, título da
   janela), classificado em produtivo, improdutivo ou neutro.
2. **Prints**: captura da tela quando o uso cai em categoria improdutiva.
3. **Inventário e saúde**: o que cada máquina tem e como ela se comporta, para decidir upgrades.

São duas peças:

- **Agente**: programa Windows instalado em cada máquina. Fica em `agente-produtividade/`, na raiz do
  repositório (como a `extensao-sei/`), com instalador.
- **Painel**: módulo `/admin/produtividade` no soma-nfse, visível só para sócios.

Universo: cerca de 20 máquinas, todas da empresa, todas Windows; cerca de 10 em home office.

## 2. Decisões tomadas (27/12/2026)

| Tema | Decisão |
|---|---|
| Onde fica o painel | Dentro do soma-nfse (login, equipe, Tarefas e Alfred já existem) |
| Print de tela | Entra desde a primeira versão |
| Quando o print acontece | Só em uso improdutivo e só no horário de expediente |
| O que nunca é capturado | Bancos, gov.br e demais itens da lista de exclusão (seção 4.3) |
| Ajuste | Se a captura se mostrar excessiva, reduz-se pelas configurações, sem reinstalar o agente |
| Registro de teclas | Não existe. O agente só mede se houve atividade, nunca o que foi digitado |
| Expediente | 8h às 18h, segunda a sexta, para todos |
| Fora do expediente | O uso é registrado normalmente; nunca há print |
| Aviso na tela a cada print | Não há. A equipe é comunicada por escrito pelo Wellington (seção 8) |
| Quem vê o painel | Só os sócios. O funcionário não vê nem o próprio |
| Almoço | Não é descontado nem pausado: a coleta segue e o intervalo é medido (seção 5.1) |

## 3. O agente

### 3.1 Como roda

O Windows não deixa um serviço enxergar a janela do usuário nem capturar a tela. Por isso são dois
processos:

- **Serviço** (conta do sistema): inventário, saúde da máquina, atualização automática e vigia do
  coletor.
- **Coletor** (sessão do usuário, inicia no logon): janela ativa, ociosidade e print. Fica com um
  ícone na bandeja, visível.

Proposta de tecnologia: .NET 8 (C#), executável único, instalador MSI assinado digitalmente (sem
assinatura, o antivírus e o SmartScreen bloqueiam).

### 3.2 O que coleta

| Dado | Como | Frequência |
|---|---|---|
| Programa e título da janela ativa | API do Windows | Amostra a cada 5 s, consolidada em blocos |
| Site (domínio e endereço) no Chrome e no Edge | Leitura da barra de endereço por acessibilidade, sem extensão | Junto com a janela |
| Ociosidade | Tempo desde o último teclado/mouse; ocioso após 3 min | Contínuo |
| Print | Captura do monitor da janela ativa | Regras da seção 4 |
| Inventário | Processador, memória, discos, Windows, programas instalados, nº de série | No início e 1 vez por dia |
| Saúde | CPU, memória, disco livre, SMART, tempo de boot, travamentos | Média por hora |

### 3.3 Blocos, não amostras

O agente consolida na própria máquina e envia blocos: "Domínio, 09:02 às 09:41". Trocas de menos de
10 s são absorvidas pelo bloco vizinho. Envio a cada 5 minutos por HTTPS; sem internet, guarda em
fila local e envia depois. Funciona igual no escritório e em casa, sem VPN.

### 3.4 Identidade da máquina

Na instalação, o agente recebe um **token do dispositivo**, gerado no painel e vinculado a um
usuário do soma-nfse. O token só permite enviar dados e pode ser revogado (troca, roubo,
desligamento). O agente nunca usa login de pessoa.

### 3.5 Configuração remota

A cada envio o agente recebe a configuração vigente: horário de expediente, regras de categoria,
lista de exclusão e parâmetros do print. Mudou no painel, vale em até 5 minutos em todas as máquinas.

## 4. Prints

### 4.1 Quando captura

Todas as condições precisam valer:

1. Dentro do expediente da pessoa.
2. O bloco atual está em categoria **improdutiva**.
3. O programa ou site **não** está na lista de exclusão.
4. A pessoa não está ociosa.

Ritmo proposto: 1 print quando o bloco improdutivo completa 60 s, depois 1 a cada 5 min enquanto
continuar. Teto de 30 prints por pessoa por dia. Os três números são configuráveis.

### 4.2 Como guarda

- JPEG com 1280 px de largura, perto de 150 KB.
- Bucket privado no Storage, fora do banco. O painel abre por link temporário.
- Retenção de 30 dias, com limpeza diária automática.
- Só sócios abrem. Cada abertura fica registrada (quem, quando, qual print).

### 4.3 Lista de exclusão

Trava que vale acima de qualquer categoria. Se a janela ativa bate na lista, não há print, e o bloco
é registrado só como "Privado", sem título nem endereço.

Lista inicial:

- Bancos e pagamentos (Itaú, Bradesco, Santander, BB, Caixa, Nubank, Inter, C6, Sicoob, Sicredi,
  PicPay, Mercado Pago, PayPal e aplicativos de banco).
- gov.br e subdomínios, e-CAC, Meu INSS, Conecta SUS.
- Saúde: portais de laboratório, plano de saúde e telemedicina.
- Gerenciadores de senha e telas de login.
- Janelas anônimas do navegador.

Editável no painel. Risco conhecido: um site sensível fora da lista, e classificado como
improdutivo, é capturado. Por isso a lista é revisada no primeiro mês com base nos prints reais.

### 4.4 Volume estimado

Cerca de 5 mil prints por mês, perto de 1 GB no Storage com retenção de 30 dias.

## 5. Categorias

- Regras por **programa** (executável) ou **site** (domínio), em três classes: produtivo,
  improdutivo, neutro.
- Regra pode valer para todos ou para um **setor** (WhatsApp Web é produtivo no atendimento).
- O que não tem regra entra como **não classificado** e aparece numa fila no painel para os sócios
  classificarem. Não classificado não gera print.
- Carga inicial: Domínio, eContador, e-CAC, soma-nfse, Office, Digisac, prefeituras e Receita como
  produtivos; redes sociais, vídeo, streaming, jogos e compras como improdutivos.

### 5.1 Almoço e jornada

O agente não sabe quando a pessoa almoça; o painel deduz. O **almoço** do dia é o maior período
ocioso contínuo entre 11h e 15h. A partir daí, por pessoa e por dia:

- Início, fim e duração do almoço.
- **Almoço longo**: duração acima do previsto (1 h, configurável) mais 10 min de tolerância.
- **Trabalhou no almoço**: nenhum período ocioso de pelo menos 30 min entre 11h e 15h.
- Primeiro e último uso do dia, e tempo ativo antes das 8h e depois das 18h.

Limite: ocioso significa sem teclado e mouse. Uma ligação longa ou uma reunião presencial perto do
meio-dia pode ser lida como almoço. O painel mostra o dado; a conclusão é de quem lê.

Atenção trabalhista: esses registros mostram trabalho no intervalo e fora do horário. O mesmo dado
que serve à gestão serve de prova de hora extra ou de intervalo não usufruído.

## 6. Painel (`/admin/produtividade`)

| Aba | Mostra |
|---|---|
| Equipe | Por pessoa, no período: horas ativas, % produtivo, improdutivo, neutro e ocioso; comparação com a semana anterior |
| Pessoa | Linha do tempo do dia em blocos coloridos; programas e sites mais usados; prints do dia |
| Jornada | Por pessoa e dia: primeiro e último uso, almoço (início, fim, duração), almoço longo, trabalho no almoço, tempo fora do expediente |
| Prints | Galeria filtrável por pessoa, data e site |
| Categorias | Regras, fila de não classificados, lista de exclusão |
| Máquinas | Inventário, nota de saúde, candidatas a upgrade com o motivo |
| Configurações | Expediente por pessoa, parâmetros do print, dispositivos e tokens |

Candidata a upgrade, regras iniciais: memória acima de 85% em mais da metade das horas; disco
mecânico (HD); disco com menos de 15% livre; alerta SMART; boot acima de 2 minutos.

## 7. Dados

Schema próprio `produtividade`, sem nenhuma política que dê acesso a cliente ou a funcionário comum.
Leitura só para sócios; escrita só pela função de ingestão.

| Tabela | Conteúdo | Retenção |
|---|---|---|
| `dispositivos` | Máquina, usuário vinculado, token (hash), última comunicação | Permanente |
| `blocos_uso` | Usuário, início, fim, programa, título, domínio, categoria | 90 dias |
| `resumo_diario` | Usuário, dia, programa ou domínio, categoria, minutos | Permanente |
| `capturas` | Usuário, horário, bloco, caminho no Storage | 30 dias |
| `capturas_acessos` | Quem abriu qual print e quando | Permanente |
| `regras_categoria` | Programa ou domínio, classe, setor | Permanente |
| `exclusoes` | Programa ou domínio que nunca é capturado | Permanente |
| `inventario` | Hardware e programas por máquina | Último retrato + histórico de mudanças |
| `saude_horaria` | Máquina, hora, CPU, memória, disco | 12 meses |
| `configuracao` | Expediente e parâmetros | Permanente |

Volume do banco: cerca de 210 MB no primeiro ano, mais 50 MB a cada ano seguinte. O painel lê o
`resumo_diario`; o detalhe só é consultado ao abrir uma pessoa e um dia.

Ingestão: uma rota que recebe o lote do agente, valida o token do dispositivo, aplica a categoria e
grava. Cerca de 53 mil chamadas por mês.

## 8. Transparência com a equipe

Antes de instalar em qualquer máquina que não seja de sócio:

1. **Política de uso dos equipamentos** por escrito: o que é coletado, que há print em uso
   improdutivo, o horário, o que nunca é capturado, por quanto tempo fica guardado e quem vê.
2. **Termo de ciência** assinado por cada pessoa, inclusive as de home office.
3. Ícone do agente visível na bandeja.

Recomendação mantida: validar a política com advogado trabalhista antes da instalação geral.

## 9. Em aberto

| # | Pergunta | Proposta |
|---|---|---|
| 1 | Duração prevista do almoço | 1 hora para todos |
| 2 | Plano e uso atual do Supabase | Conferir em Settings > Usage antes de começar |

Respondidas em 27/12/2026 e movidas para a seção 2: expediente, coleta fora do expediente, aviso do
print, acesso do funcionário ao painel e tratamento do almoço.

## 10. Fases

1. **Agente mínimo + ingestão**: janela ativa, ociosidade, blocos, token, expediente. Painel com
   Equipe e Pessoa. Teste na máquina do Wellington e em mais uma.
2. **Categorias e prints**: regras, fila de não classificados, lista de exclusão, captura, galeria,
   registro de acessos, limpeza automática.
3. **Máquinas**: inventário, saúde, candidatas a upgrade.
4. **Instalador assinado e implantação**: política e termos assinados, instalação nas 20 máquinas,
   atualização automática.
5. **Cruzamentos**: Tarefas (horas × entregas) e resumo semanal pelo Alfred.

## 11. Fase 1 — o que foi construído (27/12/2026)

| Peça | Onde |
|---|---|
| Tabelas, RLS, permissão `produtividade.ver` e resumo por dia | `supabase/migrations/20261227100000_fase_ec_produtividade.sql` |
| Ingestão com token do dispositivo | `frontend/src/app/api/produtividade/ingest/route.ts` |
| Equipe, Pessoa (linha do tempo, almoço, mais usados) e Dispositivos | `frontend/src/app/admin/produtividade/` |
| Agente 0.1.0, build e instalador por usuário | `agente-produtividade/` |

Mudanças em relação ao plano:

- **Tabelas em `public` com prefixo `produtividade_`**, e não num schema próprio. Schema novo exigiria
  expor mais um schema na API do Supabase; o isolamento vem da RLS, que só libera leitura a quem tem
  `produtividade.ver` e não dá escrita a ninguém além da service role da ingestão.
- **Agente em C# 5 sobre o .NET Framework 4.x**, e não .NET 8. O compilador e o runtime já vêm no
  Windows: o executável tem 20 KB e roda sem instalar nada na máquina.
- **Um processo só**, na sessão do usuário, iniciado por tarefa agendada no logon. O serviço separado
  entra na fase 3, junto com inventário e saúde.
- **Blocos cortados a cada 5 minutos do relógio.** Assim nenhum bloco atravessa as 8h ou as 18h, e a
  tela junta os vizinhos iguais para mostrar "09:02–09:41".
- **Almoço já aparece na tela da Pessoa**; a aba Jornada (visão da equipe) fica para a fase 2.
- `resumo_diario` e a limpeza de 90 dias ficam para a fase 2: com poucas máquinas, o resumo sai direto
  dos blocos.

Testado: compilação; coleta, ociosidade retroativa, corte de 5 minutos e envio contra um servidor
local; leitura do endereço no Chrome; tipos e lint do painel. **Não testado**: a migration (não há
Postgres local) e a ingestão real com o banco.

## 12. Fase 2 — o que foi construído (27/12/2026)

| Peça | Onde |
|---|---|
| Regras, exclusões, capturas, registro de acessos, resumo diário, bucket privado, classificação e arquivamento | `supabase/migrations/20261227150000_fase_ed_produtividade_categorias_prints.sql` |
| Ingestão devolvendo regras, exclusões, expediente e ritmo dos prints | `frontend/src/app/api/produtividade/ingest/route.ts` |
| Recebimento de print, com as travas conferidas de novo | `frontend/src/app/api/produtividade/captura/route.ts` |
| Limpeza diária (prints 30 dias; blocos 90 dias, depois de somar no resumo) | `frontend/src/app/api/cron/produtividade-limpeza/route.ts` |
| Abas Jornada, Prints, Categorias e Configurações; classes na Equipe e na Pessoa | `frontend/src/app/admin/produtividade/` |
| Agente 0.2.0 | `agente-produtividade/` |

Como ficou:

- **A classe não é gravada no bloco.** É aplicada na leitura, pelas regras do momento: mudar uma regra
  reclassifica o histórico. A mesma lógica existe em três lugares, que precisam mudar juntos:
  `produtividade_classificar` (SQL), `classificar` (`lib/produtividade.ts`) e `Classificar` (`Agente.cs`).
- **Regra por pessoa no lugar de regra por setor.** A equipe não tem cadastro de setor; a exceção é por
  pessoa e ganha da regra geral.
- **Dois níveis na lista "Nunca capturar".** "Ocultar" (bancos, saúde, senhas): nem o nome sai da
  máquina, o tempo aparece como `(privado)`. Sem ocultar (gov.br): registra normalmente, por ser
  ferramenta de trabalho, mas nunca captura.
- **Travas do print em dois lugares.** O agente decide; o servidor confere de novo expediente, exclusão,
  classe improdutiva e teto diário, e recusa o que não passar.
- **Registro de acesso.** Abrir a galeria de uma pessoa grava uma linha por print mostrado, por sócio e
  por dia. A lista geral do dia mostra só a contagem, sem abrir imagem.

Limites conhecidos: janela anônima do Chrome não é detectável; o resumo diário ainda não é lido pelas
telas (só passa a importar quando houver blocos com mais de 90 dias); as máquinas precisam do agente
0.2.0 reinstalado à mão, porque atualização automática é da fase 4.

Testado: compilação; classificação, print, fila e envio contra um servidor local; captura com dois
monitores de escalas diferentes (a primeira versão saía deslocada e quase preta; corrigido); tipos e
lint. **Não testado**: a migration, a rota de captura real com o bucket, as telas novas e o cron.

## 13. Fase 3 — o que foi construído (27/12/2026)

| Peça | Onde |
|---|---|
| Inventário (um retrato por máquina), saúde por hora e o resumo por período | `supabase/migrations/20261227190000_fase_ee_produtividade_maquinas.sql` |
| Ingestão aceitando `saude` e `inventario` no mesmo envio dos blocos | `frontend/src/app/api/produtividade/ingest/route.ts` |
| Regra da nota e das candidatas a upgrade | `frontend/src/lib/produtividade-maquinas.ts` |
| Aba Máquinas e a ficha de cada máquina | `frontend/src/app/admin/produtividade/maquinas/` |
| Limpeza da saúde com mais de 12 meses | `frontend/src/app/api/cron/produtividade-limpeza/route.ts` |
| Agente 0.3.0 (coleta em `src/Maquina.cs`) | `agente-produtividade/` |

Nota de 0 a 100, cada achado tira pontos:

| Achado | Pontos | Upgrade sugerido |
|---|---|---|
| Disco com alerta ou falha de saúde | 40 | Trocar o disco |
| Windows em disco mecânico (HD) | 35 | Trocar por SSD |
| Menos de 8 GB de memória | 25 | Aumentar a memória |
| Memória acima de 85% em mais da metade das horas | 25 | Aumentar a memória |
| Disco do sistema com menos de 5% livre | 25 | |
| Memória acima de 85% em 20% a 50% das horas | 10 | |
| Processador acima de 80% em mais de 30% das horas | 15 | |
| Disco do sistema com menos de 15% livre | 15 | |
| 2 ou mais desligamentos inesperados em 7 dias | 15 | |
| Mais de 2 minutos para ligar | 10 | |
| 10 ou mais travamentos de programa em 7 dias | 5 | |
| Windows 10 | 5 | |

Candidata a upgrade = tem pelo menos um upgrade a sugerir. O uso só entra na nota depois de 8 horas
medidas.

Mudanças em relação ao plano:

- **Sem serviço do Windows.** O plano previa um serviço em conta do sistema para inventário e saúde.
  Tudo que a tela precisa sai como usuário comum, então o agente continua um processo só e o instalador
  não pede administrador. O preço: o desgaste detalhado do SSD (SMART) fica de fora; vale a saúde que o
  Windows informa (ok, alerta, falha).
- **Só o retrato mais recente do inventário**, sem histórico de mudanças.
- **Saúde medida só com alguém logado**, que é quando o agente roda.

Testado: compilação; inventário real desta máquina contra um servidor local (inclusive tempo de boot e
travamentos, lidos sem administrador); tipos e lint. **Não testado**: a migration, a gravação real e as
telas novas.

## 14. Fase 4 — o que foi construído (27/12/2026)

| Peça | Onde |
|---|---|
| Migration (código de instalação) | `supabase/migrations/20261227230000_fase_ef_produtividade_instalacao.sql` |
| Troca do código pelo token | `frontend/src/app/api/produtividade/parear/route.ts` (rota pública) |
| Versão publicada do agente | `frontend/public/agente/SomaAgente.exe` + `frontend/src/lib/produtividade-agente.json`; vai em toda resposta do ingest |
| Painel | Dispositivos: "Gerar código de instalação", "Código de instalação" por máquina, aviso de máquina parada |
| Instalador e atualização | `agente-produtividade/src/Instalacao.cs`; agente 0.4.0 |
| Minutas | `docs/produtividade/` — política de uso e termo de ciência (Word) |

Decisões desta fase:

- **O instalador é o próprio agente.** Aberto fora de `%LOCALAPPDATA%\Programs\SomaAgente`, mostra a
  janela que pede o código. Um arquivo só para baixar, instalar e atualizar.
- **Código de 8 caracteres, 30 minutos, uso único**, guardado só como SHA-256. O dispositivo nasce com um
  hash de token que nenhum token produz; o token de verdade nasce no pareamento. Gerar código para uma
  máquina existente não derruba o token atual: ele só é trocado quando o código é usado.
- **Início com o Windows pela chave Run do usuário**, que não exige administrador. A tarefa agendada das
  fases 1 a 3 é removida na instalação.
- **Atualização só do mesmo servidor e com SHA-256 conferido.** O agente monta o endereço do download a
  partir do endereço para o qual já envia; o servidor informa apenas versão e SHA-256.
- **Sem assinatura digital por enquanto** (decisão do Wellington): avaliar depois de instalar em duas ou
  três máquinas, conforme o antivírus e o SmartScreen se comportarem.
- **Máquina parada**: ativa e com pelo menos um dia de expediente inteiro sem envio. Não conhece feriado
  nem férias; é aviso, não acusação.

Testado contra um servidor local: código errado (recusado, com a mensagem), código certo (config.json
gravado, envio com o token), atualização com SHA-256 errado (recusada, nada trocado) e atualização de
verdade 0.4.0 → 0.4.1 (baixou, trocou, reiniciou, apagou o executável anterior). Tipos e lint limpos.
**Não testado**: a migration, a rota de pareamento de verdade, as telas, a janela do instalador, a cópia
para a pasta de instalação e a chave Run (dependem de rodar o instalador na máquina), e a aparência das
minutas (sem LibreOffice aqui para renderizar).

## 15. Fase 5 — o que foi construído (27/12/2026)

Pedido: um painel para decidir como gestor e a identificação de trabalho manual
que dá para automatizar (ex.: muita digitação → IA no lugar).

**Agente 0.5.0** (`src/Entrada.cs`). Conta QUANTAS teclas, cliques e cópias
houve em cada bloco; nunca qual tecla nem o conteúdo copiado. Usa Raw Input
(`RegisterRawInputDevices` com janela invisível) e `AddClipboardFormatListener`
— sem gancho de teclado (`SetWindowsHookEx`), que é o que antivírus costuma
marcar. Do teclado só lê o indicador apertou/soltou. Avisos de cópia a menos de
250 ms do anterior não contam (uma cópia gera mais de um aviso). No que a
lista de exclusão oculta (`(privado)`), nem a quantidade é guardada. As
contagens entram no bloco em uso a cada amostra de 5 s.

**Banco** (`20261228010000_fase_eg_produtividade_gestao.sql`). Colunas
`teclas`, `cliques`, `copias` em `produtividade_blocos` e no resumo diário
(nulo = agente antigo, sem medição); `produtividade_arquivar` passa a levá-las.
Funções de leitura, todas security invoker:

- `produtividade_trechos` — tempo ativo seguido no mesmo programa/site, com a
  marca de troca de janela;
- `produtividade_gestao_dias` — por pessoa e dia: trocas e concentração no
  expediente, pausa do almoço (mesma regra de `deduzirAlmoco`) e contagens;
- `produtividade_atividades` — por programa/site na equipe: tempo, pessoas,
  telas diferentes e contagens;
- `produtividade_alternancias` — pares A ↔ B com vai e volta (A, B, A sem pausa).

**Telas** (`lib/produtividade-gestao.ts`, só funções puras).

- **Gestão** (`/admin/produtividade/gestao`): quatro indicadores da equipe com
  a variação contra o período anterior; "Precisa da sua atenção" (queda de
  tempo produtivo, jornada curta, sobrecarga, almoço, improdutivo, trabalho
  fragmentado, sem registro); carga e ritmo por pessoa contra a mediana; para
  onde vai o tempo do escritório, com projeção de horas por mês.
- **Automação** (`/admin/produtividade/automacao`): ranking por horas no mês,
  pesado pelos sinais (digitação pesada, muito copiar e colar, muitos cliques,
  muitas telas por dia, vai e volta); tabela de vai e volta; maiores
  consumidores de tempo sem sinal.

Os limites dos alertas e dos sinais estão em `LIMITES`
(`lib/produtividade-gestao.ts`). Foram escolhidos antes de haver dados da
equipe: rever depois de algumas semanas. Período máximo das duas telas: 31 dias.

**Limites conhecidos.** Mede uso de ferramenta, não entrega. Concentração é
"15 min ou mais no mesmo programa", o que penaliza quem trabalha alternando
dois sistemas. "Telas por dia" usa o título da janela, que em alguns programas
não muda de um cliente para outro. Usuário com duas máquinas ao mesmo tempo
mistura os trechos.

**Minutas.** Política e termo passaram a citar a contagem de teclas, cliques e
cópias (somente a quantidade).

## 16. Drucker — o gestor de produtividade (28/12/2026)

Agente da equipe do Alfred (`docs/orquestrador.md`), no molde do Heimdall, Sherlock, Norma e Rui. Pedido do Wellington: "analisa, sugere, identifica anomalias, melhorias, análise dos equipamentos, pessoas improdutivas, ociosas, sobrecarregadas", avisando pelo Alfred no WhatsApp e com a análise dele no painel.

**O que faz**

- **Regras, todo dia útil às 7h15** (`/api/cron/drucker`, sem IA): lê os últimos 7 dias (até ontem) com as mesmas funções das telas Gestão, Automação e Máquinas e grava as exceções em `agente_achados`:
  - `equipe`: os alertas de `gerarAlertas` (queda, jornada curta, sobrecarga, almoço, improdutivo, fragmentação, sem registro e, novo nesta fase, **ociosidade**: 35% ou mais do expediente sem uso, fora o almoço; 50% é alta);
  - `maquinas`: máquina candidata a upgrade (nota abaixo de 40 é alta);
  - `automacao`: até 3 atividades com sinal de trabalho manual e 10 h/mês ou mais.
  O que deixa de aparecer é resolvido sozinho pelo registro único.
- **Parecer, toda segunda-feira** (ou `?parecer=1`, ou o botão "Pedir análise agora"): a IA (`claude-sonnet-5-5`, variável `DRUCKER_MODELO`) recebe só os números já calculados e devolve manchete, equipe, pessoas, automação, máquinas e até 5 próximos passos. Fica em `produtividade_pareceres`, junto com os dados enviados (a prova do parecer). Custo medido no teste: US$ 0,04 por parecer.

**Onde aparece**

- Aba **Drucker** (`/admin/produtividade/drucker`): análise completa, achados em aberto com "Tratado" e "Não procede", análises anteriores e o botão de pedir análise.
- Cartão "Análise do Drucker" no topo de **Gestão** (equipe, pessoas e o que decidir), **Automação** e **Máquinas** (a seção de cada uma).
- **Alfred**: achado alto entra em "Para o senhor decidir" do resumo das 8h; parecer novo entra como bloco próprio, com a manchete e 3 passos (`blocoDrucker` em `lib/agentes/drucker.ts`, chamado por `blocoAgentes`). Só o dono recebe.
- `/admin/agentes/drucker`: ficha, execuções, custo e "Rodar agora" (só as regras).

**Cuidados**

- Os achados falam de pessoas: política restritiva em `agente_achados` e `agente_execucoes` exige `produtividade.ver` para as linhas do Drucker, além de super admin.
- Não viram tarefa de ninguém: `lib/agentes/distribuir.ts` só distribui Sherlock, Rui e Norma.
- Ele aponta com a evidência e não rotula; não fala com funcionário e não muda configuração.
- A IA recebe nome e números de uso de cada pessoa. As minutas da política e do termo ainda não citam análise por IA: ponto para o advogado.

**Arquivos**: `supabase/migrations/20261228120000_fase_eh_drucker.sql`, `frontend/src/lib/agentes/drucker.ts`, `frontend/src/lib/produtividade-drucker.ts`, `frontend/src/app/api/cron/drucker/route.ts`, `frontend/src/app/admin/produtividade/Drucker.tsx`, `frontend/src/app/admin/produtividade/drucker/`, ações em `frontend/src/lib/actions/produtividade.ts`.

**Testado em 28/12**: migration em produção dentro de transação desfeita; leitura dos dados reais (1 pessoa, nenhum achado); regras e parecer com equipe simulada de 6 pessoas. Não testado: telas abertas logado, gravação real de achados e parecer, mensagem do Alfred.
