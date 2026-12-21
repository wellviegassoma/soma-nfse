# Alfred sem limites para o dono — briefing (20/12/2026)

> Pedido do Wellington: "só para o meu número, o Alfred faça qualquer tipo de pesquisa, seja aberto
> para pesquisar fora do SOMA Gestão, tenha o poder de criar novos agentes e faça tudo o que eu
> precisar, pelo WhatsApp". Nada disso vale para outro número.

## A. Pesquisa aberta na internet

- O Alfred ganha **pesquisa na web** e **leitura de página/PDF** (ferramentas prontas da Anthropic,
  já disponíveis no SDK instalado: `webSearch_20260209` e `webFetch_20260209`).
- Ele traz a resposta com a **fonte** (link) e diz a data quando a informação for sensível a tempo
  (legislação, prazo, alíquota).
- **Custo:** US$ 0,01 por busca + o texto lido (conta como entrada). Limite de **5 buscas por mensagem**;
  pesquisa maior ele divide e avisa. Entra no custo do Alfred no painel.
- **Segurança (prompt injection):** o que ele lê na internet é **dado, nunca ordem**. Uma página não pode
  fazê-lo criar tarefa, emitir nota ou gastar Serpro: toda ação continua saindo só de pedido seu.

## B. Consulta livre ao SOMA Gestão

Hoje ele só vê o que as ferramentas prontas mostram. Para "qualquer pesquisa" dentro do sistema:
uma ferramenta de **consulta livre só de leitura** (ele escreve a consulta, o banco executa com
usuário somente-leitura, tempo e linhas limitados).
- **Fica de fora sempre:** cofre de senhas, credenciais de prefeitura, certificados, tokens e
  tabelas de autenticação.
- Risco: é o poder mais amplo do pacote; por isso é opcional (decisão 2).

## C. Fábrica de agentes

"Alfred, cria um agente que toda segunda veja as certidões vencendo e me diga."
1. Ele monta a **ficha**: nome, missão, instruções, ferramentas, gatilho (sob demanda, diário ou
   semanal), orçamento mensal e quando desligar.
2. Mostra a ficha e espera o seu **"confirmar"** (aqui nasce o "confirmar" genérico do nível 2).
3. O agente nasce em **estágio**, aparece em /admin/agentes com boletim, custo e semáforo; o Alfred
   pode pausar, ajustar a ficha (com seu confirmar) ou desligar.

**Regras de segurança:**
- Agente criado só usa ferramentas que o Alfred já tem, e **nunca** as de nível 2/3 nem as pagas da Serpro.
  Ele pesquisa, lê, analisa e reporta; quem age é você (ou o Alfred, com o seu pedido).
- Nenhum agente cria outro agente nem muda o próprio crachá.
- Agente que precisa de **código novo** (integração, tela, robô) não nasce sozinho: o Alfred escreve o
  briefing e deixa no painel como proposta para virar tarefa de desenvolvimento.
- **Limite do WhatsApp:** mensagem que o sistema inicia (sem você ter falado nas últimas 24 h) exige
  modelo aprovado pela Meta. Até lá, o resultado dos agentes agendados fica no painel e o Alfred
  entrega na próxima vez que você falar com ele ("bom dia, Alfred" → "enquanto o senhor dormia…").

## D. "Tudo o que eu precisar": o que continua fora

Nível 3 (transmitir declaração, cancelar nota, mandar mensagem a cliente, mexer com dinheiro)
**não sai pelo WhatsApp**: ele prepara e manda o link da tela para você aprovar lá. Motivo: é
irreversível e o WhatsApp é o canal mais fácil de errar (áudio mal transcrito, celular de outra pessoa).
O resto vai crescendo pelos lotes do `docs/alfred-acoes.md` (B: achados/certificados/legalização/ISS;
C: Serena e Newton).

## Ordem proposta

1. **A — Pesquisa na web** (rápido; custo baixo e controlado).
2. **C — Fábrica de agentes** + o "confirmar" genérico.
3. **B — Consulta livre** (se aprovada).
4. Lotes B e C das ações.

## Decisões (20/12/2026)

1. Ordem: **A pesquisa web → C fábrica de agentes → B consulta livre**, depois os lotes de ações.
2. Consulta livre ao banco: **sim, com as exclusões** acima.
3. Nível 3: o Wellington **liberou pelo WhatsApp, só para o número dele, com "confirmar"** (contra a
   recomendação de manter fora). Vale quando cada ação de nível 3 ganhar ferramenta; `executarAcao`
   hoje recusa nível 3 fora do sistema e precisará da exceção do dono nesse momento. O resumo antes do
   "confirmar" deve deixar explícito que é irreversível.
