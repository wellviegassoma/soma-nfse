# Recon map: Digisac (web), uso real da SOMA

Escopo: o que a SOMA usa do Digisac no dia a dia, e não o produto inteiro.
Para: substituir o Digisac pelo módulo Atendimento do SOMA Gestão (uso interno).
Data: 2026-11-29

Feito pela conta da SOMA no Chrome do Wellington, com ele por perto: só leitura de telas
de configuração e de contagens. Nenhuma conversa de cliente foi aberta. Os Termos de Uso do
Digisac (seção 7.2) proíbem copiar e fazer engenharia reversa do software. Por isso este
mapa registra só funcionalidade e fluxo, sem código, chamadas internas nem download em
massa.

## Fontes

| # | fonte | URL | notas |
| --- | --- | --- | --- |
| 1 | Conta da SOMA (configurações) | https://gruposoma.digisac.co | lida em 29/11/2026: o que está cadastrado ou ligado = o que é usado |
| 2 | Levantamento visual anterior | `docs/atendimento-visual.md` + `docs/atendimento-visual/` | 13 prints e medidas das telas Chat, Conversa, Conexões, Agora, Departamentos e Empresa |
| 3 | Levantamento de 22/09 | `docs/atendimento.md` | mapa de menus e recursos |
| 4 | API pública do Digisac | Postman (citada em `docs/pedido-nota-ia.md`) | modelo de dados (mensagens, contatos, grupos, comentários, serviços) |
| 5 | Código do SOMA que usa o Digisac | `frontend/src/lib/digisac/client.ts` e quem o chama | o que o SOMA já automatiza em cima do Digisac |
| 6 | Termos de Uso | https://digisac.com.br/termos-de-uso | seção 7.2 |
| 7 | Blog do Digisac (grupos) | https://digisac.com.br/gestao-de-grupos-no-whatsapp/ | criação e gestão de grupos |

## O que a conta mostra (29/11/2026)

| Área | Situação | Leitura |
| --- | --- | --- |
| Conexões | 2 ativas e 2 arquivadas. "SOMA CONTABILIDADE NOVO" está **Desconectada** e "SOMA Backup" está Conectada. Aviso de "desconectadas involuntariamente". | O próprio Digisac também cai |
| Departamentos | 11 ativos, de 1 a 23 usuários cada | **Usa** |
| Usuários | 28 | **Usa** |
| Cargos | 2 (Administrador, Operador) | **Usa** (o mínimo) |
| Contatos | 1.894; importação por CSV; criar grupo | **Usa** |
| Respostas rápidas | 0 | Não usa |
| Tags | 0 | Não usa |
| Agendamentos | 0 | Não usa |
| Robôs | 0 | Não usa |
| Assunto de chamado | 0 | Não usa |
| Quadros Kanban | 0 | Não usa |
| Campos personalizados | 0 | Não usa |
| Mensagens interativas | 0 (só existem em WhatsApp Business) | Não usa |
| Integrações (tela) | 0 | Não usa a tela, mas o SOMA usa a **API e o webhook** (seção abaixo) |
| Feriados | 0 | Não usa |
| Empresa → Atendimento | SAC **ligado**; assunto e resumo **não** obrigatórios; transferência automática ativa; **notificação de transferência** ligada; notificar nova mensagem, notificação por departamento e abertura de chamado **ligadas**; inatividade do chamado em 30 min; operador sem interação em 5 min; protocolo `{{date}}{{count}}`; sem departamento padrão; **nome do atendente na mensagem** ligado, para todos; tags fora da lista | Ver features.csv |

**O que o SOMA já faz em cima da API do Digisac** (`lib/digisac/client.ts`): ler mensagens de um
chamado ou de um contato, ler contatos e grupos, mandar texto, arquivo e comentário interno,
baixar anexo, receber webhook. Quem usa:

- grupos de WhatsApp por empresa (`GruposWhatsappForm`, `grupos-whatsapp.ts`);
- pedido de nota (`pedido-nota/receber.ts` e `devolver.ts`, `/api/digisac/webhook`);
- cobrança e régua de extratos (`extratos-cobranca.ts`, `extratos-regua.ts`, `extratos-whatsapp.ts`);
- renovações da Legalização (`legalizacao-renovacoes.ts`);
- Newton e Serena (`newton.ts`, `serena.ts`).

Trocar o Digisac exige que **todas essas automações passem a usar o inbox próprio**.

## Core loop

Uma mensagem chega num grupo ou numa conversa com cliente. O chamado cai na fila do
departamento, alguém assume e responde (com o nome no topo da mensagem), transfere com
comentário se precisar, e fecha. Enquanto isso, as automações do SOMA leem o chamado e devolvem
notas, cobranças e arquivos nele.

## Telas

| ID | tela | rota | propósito | componentes | estados vistos |
| --- | --- | --- | --- | --- | --- |
| S01 | Barra superior | todas | navegação, contadores, notificações | ícones com tooltip, pílula de contador, avatar | com e sem notificação |
| S02 | Chat: lista | `/` | abas Minhas / Fila / Todas, busca, filtros avançados | lista de conversas, abas, busca | vazio, cheio, não lida |
| S03 | Chat: conversa | `/` + chamado | ler e responder, nota interna, anexos, áudio, transferir, fechar | bolhas, compositor, modais | texto, mídia, nota, apagada, grupo |
| S04 | Contatos | `/contacts` | lista, importar CSV, novo contato, novo grupo | tabela, filtros | cheio (1.894) |
| S05 | Pessoas / Organizações | `/people`, `/organizations` | CRM leve | tabela | não usado |
| S06 | Tags | `/tags` | rótulos | tabela | vazio |
| S11 | Conexões | `/services` | números de WhatsApp, status, QR | cartões, alerta | conectado, desconectado, arquivadas |
| S12 | Agora | Visão geral → Agora | quem está atendendo o quê agora | grade por atendente | ver `atendimento-visual.md` |
| S13 | Histórico de chamados | Visão geral | busca de chamados fechados | tabela | **não visto** |
| S14 | Estatísticas de atendimentos e avaliações | Visão geral | tempos e volume | gráficos | **não visto** |
| S15 | Controle de ausência | Visão geral | presença do operador | — | **não visto** |
| S16 | Respostas rápidas | `/quick-replies` | modelos com categoria | tabela | vazio |
| S17 | Agendamentos | `/schedules` | mensagem programada | tabela | vazio |
| S18 | Robôs | `/bots` | fluxograma | — | vazio |
| S19 | Departamentos | `/departments` | setores e membros | tabela, modal | cheio (11) |
| S20 | Usuários / Cargos | `/users`, `/roles` | contas e permissões | tabela, árvore | 28 usuários, 2 cargos |
| S21 | Empresa | `/company` | regras gerais e de atendimento | cartões com checkboxes | lido |
| S22 | Kanban, Campos personalizados, Mensagens interativas, Integrações, Feriados, Avaliações, Termos de aceite, Créditos | menu Mais opções | — | — | todos vazios |

## Fluxos

```
F01 Cliente manda mensagem num grupo e é atendido
    S02 (Fila, contador) -> S03 abrir -> responder (assume) -> fechar
    cliques no caminho feliz: 3 (abrir, enviar, fechar)
    edge: dois setores no mesmo grupo; resposta dada pelo celular; mensagem chega com a conexão caída

F02 Transferir para outro setor
    S03 -> Transferir -> escolher departamento/atendente + comentário -> confirmar
    cliques: 4. A notificação de transferência está ligada.

F03 Nota interna
    S03 -> alternar para comentário -> escrever -> enviar
    cliques: 2

F04 Enviar arquivo ou áudio
    S03 -> + (ou arrastar/colar, ou microfone) -> enviar
    cliques: 2

F05 Iniciar conversa com contato ou grupo
    S02 + -> buscar contato -> abrir chamado -> escrever

F06 Automação do SOMA no chamado (pedido de nota, cobrança de extratos, Newton/Serena, legalização)
    webhook ou consulta -> ler mensagens e anexos -> devolver texto/arquivo/comentário no chamado

F07 Parear ou recuperar conexão
    S11 -> alerta "desconectadas" -> QR -> conectado

F08 Supervisão (usada pela equipe, confirmado pelo Wellington em 29/11)
    S12 Agora / S13 Histórico / S14 Estatísticas
```

## Componentes

| componente | variantes | estados | usado em |
| --- | --- | --- | --- |
| Item da lista de conversas | Minhas, Fila (#posição), Todas | lida, não lida (contador), selecionada | S02 |
| Bolha de mensagem | entrada, saída, nota interna, sistema, apagada, mídia, grupo (autor) | enviando, enviada, entregue, lida, falhou | S03 |
| Compositor | texto, comentário, anexo, áudio, emoji | vazio, com anexo, gravando | S03 |
| Modal | transferir, fechar, novo contato, adicionar | — | S03, S19 |
| Tabela em cartão | com ⋮ por linha e paginação | vazio, cheio | S04, S06, S16–S20 |
| Cartão de conexão | WhatsApp | conectado, desconectado | S11 |
| Cartão de configuração | checkboxes + "Salvar mudanças" por seção | sem mudança, alterado | S21 |

## Modelo de dados inferido

```
Conexão (service)   id, nome, canal, número, status, departamento padrão, arquivada
                    evidência: S11. confiança: alta
Departamento        id, nome, usuários (n:n), status, criado em
                    evidência: S19. confiança: alta
Usuário             id, nome, e-mail, cargo, departamentos, status online/ausente
                    evidência: S20, S12, S21 (inatividade do operador). confiança: alta
Cargo               id, nome, permissões (árvore). evidência: S20. confiança: média
Contato             id, nome, número, isGroup, serviceId, tags, campos personalizados
                    evidência: S04, API (`listarGrupos` usa where[isGroup]). confiança: alta
Chamado (ticket)    id, protocolo {{date}}{{count}}, contato, departamento, atendente, status,
                    assunto(s), resumo, aberto/fechado em
                    evidência: S03, S21, API (where[ticketId]). confiança: alta
Mensagem            id, ticketId, contactId, timestamp, tipo, texto, arquivo, isComment
                    (nota interna), fromMe, autor, status
                    evidência: API (`enviarComentario`, `listarMensagensDoChamado`). confiança: alta
Transferência       chamado, de/para departamento e atendente, comentário. evidência: S03, S21. confiança: média
```

Relações: Conexão 1-n Contato, Contato 1-n Chamado, Chamado 1-n Mensagem,
Departamento n-n Usuário, Chamado n-1 Departamento.

## Matriz de funcionalidades

Ver `features.csv`. A coluna `clone` diz o que o módulo Atendimento do SOMA tem hoje
(publicado em 29/11/2026, commit a6cae54): `yes`, `partial` ou `no`. As linhas que a conta
mostra sem uso ficam como `could`, com a nota "não usado".

## Fora do escopo

- Canais que a SOMA não usa: Instagram, Facebook, Telegram, e-mail, SMS, Webchat, Reclame Aqui.
- IA por crédito do Digisac: o SOMA tem IA própria (Newton, Serena, pedido de nota).
- Funil de vendas, Pessoas, Organizações e Kanban: não usados.
- Histórico antigo de conversas: fica no Digisac até o fim do contrato, sem exportação em massa.

## Tamanho

21 telas mapeadas (12 com uso real), 8 fluxos, 8 entidades.

Partes difíceis:
1. Conexão estável com grupos (o próprio Digisac está com a conexão principal caída).
2. Migrar as 7 automações do SOMA que hoje leem e escrevem pela API do Digisac.
3. Painéis de supervisão (Agora, Histórico, Estatísticas), que são usados, e presença do
   operador. Nenhum dos três existe no SOMA.

Tamanho: **M** para chegar ao que a SOMA usa (algumas semanas), desde que a conexão esteja resolvida.
