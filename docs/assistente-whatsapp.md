# Assistente da SOMA no WhatsApp

Um número de WhatsApp **só da equipe**, ligado ao SOMA Gestão. A pessoa pergunta pelo WhatsApp e o
assistente (Claude) consulta o sistema pelas mesmas ferramentas do chat interno, da Serena e do
Newton. Ele nunca fala com cliente.

Decidido em 05/12/2026 com o Wellington: começar com o **número de teste da Meta** (grátis, até 5
destinatários) e trocar pelo número definitivo (fixo virtual/VoIP ou eSIM; a SOMA não tem fixo livre)
quando o assistente estiver aprovado.

## Fases

| Fase | O que faz | Situação |
|---|---|---|
| 1 | **Só consulta**: carteiras do Simples (Serena) e do Presumido (Newton), faturamento, erros de emissão, certificados, legalização, extratos, societário, documentos | **Feita (05/12)** |
| 2 | Ações internas com confirmação "sim" na conversa: criar tarefa, gerar DAS, rodar conferência da Serena/Newton | A fazer |
| 2a | **Emitir nota**: rascunho pelo fluxo de pedidos de nota + "emitir" na conversa (adiantado da fase 4 a pedido do Wellington) | **Feita (09/12)** |
| 3 | Os agentes avisam por aqui: resumo do fechamento às 8h, intimação nova, nota errada (precisa de modelo de mensagem aprovado pela Meta) | A fazer |
| 4 | Ações que saem do escritório (transmitir, emitir/cancelar nota, falar com cliente): confirmação + aprovação dentro do sistema | Só depois de semanas de uso |

Áudio (09/12/2026): baixado da Cloud API (`baixarMidia` em `meta.ts`) e transcrito em
`transcrever.ts` por um serviço com a rota `/audio/transcriptions` (o Claude não recebe áudio).
Padrão: Groq, modelo `whisper-large-v3-turbo`; para OpenAI, trocar `WHATSAPP_TRANSCRICAO_URL` e
`WHATSAPP_TRANSCRICAO_MODELO`. Sem `WHATSAPP_TRANSCRICAO_API_KEY` o assistente pede para escrever.
A resposta começa com "🎤 _"o que foi entendido"_" para a pessoa conferir; a pergunta fica
gravada com `tool_calls.audio = true`. Foto e documento: ainda não.

## Emitir nota pela conversa (09/12/2026)

Decidido com o Wellington: dá para emitir pelo WhatsApp, não só pelo painel.

1. A pessoa pede ("emite uma nota da Clínica X para o Y, R$ 3.500, consulta de novembro"),
   por texto ou áudio. O assistente acha a empresa prestadora (`buscarEmpresa`) e chama
   `pedirNota` (`lib/whatsapp-assistente/nota.ts`).
2. `pedirNota` cria um pedido no **mesmo fluxo do `#nota` do Digisac** (`pedidos_nota`, origem
   `WHATSAPP_ASSISTENTE`, empresa_fonte `ASSISTENTE`): mesma IA (`extrairPedido`), mesmos alertas,
   e o pedido aparece em `/admin/pedidos-nota`. Exige `notas.emitir` na empresa.
3. O resumo (tomador com documento, serviço, valor, competência, ISS retido, alertas) é montado
   **por código, do que ficou gravado** — o modelo só escreve uma frase antes. A mensagem do
   assistente guarda `tool_calls.pedidoNota`.
4. A pessoa responde **`emitir`** (ou "pode emitir", "emite"; texto exato, sem mais nada). Isso é
   tratado por código, sem o modelo: só o pedido da **última** resposta, até **30 min**, com
   tomador já cadastrado, serviço e valor, e sem alerta que trave. O "emitir" só libera
   `OBSERVACAO_IA` e `VALOR_ACIMA_PADRAO` (aparecem com ⚠️ no resumo; responder "emitir" conta
   como ciência — decidido em 09/12 depois do teste real). Todo o resto (tomador duvidoso,
   documento inválido, serviço/valor/competência, duplicidade, empresa duvidosa e qualquer alerta
   novo) manda para o painel com o link. Correção na conversa descarta o rascunho anterior.
5. A emissão roda na **sessão da própria pessoa** (`lib/supabase/sessao-servidor.ts`: link mágico
   gerado e trocado na hora, sem e-mail; `createClient()` devolve essa sessão enquanto dura) e
   pelo **mesmo núcleo do botão "Aprovar e emitir"** (`lib/pedido-nota/emitir-item.ts` →
   `issueNfse`): permissões, RLS, trava retroativa, retenções e auditoria iguais às da tela.
   A trava RASCUNHO→APROVADO impede emitir duas vezes.
6. Cada nota emitida volta como **PDF** na conversa (`enviarDocumento`). Pedido dessa origem não
   manda nada pelo Digisac (`devolver.ts` ignora). Auditoria: `ASSISTENTE_WHATSAPP_EMITIR`.

Migration `fase_cx_pedido_nota_assistente_whatsapp` (aplicar à mão no SQL Editor): libera a
origem `WHATSAPP_ASSISTENTE` e a fonte `ASSISTENTE`. Sem ela, `pedirNota` responde que não
conseguiu registrar o pedido; o resto do assistente segue normal.

## Ações pagas do Integra Contador — só o dono (09/12/2026)

Pedido do Wellington: "somente o meu número" pode mandar o assistente fazer o que custa dinheiro
na Serpro. Número em `WHATSAPP_ASSISTENTE_DONO` (com ou sem o nono dígito). Código em
`lib/whatsapp-assistente/integra.ts`:

| Ferramenta | O que faz | Serviço |
|---|---|---|
| `integra_situacaoFiscal` | PDF da Situação Fiscal (SITFIS) na conversa | `GET /contribuintes/{cnpj}/situacao-fiscal` |
| `integra_certidao` | PDF da certidão federal, ou o motivo de não emitir | `GET /contribuintes/{cnpj}/cnd?gerar_pdf=true` |
| `integra_pgdas` | Consulta a última declaração do PGDAS-D da competência (11/12/2026, pedido "PG10"): PDFs da declaração e do recibo (e MAED, se houver) + número | `GET /contribuintes/{cnpj}/simples/pgdas-d/recibo/{AAAAMM}` (CONSULTIMADECREC14) |
| `integra_guiaDas` | PDF da guia do DAS de competência **já declarada** (decidido: manda para ele, não ao cliente) | `GET /contribuintes/{cnpj}/simples/pgdas-d/das/{AAAAMM}` |

- Para outro número as ferramentas nem são oferecidas ao modelo; e cada uma confere o número de
  novo antes de chamar a Serpro.
- Custo: o serviço integra-contador guarda 24 h (repetir no mesmo dia não paga); no máximo 5
  chamadas pagas por mensagem; o modelo só chama quando pedirem. Auditoria:
  `ASSISTENTE_WHATSAPP_INTEGRA`.
- Só leitura: nada transmite declaração (PGDAS-D pelo WhatsApp ficou de fora).

## Ações do sistema pelo WhatsApp — só o dono (fase 1, 10/12/2026)

Pedido do Wellington: "para o meu número eu possa fazer tudo com ele que o sistema faz". Plano
em fases (proposto e aceito em 10/12):

1. **Feita:** busca de notas, Análise da empresa em PDF e relatórios da Serena e do Newton
   (`lib/whatsapp-assistente/acoes-dono.ts`, só para `WHATSAPP_ASSISTENTE_DONO`).
2. A fazer: consultas pagas que faltam (DARF do Presumido, pagamentos, caixa postal, guia de
   parcelamento) e ações internas (revisão/aprovação da Serena/Newton, tarefas, receita manual).
3. A fazer: o que não tem volta (transmitir PGDAS-D/DCTFWeb/MIT, cancelar nota, guia de ISS,
   mensagem a cliente) — cada uma com palavra de confirmação tratada por código, como o "emitir".
4. Fora do WhatsApp por decisão: revelar senhas, certificados, usuários/permissões e apagar dados.

| Ferramenta | O que faz |
|---|---|
| `sistema_buscarNotas` | Mesma busca do Fechamento (ADN, incremental, competência). Uma empresa ou todas. Cria um trabalho na fila `busca_notas_trabalhos` (migration fase_cy); o cron `/api/cron/busca-notas-fila`, a cada minuto, faz um lote de 20 empresas, manda o andamento e, no fim, o resumo (também gravado na conversa). Não duplica busca igual em andamento; se a última de todas parou com erro (< 24h), continua do offset onde parou. |
| `sistema_andamentoBusca` | Andamento das últimas buscas pedidas por este telefone (estado, empresas feitas/total, notas, erros). |

**Por que fila (10/12/2026):** o encadeamento antigo (cada lote fazia `fetch` para a própria rota dentro do `after()`) parou no 5º lote na primeira busca real — a chamada nem chegou à Vercel — e o cron diário `sync-notas` só fazia o 1º lote desde o começo de dezembro. Agora o cron diário só enfileira um trabalho `CRON` (desde o NSU zero) e o mesmo processador cuida dele. Lote travado (função morta no meio) é retomado do mesmo offset depois de 6 min; 3 falhas seguidas → `ERRO` com aviso.
| `sistema_analiseEmpresa` | PDF da aba Análise — **só os últimos 12 meses** (decisão do Wellington): faturamento e folha mês a mês + comparativo de regimes do simulador (`lib/analise-regime-pdf.tsx`). Aceita pró-labore, salários e crescimento; Excel opcional. |
| `sistema_relatorioAnalista` | PDF da Serena ou do Newton, o mesmo do botão Exportar. |

Auditoria: `ASSISTENTE_WHATSAPP_ACAO`.

**Custo** (estimativa dada em 10/12: R$ 0,20 a 0,50 por pedido; WhatsApp grátis porque é
sempre a pessoa que puxa a conversa; ADN grátis). Desde 10/12 tem cache de prompt (ferramentas +
instruções + histórico, 5 min) e cada resposta grava o custo medido em
`chat_ia_mensagens.tool_calls.custo` e no `audit_logs` (`lib/whatsapp-assistente/custo.ts`).

## Como funciona

```
WhatsApp (número da Meta) ─► POST /api/whatsapp-assistente/webhook
   1. confere a assinatura X-Hub-Signature-256 (chave secreta do app)
   2. responde 200 na hora; o resto roda no after()
   3. número está em WHATSAPP_ASSISTENTE_AUTORIZADOS?  perfil ativo?  "empresas.ver" global?
      não ► silêncio (só log)
   4. grava a pergunta em chat_ia_mensagens (conversa "WhatsApp" do usuário)
   5. Claude + ferramentas de leitura ► resposta
   6. grava resposta + audit_logs (ASSISTENTE_WHATSAPP_CONSULTA) ► envia pelo WhatsApp
```

- Código: `frontend/src/lib/whatsapp-assistente/` (`meta.ts`: tudo da Meta; `responder.ts`: autorização,
  histórico, IA) e `frontend/src/app/api/whatsapp-assistente/webhook/route.ts`.
- Rota liberada no middleware como rota **exata** (`lib/supabase/middleware.ts`).
- As ferramentas gerais (`lib/ai/tools.ts`) pegam o banco por `lib/ai/db-contexto.ts`: na tela é a
  sessão do usuário (RLS); no WhatsApp é o cliente de serviço, liberado só depois da checagem do passo 3.
- Histórico: as últimas 16 mensagens da conversa. Mandar `nova` começa uma conversa nova.
  As conversas aparecem também no chat interno, com o título "WhatsApp".
- Duplicidade: a Meta reenvia o webhook se demorar; o id da mensagem (wamid) fica em
  `chat_ia_mensagens.tool_calls` e a segunda entrega é ignorada.
- Celular brasileiro às vezes chega sem o nono dígito; os dois formatos valem.
- Modelo: `claude-sonnet-5-5` (troca por `WHATSAPP_ASSISTENTE_MODELO`).
- Não precisou de migration.

Testado em 05/12 localmente com mensagens assinadas simuladas: verificação do webhook, assinatura
errada (401), número fora da lista (ignorado), pergunta do Simples (bloqueios do mês) e pergunta geral
(certificados vencendo). Faltou só o envio real pela Meta, que depende do app criado.

## Variáveis (Vercel)

| Variável | Onde pegar |
|---|---|
| `WHATSAPP_ASSISTENTE_PHONE_NUMBER_ID` | Meta › app › WhatsApp › Configuração da API › "Identificação do número de telefone" |
| `WHATSAPP_ASSISTENTE_TOKEN` | Token permanente do usuário do sistema (passo 4 abaixo) |
| `WHATSAPP_ASSISTENTE_APP_SECRET` | Meta › app › Configurações do app › Básico › "Chave secreta do aplicativo" |
| `WHATSAPP_ASSISTENTE_VERIFY_TOKEN` | Inventado por nós; o mesmo texto vai no cadastro do webhook |
| `WHATSAPP_ASSISTENTE_AUTORIZADOS` | `5524999998888:email@...,5524...:outro@...` (o e-mail é o do perfil no SOMA Gestão) |
| `WHATSAPP_ASSISTENTE_MODELO`, `WHATSAPP_GRAPH_VERSION` | Opcionais |

## Passo a passo na Meta (o Wellington faz, com login e senha dele)

Os nomes dos menus mudam com frequência; se algo não bater, o caminho geral é o mesmo.

1. **Criar o app.** developers.facebook.com › Meus apps › Criar app › caso de uso do **WhatsApp**
   (conectar-se com clientes). Vincular a um portfólio empresarial (Business Manager); se não houver,
   a própria Meta cria um.
2. **Número de teste.** No app › WhatsApp › Configuração da API: o campo "De" já mostra o número de
   teste. Copiar a **Identificação do número de telefone** (Phone number ID).
3. **Destinatários.** Na mesma tela, campo "Para" › gerenciar lista › adicionar o celular de quem vai
   usar (até 5). Cada um recebe um código no WhatsApp para confirmar.
4. **Token permanente.** O token que aparece na tela vence em 24 h. Para o definitivo:
   business.facebook.com › Configurações do negócio › Usuários › **Usuários do sistema** › Adicionar
   (função Administrador) › Atribuir ativos: o **app** e a **conta do WhatsApp**, controle total ›
   **Gerar token**, permissões `whatsapp_business_messaging` e `whatsapp_business_management`,
   validade "Nunca".
5. **Chave secreta do app.** Configurações do app › Básico › Chave secreta do aplicativo › Mostrar.
6. **Variáveis na Vercel** (tabela acima) e publicar.
7. **Webhook.** No app › WhatsApp › Configuração › Webhook › Editar:
   URL `https://<domínio do SOMA Gestão>/api/whatsapp-assistente/webhook`, token de verificação =
   `WHATSAPP_ASSISTENTE_VERIFY_TOKEN` › Verificar e salvar. Depois, em "Campos do webhook",
   **assinar `messages`**.
8. **Publicar o app** (Meta › app › Publicar). Sem publicar, a Meta só mostra as mensagens no
   painel e não entrega no webhook. Exige URL de política de privacidade:
   `https://nfse.somaintegrada.com.br/privacidade` (página pública do próprio sistema).
9. **Inscrever o app na conta do WhatsApp** (uma vez por conta; sem isso nada chega ao webhook):
   `curl -X POST -H "x-verify-token: <VERIFY_TOKEN>" "https://nfse.somaintegrada.com.br/api/whatsapp-assistente/inscrever?waba=<id da conta>"`
   — deve voltar `"success": true` e o app na lista `appsInscritos`.
10. **Primeira conversa com o número de teste:** ele não aparece como contato até mandar a
    primeira mensagem. No painel (Etapa 1 › Enviar mensagem) dispare o modelo de teste para o
    seu celular e responda por ali.

### Feito em 05/12/2026
App "Assistente SOMA" (id 28788144020861051) no portfólio somacontabilidade.integrada, publicado.
Número de teste +1 555 635-6640 (phone number id 1601068213080159, conta 1191558197164304).
Usuário do sistema `assistente-soma` (Admin) com acesso total ao app e à conta. Webhook em
`https://nfse.somaintegrada.com.br/api/whatsapp-assistente/webhook`. Primeira resposta real às 19:02.
Atenção: `NEXT_PUBLIC_SITE_URL` em produção está como placeholder; o assistente usa
`WHATSAPP_ASSISTENTE_SITE_URL` (padrão `https://nfse.somaintegrada.com.br`).

Regra da Meta que importa: o assistente só pode responder livremente até 24 h depois da última
mensagem da pessoa. Na fase 1 sempre é a pessoa que puxa a conversa, então não afeta. Na fase 3
(avisos espontâneos) entra o modelo de mensagem aprovado.

### Número definitivo (09/12/2026)
O número de teste americano não entrega no Brasil (erro 130497, "restrita para enviar mensagens a
usuários neste país"); preencher os dados do portfólio não resolveu. Trocado pelo chip
**+55 24 99279-0477**: conta do WhatsApp nova "SOMA Contabilidade Integrada" (id 3558478504541929),
phone number id **1430085266862671**. "Assinar webhooks" ligado na conta; usuário do sistema
`assistente-soma` com acesso total à conta (o token antigo serviu). Na Vercel só mudou
`WHATSAPP_ASSISTENTE_PHONE_NUMBER_ID`. Pegadinha: a Meta recusa o número enquanto ele estiver em
qualquer app do WhatsApp (chip reciclado vem com a conta do dono anterior) — apagar a conta no app e
esperar alguns minutos.

## Trocar pelo número definitivo

1. Contratar o número (fixo virtual com DDD 24 ou eSIM) e mantê-lo ativo enquanto o assistente existir.
2. Meta › Gerenciador do WhatsApp › adicionar número de telefone › verificar por ligação/SMS.
3. Trocar **só** `WHATSAPP_ASSISTENTE_PHONE_NUMBER_ID` na Vercel (o token do usuário do sistema serve,
   se o número estiver na mesma conta do WhatsApp). Webhook e código não mudam.
