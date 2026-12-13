"""
leiaute.py

Qual leiaute da NFS-e Nacional o motor usa em cada ambiente.

NT 009 v1.02 (Release 3): o Sefin passou a exigir `versao="1.02"` na
produção restrita em 07/12/2026 (recusa 1.00/1.01 com E1235). Na produção,
desde 08/12/2026, o governo mantém DOIS endpoints em paralelo:
  - Ambiente 1 · v1.01 (NT 004 + NT 007): https://sefin.nfse.gov.br/SefinNacional
  - Ambiente 2 · v1.02 (NT 009):         https://sefin.nfse.gov.br/v2
(fonte: gov.br/nfse › Documentação técnica › "APIs - Prod. Restrita e
Produção" e "Cronograma das Releases da Nota Técnica 009").

Por isso a produção continua no leiaute antigo até alguém trocar
NFSE_LEIAUTE_PRODUCAO para "1.02" (e, se o caminho do endpoint novo não
for o padrão, NFSE_SEFIN_URL_PRODUCAO_V2). A produção restrita é sempre
1.02, porque ela não aceita mais outra versão.
"""

from __future__ import annotations

import os

LEIAUTE_102 = "1.02"
# "1.01" aqui quer dizer o comportamento antigo: DPS 1.00 sem IBS/CBS e
# 1.01 com IBS/CBS, no endpoint /SefinNacional.
LEIAUTE_101 = "1.01"

URL_SEFIN_PRODUCAO_V1 = "https://sefin.nfse.gov.br/SefinNacional"
URL_SEFIN_PRODUCAO_V2_PADRAO = "https://sefin.nfse.gov.br/v2"
URL_SEFIN_PRODUCAO_RESTRITA = "https://sefin.producaorestrita.nfse.gov.br/API/SefinNacional"


def leiaute_producao() -> str:
    valor = (os.getenv("NFSE_LEIAUTE_PRODUCAO") or LEIAUTE_101).strip()
    return LEIAUTE_102 if valor == LEIAUTE_102 else LEIAUTE_101


def leiaute_do_ambiente(ambiente_producao: bool) -> str:
    return leiaute_producao() if ambiente_producao else LEIAUTE_102


def url_sefin(ambiente: str) -> str:
    if ambiente == "producao_restrita":
        return URL_SEFIN_PRODUCAO_RESTRITA
    if ambiente == "producao":
        if leiaute_producao() == LEIAUTE_102:
            return (os.getenv("NFSE_SEFIN_URL_PRODUCAO_V2") or URL_SEFIN_PRODUCAO_V2_PADRAO).rstrip("/")
        return URL_SEFIN_PRODUCAO_V1
    raise ValueError(f"Ambiente inválido: {ambiente}. Use 'producao' ou 'producao_restrita'.")
