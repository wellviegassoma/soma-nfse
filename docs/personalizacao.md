# Personalização — relatórios sob medida por cliente

Aba **Personalização** na página da empresa (`/admin/empresas/[id]/personalizacao`).
Decisão do Wellington (10/12/2026): **não** é um construtor genérico de relatórios.
Cada cliente que precisar ganha um relatório **feito em código só para ele**, pedido
numa sessão do Claude e construído junto. Empresa sem relatório mostra a aba vazia
("Esta empresa não tem relatório personalizado.").

Os relatórios são **mensais**. Cada mês é montado puxando o que o sistema já tem (notas,
impostos, folha…) e completado à mão. **Tudo fica editável**, mesmo depois de pronto: o
relatório não trava, para dar para ajustar quando o cliente responder.

Quem vê: **só a equipe SOMA**. O cliente recebe o PDF (botão *Imprimir / salvar PDF*).

## Peças

| Peça | Onde |
|---|---|
| Registro (qual empresa tem qual relatório) | `frontend/src/lib/personalizacao/registro.ts` |
| Tabela única dos meses | `relatorios_personalizados` (migration `fase_cz`) |
| Leitura do banco (meses, mês anterior, notas do mês) | `frontend/src/lib/personalizacao/dados.ts` |
| Gravação | `salvarRelatorioPersonalizadoAction` em `frontend/src/lib/actions/personalizacao.ts` |
| Lista de relatórios/meses da empresa | `app/admin/empresas/[companyId]/personalizacao/page.tsx` |
| Tela de um relatório (escolhe o componente pelo slug) | `app/admin/empresas/[companyId]/personalizacao/[relatorio]/page.tsx` |
| Campo de valor reutilizável (aceita `8600+18378,95`) | `.../[relatorio]/CampoValor.tsx` |
| Base dos relatórios "separação por sócio" (fonte pelo tomador, sócio pela descrição, retenções da nota, sincronização) | `frontend/src/lib/personalizacao/separacao.ts` |
| Painel comum (competência, salvar, avisos, recebimentos, notas, fontes, observações) | `.../[relatorio]/PainelSeparacao.tsx` |
| Peças comuns do PDF (capa, números, quadro por sócio, extrato) | `.../[relatorio]/PdfComum.tsx` |

### Tabela `relatorios_personalizados`

Um registro por **empresa + relatório (slug) + competência (`AAAA-MM`)**. `dados` é jsonb
livre, no formato que cada relatório definir (com `versao` para migrar o formato se
mudar). `status`: `RASCUNHO` | `PRONTO` (só informativo, não trava edição). RLS:
`is_soma_staff()` lê e grava. **Cliente novo não precisa de migration.**

## Como adicionar o relatório de um cliente novo

1. Entender o relatório (normalmente uma planilha que a equipe já faz) e o que o sistema
   já tem daquilo.
2. Se for "separação por sócio", partir de `separacao.ts` + `PainelSeparacao` (só escrever
   regras de fonte, sócios, cálculo do quadro, `Quadro<Cliente>` e `Impressao<Cliente>`).
   Lógica pura em `frontend/src/lib/personalizacao/<cliente>.ts`: tipo dos `dados`,
   `montarMes(...)` (mês novo, herdando a configuração do último mês salvo), cálculo, e
   `lerDados(raw)` tolerante.
3. Componente de tela em `.../[relatorio]/Relatorio<Cliente>.tsx` + versão impressa.
4. Registrar em `registro.ts` (chave = `companies.id`; **o slug nunca muda**, é o que está
   gravado no banco) e adicionar o `case` do slug em `[relatorio]/page.tsx`.
5. Conferir com um mês real da planilha antes de entregar.

## Relatórios existentes

### 088 — ADELFOS MEDICAL LTDA · `adelfos-separacao-socios`

Substitui a planilha `088 - Adelfos Medical LTDA/Fiscal/Separação por nota oficial.xlsx`
(uma aba por mês, desde 09/2023).

- **Notas do mês**: `notas_distribuidas` de saída, não canceladas, com `competencia` no mês.
- **Fonte** (linha do quadro) pelo tomador: UNIMED → Unimed; Assoc. Congregação de Santa
  Catarina → Santa Teresa; RAC Serviços Médicos → Check-up; Gestão OPME; SMH; ProAdiv;
  Adventista; Madre Regina; tomador CPF → Paciente PF. Tomador PJ sem regra vira fonte nova
  com o nome dele.
- **Sócio** (Leonardo, Lucas, Ariel, Vitor) pela descrição da nota: procura "Dr/Dra
  <nome>"; um só → nota inteira dele; vários → lê o "R$ x" depois de cada nome e só aceita
  se a soma bater (ex.: Unimed com produção de dois médicos). Sem certeza (ex.: nota da
  Santa Teresa, que não traz o médico) → fica "sem divisão" e a equipe divide na tela.
- **Impostos**: faturamento do sócio × **15,33%** (editável na tela; inclui margem para o
  financeiro deles — **a alíquota não aparece no PDF**). Pode-se digitar o imposto de um
  sócio por cima do cálculo.
- **Gestão OPME (Lucas) é "por recebimento"** (flag `porRecebimento` da fonte): a OPME
  paga referente a outro mês. A nota emitida no mês fica **fora do faturamento** e só gera
  imposto (nota × 15,33%); o que a OPME pagou no mês (com "referente a" e data) entra para
  o sócio. Resultado OPME = recebido − imposto, somado ao líquido. É o bloco M/N da
  planilha (Gestão OPME / Impostos / Recebido / Líquido), que antes usava 13,33%.
- **Despesas por sócio**: Contador (150/150/440/150), INSS (salário mínimo × 31% ÷ 4),
  Despesas Adm Santa, Certificado — linhas editáveis, dá para criar/remover; valor
  negativo soma ao líquido. Mês novo herda do anterior (menos Despesas Adm Santa, que zera).
- **Valor já recebido**: soma das fontes marcadas "Recebe na PF" (padrão: SMH, ProAdiv,
  Adventista, Madre Regina, Paciente PF — o médico recebe direto na conta dele). Unimed,
  Santa Teresa, Check-up e OPME caem na conta da empresa. Editável por sócio.
- **Diferença a repassar** = Líquido − Já recebido.
- **Pagamentos recebidos na conta da empresa**: valor, data e observação por fonte — o
  Wellington confere se caiu na conta antes de pagar os sócios.
- Se as notas do sistema mudarem depois de salvo (nota nova, cancelada, valor alterado),
  aparece aviso com "Atualizar notas", que mantém as divisões já feitas.
- Conferido em 10/12/2026 contra a aba 10-2026 da planilha: todas as fontes/sócios batem;
  só a nota 199 (Santa Teresa, R$ 22.535,12) precisa de divisão manual.

### 414 — IMPERIAL RADIOLOGIA LTDA · `imperial-separacao-socios`

Substitui `414 - Imperial Radiologia LTDA/Fiscal/Separação por nota.xlsx`.

- Sócios: Dr. Leonardo Habib e Dra. Maria Gabriela (busca "Maria Gabriela" na descrição).
- Fontes: Guenka HST (**sempre do Leonardo** — a nota não diz o médico; `socioPadrao`),
  Fund. Octacílio FASE, Unimed; tomador CPF → Paciente PF.
- Impostos **por tributo**, sem margem (13,33%): ISS 2%, PIS 0,65%, COFINS 3%, CSLL 2,88%,
  IRPJ 4,8% — alíquotas editáveis na tela, não saem no PDF.
- **Retenção na fonte** lida das notas: `valor_ret_csll` (PIS+COFINS+CSLL, NT 007)
  repartido em 0,65/3/1; IRRF 1,5% abate o IRPJ; ISS só quando `tipo_retencao_issqn` = 2/3
  (Unimed e Fundação retêm, Guenka não). Parte de cada sócio proporcional à divisão da nota.
  Retido editável por tributo/sócio. "A pagar em guia" = devido − retido.
- Despesas: Contador e INSS **preenchidos à mão todo mês** (herdam do mês anterior).
- Líquido a receber = faturamento − impostos − despesas. "Deve cair na conta" =
  faturamento − retido; recebimentos por fonte comparam com esse esperado.
- O PDF mostra a retenção para os sócios (quadro devido × retido × a pagar em guia).
- Conferido em 10/12/2026 com a aba 11-2026: líquido 35.614,88 (planilha 35.614,87 —
  arredondamento por tributo) e 1.109,38.
