# Atendimento: painéis de supervisão (briefing)

Rascunho para aprovar antes de escrever código. Data: 29/11/2026. Origem: `replica/features.csv`,
onde Agora, Histórico de chamados e Estatísticas são usados pela equipe e não existem no SOMA.

Gabarito visual: o print `docs/atendimento-visual/S12-agora.jpg` e a seção 6 de
`docs/atendimento-visual.md`. Histórico e Estatísticas do Digisac **não foram vistos**: o
navegador travou ao abrir o menu. O desenho abaixo vem do que esses painéis costumam ter e do
que temos de dado. Se for importante igualar o Digisac, vale abrirmos as telas juntos antes.

## Onde fica

Três abas novas no topo do `/atendimento` (mesmo layout do inbox), para quem tem acesso ao
Atendimento:

```
/atendimento/agora          quem está atendendo o quê neste momento
/atendimento/historico      busca de chamados (abertos e fechados)
/atendimento/estatisticas   tempos e volume por período, departamento e atendente
```

## 1. Agora

O mesmo layout do Digisac: uma grade de cartões, **um por atendente**.

- **Cabeçalho do cartão:** nome, status (ver "Presença" abaixo) e total de chamados abertos.
- **Corpo:** os chamados abertos daquele atendente, com contato, hora, prévia e contador de não
  lidas. O clique abre o chamado no inbox.
- **Aba "Filas":** um cartão por departamento com os chamados em FILA (sem atendente), do mais
  antigo para o mais novo, mostrando há quanto tempo cada um espera.
- **Aba "Resumo":** números do momento (abertos, na fila, maior espera, não lidas) por
  departamento.
- **Filtros:** departamento e conexão.
- **Atualização:** sozinho, pelo Realtime que o inbox já usa, sem precisar recarregar.

**Presença.** O Digisac marca o operador como ausente depois de 5 minutos sem mexer no sistema.
O SOMA não grava presença hoje. Proposta: o inbox aberto manda um sinal a cada minuto, gravado
em `atendimento_presenca` (usuário e último sinal). É considerado "online" quem deu sinal nos
últimos 5 minutos. **Isso exige uma migration nova.**

## 2. Histórico de chamados

Uma tabela paginada com todos os chamados, inclusive os fechados.

- **Colunas:** protocolo, contato ou grupo, empresa, departamento, atendente, status, aberto
  em, fechado em, duração, assunto.
- **Filtros:** período, status, departamento, atendente, conexão, empresa e busca por
  protocolo, nome ou número.
- **Clique:** abre a conversa só para leitura, com a linha do tempo completa (mensagens, notas
  internas, transferências e o resumo do fechamento).
- **Exportar:** planilha .xlsx do resultado filtrado, no padrão das outras exportações do
  sistema.
- **Consultas:** usam `buscarTudoPaginado` onde passar de 1.000 linhas.

## 3. Estatísticas

Período escolhido (hoje, 7 dias, 30 dias ou datas livres), com filtro de departamento e de
atendente.

| Indicador | Como calcula |
|---|---|
| Chamados abertos e fechados | contagem por `aberto_em` e `fechado_em` |
| Tempo até a primeira resposta | `aberto_em` até a 1ª mensagem de ATENDENTE que não seja nota interna |
| Tempo de atendimento | `aberto_em` até `fechado_em` |
| Transferências | contagem em `atendimento_transferencias` |
| Na fila agora / maior espera | status FILA |

- **Gráfico 1:** volume por dia (abertos × fechados).
- **Tabelas:** uma por departamento e outra por atendente, com volume, tempo médio até a 1ª
  resposta, tempo médio de atendimento e transferências.
- **Tempos:** média **e** mediana, porque um chamado esquecido aberto distorce a média.
- **Exportar** em .xlsx.
- **Cálculo:** feito por uma função SQL que recebe o período e os filtros, para não trazer
  milhares de mensagens pela rede. **Isso exige uma migration nova.**

## O que já temos de dado

- **atendimento_tickets:** abertura, fechamento, status, departamento, atendente, assunto,
  resumo e última mensagem. Isso basta para o Histórico e para quase toda a Estatística.
- **atendimento_mensagens:** autor e horário, de onde sai a primeira resposta.
- **atendimento_transferencias:** de e para (departamento e atendente) e comentário.

O que falta:

- **Presença** do atendente (Agora).
- **Quem fechou o chamado.** Hoje vale o atendente do momento do fechamento. Se for preciso
  separar, entra uma coluna `fechado_por`.
- **Os dados reais.** Em produção só há os 90 chamados de teste de setembro, e o WhatsApp está
  desconectado. Os painéis vão nascer quase vazios até o inbox voltar a receber. **Proposta:
  limpar os chamados de teste antes**, com a sua aprovação.

## Avaliação (CSAT) e controle de ausência

Ficam de fora desta entrega. Ainda não foi confirmado se a equipe usa.

## Ordem sugerida

1. **Histórico.** Só usa dado que já existe, sem migration. Entrega rápida.
2. **Estatísticas.** Uma função SQL numa migration, aplicada com a sua autorização.
3. **Agora.** Presença numa migration e Realtime.

Cada etapa: branch, build, você testa no localhost, commit e push só com a sua autorização.
