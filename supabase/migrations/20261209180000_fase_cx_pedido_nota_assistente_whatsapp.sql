-- Fase cx: pedido de nota feito pelo Assistente da SOMA no WhatsApp
-- (docs/assistente-whatsapp.md, "Emitir nota pela conversa").
--
-- O pedido entra na mesma tabela e no mesmo painel /admin/pedidos-nota que o
-- fluxo "#nota" do Digisac, com origem própria:
--   origem_comando_message_id = id da mensagem do WhatsApp (wamid) — idempotência
--   origem_ticket_id          = id da conversa em chat_ia_conversas
--   origem_contact_id         = telefone de quem pediu (equipe da SOMA)
-- empresa_fonte = ASSISTENTE: a empresa foi escolhida pelo assistente na
-- conversa (busca no cadastro), não por telefone/grupo do cliente.
--
-- Aplicar à mão no SQL Editor (o histórico de migrations do Supabase está
-- defasado; não usar db push).

alter table public.pedidos_nota drop constraint if exists pedidos_nota_origem_check;
alter table public.pedidos_nota
  add constraint pedidos_nota_origem_check
  check (origem in ('DIGISAC', 'WHATSAPP_ASSISTENTE'));

alter table public.pedidos_nota drop constraint if exists pedidos_nota_empresa_fonte_check;
alter table public.pedidos_nota
  add constraint pedidos_nota_empresa_fonte_check
  check (empresa_fonte in ('CNPJ_COMANDO', 'VINCULO', 'GRUPO_IA', 'TELEFONE', 'NOME_CONTATO', 'PAINEL', 'ASSISTENTE'));
