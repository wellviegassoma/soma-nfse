# Legalização — aba Vigilância Sanitária

Status: **construído e em produção no banco** (21/12/2026): migration fase_dp aplicada, campanha 2027 gerada (305 obrigações). Tela em /legalizacao/vigilancia.
Mesmo modelo da aba Conselho de Classe (`docs/conselho-de-classe.md`): campanha anual, todos entram,
a equipe dispensa quem não precisa, passos fixos, histórico por ano. As diferenças:

- **Entram todos os clientes ativos, PJ e PF** (decisão de 21/12/2026: a SOMA controla toda a
  Vigilância, inclusive a do profissional pessoa física). No Conselho, PF fica de fora.
- O **vencimento depende do município**.

## 1. O que já existe

| O quê | Situação em 21/12/2026 |
|---|---|
| Clientes ativos | **305**: 235 PJ + 70 PF. Petrópolis 142 (104 PJ + 38 PF), Rio 103 (79 + 24), Além Paraíba 11, Niterói 11, São Paulo 8, outros 1–3 cada (22 municípios) |
| Com CNES no DataSUS | 56 (37 PJ + 19 PF, achadas pelo CPF) |
| Regras de vencimento da Vigilância | Rio: todo **30/04**. Petrópolis: **12 meses após a emissão** da licença. Os outros 20 municípios: nenhuma regra |
| Licenças sanitárias cadastradas | 3 |
| SEI (Petrópolis) | 80 processos, 71 ligados a empresa (47 em andamento, 19 em exigência, 7 com licença emitida, 7 concluídos) |
| CNES com alvará sanitário informado | 57 estabelecimentos (número e data, vindos do DataSUS) |
| Varredura das pastas | 1.896 arquivos de legalização em 265 clientes (`scripts/legalizacao-varredura`) |

## 2. O desenho

### 2.1 Uma obrigação por cliente e por ano

A geração cria **uma linha para cada cliente ativo, PJ ou PF**, no ano. Igual ao Conselho, gera
tudo e a equipe dispensa quem não precisa: muitos que parecem não precisar (ponto de referência,
por exemplo) precisam.

| O sistema sugere | Quando |
|---|---|
| **Confirmar** | Tem CNES (DataSUS), ou licença sanitária anterior, ou processo de licença no SEI |
| **Verificar** | PJ com CNAE de saúde sem nada acima, e **todo PF** sem nada acima (PF não tem CNAE para dizer) |
| **Dispensar** | PJ sem nenhum CNAE de saúde |

PF aparece com CPF (e CNPJ técnico, quando tiver), como nas outras telas.

Dispensa em lote, como no Conselho.

### 2.2 Calendário por município (a diferença)

Tela **Calendários** da aba, um item por município (pelo código IBGE, não pelo nome, porque o
cadastro tem "Além Paraíba" e "ALEM PARAIBA"):

| Modo | Exemplo | Vencimento da obrigação |
|---|---|---|
| **Data fixa** | Rio: 30/04 | O mesmo para todas as empresas do município: 30/04/2027 |
| **Meses após a emissão** | Petrópolis: 12 meses | De cada empresa: data de emissão da última licença + 12 meses |
| **Sem renovação** | Licença sem validade | A obrigação já nasce "em dia", e a equipe só confere |
| **A definir** | Os outros 20 municípios (decisão de 21/12: ninguém sabe as datas ainda) | A linha aparece com o aviso "calendário a definir", como no Conselho; ao preencher, todas as linhas daquele município ganham o vencimento |

**Data variável por cliente (Petrópolis e quem for "meses após a emissão"):** não existe um prazo
único do município. Cada obrigação guarda o **próprio vencimento** (`vence_em`), calculado da
licença daquele cliente. Por isso a tela ordena e filtra por "vence em X dias" de cada linha, e a
linha do tempo do município mostra quantos vencem nos próximos 30/60/90 dias, em vez de uma data.
Quando a licença nova é anexada no passo 6, a data de emissão dela vira o vencimento da obrigação do
ano seguinte (gerada já com essa data).

Cada regra tem também a **antecedência** (quando começar a trabalhar: Rio em 01/02, por exemplo).

Em **Petrópolis**, o vencimento depende da licença anterior. Quando a empresa não tem licença no
sistema, a ordem de busca é: licença cadastrada → alvará informado no CNES → "sem licença
anterior" (vai para o topo da fila, porque pode estar vencida).

### 2.3 Os passos (a confirmar com você)

```
1 Análise ─► 2 Documentos ─► 3 Taxa ─► 4 Protocolo ─► 5 Exigência ─► 6 Licença = CONCLUÍDO
```

| Passo | O que a equipe faz | Para avançar |
|---|---|---|
| **1 Análise** | Confirma se a empresa precisa este ano | Confirmar ou dispensar (motivo) |
| **2 Documentos** | Pede ao cliente o que falta (eContador/e-mail) | Documentos recebidos |
| **3 Taxa** | Emite a guia da taxa, envia e confirma o pagamento | Guia paga (ou "sem taxa no município") |
| **4 Protocolo** | Abre o processo no órgão | Número do processo. **Petrópolis: automático pelo SEI** |
| **5 Exigência** | Só se o órgão pedir algo. Pula sozinho se não houver | Exigência respondida. **Petrópolis: automático pelo SEI** |
| **6 Licença** | Anexa a licença emitida | **Licença anexada**, com data de emissão e validade |

- Igual ao Conselho: régua de pontos, pendência em qualquer passo, "Voltar um passo", histórico de
  quem fez o quê, "Trabalhar esta fila", ações em lote, ordem por código.
- **Concluir exige a licença anexada.** A licença entra também como licença vigente da empresa, e a
  data de emissão dela vira o próximo vencimento em Petrópolis.

### 2.4 Automações

- **SEI (Petrópolis):** processo de licença sanitária ligado à empresa move o passo sozinho:
  processo aberto → Protocolo (com o número), `EXIGENCIA` → Exigência, `LICENCA_EMITIDA` → Licença
  (pede o anexo). Cada mudança fica no histórico com origem "SEI".
- **CNES:** o alvará sanitário informado no DataSUS aparece na linha para conferência. Se o número
  ou a data não baterem com a licença do sistema, aparece um alerta.
- **Cobertura:** o mesmo aviso do Conselho no topo ("todas as PJ ativas estão na campanha").

## 3. A tela

A mesma do Conselho, trocando "conselho" por "município":

1. Cabeçalho: ano, **Calendários**, **Gerar / acrescentar empresas**.
2. Aviso de cobertura.
3. Barras: análise feita e licenças emitidas.
4. **Linha do tempo por município**: "Rio de Janeiro · vence 30/04 · em 130 dias · 12 de 79";
   "Petrópolis · 12 meses após a licença · 18 vencem nos próximos 60 dias".
5. Funil dos seis passos + Pendência.
6. Filtros por **município**, com "Sem município" e "Calendário não definido" por último.
7. Tabela em ordem de código: cliente, município, licença atual (número e validade), régua dos
   passos, prazo, próxima ação.
8. Painel lateral com o que o passo pede, o processo do SEI e o alvará do CNES.

## 4. Banco

- `legalizacao_ciclos` ganha o tipo `VIGILANCIA` (a tabela já é genérica), mais as colunas
  `vence_em`, `municipio_ibge`, `processo_numero`, `sei_processo_id`, guia da taxa e licença
  (arquivo, número, emissão, validade).
- Calendários: reaproveita `legalizacao_regras_vencimento` (já tem Rio e Petrópolis), editada pela
  nova tela.
- Passos e eventos: os mesmos do Conselho, com rótulos próprios.

## 5. Ordem de construção

1. Migration + regras por município + geração 2027 com a sugestão (planilha de revisão antes, se
   você quiser).
2. Aba com passos, fila, lote e calendários.
3. Integração com o SEI e o cruzamento com o CNES.
4. Carga das licenças anteriores pela varredura das pastas (planilha de revisão antes de gravar).

## 6. Decisões pendentes

Decidido em 21/12/2026: entram PJ e PF; municípios sem regra ficam "a definir".

Ainda em aberto (há padrão se ninguém disser o contrário):

1. **Taxa:** existe taxa que a SOMA emite e acompanha? Padrão: o passo existe e o calendário do
   município diz se tem taxa; "sem taxa" pula o passo sozinho (como a Redução no Conselho).
2. **Vistoria:** padrão é ficar dentro de Exigência.
3. **Uma obrigação por cliente (CPF/CNPJ):** padrão. Se algum tiver dois endereços com licença
   separada, dá para acrescentar uma segunda linha à mão.
