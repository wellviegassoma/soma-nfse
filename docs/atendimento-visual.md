# Atendimento v2 — especificação visual (gabarito: Digisac)

Medido em 28/11/2026 na conta `gruposoma.digisac.co`, por estilos calculados no navegador e prints.
Objetivo: o módulo Atendimento do SOMA Gestão ter **a mesma aparência e o mesmo comportamento** do Digisac, para a equipe não precisar reaprender. Diferenças intencionais: logo/nome "SOMA", e todo o código escrito do zero (nada do CSS/JS deles).

Prints de referência: `docs/atendimento-visual/*.jpg` (nunca vão para a build).

## 0. Como ler as medidas

- Valores em **CSS px a 100% de zoom**. O Chrome do Wellington estava em 67% neste site; as medidas abaixo já são as reais.
- Bordas medidas como `0.6px` são **1px** (arredondamento de pixel na tela de alta densidade); `1.8px` é **2px**.
- O Digisac tem **duas gerações de tela**:
  - **Nova** (Chat, Contatos, Departamentos, Conexões, Empresa, Cargos, Respostas rápidas…): Inter, ícones **Lucide**, botões pílula (`rounded-full`), cartões com raio 16. **É o padrão a seguir.**
  - **Legada** (Visão geral → Agora, estatísticas antigas): Bootstrap + Font Awesome, fonte 14,4px, raio 5. No clone, fazer essas telas já na geração nova, mantendo o layout (ver §6).

## 1. Tokens

### Cores

| token | hex | onde aparece |
| --- | --- | --- |
| `--nav-bg` | `#52658C` | barra superior |
| `--primary` | `#324B7D` | botão primário (Adicionar, Confirmar), texto da pílula ativa |
| `--primary-fg` | `#F7F8F8` | texto do botão primário |
| `--accent` | `#3C66B9` | sublinhado da aba ativa |
| `--check` | `#365497` | checkbox marcado |
| `--page-bg` | `#F9FBFF` | fundo das páginas |
| `--surface` | `#FFFFFF` | cartões, tabela, lista de conversas, modal |
| `--text` | `#24272D` | títulos, nomes, células |
| `--text-strong` | `#1D1F24` | labels, botões secundários, pílulas inativas |
| `--text-muted` | `#586171` | descrições, prévia da mensagem, hora, paginação |
| `--text-th` | `#3E444E` | cabeçalho de tabela |
| `--modal-title` | `#212E4A` | título de modal |
| `--border` | `#D7DBE0` | cartões, linhas de tabela, pílulas inativas, divisórias |
| `--border-input` | `#B4BBC5` | campo de busca/input, botão Filtros |
| `--checkbox-border` | `#6E7A89` | checkbox desmarcado; também texto do botão desabilitado |
| `--disabled-bg` | `#D7DBE0` | botão "Salvar mudanças" desabilitado |
| `--pill-active-bg` | `#E1EDF8` | pílula Minhas/Fila/Todas ativa |
| `--pill-active-border` | `#5A92D7` | idem |
| `--avatar-fallback` | `#CADFF3` | fundo do avatar sem foto |
| `--badge-count` | `#DC3545` | contador vermelho (sino 97, conexões 1) |
| `--tag-new` | `#D62D24` | etiqueta "NOVO" do ícone Kanban (barra) |
| `--tag-new-2` | `#DB2727` | etiqueta "Novo" nos formulários |
| `--online` | `#24CE46` | borda do avatar do usuário online |
| `--status-ok` | `#6EE566` | ponto "Conectado" |
| `--status-bad` | `#F77272` | ponto "Desconectado" |
| `--warn-bg` | `#FCF9C5` | círculo do ícone "desconectado" no cartão de conexão |
| `--tooltip-bg` | `#353535` | tooltip dos ícones da barra (texto branco) |
| `--overlay` | `rgba(0,0,0,.5)` | fundo atrás de modal |
| `--menu-shadow` | `0 4px 8px rgba(166,184,230,.32)` | dropdowns |

### Tipografia

Fonte **Inter** (variável 100–900), 14px base.

| uso | tamanho/peso/altura |
| --- | --- |
| título de página (h1) | 24 / 600 / 30 |
| título de modal | 20 / 600 / 20 |
| título de seção (h4) | 16 / 600 / 20 |
| texto de botão (40px) | 16 / 600 / 24 |
| nome na lista de conversas, título do painel (h5) | 14 / 600 / 17.5 |
| aba (sublinhada) | 14 / 600 / 20 |
| pílula de filtro, cabeçalho de tabela, label, paginação | 14 / 500 / 20 (label: 14/500/14) |
| célula de tabela | 14 / 400 / 20 |
| descrição/ajuda | 14 / 400 / 21 |
| prévia da mensagem, hora | 12 / 400 / 18 |
| pílula de status | 12 / 500 / 12 |
| contador (badge) | 11 / 600 / 16.5 |
| "NOVO" (barra) | 8 / 700 / 12 |
| tooltip da barra | 14.4 / 400 / 21.6 |

### Raios, bordas, sombras

- Raios: `9999px` (botões, pílulas, inputs de busca usam 20px = altura/2), **16px** cartões/tabela/modal/dropdown, 5px tooltip, 4px checkbox e botão 16px da lista.
- Bordas: 1px `--border`; inputs 1px `--border-input`; checkbox 2px.
- Sombras: praticamente nenhuma; só dropdown (`--menu-shadow`). Cartões são "flat" com borda.

### Ícones

**Lucide** (mesmo pacote: `lucide-react`). Tamanhos: 20px na barra, 16px no resto, 12px chevrons de dropdown.

| lugar | ícone |
| --- | --- |
| barra: Funil de vendas | `columns-3` |
| barra: Chat | `message-circle-more` |
| barra: Quadros Kanban | `square-kanban` (+ etiqueta NOVO) |
| barra: Contatos | `book-user` |
| barra: Pessoas | `users` |
| barra: Organizações | `building` |
| barra: Tags | `tag` |
| barra: Conexões | `tablet` (+ contador de desconectadas) |
| barra: Visão geral | `trending-up` + chevron |
| barra: Mais opções | `layout-grid` + chevron |
| barra: Ajuda | `circle-question-mark` + chevron |
| barra: Notificações | `bell` (+ contador) |
| lista: recolher painel / nova conversa / menu | `panel-left` / `plus` / `ellipsis-vertical` |
| busca / filtros / adicionar | `search` / `funnel` / `plus` |
| ordenar coluna | `chevron-up` + `chevron-down` empilhados |
| ações da linha | `ellipsis-vertical` |
| paginação | `chevrons-left`, `chevron-left`, `chevron-right`, `chevrons-right` |
| alerta | `triangle-alert`; fechar `x` |
| conexão desconectada | `unplug`; linhas do cartão `user`, `bot`, `building` |
| ajuda em campo | `info`; checkbox `check` |

## 2. Moldura do app

**Barra superior** — altura **60**, fundo `--nav-bg`, padding 0 16.
- Esquerda: logo 112×32 (no clone: logo SOMA no mesmo tamanho, versão branca).
- Direita: ícones 20px brancos, passo de **60px** entre centros; cada um mostra tooltip escuro abaixo (`--tooltip-bg`, raio 5, padding 5 10, 14.4px) com o nome.
- Contadores: pílula vermelha 18px de altura, 11/600, ancorada no canto superior direito do ícone.
- Final: bandeira do idioma (20px círculo), avatar 20px (círculo branco, inicial 12/600 na cor da barra, borda verde se online) + chevron.

**Dropdown da barra** (Visão geral, Mais opções) — 258px de largura (Mais opções: 2 colunas), fundo branco, raio 16, borda `#E5E5E5`, sombra `--menu-shadow`; título 14/700 `#212529` padding 0 16; itens **45px** de altura, 14/400 `#313131`, padding 0 16, ícone Lucide 16 à esquerda.

**Página de conteúdo** — fundo `--page-bg`; conteúdo centralizado com **largura 1232** (`max-w-[1232px]`), 40px abaixo da barra.

## 3. Componentes

**Cabeçalho de página (lista)** — h1 à esquerda; à direita, na mesma linha, gap 16: busca 372×40 (raio 20, ícone 16 a 16px da borda, padding-left 40, placeholder "Pesquisar por nome"), botão **Filtros** (40h, pílula, fundo branco, borda `--border-input`, ícone `funnel`, 16/600), botão **Adicionar** (40h, pílula, `--primary`, ícone `plus`).
Páginas de configuração (Empresa): h1 + parágrafo de descrição 14/400 muted + busca em largura total (1232×40) + abas.

**Abas sublinhadas** — altura 40, largura mínima 125, 14/600; ativa: texto `--text` e sublinhado 2px `--accent`; inativa: `--text-muted`. Linha de 1px `--border` sob o grupo. Contador opcional: pílula 24×24 `--border` com 12/600.

**Tabela em cartão** — cartão branco, raio 16, borda 1px; cabeçalho 40h (14/500 `--text-th`, ícones de ordenar); linhas **49h**, padding 1 16, 14/400, divisória 1px; última coluna = botão `ellipsis-vertical` (menu: Visualizar, Ver usuários, Duplicar, Editar, Excluir). Rodapé fora do cartão: "Mostrando X de Y resultados" à esquerda, "Página N de M" + 4 botões redondos 32px à direita.

**Pílula de status** — 24h, pílula, borda 1px `--border`, padding 0 8; ponto **8×8 com raio 2** (quadradinho arredondado) verde `--status-ok` ou vermelho `--status-bad`; texto 12/500 muted ("Ativo", "Conectado", "Desconectado").

**Cartão de configuração** — branco, raio 16, borda 1px, padding 24. Seções separadas por divisória: h4 + descrição; lista de checkboxes (checkbox 16×16, raio 4, borda 2px; label 14/500 + descrição 14/400 muted abaixo, passo ~59px); botão **Salvar mudanças** por seção (40h, pílula; desabilitado `--disabled-bg` / texto `--checkbox-border` até haver mudança). Campos numéricos: label + ícone `info` + input 591×40 raio 20.

**Modal** — overlay `--overlay`; caixa **600px**, branca, raio 16, padding 24, sem sombra visível; título centralizado 20/600 `--modal-title`; fechar `x` (botão 32 redondo) no canto; label 14/500 acima do input (40h, raio 20, foco com anel azul claro); rodapé com **dois botões de mesma largura** lado a lado: Cancelar (branco, borda) e Confirmar (`--primary`). Abre em rota própria (`/departments/create`) — Esc/Cancelar volta.

**Cartão de conexão** — 400 de largura, raio 16, borda; cabeçalho: logo do canal 40×40, nome 14/600, canal 14/400 muted, à direita círculo 40 `--warn-bg` com `unplug` quando desconectada, e `ellipsis-vertical`; corpo: linhas ícone 16 + texto 14 muted (telefone, robô, departamento), pílula de status. Grade com gap 16.

**Alerta** — cartão 1232 de largura, padding 16, ícone `triangle-alert`, título 14/600, texto 14/400 muted, botão pílula pequeno (32h, borda) "Ver conexões", `x` à direita.

## 4. Tela de Chat (S02)

- **Painel esquerdo 320px** (branco, borda direita 1px).
  - Cabeçalho 56h, padding 8: `panel-left`, título "Conversas" (14/600), `plus`, `ellipsis-vertical`; divisória abaixo.
  - Busca 295×40 (raio 20) com margem 12: "Pesquisar por nome ou número...".
  - Pílulas **Minhas (n) / Fila (n) / Todas**: 32h, pílula, gap 4, padding 0 6; ativa `--pill-active-bg` + borda `--pill-active-border` + texto `--primary`; inativa branca, borda `--border`, texto `--text-strong`.
  - Item de conversa (passo **88px**): avatar **44px** círculo (fundo `--avatar-fallback` sem foto) com selo do canal **20px** no canto inferior direito (deslocado +26,+26); nome 14/600 com reticências; hora/data à direita 12/400 muted ("Ontem", "19/11/2026"); prévia 12/400 muted em 1 linha; botão `chevron-down` 16×16 (raio 4, borda) à direita no hover. Prévia de reação: "O contato reagiu com 👍 a "…"".
- **Área direita** vazia: ícone de dois balões (cinza), texto "Selecione um contato para iniciar uma conversa" (14/400 muted), centralizado.

## 4b. Conversa aberta (S03) — medida na conversa de teste (SOMA Backup)

Prints: `S03-conversa.jpg`, `S03-conversa-separadores.jpg`.

**Atenção: a conversa ainda usa a geração legada por dentro** (Bootstrap: fonte 14.4px, raio 4, Font Awesome em alguns ícones). Para ficar "igual", reproduzir estes valores, não os da geração nova.

**Cabeçalho do chamado** — altura **56**, fundo `#F9FBFF`, padding 0 8, divisória inferior:
- `chevron-left` 24px (voltar/fechar conversa) · foto **36px** círculo · nome 12/600 `#222222`.
- Chip da conexão: pílula 21h, raio 16, padding 5 10, fundo **`#34AF23`** (verde WhatsApp), ícone WhatsApp 12px + nome da conexão 9.36px branco.
- Chip do departamento: pílula 22h, raio 16, fundo **`#515151`**, ícone de organograma 18px + nome do depto 9.36px branco.
- Chip do **atendente responsável** (só quando o chamado tem dono): pílula 19h, raio 16, fundo **`#6C757D`**, nome 9.36px branco.
- Direita, ícones Lucide 16px (traço **`#6E7A89`**) a cada **48px**: `search` (Busca por mensagens), `history` (Histórico do chamado), `calendar` (Agendar mensagem), `arrow-left-right` (Transferir chamado), `phone-off` em **`#DC143C`** (Fechar chamado), `panel-left` (Exibir/ocultar menu lateral). `chevron-left` em `#52658C`.

**Área de mensagens** — fundo `#EFEFEF` + papel de parede com desenhos de linha cinza-claro (fazer um padrão próprio parecido; não copiar a imagem deles). Margem lateral ~75px; botão "Carregar mais" no topo; botão flutuante 40px redondo branco com `chevron-down` (ir para o fim).

**Bolhas**:
| tipo | estilo |
| --- | --- |
| recebida | alinhada à esquerda, fundo **branco**, borda 1px `#D2D5DB`, raio **4**, padding **8**; autor 14.4/600 `#212529` em cima; hora 12.6/400 no canto superior direito; texto 14.4/400/21.6 `#212529`; largura máx. ~450 |
| enviada (atendente) | alinhada à **direita**, fundo **`#DCF8C6`**, sem borda, raio 4, padding 8; nome do atendente em *itálico* 14.4/600 preto; hora + ticks (15px) à direita |
| citação (resposta) | caixa dentro da bolha: fundo `#F2F2F2`, borda **esquerda 3px `#D9D9D9`**, raio 4, padding 8; autor em itálico 600; hora + ticks |
| link | `#52658C` |
| documento | link com ícone de download + nome do arquivo; prévia da 1ª página acima (PDF) |
| imagem | miniatura dentro da bolha (~213×150 na prévia; até ~360 quadrada) |
| texto em negrito (WhatsApp `*x*`) | 14.4/700 |

| ticks (lido) | ícone 15px, cor **`#4FC3F7`** (azul claro), à direita da hora |
| citação dentro de bolha enviada | fundo `#F2F2F2`, borda 1px `#D2D5DB`, raio 4, padding 8 (autor não itálico) |
| áudio | bolha 356×~112: `play` 24px (`#586171`, preenchido) · trilho 200×4 `#B4BBC5` pílula · bolinha 12px `#6E7A89` · botão de velocidade pílula 56×32 fundo `#586171` texto "1.5 ×" 14/600 branco · duração "00:03" 12/400 `#586171` embaixo |
| reação | pílula 34×24 colada no canto inferior direito da bolha, fundo `#E9FFE5`, borda 1px `#EDEEF1`, raio 16, emoji 14px |
| emoji sozinho | imagem 22px |

Ações ao passar o mouse na mensagem: **Responder**, **Encaminhar mensagem**, **Informações**.

Prints: `S03-conversa-saida-audio-reacao.jpg` (bolhas enviadas, áudio dos dois lados, reação, transferência).

**Separadores de sistema** (largura total da área, raio 4, fundo `#DCE0E8`, borda 1px `#CFD4DF`, padding 12 20, texto centralizado 14.4/400 `#2B3549`, parte variável em **negrito**):
- "Início do chamado - Atendimento ao Cliente (Fila) - 18/11/2026 11:50:04"
- "Fim do chamado - **Encerrado por Wellington Viegas** - 18/11/2026 11:50:19"
- "Chamado transferido por (Wellington Viegas) - De Atendimento ao Cliente (Fila) para Atendimento ao Cliente (Wellington Viegas) - 28/11/2026 23:22:55"

**Chip de data**: centralizado, fundo `#95A7CC`, raio 5, padding 14, texto 11.7/600 branco ("27/11/2026").

**Compositor** — altura **58**, fundo `#F3F5FC`, borda superior 1px `rgba(82,101,140,.15)`, padding 8; ícones 16px (traço `#52658C`) a cada 48px: `plus` (anexos), `smile` (Emojis), `sticker` (Figurinha), `zap` (Respostas rápidas), `message-circle-more` (Escrever comentários); campo "Digite uma mensagem" 40h raio 20 borda `#B4BBC5` ocupando o resto; botão **40px redondo `#324B7D`** com `mic` branco (vira enviar quando há texto).

**Modal Adicionar comentário** (nota interna; geração nova) — print `S03-modal-comentario.jpg`: caixa **800px**, raio 16, padding 24, sombra `0 0 8px rgba(0,0,0,.1)`; título centralizado 20/600 `#24272D`; `x` 24px no canto; label "Comentário" 14/500 `#6E7A89`; textarea 80h raio 20 placeholder "Digite um comentário"; botão-link "+ Adicionar arquivos" 14/600 `#324B7D`; rodapé com dois botões de mesma largura 40h pílula: **Fechar** (contorno 1px `#324B7D`, texto `#324B7D`) e **Salvar** (desabilitado `#D7DBE0`/`#6E7A89` até ter texto; habilitado = `#324B7D`).

**Modal Transferir chamado** (geração legada): caixa **500px**, raio 16, padding 10; título centralizado 18/500 `#212529`; `×` no canto.
- "Transferir para departamento" → select pílula 40h (raio 25, borda `#B4BBC5`, ícone 30px à esquerda, placeholder "Selecione" `#6E7A89`, chevron 20px).
- "Transferir para atendente (opcional)" → mesmo select; desabilitado (fundo `#EDEEF1`) até escolher o depto.
- "Adicionar comentário" → textarea 80h.
- Botões centralizados 42h pílula (raio 32, padding 10 40, 14.4/600 branco): **Cancelar** `#95A7CC` · **Salvar** `#52658C`.

**Modal Fechar chamado** (estilo SweetAlert): caixa **600px**, raio 16; ícone de alerta = círculo 87px com borda 3.6px **`#EEA236`** e "!" laranja; título "Fechar chamado" 28.8/500; texto "Você tem certeza que deseja fechar o chamado?" 18/300; campo "Assunto do chamado" (select pílula) e "Resumo do atendimento" (textarea); botões **Cancelar** `#95A7CC` e **Fechar chamado** `#52658C` (mesmo formato do modal acima).

**Menu lateral do contato** — painel **412px** à direita, branco, borda esquerda 1px `rgba(82,101,140,.15)`:
- topo: `x` (fechar) e `pen` (editar); foto **150px** círculo; nome 18/500; telefone 14.4 com ícone de celular.
- "Mídias e documentos" + contador + `chevron-right`; grade de miniaturas 116px (raio 8, borda `#E6E7E8`).
- Seções separadas por divisória, cada uma com label 14.4/500 `#3C4965` e select pílula com ícone Lucide 20px: **Pessoa** (`users`), **Tags** (`tag`), **Observações** (textarea 80h raio 20), **Protocolo de atendimento** + botão pílula "Copiar" (`#52658C`), **Departamento padrão para chamados** (`building-2`), **Atendente padrão para chamados**.
- Linha com toggle "Silenciar" e botão pílula 32h `#324B7D` "Marcar como não lida" (com bolinha).

**Item da lista na aba Fila**: igual ao de Minhas, mais **"#N"** (posição na fila) antes da hora e contador vermelho de não lidas à direita da prévia.

## 5. Outras telas medidas

| tela | print | notas |
| --- | --- | --- |
| Departamentos | `S19-departamentos.jpg` | padrão "tabela em cartão"; colunas Nome / Usuários vinculados / Criado em / Status / ⋮ |
| Adicionar departamento | `S19-modal-adicionar.jpg` | padrão "modal" com um campo |
| Empresa → Atendimento | `S21-empresa-atendimento.jpg` | padrão "cartão de configuração"; abas Geral / Atendimento / Tabela de horário / Segurança |
| Conexões | `S11-conexoes.jpg` | alerta + abas Ativas/Arquivadas com contador + grade de cartões |
| Menus | `menu-visao-geral.jpg`, `menu-mais-opcoes.jpg` | Visão geral: Agora, Histórico de chamados, Estatísticas de atendimentos, Estatísticas de avaliações, Controle de ausência. Mais opções (2 colunas): Usuários, Cargos, Robôs, Departamentos, Assunto de chamado, Empresa, Feriados, Respostas rápidas, Avaliações, Integrações, Auditoria de autenticação · Mensagens interativas, Agendamentos, Campos personalizados, Créditos, Tabela de horários, Termos de aceite |

## 6. Agora (geração legada)

Layout a manter, estilo a modernizar: título "Agora" com ícone de transmissão; à direita botão "Exibir Filtros", atualizar e play (auto-atualização). Abas Em atendimento / Filas de atendimento / Resumo. Grade de **3 colunas** de cartões por atendente: cabeçalho (ícone de usuário, nome, status "Online/Offline" em verde-água), lista rolável de conversas (avatar, nome, hora, prévia, contador vermelho de não lidas), rodapé "Total de chamados abertos: N"; vazio: "Nenhum chamado aberto para este atendente.". Print: `S12-agora.jpg`.

## 7. Falta medir

1. Na conversa: como a **nota interna já gravada** aparece na linha do tempo, mensagem de **grupo** com autor, mensagem apagada/editada, ticks enviado/entregue (cinza); menus do `plus` (anexos) e emoji abertos; respostas rápidas (a conta não tem nenhuma cadastrada, então a lista não abre); caixa de busca de mensagens; histórico do chamado; agendar mensagem.
2. Aba **Todas**, menu ⋮ da lista, filtros avançados, menu `chevron-down` do item.
3. Contatos, Usuários, Cargos (árvore de permissões), Histórico de chamados.

Para o item 1, continuar usando a conversa de teste no SOMA Backup (mandar áudio, reagir a uma mensagem, e uma resposta enviada pelo próprio Digisac para medir a bolha de saída nova).
