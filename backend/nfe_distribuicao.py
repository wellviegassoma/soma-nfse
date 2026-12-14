"""
nfe_distribuicao.py

NF-e (modelo 55) de COMPRA, em que a empresa é a destinatária, buscadas no
Ambiente Nacional da SEFAZ com o certificado A1 da própria empresa:

  - NFeDistribuicaoDFe (distNSU): devolve, por NSU, os documentos em que o
    CNPJ aparece (resumo da NF-e, NF-e completa, resumo de evento, evento).
  - NFeRecepcaoEvento4 (cOrgao 91): manifestação do destinatário. Aqui só
    a CIÊNCIA DA OPERAÇÃO (210210): "tomei conhecimento", que libera o XML
    completo na distribuição sem confirmar nem recusar a operação.

Stateless como o resto do backend: o frontend guarda o NSU e decide quando
chamar (a SEFAZ bloqueia por 1 h — cStat 656 — quem consulta de novo depois
de já ter chegado ao fim, ultNSU == maxNSU).

Assinatura do evento: XMLDSig RSA-SHA1 + C14N, o mesmo perfil de
xml_signer.py (é o padrão da NF-e).
"""

from __future__ import annotations

import base64
import gzip
import re
import ssl
from dataclasses import asdict, dataclass, field
from pathlib import Path
from datetime import datetime, timedelta, timezone
from typing import Optional

import requests
from lxml import etree
from requests.adapters import HTTPAdapter

from certificado import carregar_certificado_pfx, limpar_certificado_temporario
from xml_signer import assinar_elemento, carregar_chave_e_certificado_de_pfx

NS_NFE = "http://www.portalfiscal.inf.br/nfe"
NS_SOAP12 = "http://www.w3.org/2003/05/soap-envelope"

URL_DISTRIBUICAO = "https://www1.nfe.fazenda.gov.br/NFeDistribuicaoDFe/NFeDistribuicaoDFe.asmx"
WSDL_DISTRIBUICAO = "http://www.portalfiscal.inf.br/nfe/wsdl/NFeDistribuicaoDFe"
URL_EVENTO = "https://www.nfe.fazenda.gov.br/NFeRecepcaoEvento4/NFeRecepcaoEvento4.asmx"
WSDL_EVENTO = "http://www.portalfiscal.inf.br/nfe/wsdl/NFeRecepcaoEvento4"

MAX_EVENTOS_POR_LOTE = 20
TIMEOUT_S = 40

# Códigos de UF do IBGE, para cUFAutor (UF do autor da consulta).
UF_IBGE = {
    "RO": 11, "AC": 12, "AM": 13, "RR": 14, "PA": 15, "AP": 16, "TO": 17, "MA": 21, "PI": 22,
    "CE": 23, "RN": 24, "PB": 25, "PE": 26, "AL": 27, "SE": 28, "BA": 29, "MG": 31, "ES": 32,
    "RJ": 33, "SP": 35, "PR": 41, "SC": 42, "RS": 43, "MS": 50, "MT": 51, "GO": 52, "DF": 53,
}


class ErroNFe(Exception):
    pass


# ---------------------------------------------------------------------------
# Sessão HTTP
# ---------------------------------------------------------------------------


# Raiz "ISRG Root YR" (Let's Encrypt, hierarquia de 2025), baixada de
# https://letsencrypt.org/certs/gen-y/root-yr.pem — SHA-256
# E5:7B:7E:6F:15:0C:41:91:02:E8:D5:C0:55:72:9F:F9:67:B9:D1:A8:29:BF:00:CE:C8:9C:A6:04:EB:F4:A8:6F.
# O servidor de eventos da SEFAZ (www.nfe.fazenda.gov.br) usa essa cadeia e
# ela ainda não está no certifi do servidor: sem ela, a Ciência falhava com
# CERTIFICATE_VERIFY_FAILED (14/12/2026). É SOMADA às raízes de sempre; a
# verificação do servidor continua ligada.
RAIZ_EXTRA = Path(__file__).parent / "assets" / "ca" / "isrg-root-yr.pem"


class _AdaptadorTLS12(HTTPAdapter):
    """TLS 1.2 no máximo (mesmo motivo de certificado._AdaptadorTLS12).
    A verificação do certificado do servidor continua ligada."""

    def init_poolmanager(self, *args, **kwargs):
        ctx = ssl.create_default_context()
        if RAIZ_EXTRA.exists():
            ctx.load_verify_locations(cafile=str(RAIZ_EXTRA))
        ctx.maximum_version = ssl.TLSVersion.TLSv1_2
        kwargs["ssl_context"] = ctx
        return super().init_poolmanager(*args, **kwargs)


class _Sessao:
    """mTLS com o A1 da empresa."""

    def __init__(self, caminho_pfx: str, senha: str):
        self.cert_path, self.key_path = carregar_certificado_pfx(caminho_pfx, senha)
        self.http = requests.Session()
        self.http.cert = (self.cert_path, self.key_path)
        self.http.mount("https://", _AdaptadorTLS12())

    def post_soap(self, url: str, action: str, envelope: str) -> str:
        headers = {"Content-Type": f'application/soap+xml; charset=utf-8; action="{action}"'}
        r = self.http.post(url, data=envelope.encode("utf-8"), headers=headers, timeout=TIMEOUT_S)
        if r.status_code >= 400:
            raise ErroNFe(f"SEFAZ respondeu HTTP {r.status_code}: {r.text[:400]}")
        return r.content.decode("utf-8", errors="replace")

    def fechar(self):
        self.http.close()
        limpar_certificado_temporario(self.cert_path, self.key_path)

    def __enter__(self):
        return self

    def __exit__(self, *exc):
        self.fechar()


def _envelope_evento(conteudo: str) -> str:
    return (
        '<?xml version="1.0" encoding="utf-8"?>'
        f'<soap12:Envelope xmlns:soap12="{NS_SOAP12}">'
        f'<soap12:Body><nfeDadosMsg xmlns="{WSDL_EVENTO}">{conteudo}</nfeDadosMsg></soap12:Body>'
        "</soap12:Envelope>"
    )


def _envelope_dist(conteudo: str) -> str:
    # Na distribuição a operação embrulha o nfeDadosMsg.
    return (
        '<?xml version="1.0" encoding="utf-8"?>'
        f'<soap12:Envelope xmlns:soap12="{NS_SOAP12}">'
        f'<soap12:Body><nfeDistDFeInteresse xmlns="{WSDL_DISTRIBUICAO}">'
        f"<nfeDadosMsg>{conteudo}</nfeDadosMsg></nfeDistDFeInteresse></soap12:Body>"
        "</soap12:Envelope>"
    )


def _achar(raiz, nome: str):
    return raiz.find(f".//{{{NS_NFE}}}{nome}")


def _txt(el, caminho: str) -> Optional[str]:
    """caminho tipo 'emit/CNPJ' (namespace da NF-e implícito)."""
    if el is None:
        return None
    partes = "/".join(f"{{{NS_NFE}}}{p}" for p in caminho.split("/"))
    achado = el.find(f".//{partes}")
    return achado.text.strip() if achado is not None and achado.text else None


def _num(v: Optional[str]) -> Optional[float]:
    try:
        return float(v) if v not in (None, "") else None
    except ValueError:
        return None


# ---------------------------------------------------------------------------
# Distribuição
# ---------------------------------------------------------------------------


@dataclass
class ItemNFe:
    numero: int
    codigo: Optional[str]
    descricao: Optional[str]
    ncm: Optional[str]
    cfop: Optional[str]
    unidade: Optional[str]
    quantidade: Optional[float]
    valor_unitario: Optional[float]
    valor_total: Optional[float]
    cst: Optional[str]
    valor_icms: Optional[float]
    valor_icms_st: Optional[float]
    valor_ipi: Optional[float]


@dataclass
class DocumentoNFe:
    nsu: int
    schema: str
    tipo: str  # resumo | completa | evento | resumo_evento | outro | erro
    chave: Optional[str] = None
    numero: Optional[str] = None
    serie: Optional[str] = None
    data_emissao: Optional[str] = None
    emitente_cnpj: Optional[str] = None
    emitente_nome: Optional[str] = None
    emitente_uf: Optional[str] = None
    destinatario_doc: Optional[str] = None
    natureza_operacao: Optional[str] = None
    tipo_operacao: Optional[str] = None  # 0 entrada, 1 saída (do ponto de vista do emitente)
    valor_produtos: Optional[float] = None
    valor_frete: Optional[float] = None
    valor_desconto: Optional[float] = None
    valor_icms: Optional[float] = None
    valor_icms_st: Optional[float] = None
    valor_ipi: Optional[float] = None
    valor_total: Optional[float] = None
    situacao: Optional[str] = None  # 1 autorizada, 2 denegada, 3 cancelada
    protocolo: Optional[str] = None
    itens: list = field(default_factory=list)
    tipo_evento: Optional[str] = None
    descricao_evento: Optional[str] = None
    data_evento: Optional[str] = None
    erro: Optional[str] = None
    xml: str = ""


def _ler_resumo(raiz, d: DocumentoNFe):
    d.tipo = "resumo"
    d.chave = _txt(raiz, "chNFe")
    d.emitente_cnpj = _txt(raiz, "CNPJ") or _txt(raiz, "CPF")
    d.emitente_nome = _txt(raiz, "xNome")
    d.data_emissao = _txt(raiz, "dhEmi")
    d.tipo_operacao = _txt(raiz, "tpNF")
    d.valor_total = _num(_txt(raiz, "vNF"))
    d.situacao = _txt(raiz, "cSitNFe")
    d.protocolo = _txt(raiz, "nProt")
    if d.chave and len(d.chave) == 44:
        d.serie = str(int(d.chave[22:25]))
        d.numero = str(int(d.chave[25:34]))


def _ler_completa(raiz, d: DocumentoNFe):
    d.tipo = "completa"
    inf = _achar(raiz, "infNFe")
    if inf is None:
        raise ErroNFe("procNFe sem infNFe")
    d.chave = (inf.get("Id") or "").replace("NFe", "") or _txt(raiz, "chNFe")
    ide = inf.find(f"{{{NS_NFE}}}ide")
    emit = inf.find(f"{{{NS_NFE}}}emit")
    dest = inf.find(f"{{{NS_NFE}}}dest")
    tot = _achar(inf, "ICMSTot")
    d.numero = _txt(ide, "nNF")
    d.serie = _txt(ide, "serie")
    d.data_emissao = _txt(ide, "dhEmi") or _txt(ide, "dEmi")
    d.natureza_operacao = _txt(ide, "natOp")
    d.tipo_operacao = _txt(ide, "tpNF")
    d.emitente_cnpj = _txt(emit, "CNPJ") or _txt(emit, "CPF")
    d.emitente_nome = _txt(emit, "xNome")
    d.emitente_uf = _txt(emit, "enderEmit/UF")
    d.destinatario_doc = _txt(dest, "CNPJ") or _txt(dest, "CPF")
    d.valor_produtos = _num(_txt(tot, "vProd"))
    d.valor_frete = _num(_txt(tot, "vFrete"))
    d.valor_desconto = _num(_txt(tot, "vDesc"))
    d.valor_icms = _num(_txt(tot, "vICMS"))
    d.valor_icms_st = _num(_txt(tot, "vST"))
    d.valor_ipi = _num(_txt(tot, "vIPI"))
    d.valor_total = _num(_txt(tot, "vNF"))
    d.protocolo = _txt(raiz, "protNFe/infProt/nProt")
    cstat = _txt(raiz, "protNFe/infProt/cStat")
    d.situacao = "1" if cstat in ("100", "150") else ("2" if cstat in ("110", "301", "302", "303") else cstat)

    for det in inf.findall(f"{{{NS_NFE}}}det"):
        prod = det.find(f"{{{NS_NFE}}}prod")
        imp = det.find(f"{{{NS_NFE}}}imposto")
        icms = imp.find(f"{{{NS_NFE}}}ICMS") if imp is not None else None
        g = icms[0] if icms is not None and len(icms) else None
        d.itens.append(
            asdict(
                ItemNFe(
                    numero=int(det.get("nItem") or 0),
                    codigo=_txt(prod, "cProd"),
                    descricao=_txt(prod, "xProd"),
                    ncm=_txt(prod, "NCM"),
                    cfop=_txt(prod, "CFOP"),
                    unidade=_txt(prod, "uCom"),
                    quantidade=_num(_txt(prod, "qCom")),
                    valor_unitario=_num(_txt(prod, "vUnCom")),
                    valor_total=_num(_txt(prod, "vProd")),
                    cst=(_txt(g, "CST") or _txt(g, "CSOSN")) if g is not None else None,
                    valor_icms=_num(_txt(g, "vICMS")) if g is not None else None,
                    valor_icms_st=_num(_txt(g, "vICMSST")) if g is not None else None,
                    valor_ipi=_num(_txt(imp, "IPI/IPITrib/vIPI")) if imp is not None else None,
                )
            )
        )


def _ler_evento(raiz, d: DocumentoNFe, resumo: bool):
    d.tipo = "resumo_evento" if resumo else "evento"
    d.chave = _txt(raiz, "chNFe")
    d.tipo_evento = _txt(raiz, "tpEvento")
    d.descricao_evento = _txt(raiz, "xEvento") or _txt(raiz, "descEvento")
    d.data_evento = _txt(raiz, "dhEvento")
    d.emitente_cnpj = _txt(raiz, "CNPJ")


def decodificar_doc(nsu: int, schema: str, conteudo_b64: str) -> DocumentoNFe:
    xml = gzip.decompress(base64.b64decode(conteudo_b64)).decode("utf-8", errors="replace")
    d = DocumentoNFe(nsu=nsu, schema=schema, tipo="outro", xml=xml)
    raiz = etree.fromstring(xml.encode("utf-8"))
    if schema.startswith("resNFe"):
        _ler_resumo(raiz, d)
    elif schema.startswith("procNFe"):
        _ler_completa(raiz, d)
    elif schema.startswith("resEvento"):
        _ler_evento(raiz, d, resumo=True)
    elif schema.startswith("procEventoNFe"):
        _ler_evento(raiz, d, resumo=False)
    return d


@dataclass
class ResultadoDistribuicao:
    cstat: str
    motivo: str
    ult_nsu: int
    max_nsu: int
    chamadas: int
    documentos: list
    chegou_ao_fim: bool
    consumo_indevido: bool


def distribuir(
    caminho_pfx: str,
    senha: str,
    cnpj: str,
    uf: str,
    ult_nsu: int,
    max_chamadas: int = 20,
    ambiente: int = 1,
) -> ResultadoDistribuicao:
    """Lê a fila de documentos a partir de ult_nsu até chegar ao fim
    (ultNSU == maxNSU) ou esgotar max_chamadas (até 50 docs por chamada)."""
    cnpj = re.sub(r"\D", "", cnpj)
    cuf = UF_IBGE.get((uf or "").upper(), 33)
    docs: list = []
    chamadas = 0
    cstat, motivo, max_nsu = "", "", ult_nsu
    with _Sessao(caminho_pfx, senha) as s:
        while chamadas < max_chamadas:
            chamadas += 1
            dist = (
                f'<distDFeInt xmlns="{NS_NFE}" versao="1.01"><tpAmb>{ambiente}</tpAmb>'
                f"<cUFAutor>{cuf}</cUFAutor><CNPJ>{cnpj}</CNPJ>"
                f"<distNSU><ultNSU>{ult_nsu:015d}</ultNSU></distNSU></distDFeInt>"
            )
            resp = s.post_soap(
                URL_DISTRIBUICAO, f"{WSDL_DISTRIBUICAO}/nfeDistDFeInteresse", _envelope_dist(dist)
            )
            raiz = etree.fromstring(resp.encode("utf-8"))
            ret = _achar(raiz, "retDistDFeInt")
            if ret is None:
                raise ErroNFe(f"Resposta sem retDistDFeInt: {resp[:400]}")
            cstat = _txt(ret, "cStat") or ""
            motivo = _txt(ret, "xMotivo") or ""
            novo_ult = int(_txt(ret, "ultNSU") or ult_nsu)
            max_nsu = int(_txt(ret, "maxNSU") or max_nsu)
            if cstat == "656":
                # No bloqueio a SEFAZ devolve em ultNSU o último NSU que ela já
                # entregou a este CNPJ ("Deve ser utilizado o ultNSU nas
                # solicitações subsequentes"): seguir dali, senão o bloqueio se
                # repete para sempre ao recomeçar de um NSU antigo (14/12/2026).
                return ResultadoDistribuicao(
                    cstat, motivo, max(ult_nsu, novo_ult), max_nsu, chamadas, docs, False, True
                )
            if cstat not in ("137", "138"):
                raise ErroNFe(f"SEFAZ cStat {cstat}: {motivo}")
            for dz in ret.iter(f"{{{NS_NFE}}}docZip"):
                nsu = int(dz.get("NSU") or 0)
                schema = dz.get("schema") or ""
                try:
                    docs.append(asdict(decodificar_doc(nsu, schema, dz.text or "")))
                except Exception as e:  # um documento ruim não derruba o lote
                    docs.append(asdict(DocumentoNFe(nsu=nsu, schema=schema, tipo="erro", erro=str(e)[:300])))
            # 137 ("nenhum documento") com ultNSU < maxNSU acontece quando o
            # trecho lido já expirou (documentos de mais de ~90 dias): a fila
            # continua mais à frente. Só para quando ultNSU alcança maxNSU.
            ult_nsu = novo_ult
            if ult_nsu >= max_nsu:
                return ResultadoDistribuicao(cstat, motivo, ult_nsu, max_nsu, chamadas, docs, True, False)
    return ResultadoDistribuicao(cstat, motivo, ult_nsu, max_nsu, chamadas, docs, False, False)


# ---------------------------------------------------------------------------
# Ciência da Operação
# ---------------------------------------------------------------------------


def _agora_brasilia() -> str:
    # 30 s para trás: a SEFAZ recusa evento com data no futuro (relógio adiantado).
    return (datetime.now(timezone.utc) - timedelta(hours=3, seconds=30)).strftime("%Y-%m-%dT%H:%M:%S-03:00")


def dar_ciencia(caminho_pfx: str, senha: str, cnpj: str, chaves: list, ambiente: int = 1) -> list:
    """Envia o evento 210210 para cada chave (lotes de 20). Devolve, por
    chave, {chave, cstat, motivo, ok} — ok também quando já existia
    (573, duplicidade)."""
    cnpj = re.sub(r"\D", "", cnpj)
    chave_priv, cert_der, _ = carregar_chave_e_certificado_de_pfx(caminho_pfx, senha)
    resultados: list = []
    with _Sessao(caminho_pfx, senha) as s:
        for i in range(0, len(chaves), MAX_EVENTOS_POR_LOTE):
            lote = chaves[i : i + MAX_EVENTOS_POR_LOTE]
            dh = _agora_brasilia()
            assinados = []
            for chave in lote:
                id_ev = f"ID210210{chave}01"
                ev = (
                    f'<evento xmlns="{NS_NFE}" versao="1.00"><infEvento Id="{id_ev}">'
                    f"<cOrgao>91</cOrgao><tpAmb>{ambiente}</tpAmb><CNPJ>{cnpj}</CNPJ>"
                    f"<chNFe>{chave}</chNFe><dhEvento>{dh}</dhEvento><tpEvento>210210</tpEvento>"
                    f"<nSeqEvento>1</nSeqEvento><verEvento>1.00</verEvento>"
                    f'<detEvento versao="1.00"><descEvento>Ciencia da Operacao</descEvento></detEvento>'
                    f"</infEvento></evento>"
                )
                assinado = assinar_elemento(ev, id_ev, chave_priv, cert_der)
                assinados.append(re.sub(r"^<\?xml[^>]*\?>", "", assinado))
            env = (
                f'<envEvento xmlns="{NS_NFE}" versao="1.00"><idLote>{int(datetime.now().timestamp())}</idLote>'
                + "".join(assinados)
                + "</envEvento>"
            )
            resp = s.post_soap(URL_EVENTO, f"{WSDL_EVENTO}/nfeRecepcaoEvento", _envelope_evento(env))
            raiz = etree.fromstring(resp.encode("utf-8"))
            ret = _achar(raiz, "retEnvEvento")
            if ret is None:
                raise ErroNFe(f"Resposta sem retEnvEvento: {resp[:400]}")
            vistos = set()
            for re_ev in ret.findall(f"{{{NS_NFE}}}retEvento"):
                inf = re_ev.find(f"{{{NS_NFE}}}infEvento")
                ch = _txt(inf, "chNFe")
                cs = _txt(inf, "cStat") or ""
                vistos.add(ch)
                resultados.append({"chave": ch, "cstat": cs, "motivo": _txt(inf, "xMotivo"), "ok": cs in ("135", "136", "573")})
            for ch in lote:
                if ch not in vistos:
                    resultados.append({"chave": ch, "cstat": _txt(ret, "cStat"), "motivo": _txt(ret, "xMotivo"), "ok": False})
    return resultados
