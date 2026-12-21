# Legalização — CNES no formato das outras abas

Status: **construído e em produção no banco** (21/12/2026): migration fase_dr aplicada, 2027 gerado (243 análise, 52 renovar, 10 em dia), 8 renovações antigas arquivadas. Decisões 21/12: PF entra, 109 na Análise, 30 dias antes; quem atualiza = SOMA ou empresa parceira.
Hoje a aba CNES (`docs/legalizacao-v2.md`, commit 75753ef) consulta o DataSUS todo dia e abre
"renovações" no módulo antigo. A ideia é ela virar igual ao Conselho, à Vigilância e ao Alvará:
campanha com todos os clientes, passos, fila, régua, histórico.

## 1. O que o CNES tem de diferente

1. **A fonte é a consulta.** O DataSUS diz se o cliente tem CNES e quando foi a última atualização.
   Não há documento para anexar: o que conclui é o DataSUS mostrar a atualização nova.
2. **Toda empresa de saúde deveria ter, mas muitas não têm.**
3. **Renova de tempo em tempo, não uma vez por ano:** vence **6 meses** depois da última
   atualização. Um cliente renova **duas vezes por ano**.

## 2. A carteira hoje (21/12/2026)

| Grupo | Clientes | Situação |
|---|---|---|
| PJ de saúde **com** CNES | 42 | 31 vencidos, 3 vencendo, 8 desativados |
| PJ de saúde **sem** CNES | **109** | "deveriam ter" |
| PJ sem CNAE de saúde | 84 | provavelmente dispensa |
| PF **com** CNES | 19 | 16 vencidos, 2 vencendo, 7 desativados |
| PF sem CNES | 51 | a verificar |

Renovações abertas no módulo antigo: 8 (todas de CNES).

## 3. O desenho

### 3.1 Uma linha por cliente no ano, que gira sozinha

Como o CNES renova a cada 6 meses, a obrigação do ano **não termina** na primeira renovação. Ela
gira:

```
EM DIA ──(30 dias antes de vencer)──► RENOVAR: Dados do cliente ─► Atualização enviada ─► Aguardando DataSUS
   ▲                                                                                        │
   └──────────────── o DataSUS mostra a atualização nova (consulta diária) ◄────────────────┘
```

- **A consulta diária ao DataSUS** (que já existe) move a linha: quando chega a hora, ela sai de
  "Em dia" e volta para a fila; quando o DataSUS mostra a atualização, ela volta para "Em dia"
  sozinha, com o novo vencimento. Ninguém precisa anexar nada.
- O histórico do ano guarda cada renovação (ex.: "Atualização confirmada pelo DataSUS em 10/03",
  "… em 12/09").

### 3.2 A campanha anual (mesmo controle das outras abas)

"Gerar obrigações de 2027" cria uma linha para cada cliente ativo e já coloca cada um no lugar:

| Situação no DataSUS | Nasce como |
|---|---|
| Tem CNES e está em dia | **Em dia** (fora da fila) |
| Tem CNES vencido ou vencendo | **Renovar** (na fila) |
| CNES desativado | **Renovar**, com o aviso "desativado no DataSUS: reativar" |
| Saúde e **sem CNES** | **Análise**: precisa cadastrar ou dispensar (ex.: atende só em hospital, usa o CNES do hospital) |
| Sem CNAE de saúde | **Análise** com sugestão de dispensar (em lote) |

### 3.3 Passos

| Passo | O que a equipe faz | Para avançar |
|---|---|---|
| **1 Análise** | Só para quem não tem CNES: precisa cadastrar ou dispensar | Confirmar ou dispensar |
| **2 Dados do cliente** | Pede ao cliente o que mudou (profissionais, horários, equipamentos, endereço) | Dados recebidos |
| **3 Atualização enviada** | Faz a atualização ou o cadastro no sistema do CNES | Data do envio (e protocolo, se houver) |
| **4 Aguardando DataSUS** | Nada: a consulta diária confere | **Automático**: o DataSUS mostra a atualização → volta para Em dia |

Pendência, "Voltar um passo", lote, "Trabalhar esta fila", histórico e ordem por código: iguais às
outras abas. Se o DataSUS demorar além de X dias no passo 4, aparece o alerta "não apareceu no
DataSUS".

### 3.4 O que acontece com o que existe

- A **consulta diária ao DataSUS** continua igual (é a fonte).
- A **rotina de renovações** deixa de abrir processos de CNES (fica desligada de vez).
- As **8 renovações de CNES abertas** são arquivadas como "migradas"; esses clientes nascem em
  "Renovar" na campanha.
- A regra "6 meses após a atualização, avisar 30 dias antes" vira o calendário da aba (editável).

## 4. Decisões pendentes

1. **Quem faz a atualização no CNES:** a SOMA faz (no sistema do CNES/gestor municipal) ou o cliente
   faz e a SOMA só cobra? Isso muda o nome e o que o passo 3 pede.
2. **PF entra?** 19 PF têm CNES próprio (16 vencidos). Proposta: entram todos os clientes ativos, PJ e
   PF, como na Vigilância e no Alvará.
3. **Os 109 de saúde sem CNES:** entram na Análise como "cadastrar ou dispensar" (proposta), certo?
4. **Antecedência:** começar a renovação 30 dias antes de vencer (como hoje) está bom?
