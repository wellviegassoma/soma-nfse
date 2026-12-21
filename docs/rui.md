# Rui — caixa postal e intimações

Briefing de 21/12/2026. Agente da equipe do Alfred (docs/orquestrador.md). **Implementado em 22/12/2026** (`lib/agentes/rui.ts`, `lib/agentes/sitfis-leitura.ts`, migration fase_dw).

## O que já existe

- **Caixa Postal e-CAC** (`lib/caixa-postal*.ts`, `/admin/intimacoes`): Integra Contador pago,
  **semanal** (segunda 7h), só cabeçalho (o corpo dá ciência e só abre quando alguém confirma).
  Fila em `caixa_postal_mensagens` com status nova / em tratamento / resolvida e responsável.
- **DEC-RJ** (`lib/dec-rj.ts`): Infosimples pago, semanal, certificado A1 da própria empresa; grava na mesma fila.
- **Alerta de CNPJ** (situação fora de ATIVA): grátis, diário, entra na mesma fila.
- **SITFIS**: só sob demanda (PDF no cache, nada é lido); a skill `situacao-fiscal` faz o parse fora do sistema.
- Classificação hoje: só regex de "parece intimação" no assunto. **Sem tipo, sem prioridade, sem prazo, sem IA.**

## Retrato da fila (medido em 21/12/2026)

| | |
|---|---|
| Mensagens no total | 1.907 (1.536 resolvidas) |
| **Novas, sem ninguém tratando** | **332** — 35 marcadas relevantes pela Receita |
| Idade das novas | 0 com menos de 7 dias · 43 de 7–30 · 105 de 30–90 · **184 com mais de 90 dias** |
| Assunto mais comum | **"Painel de Conformidade – Intimação"**: 230 das 332 |
| Outras que pedem ação | parcelamento do Simples em atraso (17), Cadin (4), Termo de Intimação, e-Processo intimação, aviso de cobrança, solicitação do Simples indeferida, expiração de procuração, renúncia do profissional contábil |
| Leitura e-CAC com erro | 7 de 238 (4 erro do Integra, 3 sem procuração 00006) |
| **Leitura do DEC-RJ com erro** | **232 de 238** — a fonte está praticamente parada |

## O que o Rui faz

1. **Classifica cada mensagem** em tipo, prioridade e prazo:

| Tipo | Exemplos | Prioridade |
|---|---|---|
| Intimação fiscal | Termo de Intimação, auto de infração, e-Processo intimação | CRÍTICA |
| Painel de Conformidade | "Painel de Conformidade – Intimação nº …" | ALTA |
| Simples Nacional | exclusão, indeferimento, ADE, parcelamento em atraso | ALTA |
| Cobrança / Cadin | aviso de cobrança, comunicado Cadin | ALTA |
| Procuração / contador | expiração de procuração, renúncia do profissional contábil | MÉDIA |
| Andamento de processo | e-Processo protocolo, juntada, resultado | MÉDIA |
| Informativo | CBS/IBS, Bem-vindo, oportunidade de transação | BAIXA → resolve sozinho |

   Regras pelo assunto resolvem a maior parte; o que não casar vai para a IA (modelo pequeno, lê
   assunto e, quando houver, o corpo). **Prazo estimado**: ciência tácita 15 dias após o envio + prazo
   típico do tipo (20 dias para Termo de Intimação, 30 para Painel de Conformidade etc.).

2. **Aponta no painel**, por **empresa × tipo** ("Clínica X: 6 intimações do Painel de Conformidade sem
   tratamento, a mais antiga com 140 dias, prazo estimado vencido"), com link para a mensagem em
   `/admin/intimacoes`. Quando a equipe marca a mensagem como resolvida lá, o achado some sozinho.

3. **Vigia as próprias fontes**: DEC-RJ parado, empresa sem procuração para a Caixa Postal, leitura
   que não rodou na semana — um achado consolidado por problema.

Não dá ciência, não responde intimação e não abre o corpo por conta própria (abrir = ciência, que é decisão humana).

## Quando roda

Julgamento todo dia (só banco, custo zero). A leitura das fontes continua com a rotina atual,
salvo decisão abaixo.

## Decisões (Wellington, 21/12/2026)

1. **Leitura do e-CAC continua semanal** (sem aumento de consultas pagas). O Rui julga todo dia o que já foi lido.
2. **SITFIS já nesta entrega**: uma vez por mês o Rui pede a Situação Fiscal de toda a carteira PJ
   (Integra Contador, pago, ~230 consultas/mês), transforma o PDF em pendências (lógica da skill
   `situacao-fiscal`: débitos SIEF, parcelamentos, PGFN/dívida ativa, omissão de declaração) e compara
   com o mês anterior — pendência nova vira achado.
3. **Aponta todo o estoque**, inclusive as 184 mensagens com mais de 90 dias.
4. **DEC-RJ**: investigar e consertar a leitura nesta entrega; depois o Rui vigia para não parar de novo.

## Implementação e calibração (22/12/2026)

- **DEC-RJ consertado**: a causa era o ritmo — 158 das 238 leituras com "tentativas excedidas" (Infosimples 609)
  porque a SEFAZ-RJ bloqueia consultas em sequência. Agora cada empresa é lida 1x por semana, em rodadas de 2 em 2
  horas nos dias úteis (`45 10-20/2 * * 1-5`), com 15 s entre consultas e parada no primeiro 609.
- **Classificação**: 1.907 mensagens, ~97% por regra e o resto pela IA (US$ 0,01 no total). Em aberto: 230 Painel de
  Conformidade, 31 andamento de processo, 23 informativos (o Rui resolve sozinho, reabrível), 17 parcelamento em
  atraso, 10 Simples, 10 negociação, 5 cobrança, 2 intimação fiscal, 2 procuração.
- **Achados (1ª medição)**: 149 — 145 por empresa × tipo (107 críticos: intimação com prazo estimado vencido) e 4 de
  fontes (DeC sem leitura em 155 empresas — antes do conserto; 45 sem certificado; 3 sem procuração 00006; 4 com
  erro do Integra).
- **SITFIS**: testado de ponta a ponta com 1 empresa (13 s; 4 débitos SIEF lidos e apontados). O cron dos dias 1–4
  de cada mês (`*/30 * 1-4 * *`) busca o resto da carteira, até 3 tentativas por empresa.
- **Trava**: ação de nível 2+ agora exige uma pessoa aprovando (`por` nulo só vale para nível 0–1 do próprio agente).
