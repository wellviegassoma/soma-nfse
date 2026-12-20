# Ações do Alfred — briefing (20/12/2026)

> Pedido do Wellington: "agora faz as ações do Alfred". Hoje o Alfred **consulta**, monta rascunho de
> nota e gera documentos. Esta é a fase F2 do `docs/orquestrador.md`: ele passa a **fazer** coisas no
> sistema pelo WhatsApp, sempre pela trava única (`executarAcao`, `lib/agentes/acoes.ts`).

## A regra que não muda (trava e níveis)

| Nível | O que é | Como acontece no WhatsApp |
|---|---|---|
| 0 | Leitura | Livre (já é hoje) |
| 1 | Interna e reversível (tarefa, etapa, comentário, achado) | O Alfred faz na hora, registra e diz o que fez. "Desfaz" volta a última. |
| 2 | Sai do escritório dentro da regra (nota, guia) | Ele monta e mostra o resumo; só executa com a palavra **"confirmar"** (como o "emitir" de hoje), válida por 30 min |
| 3 | Irreversível / declaração / dinheiro / mensagem a cliente | **Não pelo WhatsApp.** Ele prepara e manda o link da tela para você aprovar lá |

O modelo nunca executa nível 2 ou 3: cria a ação pendente e quem executa é o código, depois do seu "sim".
Toda ação fica em `acoes_pendentes` + `agente_execucoes` (aparece no painel do Alfred, com custo).

## O que o sistema já sabe fazer (e o Alfred passaria a fazer)

### Lote A — Tarefas e rotina (nível 1)
- Criar tarefa avulsa para alguém ("Alfred, cria uma tarefa pro Rian conferir o extrato da 064 até sexta").
- Concluir etapa / mover tarefa / reatribuir / comentar ("marca a DCTFWeb da 088 como feita").
- Fonte: `tarefas.ts`, `tarefas-detalhe.ts`.

### Lote B — Achados e acompanhamentos (nível 1)
- Marcar achado do Heimdall como resolvido ou "não procede" (o que ficou aberto hoje).
- Mudar a etapa do acompanhamento de certificado (Aguardando cliente, Resolvido…).
- Legalização: status/prazo de fase, comentário e parecer no processo.
- Marcar ISS como emitido por fora (Central ISS).
- Fonte: `agentes.ts`, `certificado-acompanhamento.ts`, `legalizacao-processos.ts`, `iss-fechamentos.ts`.

### Lote C — Esteira da Serena e do Newton (nível 1 e 2, os dois juntos pela regra de paridade)
- Nível 1: rodar a revisão da empresa, aceitar motivo, marcar entregue, conferir na Prefeitura.
- Nível 2 ("confirmar"): aprovar as recomendações, gerar DAS (Serena) / DARF (Newton) de competência declarada.
- Fica no sistema (nível 3): mandar mensagem ao cliente, transmitir declaração.
- Fonte: `serena.ts`, `newton.ts`, `conferencia-simples.ts`.

## O trabalho técnico (por que vale fazer por lotes)

As ações de tela usam a sessão de quem está logado (`requireUser`). Pelo WhatsApp não há sessão:
cada ação precisa de uma versão "núcleo" que recebe a pessoa e o banco (o padrão já existe em
`criarProcessoLegalizacaoCore`). A tela passa a chamar o mesmo núcleo, então a regra é uma só.
Junto vem o genérico: o "confirmar" para qualquer ação de nível 2 (o "emitir" vira um caso dele) e o "desfaz" para nível 1.

## Quem pode

Por enquanto **só o seu número**, como as ferramentas pagas e a memória. Liberar para a equipe exige
o crachá (interseção agente × pessoa, F1), que fica para depois.

## Ordem proposta

1. **Genérico + Lote A** (tarefas): o mais usado no dia a dia, tudo nível 1, sem risco externo.
2. **Lote B** (achados, certificados, legalização, ISS).
3. **Lote C** (Serena e Newton), começando pelo nível 1, depois o "confirmar" de guias.

## Decisões (20/12/2026)

1. Primeiro o **Lote A (tarefas)**, junto com o genérico.
2. Nível 1: o Alfred **faz direto**, diz o que fez e aceita "desfaz"; pergunta só se o pedido for ambíguo.
3. Nível 2: palavra única **"confirmar"**; "emitir" continua valendo para nota.
