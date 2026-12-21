# Módulo de Relacionamento — tudo do cliente antes de cada reunião

Briefing de 19/12/2026. Este documento **incorpora o `reunioes.md`**: a Central de Reuniões passa a
ser uma das fontes do Relacionamento, não um módulo à parte.

**Modelo corrigido em 20/12/2026 (migration `fase_dl_relacionamento_por_empresa`): o cliente é a
EMPRESA cadastrada**, nunca uma pessoa ou um "grupo". Decisões do Wellington:
- A reunião pode ter sido com um sócio, mas fica vinculada à empresa — e a **todas as empresas do
  sócio** (`reuniao_empresas`, uma marcada como principal).
- Pessoas são únicas (`rel_pessoas`) e se ligam a uma ou mais empresas (`rel_pessoa_empresas`, com
  papel por empresa). Telefone/e-mail/canal valem em todas.
- Ficha por empresa (`rel_empresa_ficha`: classe, contexto, responsável de relacionamento).
- Particularidades (`rel_particularidades`) ficam na empresa, na pessoa (aparece em todas as
  empresas dela) ou na reunião (aparece em todas as empresas da reunião).
- As tabelas `clientes`/`cliente_*` da Fase 1 foram removidas (dados de teste migrados).

Telas: `/admin/relacionamento` (carteira de empresas com relacionamento + busca em todas),
`/admin/relacionamento/[companyId]` = aba **Relacionamento** da empresa, "Outras empresas dos
mesmos sócios" (pelo cadastro de pessoas ou QSA), `/admin/relacionamento/reunioes`.

**Fase 1 implementada em 20/12/2026** (migration `fase_dj_relacionamento`; o modelo de “cliente-grupo” desta fase foi substituído pela `fase_dl`, acima):
- `/admin/relacionamento` — carteira (busca, "só os meus", novo cliente);
- `/admin/relacionamento/[clienteId]` — página do cliente: cabeçalho editável, classe A/B/C,
  contexto, "Para a próxima reunião" (por enquanto as tarefas abertas das empresas do grupo),
  pessoas (com sócios da Receita para adicionar), particularidades (etiquetas e notas), empresas do
  grupo (QSA, juntar empresa, sugestão por sócio em comum), modo reunião;
- aba **Relacionamento** em cada empresa (mostra o cliente ou oferece criar);
- QSA em `receita_qsa` (`lib/receita-qsa.ts`; carga inicial: `node scripts/relacionamento-qsa.mjs`
  dentro de `frontend/`).
- Ainda não tem: saúde e pesquisa (Fase 4).

**Fase 2 implementada em 20/12/2026** (migration `fase_dk_relacionamento_reunioes`):
- `POST /api/relacionamento/gemini` (Bearer `RELACIONAMENTO_GEMINI_SECRET`, liberada no
  middleware): grava a reunião e chama a IA depois de responder (`lib/relacionamento-gemini.ts`).
  Aula/live (título começa com "Aula", "Live"…) e documento vazio ficam IGNORADA, sem texto.
- IA (Sonnet 5.5, ~US$ 0,04 por reunião): candidatos por quem falou × sócios/pessoas e por nome de
  empresa citado; devolve cliente, ata, itens e sinais. Teste real com a reunião de 29/10 acertou o
  cliente certo (empresa principal + as outras empresas do mesmo sócio).
- `/admin/relacionamento/reunioes` (Para revisar · Aprovadas · Ignoradas) e
  `/admin/relacionamento/reunioes/[id]` (revisão). Aprovar: itens viram tarefas avulsas com
  `reuniao_id` (pendência do cliente = "Cobrar do cliente: …" com `aguardando_cliente`; sem prazo =
  5 dias úteis); PREFERENCIA → etiqueta, INFO_ESTRATEGICA/ELOGIO → nota, PAPEL_PESSOA → pessoa;
  OPORTUNIDADE/RISCO/RECLAMACAO ficam em "Para a próxima reunião" até "Resolvido".
- Apps Script: `scripts/apps-script-gemini/Codigo.gs` (instruções no topo do arquivo). Precisa do
  segredo também na Vercel antes de instalar.

**Fase 2b — reunião registrada à mão + parecer (21/12/2026)** (migration `fase_dx_reuniao_ata_parecer`).
Motivo: o Wellington foi registrar uma reunião presencial com a ata na mão e não havia como — o
modelo só esperava a reunião "chegar" pelo Gemini. Decidido em 21/12:
- Botão **"Registrar reunião"** na seção Reuniões da página da empresa (quem vê a ficha: sócios e o
  responsável). A empresa já vem fixada — a IA não adivinha o cliente (as outras empresas do mesmo
  sócio entram como sempre). Campos: data, formato (presencial, Meet, telefone, vídeo), quem
  participou e a ata: **PDF, Word (.docx), .txt ou texto colado**. O arquivo fica no Blob privado
  (`reunioes/…`) e abre por `/api/relacionamento/reunioes/[id]/ata`.
- A IA lê a ata (mesma leitura do Gemini, com instrução de ata escrita: sem minuto) e a reunião vai
  direto para a revisão, que se atualiza sozinha enquanto a IA lê.
- **Meu parecer** (`reuniao_pareceres`, 1 por reunião): termômetro do cliente (Satisfeito, Neutro,
  Atenção, Em risco), texto livre com a leitura do sócio, data sugerida da próxima conversa e pauta.
  Só quem vê a ficha (RLS `pode_ver_ficha_reuniao`); a equipe vê só resumo e tarefas. Editável a
  qualquer momento, também depois de aprovar. O termômetro mais recente aparece no cabeçalho da
  empresa e a pauta/data em "Para a próxima reunião".
- PDF escaneado (imagem) ainda não é lido: a tela pede para colar o texto.

**Ajustes de 21/12/2026:**
- "Para a próxima reunião" (e a contagem da carteira) não mostra mais a rotina do mês (apurar,
  enviar guia…): só tarefas avulsas (de reunião ou criadas à mão) e o que está esperando o cliente.
- **Classe do cliente** (definida pelo Wellington; ícone "i" ao lado de Classe no cabeçalho,
  texto em `_componentes/classe.ts`):
  - **A — Estratégico:** honorário alto ou grande potencial (holding, várias empresas, sucessão).
    Atenção direta do sócio e reunião pelo menos a cada 3 meses.
  - **B — Regular:** cliente estável, com reunião a cada 6 meses.
  - **C — Básico:** contato anual ou quando o cliente procura.

**Combinados (21/12/2026)** (migration `fase_dy_combinados`). Decisão do Wellington: o que sai da
reunião **não vai para o Módulo de Tarefas** — mistura com a rotina do mês e some no meio de 300
clientes. Tudo é tratado no Relacionamento.
- Combinado = item aprovado da reunião (`reuniao_itens` com `status = APROVADO`), com `situacao`
  ABERTO · CONCLUIDO · CANCELADO ("Atrasado" é calculado: aberto e prazo vencido).
- Tipos: **Nós prometemos** (TAREFA_EQUIPE e COMPROMISSO_SOCIO), **Cliente ficou de fazer**
  (PENDENCIA_CLIENTE, com `acompanhamento` COBRAR ou ACOMPANHAR — "só acompanhar" é coisa dele,
  para perguntar na próxima reunião) e **Decisão** (sem ação; vira histórico de decisões do cliente).
- Nenhum combinado sem dono e prazo. Dono padrão: quem foi citado na conversa (equipe) → responsável
  do cliente → quem aprovou. Prazo padrão: o falado; senão data da reunião + 7 dias (nosso) ou + 10
  dias (do cliente). Departamento deixa de ser exigido.
- `combinado_eventos`: cobrança (canal + nota), adiamento (prazo antigo → novo + motivo),
  conclusão, cancelamento, reabertura. O dono do combinado também pode mexer nele (RLS), além de
  sócios e responsável do cliente.
- Central **`/admin/relacionamento/combinados`**: abre em "Meus"; grupos Atrasados · Esta semana ·
  Próximos · Concluídos recentes; filtros Nós/Cliente, Cobrar/Só acompanhar, responsável, classe,
  cliente; ações na linha (Concluir, Registrei cobrança, Adiar). Contador no topo.
- Página do cliente: "Para a próxima reunião" passa a ser montado com os combinados abertos
  (devemos / cliente deve), decisões recentes, sinais e a pauta do parecer. A carteira mostra
  "devemos X · deve Y · atrasados".
- As 7 tarefas criadas antes desta mudança (1 reunião do Gemini + 1 registrada à mão) foram
  convertidas em combinados e apagadas do Módulo de Tarefas.
- **Resumo matinal do Alfred** (21/12/2026): `/api/cron/alfred-resumo`, dias úteis 8h (11h UTC),
  `lib/agentes/resumo-combinados.ts`. Cada pessoa de `WHATSAPP_ASSISTENTE_AUTORIZADOS` recebe os
  combinados dela: atrasados e de hoje (agrupados por cliente), próximos 7 dias (um por cliente) e
  "para cobrar hoje" (do cliente, cobrar, vencido/hoje, sem cobrança nos últimos 2 dias). O dono
  recebe sempre, com a linha do escritório; os outros só quando há algo. Se a Meta recusar (fora da
  janela de 24 h — falta modelo de mensagem aprovado), vai por e-mail. `?previa=1` monta sem enviar.
- Depois: modelo de mensagem aprovado na Meta (para o WhatsApp chegar sempre), concluir/cobrar pelo
  WhatsApp e lembrete ao cliente com OK do sócio.

## Objetivo em uma frase

Antes de toda reunião, o Wellington abre **uma página do cliente** e em 30 segundos sabe com quem
vai falar, o que ficou pendente da última conversa, o que importa para aquele cliente e onde há
risco ou oportunidade.

## O que mudou depois de olhar os dados reais (19/12)

1. **O cliente é um grupo, não um CNPJ.** Um mesmo sócio costuma ter várias empresas na carteira, e
   uma reunião sobre holding, por exemplo, vale para todas elas.
   Relacionamento por empresa espalharia a mesma conversa em três lugares. → tabela de **clientes
   (grupos)** acima de `companies`.
2. **Sócios e contatos estão vazios.** `socios` tem 1 linha e `company_contatos_setor` tem 0 no
   sistema inteiro. A página não pode depender de alguém digitar isso. → o quadro societário vem
   **da Receita (QSA)** pela mesma BrasilAPI/Minha Receita de `lib/cnpj-lookup.ts`, e os contatos
   vêm **das reuniões** (participantes do Gemini) e do **WhatsApp** (`atendimento_contatos`).
3. **O Gemini já entrega bem.** Cada "Anotações do Gemini" traz resumo, decisões, próximas etapas
   com o nome do responsável e a **transcrição completa com nome de quem fala e minuto**. São ~40
   documentos de set a dez/2026 no Drive do Wellington. O título não diz o cliente ("Reunião
   iniciada às…"); o cliente sai dos nomes de quem falou e do assunto.

## Decisões já tomadas

- **Quem vê a ficha estratégica:** os sócios e o **responsável da carteira** daquele cliente
  (que também edita). O resto da equipe vê só linha do tempo, atas e tarefas.
- **Aulas e eventos coletivos ficam de fora** (Reforma, Precificação, 6x1, RDC 1002): a importação
  descarta.
- **Nada entra na ficha nem vira tarefa sem aprovação** de quem revisa.
- **Toda informação mostra a origem** (reunião + minuto, Receita, WhatsApp, digitado por fulano).

## A página do cliente (centro do módulo)

Rota: `/admin/relacionamento/[clienteId]`, também aberta pela aba **Relacionamento** de cada
empresa do grupo e pela busca rápida. Lida de cima para baixo, na ordem em que se usa:

1. **Cabeçalho** — nome do cliente (grupo), empresas do grupo com código e regime, responsável,
   cliente desde, classe (A/B/C) e saúde (0–100) com o "porquê" ao passar o mouse. Botões: *Nova
   reunião* e *Registrar contato*.
2. **Para a próxima reunião** (o bloco principal, montado pela IA):
   - o que **o cliente ficou de fazer** (e há quantos dias);
   - o que **nós prometemos**;
   - **decisões em aberto** ("precisa de mais conversa" do Gemini);
   - **oportunidades** e **alertas** (honorário atrasado, documento pendente, certidão vencendo).
   Cada linha leva à reunião e ao minuto de onde saiu.
3. **Pessoas** — quem é quem *na relação*, não só no contrato social: papel ("quem decide",
   "quem manda as notas", "cônjuge, revisa tudo"), canal preferido, telefone/e-mail. Sócios vêm do
   QSA; o papel na relação é sugerido pela IA a partir das reuniões.
4. **Particularidades** — etiquetas curtas (prefere e-mail, detalhista, usa Teams…) e um texto
   livre de contexto: família, planos, preocupações. É o que hoje só existe na cabeça do sócio.
5. **Reuniões e linha do tempo** — últimas reuniões com resumo de uma linha, quantos itens saíram
   e quantos seguem abertos; ao abrir, ata, itens e transcrição com busca. Abaixo, os outros
   contatos (WhatsApp, pedidos de nota, pesquisa) em ordem de data.
6. **Satisfação** — última nota da pesquisa, comentário e histórico.

Também: **Carteira** (`/admin/relacionamento`) — lista de clientes com classe, saúde, última
reunião, pendências abertas e "sem contato há X dias", filtrável por responsável.

## Fontes de dados

| Bloco | De onde vem | Já existe? |
|---|---|---|
| Empresas do grupo | `companies` + vínculo novo | parcial |
| Sócios | QSA da Receita (BrasilAPI), gravado em `socios` com `origem = RECEITA` | tabela sim, dados não |
| Contatos | participantes das reuniões, `atendimento_contatos`, `company_contatos_setor` | parcial |
| Reuniões | Gemini (Drive), depois app/extensão (`reunioes.md`) | não |
| Tarefas abertas | `tarefas` (avulsas com `reuniao_id`) | sim |
| Alertas | honorários (financeiro), certidões, documentos pendentes | sim, espalhado |
| Pesquisa | nova | não |

## Importação das reuniões do Gemini

- **Histórico (uma vez):** leitura dos ~40 documentos pelo Drive, envio para
  `/api/relacionamento/importar-gemini`, processamento pela IA e revisão em lote.
- **Daqui para frente:** **Apps Script** no Google do Wellington (gratuito, sem verificação de app),
  a cada 15 min procura "Anotações do Gemini" novas e faz POST com o texto do documento para a mesma
  rota (segredo compartilhado no cabeçalho). Idempotente pelo `drive_file_id`.
- **O que a IA faz com cada documento** (Claude, `generateObject` + zod, com contexto da carteira):
  1. **Identifica o cliente**: compara os nomes de quem falou com sócios (QSA) e contatos; propõe o
     cliente com uma confiança. Abaixo do limite, pergunta na revisão. Descarta aulas/eventos e
     reuniões internas.
  2. **Ata e itens** — como no `reunioes.md`: `TAREFA_EQUIPE`, `PENDENCIA_CLIENTE`,
     `COMPROMISSO_SOCIO`, `DECISAO`, cada um com trecho e minuto.
  3. **Sinais de relacionamento** (novo): `ELOGIO`, `RECLAMACAO`, `OPORTUNIDADE`, `RISCO`,
     `INFO_ESTRATEGICA` (família, planos, patrimônio), `PAPEL_PESSOA` ("a cônjuge revisa e decide").
     Cada sinal vira **sugestão de atualização da ficha**, aprovada na mesma tela.

## Banco (migration nova)

- `clientes` — id, nome, responsavel_id, classe (`A`·`B`·`C`), saude (0–100, calculada),
  saude_motivos (jsonb), cliente_desde, contexto (texto livre), created/updated.
- `cliente_empresas` — cliente_id, company_id (única por company).
- `cliente_pessoas` — cliente_id, nome, documento, papel_relacao, canal_preferido, telefone,
  email, origem (`RECEITA`·`REUNIAO`·`WHATSAPP`·`MANUAL`), ligado a `socios` quando houver.
- `cliente_particularidades` — cliente_id, tipo (`ETIQUETA`·`NOTA`), texto, origem, reuniao_id,
  inicio_seg, criada_por.
- `reunioes` e `reuniao_itens` do `reunioes.md`, com: `cliente_id` (no lugar de só
  `company_id`), `origem` ganha `GEMINI`, `drive_file_id` (único), `participantes` (jsonb).
- `reuniao_sinais` — reuniao_id, tipo, texto, trecho_citado, inicio_seg, status
  (`PROPOSTO`·`APROVADO`·`DESCARTADO`), aplicado_em (qual registro da ficha criou).
- `pesquisas_satisfacao` — cliente_id, pessoa_id, nota (0–10), comentario, enviada_em,
  respondida_em, canal, token (link único).
- Permissões: `relacionamento.ver` (linha do tempo e atas), `relacionamento.ficha` (ficha
  estratégica: sócios + responsável da carteira), `relacionamento.revisar`.

## Saúde do cliente (0–100)

Começa em 70 e soma/subtrai, sempre mostrando o motivo:
honorário atrasado (−), documento pendente há mais de 30 dias (−), reclamação aprovada nos últimos
90 dias (−), sem contato há mais de 120 dias (−), elogio (+), nota 9–10 na pesquisa (+), 0–6 (−).
Ajuste manual do responsável com justificativa. Os pesos ficam em Configurações.

## Pesquisa de satisfação

NPS (0–10) + "o que podemos melhorar?", link único sem login, enviado pelo eContador/e-mail a cada
6 meses ou depois de um marco (fim do onboarding, entrega do IRPF). Nota 0–6 abre tarefa para o
responsável ligar em até 2 dias úteis.

## Design

- Mesmo visual do SOMA Gestão (cards `rounded-xl`, `brand` azul, `lucide-react`), sem tela nova
  para aprender: é uma página de leitura.
- **Hierarquia pelo uso**: o bloco "Para a próxima reunião" é o único com destaque de cor.
- Cores com significado fixo: âmbar = esperando o cliente, azul = conosco, vermelho = alerta,
  verde = oportunidade.
- **Origem sempre à mão**: selo pequeno (Gemini 29/10 · 00:08) em cada informação vinda de reunião.
- Edição em linha (clicar no texto), sem formulário separado.
- Modo **"Em reunião"**: esconde o que é interno (classe, saúde, contexto, oportunidades,
  particularidades, papel de cada pessoa e alertas de cobrança) para poder compartilhar a tela com
  o cliente.

## Fases

| Fase | Entrega |
|---|---|
| **1 — Página do cliente** | `clientes` + grupos, QSA da Receita, ficha e particularidades editáveis, aba na empresa, carteira |
| **2 — Gemini** | importação do histórico, IA (cliente + ata + itens + sinais), tela de revisão, tarefas |
| **3 — Contínuo** | Apps Script, bloco "Para a próxima reunião" automático, aviso antes da reunião da agenda |
| **4 — Satisfação e saúde** | pesquisa, indicador de saúde com motivos, alertas |
| **5 — Gravação própria** | app Android (presencial), extensão do Chrome se o Gemini não bastar — ver `reunioes.md` |

## Decisões em aberto

1. **Grupos:** quem monta os grupos na primeira vez? Sugestão: a IA propõe pelos sócios em comum
   entre as empresas (QSA) e o Wellington confirma numa tela única.
2. **Sócio que não é cliente** (ex.: uma sociedade médica com 18 sócios): mostrar todos ou só quem tem
   relação com a SOMA? Sugestão: mostrar todos recolhidos, com destaque para quem já apareceu em
   reunião ou WhatsApp.
3. **Pesos da saúde:** confirmar a lista acima.
4. **Pesquisa:** periodicidade de 6 meses e quem recebe (todos os sócios ou só o contato principal).
