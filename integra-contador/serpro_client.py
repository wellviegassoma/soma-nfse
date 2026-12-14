"""
Chamada de negócio ao Integra Contador — monta o envelope
(contratante/autorPedidoDados/contribuinte/pedidoDados), olha o cache
antes de gastar uma chamada de produção, e loga toda chamada real em
`integra_contador_requests_log` (cache hit ou não) pra dar visibilidade de
custo real vs. economizado.

Formato do envelope documentado em:
https://apicenter.estaleiro.serpro.gov.br/pt/quick_start/
"""

from __future__ import annotations

import json
import os
import time
from datetime import datetime, timezone
from typing import Any

import requests

import cache
from catalogo import ServicoDesconhecidoError, obter_servico
from serpro_auth import forcar_reautenticacao, obter_tokens
from supabase_client import obter_cliente

_TIPO_PJ = 2


class ErroIntegraContador(Exception):
    pass


def _soma_cnpj() -> str:
    cnpj = os.environ.get("SOMA_CNPJ")
    if not cnpj:
        raise ErroIntegraContador("SOMA_CNPJ não configurado.")
    return cnpj


def _gateway_url() -> str:
    return os.environ.get(
        "INTEGRA_CONTADOR_GATEWAY_URL", "https://gateway.apiserpro.serpro.gov.br/integra-contador/v1"
    )


def _logar(
    id_sistema: str, id_servico: str, contribuinte_cnpj: str, status_code: int, from_cache: bool, duracao_ms: int
) -> None:
    obter_cliente().table("integra_contador_requests_log").insert(
        {
            "timestamp": datetime.now(timezone.utc).isoformat(),
            "id_sistema": id_sistema,
            "id_servico": id_servico,
            "contribuinte_cnpj": contribuinte_cnpj,
            "status_code": status_code,
            "from_cache": from_cache,
            "duracao_ms": duracao_ms,
        }
    ).execute()


def _chamar_gateway(rota: str, envelope: dict, tentativa_apos_401: bool = False) -> requests.Response:
    access_token, jwt_token = obter_tokens()
    resposta = requests.post(
        f"{_gateway_url()}/{rota}",
        headers={
            "Authorization": f"Bearer {access_token}",
            "jwt_token": jwt_token,
            "Content-Type": "application/json",
            "Accept": "application/json",
        },
        json=envelope,
        timeout=60,
    )
    if resposta.status_code == 401 and not tentativa_apos_401:
        # Token expirou entre a checagem em memória e agora — reautentica 1x e tenta de novo.
        forcar_reautenticacao()
        return _chamar_gateway(rota, envelope, tentativa_apos_401=True)
    return resposta


def _extrair_motivo_erro(texto_resposta: str) -> str:
    """
    A resposta de erro da Serpro ecoa de volta o envelope inteiro da
    requisição (contratante/autorPedidoDados/contribuinte/pedidoDados) —
    numa apuração do MIT isso sozinho já passa de 1000 caracteres, cortando
    a única parte que interessa de verdade: o array `mensagens`, que só
    vem DEPOIS do eco. Tenta extrair só isso; cai pro texto cru (truncado)
    se a resposta não for o JSON esperado.
    """
    try:
        corpo = json.loads(texto_resposta)
        mensagens = corpo.get("mensagens")
        if mensagens:
            return "; ".join(f"[{m.get('codigo')}] {m.get('texto')}" for m in mensagens)
    except (json.JSONDecodeError, AttributeError):
        pass
    return texto_resposta[:2000]


# Consultas cujo "vazio" quer dizer "ainda não existe" (ex.: PGDAS-D ainda não
# transmitido): igual ao Emitir, a resposta vazia não fica no cache — o
# CONSULTIMADECREC14 guarda 180 dias e a Serena consulta antes de a equipe
# transmitir por fora (14/12/2026).
_VAZIO_NAO_CACHEIA = {("PGDASD", "CONSULTIMADECREC14")}


def _vazio_nao_cacheia(servico: Any) -> bool:
    return servico.rota == "Emitir" or (servico.id_sistema, servico.id_servico) in _VAZIO_NAO_CACHEIA


def _dados_vazios(corpo: Any) -> bool:
    if not isinstance(corpo, dict):
        return False
    dados = corpo.get("dados")
    return dados is None or (isinstance(dados, str) and dados.strip() in ("", "[]", "{}", "null"))


def chamar(id_sistema: str, id_servico: str, contribuinte_cnpj: str, dados: dict[str, Any]) -> dict:
    try:
        servico = obter_servico(id_sistema, id_servico)
    except ServicoDesconhecidoError as e:
        raise ErroIntegraContador(str(e))
    inicio = time.monotonic()

    # Rota "Declarar" tem efeito legal real (ex.: TRANSDECLARACAO11) — nunca
    # serve de cache: cada chamada tem que bater na Serpro de verdade, senão
    # um retry com o mesmo payload arriscaria "confirmar" uma transmissão
    # sem ela realmente ter acontecido de novo. A ESCRITA no cache continua
    # normal logo abaixo — é o único registro que sobra do recibo/DARF.
    if servico.rota != "Declarar":
        cacheado = cache.buscar(id_sistema, id_servico, contribuinte_cnpj, dados, servico.cache_ttl_segundos)
        if cacheado is not None and _vazio_nao_cacheia(servico) and _dados_vazios(cacheado["resposta"]):
            cacheado = None  # resposta vazia guardada antes dessa regra — busca de novo
        if cacheado is not None:
            _logar(
                id_sistema, id_servico, contribuinte_cnpj, cacheado["status"], True, int((time.monotonic() - inicio) * 1000)
            )
            return cacheado["resposta"]

    envelope = {
        "contratante": {"numero": _soma_cnpj(), "tipo": _TIPO_PJ},
        "autorPedidoDados": {"numero": _soma_cnpj(), "tipo": _TIPO_PJ},
        "contribuinte": {"numero": contribuinte_cnpj, "tipo": _TIPO_PJ},
        "pedidoDados": {
            "idSistema": servico.id_sistema,
            "idServico": servico.id_servico,
            "versaoSistema": servico.versao_sistema,
            # Alguns serviços (ex.: PARCSN.PEDIDOSPARC163) rejeitam com
            # ER_N007 se "dados" vier como "{}" — exigem string vazia
            # quando não há parâmetro nenhum. Mesma regra que o sitfis.py
            # já usa (bypassando essa função) pro SOLICITARPROTOCOLO91.
            "dados": json.dumps(dados, separators=(",", ":")) if dados else "",
        },
    }

    resposta = _chamar_gateway(servico.rota, envelope)
    if not resposta.ok:
        _logar(
            id_sistema, id_servico, contribuinte_cnpj, resposta.status_code, False, int((time.monotonic() - inicio) * 1000)
        )
        raise ErroIntegraContador(
            f"Serpro respondeu HTTP {resposta.status_code} para {id_sistema}.{id_servico} "
            f"(contribuinte {contribuinte_cnpj}): {_extrair_motivo_erro(resposta.text)}"
        )
    corpo = resposta.json()

    # Documento que ainda não existe (ex.: GERARDAS12 antes de a declaração
    # ser transmitida devolve dados "[]" + aviso MSG_ISN_005) não vai pro
    # cache: senão, depois de transmitir, o lote de guias continuava lendo a
    # resposta vazia por um dia inteiro (Central Simples, 18/11/2026).
    if not (_vazio_nao_cacheia(servico) and _dados_vazios(corpo)):
        cache.salvar(id_sistema, id_servico, contribuinte_cnpj, dados, corpo, resposta.status_code)
    _logar(id_sistema, id_servico, contribuinte_cnpj, resposta.status_code, False, int((time.monotonic() - inicio) * 1000))
    return corpo
