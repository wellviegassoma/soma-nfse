# NFS-e Nacional: leiaute 1.02 (NT 009) no motor

Atualizado em 12/12/2026. Motor: `backend/` (`dps_builder.py`, `evento_builder.py`, `leiaute.py`, `sefin_nacional_client.py`).

## Situação

- **Produção restrita**: desde 07/12/2026 só aceita `versao="1.02"` (recusa 1.00 e 1.01 com E1235). O motor agora manda 1.02 sempre na restrita.
- **Produção**: desde 08/12/2026 o governo mantém **dois endpoints em paralelo**:
  - Ambiente 1 · v1.01 (NT 004 + NT 007): `https://sefin.nfse.gov.br/SefinNacional` (onde a SOMA emite hoje)
  - Ambiente 2 · v1.02 (NT 009): `https://sefin.nfse.gov.br/v2`
- O motor **continua emitindo na produção como antes** (DPS 1.00 sem IBS/CBS e 1.01 com IBS/CBS, no endpoint antigo). Nada muda na produção da SOMA até alguém configurar `NFSE_LEIAUTE_PRODUCAO=1.02`.
- **Data de desligamento da 1.01 na produção: não publicada.** A notícia oficial (29/10/2026) diz só que a NT 004 continua ativa "até que sejam colocadas todas as novas releases em produção". O cronograma oficial prevê a **Release 4 (Simples Nacional) em 24/12/2026** na restrita e na produção. Datas como "transição até 01/01/2027" vêm de fontes de terceiros, não do portal.

Fontes oficiais (gov.br/nfse › Biblioteca › Documentação técnica): "Cronograma das Releases da Nota Técnica 009" (atualizado em 09/12/2026), "APIs - Prod. Restrita e Produção" (08/12/2026), "Documentação Atual" (10/12/2026), NT 009 v1.02 e esquemas `esquemas-xsd-v1.02-20261208.zip`.

## O que mudou no XML (conferido contra o XSD 1.02 oficial)

| Item | 1.01 | 1.02 |
|---|---|---|
| `<DPS versao>` e `<pedRegEvento versao>` | `1.00` ou `1.01` | `1.02` |
| `finNFSe` | dentro de `<IBSCBS>` | em `<infDPS>`, logo depois de `tpEmit`, **obrigatório mesmo sem IBS/CBS** |
| `indDest` | dentro de `<IBSCBS>` | em `<infDPS>`, depois de `<toma>`, **obrigatório** |
| `CST`/`cClassTrib` do IBS/CBS | `IBSCBS/valores/trib/gIBSCBS/` | `IBSCBS/valores/trib/` (o `gIBSCBS` fica só para `cCredPres`, `gTribRegular`, `gDif`) |
| `cIndOp` | obrigatório | opcional (o motor continua mandando) |
| `xDescServ` | antes de `cNBS` | depois de `cNBS`/`cIntContrib` |
| Chave da NFS-e (50 posições) | só dígitos; código aleatório de 9 | `...AnoMes(4) + série da DPS(5) + código **alfanumérico** de 4 + DV`; CNPJ pode ser alfanumérico |
| `emitRepres` (representante) | não existe | grupo **gerado pela Sefin** na NFS-e e no evento; a DPS não leva |
| `tpOper` | mesmo domínio (1 a 5) | sem mudança no XSD; só regra de preenchimento. O motor não envia `tpOper` |

Também mudaram campos que o motor não usa: `vDedRed` virou `vAjusteBC`, grupos de locação de imóveis, condomínios, bens móveis e comércio exterior (`nDUIMP`, `nDUE`, `nFatura`, `nContCambio`).

O Id da DPS não mudou (só passou a aceitar CNPJ alfanumérico).

## Validação em produção restrita (12/12/2026, RRAD na W³, série 3)

| DPS | Caso | Resultado |
|---|---|---|
| 3 e 4 | com e sem IBS/CBS, IM = CNPJ | E1235 resolvido; recusa **E0116** (IM) |
| 5 | com IBS/CBS, IM = CMC `2011131905` | recusa **E1000**: a calculadora diz que o NBS `113022100` não está vinculado ao cClassTrib `200029` |
| 6 | sem IBS/CBS, IM = CMC | **autorizada**, chave `3303906223607717900012200000000000022612000035AJ19` |
| 7 | com IBS/CBS, NBS `123012200`, IM = CMC | **autorizada**, chave `3303906223607717900012200000000000032612000034NA73` (cancelada depois com evento 1.02: aceito) |

## O que fazer antes de virar a produção da SOMA para 1.02

1. **NBS × cClassTrib**: o serviço "Medicina" da RRAD **na SOMA** usa NBS `113022100` + cClassTrib `200029`, o par que a calculadora recusou (E1000). Revisar o vínculo NBS × cClassTrib dos serviços de todas as empresas que mandam IBS/CBS (regime normal), porque a 1.02 passa pela calculadora.
2. **IM em Petrópolis**: na produção a RRAD emite com IM = CNPJ (notas de 17 e 19/11 autorizadas). O CNC da produção restrita tem o CMC. Não é preciso mudar a produção agora, mas, se a produção passar a validar como a restrita, o campo certo é o CMC (`companies.petropolis_cmc`).
3. **Endpoint**: confirmar com uma consulta só de leitura, e com certificado, que o caminho de produção 1.02 é `https://sefin.nfse.gov.br/v2` (o portal lista as docs em `/v2/docs/index`; sem certificado o servidor responde 403). Se for outro, configurar `NFSE_SEFIN_URL_PRODUCAO_V2`.
4. **Ligar**: `NFSE_LEIAUTE_PRODUCAO=1.02` na Railway e publicar o motor. Depois disso, DPS e cancelamentos de produção saem em 1.02 pelo endpoint v2 (o cancelamento de nota antiga com chave numérica também é válido no 1.02).
5. **ADN** (`nfse_client.py`, distribuição e busca de notas): o portal lista um ADN v1.02 separado em `https://adn.nfse.gov.br/v2`. O motor continua no ADN antigo. Verificar se as notas emitidas no v2 aparecem na distribuição antiga antes de virar a produção.
6. **Chave alfanumérica**: o motor já aceita a chave nova. As telas do soma-nfse não validam a chave como 50 dígitos (conferido por busca); qualquer código novo deve tratar a chave como texto `[0-9A-Z]`.
7. **Release 4 (Simples Nacional), 24/12/2026**: ainda em desenvolvimento pelo governo; deve mudar regras e leiaute do Simples. Reavaliar quando for publicada.

## Configuração

| Variável | Padrão | Efeito |
|---|---|---|
| `NFSE_LEIAUTE_PRODUCAO` | `1.01` | `1.02` faz a produção gerar 1.02 e usar o endpoint v2 |
| `NFSE_SEFIN_URL_PRODUCAO_V2` | `https://sefin.nfse.gov.br/v2` | caminho do Sefin produção 1.02 |

Testes: `cd backend && python -m unittest test_leiaute -v`.
