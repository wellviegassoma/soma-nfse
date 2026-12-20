# Central de Reuniões — gravar, transcrever, virar tarefa e cobrar

> **19/12/2026:** este briefing passou a fazer parte do **Módulo de Relacionamento**
> (`docs/relacionamento.md`). As reuniões entram primeiro pelo Gemini; a gravação própria
> descrita aqui virou a fase 5 de lá. Reunião passa a ser do cliente (grupo), não só da empresa.

Briefing de 19/12/2026. **Nada implementado ainda.** Decidido com o Wellington: duas portas de
entrada, **app Android** (reunião presencial) e **extensão do Chrome** (Google Meet). O robô que
entra na chamada fica para depois, só se fizer falta.

## Problema

- A transcrição do Gemini no Meet é fraca, e o resumo dele não conhece o cliente nem a equipe.
- Reunião presencial não tem registro nenhum.
- As tarefas que saem da reunião vão para o papel, e a cobrança da equipe é manual.

## Ideia em uma frase

Toda reunião com cliente vira **ata + tarefas da equipe + pendências do cliente**, revisadas pelo
Wellington em 2 minutos e jogadas no **Módulo de Tarefas**, que passa a cobrar sozinho.

## Fluxo

```
[App Android]  ─┐                                  ┌─> tarefas (avulsas, com reuniao_id)
                ├─> trechos de áudio ─> transcrição ─> extração (Claude) ─> revisão ─┤
[Extensão Meet]─┘   (Blob privado)     (Whisper)      ata + itens         /admin    └─> aviso ao responsável
```

1. **Gravar.** Antes de começar, escolhe o cliente (`companies`). O áudio sobe em trechos de
   ~5 min enquanto grava.
2. **Transcrever.** Cada trecho é transcrito assim que chega, pelo mesmo serviço do assistente
   (`lib/whatsapp-assistente/transcrever.ts`: Groq `whisper-large-v3-turbo`, rota
   `/audio/transcriptions`). Trecho pequeno fica abaixo do limite de 25 MB por arquivo.
3. **Extrair.** Ao encerrar, com todos os trechos transcritos, o Claude lê a transcrição inteira
   **com contexto**: dados da empresa, carteira (`tarefa_responsaveis`: quem é o responsável de
   cada departamento nessa empresa), departamentos, usuários, tarefas abertas da empresa (para não
   duplicar) e as marcas ⚑ feitas durante a gravação. Saída estruturada (AI SDK +
   `generateObject` com zod):
   - **Ata**: resumo curto, decisões e assuntos tratados.
   - **Itens**, cada um de um tipo:
     - `TAREFA_EQUIPE`: o quê, departamento, responsável sugerido, prazo sugerido.
     - `PENDENCIA_CLIENTE`: o que o cliente ficou de mandar ou responder.
     - `COMPROMISSO_SOCIO`: o que o Wellington prometeu ao cliente.
     - `DECISAO`: registro, sem ação.

     Todo item leva o **trecho da conversa** que o originou e o minuto, para conferir.
4. **Revisar.** O Wellington revisa em `/admin/reunioes/[id]`: edita, troca responsável e prazo,
   descarta e **aprova**. Nada vira tarefa sem essa aprovação.
5. **Distribuir.** Cada item aprovado vira **tarefa avulsa**, que já existe (`modelo_id` nulo,
   `titulo`, `descricao`, `criada_por`). Ela leva `reuniao_id` e o link para o trecho. A
   pendência do cliente vira tarefa do responsável com o título "Cobrar do cliente: …". O
   compromisso do sócio vira tarefa do próprio Wellington.
6. **Cobrar.** Usa o que o Módulo de Tarefas já tem ("nova para você", Minhas tarefas, atrasada
   e risco calculados). Novo: e-mail diário às 8h com as pendências de cada um e, para o
   Wellington, "atrasadas que saíram de reunião, por pessoa". Aviso pelo WhatsApp do assistente só
   quando a fase 3 dele (mensagens com modelo aprovado pela Meta) existir.

## Porta 1 — App Android (presencial)

**Tela única, fluxo curto:**
1. Login com o usuário do SOMA Gestão (Supabase Auth). A sessão fica guardada no aparelho.
2. **Nova reunião**: busca o cliente por nome ou CNPJ. Título opcional.
3. Confirma **"Avisei o cliente que a reunião está sendo gravada"** (obrigatório, LGPD).
4. **Gravar**. A gravação continua com a tela apagada e o celular no bolso. Um contador e o botão
   **⚑ Marcar** ficam na tela e na notificação.
5. **Encerrar**: envia o que falta e mostra "processando — você recebe um aviso quando a revisão
   estiver pronta".
6. Lista "Minhas reuniões" com o status de cada uma.

**Requisitos técnicos:**
- **Serviço em primeiro plano** (notificação fixa "Gravando reunião"). Sem isso o Android mata a
  gravação. Foi esse o motivo de descartar uma página web, que para de gravar com a tela
  bloqueada.
- Áudio AAC mono, 16 kHz, ~32 kbps (≈14 MB por hora). Trechos de 5 min gravados no aparelho
  **antes** de subir.
- **Fila de envio** com nova tentativa: sem internet, os trechos esperam no aparelho e sobem
  quando a conexão voltar. Trecho só é apagado do celular depois de confirmado pelo servidor.
- Se a bateria acabar ou o app fechar, perde no máximo o trecho em andamento. Ao reabrir, o app
  oferece "continuar a reunião X" ou "encerrar".
- Envio: o app pede um token em `/api/reunioes/upload` (Bearer com a sessão do Supabase) e faz PUT
  direto no Blob privado, mesmo padrão da extensão do SEI (`/api/sei/upload`).
- Distribuição por **APK instalado direto**, sem Play Store. Atualização: APK novo ou atualização
  remota (se for Expo).

**Tecnologia, decidida na prova de conceito (Fase 0):**
- Preferência: **Expo (React Native + TypeScript)**, mesma linguagem do frontend e Supabase JS.
- Critério de aceite: **90 min gravando com a tela apagada** no celular do Wellington, sem
  cortes, com os trechos subindo. Se o Expo não segurar isso, a gravação vai para **Kotlin
  nativo** (tela + serviço em primeiro plano + fila de envio), que é pequeno.

## Porta 2 — Extensão do Chrome (Google Meet)

Pasta `extensao-reunioes/`, irmã de `extensao-sei/`, e o mesmo jeito de instalar (modo do
desenvolvedor → carregar sem compactação).

**Uso:**
1. Com o Meet aberto numa aba, clicar no ícone **SOMA · Reunião**.
2. Escolher o cliente. A extensão sugere pelo título da aba ou da reunião, comparando com
   `companies`.
3. Confirmar o aviso de gravação e clicar em **Gravar**. Um selo vermelho no ícone fica ligado
   enquanto grava. O botão ⚑ Marcar fica no popup.
4. **Encerrar** (ou fechar a aba do Meet, que encerra sozinho).

**Como funciona:**
- Duas faixas separadas: **áudio da aba** (`chrome.tabCapture`, os outros participantes) e
  **microfone** (o Wellington). Assim a separação de quem fala vem de graça: o que é do
  microfone é o Wellington, o que é da aba é o cliente.
- Manifest V3: a gravação (MediaRecorder) roda num **documento offscreen**, porque o service
  worker não grava.
- **Cuidado conhecido:** ao capturar a aba, o Chrome deixa ela muda. É preciso tocar o áudio
  capturado de volta (AudioContext → saída), senão o Wellington para de ouvir o cliente.
- A permissão do microfone é dada uma vez, numa página da própria extensão.
- Usa a sessão do SOMA Gestão do próprio Chrome, como a extensão do SEI. Envio em trechos de
  5 min pelo mesmo `/api/reunioes/upload`.
- Também serve para reunião em outra ferramenta aberta no Chrome (Zoom web, Teams web), porque
  captura qualquer aba.

## Banco (migration nova)

- `reunioes`: id, company_id, titulo, origem (`APP_ANDROID` · `EXTENSAO_CHROME`), criada_por,
  iniciada_em, encerrada_em, duracao_seg, aviso_gravacao_confirmado (bool + quando), status
  (`GRAVANDO` → `PROCESSANDO` → `PARA_REVISAR` → `APROVADA` · `DESCARTADA` · `ERRO`),
  transcricao (texto final montado), ata, custo_usd, aprovada_por/em, erro.
- `reuniao_trechos`: reuniao_id, seq, faixa (`MIC` · `ABA` · `UNICA`), inicio_seg, duracao_seg,
  blob_path, transcricao (com tempos), status (`RECEBIDO` · `TRANSCRITO` · `ERRO`). Chave única
  (reuniao_id, faixa, seq), para que um reenvio do mesmo trecho nunca duplique.
- `reuniao_marcas`: reuniao_id, inicio_seg, nota opcional.
- `reuniao_itens`: reuniao_id, tipo, descricao, departamento_id, responsavel_sugerido_id,
  prazo_sugerido, trecho_citado, inicio_seg, status (`PROPOSTO` · `APROVADO` · `DESCARTADO`),
  tarefa_id.
- `tarefas.reuniao_id` (nullable): a tarefa mostra "saiu da reunião de 19/12 com a Clínica X"
  com link para o trecho.
- Permissões no catálogo (`lib/permissoes/catalogo.ts`): `reunioes.gravar`, `reunioes.revisar`.
  RLS como nas outras tabelas da SOMA.

## Telas no SOMA Gestão

- `/admin/reunioes`: lista com cliente, data, duração, origem, status e quantos itens estão
  pendentes de revisão.
- `/admin/reunioes/[id]`:
  - **à esquerda**, a ata e os itens propostos, editáveis em linha (responsável, prazo, texto,
    descartar), com o botão **Aprovar tudo**;
  - **à direita**, a transcrição com player. Clicar num item pula para o trecho.
- Na **empresa**, uma aba "Reuniões": histórico de reuniões, atas e o que ainda está aberto
  delas.
- Na **tarefa**, o link para a reunião de origem.

## Custos (estimativa)

- Transcrição (Groq Whisper): centavos por hora de áudio.
- Extração (Claude): uma chamada por reunião, com o contexto da empresa. Também centavos. O custo
  fica gravado em `reunioes.custo_usd`.
- Blob: ~14 MB por hora de reunião, apagado depois do prazo de guarda (ver decisões).

## Fases

| Fase | O que entrega |
|---|---|
| **0 — Provas** | App de teste: 90 min gravando com a tela apagada. Extensão de teste: aba + microfone gravando juntos, com o áudio da aba ainda audível. Uma transcrição real passada pela extração, para calibrar a instrução da IA. |
| **1 — Núcleo + extensão** | Migration, upload em trechos, transcrição, extração, telas de revisão, criação das tarefas, extensão do Chrome. Começa pela extensão porque ela reaproveita o padrão do SEI. |
| **2 — App Android** | App completo (login, cliente, gravação em segundo plano, fila de envio, retomar após queda). |
| **3 — Cobrança e cliente** | E-mail diário das 8h, aviso pelo WhatsApp do assistente quando houver modelo aprovado, envio da ata e das pendências ao cliente pelo eContador/e-mail (só depois de aprovado). |
| Depois, se fizer falta | Robô participante no Meet; separar quem fala no áudio presencial (serviço com diarização em pt-BR); sugestão do cliente pelo Google Calendar. |

## Decisões em aberto

1. **Quem grava:** só o Wellington, ou os outros sócios e a equipe também? Isso define se a
   revisão é sempre do Wellington ou de quem gravou.
2. **Prazo de guarda do áudio:** sugestão de apagar o áudio 90 dias depois da aprovação e manter
   a transcrição e a ata. Confirmar.
3. **Reunião interna** (sem cliente, só a equipe): entra também? Se sim, `company_id` fica
   opcional.
4. **Prazo padrão** quando a conversa não fala em prazo: sugestão de 5 dias úteis, ajustável na
   revisão.
5. **Ata ao cliente (fase 3):** manda sempre, ou o Wellington escolhe por reunião?
6. **Celular:** qual o modelo e a versão do Android do Wellington. A prova da Fase 0 é feita
   nele.
