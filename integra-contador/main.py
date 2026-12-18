"""
integra-contador — conector com a API Integra Contador (Serpro) pra
puxar dados fiscais dos clientes da SOMA.

Ao contrário do backend/nfse-engine (stateless), este serviço tem acesso
próprio ao Supabase: decifra sozinho o certificado e-CNPJ da SOMA (já
guardado lá pelo soma-nfse/frontend) pra poder autenticar e rodar pulls
agendados sem depender de ninguém logado no navegador. Ver
docs/spec.md e o plano de implementação pra detalhes da decisão.

Toda rota exige o header X-Internal-Token (ver auth.py).
"""

from __future__ import annotations

import base64
import json
import logging
import re

from cryptography import x509
from dotenv import load_dotenv
from lxml import etree
from signxml import (
    CanonicalizationMethod,
    DigestAlgorithm,
    SignatureConstructionMethod,
    SignatureMethod,
    XMLSigner,
)

logger = logging.getLogger("integra-contador")

load_dotenv()  # só facilita rodar localmente — em produção (Railway) as
# variáveis já vêm injetadas no processo, load_dotenv() não faz nada.

from fastapi import Depends, FastAPI, HTTPException

import scheduler
from auth import exigir_token_interno
from catalogo import CATALOGO
from certificado_escritorio import ErroCertificadoEscritorio, obter_chave_e_certificado_para_assinatura
from cnd import ErroCnd, consultar_cnd
from schemas import (
    ChamarServicoIn,
    ChamarServicoOut,
    CndOut,
    ConsultarApuracaoMitOut,
    ConsultarXmlDctfWebOut,
    DeclaracoesPeriodoOut,
    DeclararMitIn,
    DeclararMitOut,
    DeclararPgdasIn,
    DeclararPgdasOut,
    ExtratoDasOut,
    GerarDasOut,
    GerarGuiaDctfWebOut,
    GerarGuiaParcelamentoSnOut,
    ListarApuracoesMitOut,
    ListarParcelamentosSnOut,
    ObterParcelamentoSnOut,
    PagamentosOut,
    ComprovantePagamentoOut,
    ParcelasParaGerarSnOut,
    ReciboDeclaracaoOut,
    SituacaoEncerramentoMitOut,
    SituacaoFiscalOut,
    TransmitirDctfWebOut,
)
from serpro_client import ErroIntegraContador, chamar
from sitfis import ErroSitfis, obter_situacao_fiscal

app = FastAPI(title="integra-contador", docs_url=None, redoc_url=None)

_DATA_ISO = re.compile(r"^\d{4}-\d{2}-\d{2}$")


@app.on_event("startup")
def iniciar_scheduler():
    scheduler.iniciar()


@app.get("/health")
def health():
    return {"status": "ok"}


@app.get("/catalogo", dependencies=[Depends(exigir_token_interno)])
def listar_catalogo():
    """Lista os serviços prontos pra usar via /contribuintes/{cnpj}/chamar."""
    return [
        {
            "idSistema": s.id_sistema,
            "idServico": s.id_servico,
            "rota": s.rota,
            "versaoConfirmada": s.versao_sistema is not None,
            "procuracaoCodigo": s.procuracao_codigo,
        }
        for s in CATALOGO.values()
    ]


@app.get(
    "/contribuintes/{cnpj}/cnd",
    response_model=CndOut,
    dependencies=[Depends(exigir_token_interno)],
)
def consultar_certidao_negativa(cnpj: str, gerar_pdf: bool = True):
    """
    Emite a Certidão Negativa de Débitos (ou Positiva com efeitos de
    negativa) — API Consulta CND, produto Serpro SEPARADO do Integra
    Contador (contrato e credenciais próprios: CND_CONSUMER_KEY/SECRET).
    Por padrão aponta pro ambiente de demonstração (grátis, CNPJ
    fictício) até o contrato de produção ficar ativo — ver cnd.py.
    """
    try:
        resposta = consultar_cnd(cnpj, gerar_pdf=gerar_pdf)
    except ErroCnd as e:
        raise HTTPException(status_code=400, detail=str(e))
    return CndOut(contribuinte_cnpj=cnpj, resposta=resposta)


@app.post(
    "/contribuintes/{cnpj}/chamar",
    response_model=ChamarServicoOut,
    dependencies=[Depends(exigir_token_interno)],
)
def chamar_servico(cnpj: str, corpo: ChamarServicoIn):
    """
    Endpoint genérico — chama qualquer serviço já catalogado em
    catalogo.py (ver GET /catalogo pra lista) sem precisar de um endpoint
    dedicado por serviço. Mesma engine de cache/log/auth dos endpoints
    específicos (extrato-das, declaracoes, situacao-fiscal).
    """
    try:
        resposta = chamar(corpo.id_sistema, corpo.id_servico, cnpj, corpo.dados)
    except ErroIntegraContador as e:
        raise HTTPException(status_code=400, detail=str(e))
    return ChamarServicoOut(
        contribuinte_cnpj=cnpj, id_sistema=corpo.id_sistema, id_servico=corpo.id_servico, resposta=resposta
    )


@app.get(
    "/contribuintes/{cnpj}/simples/extrato-das/{numero_das}",
    response_model=ExtratoDasOut,
    dependencies=[Depends(exigir_token_interno)],
)
def consultar_extrato_das(cnpj: str, numero_das: str):
    """
    Consulta o extrato de um DAS já emitido (PGDASD.CONSEXTRATO16).
    Serve do cache se já foi consultado dentro do TTL configurado em
    catalogo.py — só gera uma chamada real de produção na primeira vez.
    """
    try:
        resposta = chamar("PGDASD", "CONSEXTRATO16", cnpj, {"numeroDas": numero_das})
    except ErroIntegraContador as e:
        raise HTTPException(status_code=400, detail=str(e))
    return ExtratoDasOut(contribuinte_cnpj=cnpj, numero_das=numero_das, resposta=resposta)


@app.get(
    "/contribuintes/{cnpj}/simples/declaracoes/{periodo_apuracao}",
    response_model=DeclaracoesPeriodoOut,
    dependencies=[Depends(exigir_token_interno)],
)
def consultar_declaracoes_periodo(cnpj: str, periodo_apuracao: str):
    """
    Consulta o índice de declarações/DAS de um período de apuração
    (PGDASD.CONSDECLARACAO13, formato periodoApuracao: AAAAMM). Útil pra
    descobrir os números de DAS reais de um contribuinte antes de usar
    /simples/extrato-das/{numero_das}.
    """
    try:
        resposta = chamar("PGDASD", "CONSDECLARACAO13", cnpj, {"periodoApuracao": periodo_apuracao})
    except ErroIntegraContador as e:
        raise HTTPException(status_code=400, detail=str(e))
    return DeclaracoesPeriodoOut(contribuinte_cnpj=cnpj, periodo_apuracao=periodo_apuracao, resposta=resposta)


@app.post(
    "/contribuintes/{cnpj}/simples/pgdas-d/declarar",
    response_model=DeclararPgdasOut,
    dependencies=[Depends(exigir_token_interno)],
)
def declarar_pgdas_d(cnpj: str, corpo: DeclararPgdasIn):
    """
    Transmite (ou simula, se `dados.indicadorTransmissao` for false) uma
    Declaração do Simples Nacional (PGDASD.TRANSDECLARACAO11). Diferente
    dos outros endpoints deste arquivo, isso tem efeito legal real — nunca
    serve do cache (ver comentário em serpro_client.chamar()); cada
    chamada com indicadorTransmissao=true bate na Serpro de verdade. O
    payload em `dados` já vem pronto do frontend (monta a partir do
    faturamento segregado por atividade) — este endpoint só repassa.
    """
    try:
        resposta = chamar("PGDASD", "TRANSDECLARACAO11", cnpj, corpo.dados)
    except ErroIntegraContador as e:
        raise HTTPException(status_code=400, detail=str(e))
    return DeclararPgdasOut(contribuinte_cnpj=cnpj, resposta=resposta)


@app.get(
    "/contribuintes/{cnpj}/simples/pgdas-d/das/{periodo_apuracao}",
    response_model=GerarDasOut,
    dependencies=[Depends(exigir_token_interno)],
)
def gerar_das(cnpj: str, periodo_apuracao: str):
    """
    Gera a guia do DAS (PGDASD.GERARDAS12) — o documento que o cliente
    paga — de uma declaração já transmitida pro período informado. Ao
    contrário de declarar_pgdas_d, isso é só leitura (a Serpro só relê os
    valores já apurados na transmissão), então serve do cache normalmente:
    gerar de novo no mesmo dia não gasta chamada nova.
    """
    try:
        resposta = chamar("PGDASD", "GERARDAS12", cnpj, {"periodoApuracao": periodo_apuracao})
    except ErroIntegraContador as e:
        raise HTTPException(status_code=400, detail=str(e))
    return GerarDasOut(contribuinte_cnpj=cnpj, periodo_apuracao=periodo_apuracao, resposta=resposta)


@app.get(
    "/contribuintes/{cnpj}/simples/pgdas-d/recibo/{periodo_apuracao}",
    response_model=ReciboDeclaracaoOut,
    dependencies=[Depends(exigir_token_interno)],
)
def consultar_recibo_declaracao(cnpj: str, periodo_apuracao: str):
    """
    Consulta a última declaração/recibo já transmitida pro período
    (PGDASD.CONSULTIMADECREC14) — direto na Serpro, então recupera
    declaração/recibo mesmo de uma transmissão feita antes desta feature
    existir, ou pelo PGDAS-D Web. Isso substitui a necessidade de um
    histórico próprio: a Serpro já é a fonte de verdade permanente.
    """
    try:
        resposta = chamar("PGDASD", "CONSULTIMADECREC14", cnpj, {"periodoApuracao": periodo_apuracao})
    except ErroIntegraContador as e:
        raise HTTPException(status_code=400, detail=str(e))
    return ReciboDeclaracaoOut(contribuinte_cnpj=cnpj, periodo_apuracao=periodo_apuracao, resposta=resposta)


@app.get(
    "/contribuintes/{cnpj}/mit/apuracoes/{ano_apuracao}",
    response_model=ListarApuracoesMitOut,
    dependencies=[Depends(exigir_token_interno)],
)
def listar_apuracoes_mit(cnpj: str, ano_apuracao: int, mes_apuracao: int | None = None):
    """
    Lista as apurações do MIT (Módulo de Inclusão de Tributos — IRPJ/CSLL/
    PIS/COFINS de quem é Lucro Presumido/Real) de um ano, opcionalmente
    filtrado por mês (MIT.LISTAAPURACOES317). Só leitura — devolve
    idApuracao de cada período, usado depois em
    /mit/apuracao/{id_apuracao} pra ver o detalhe (débitos por tributo).

    Exige procuração eletrônica 00103 no e-CAC (mesma do DCTFWeb) —
    assumida, não confirmada de forma independente contra um 403 real
    ainda (ver comentário em catalogo.py).
    """
    dados = {"anoApuracao": ano_apuracao}
    if mes_apuracao is not None:
        dados["mesApuracao"] = mes_apuracao
    try:
        resposta = chamar("MIT", "LISTAAPURACOES317", cnpj, dados)
    except ErroIntegraContador as e:
        raise HTTPException(status_code=400, detail=str(e))
    return ListarApuracoesMitOut(
        contribuinte_cnpj=cnpj, ano_apuracao=ano_apuracao, mes_apuracao=mes_apuracao, resposta=resposta
    )


@app.get(
    "/contribuintes/{cnpj}/mit/apuracao/{id_apuracao}",
    response_model=ConsultarApuracaoMitOut,
    dependencies=[Depends(exigir_token_interno)],
)
def consultar_apuracao_mit(cnpj: str, id_apuracao: int):
    """
    Detalhe de uma apuração específica do MIT (MIT.CONSAPURACAO316) — os
    débitos por tributo (IRPJ/CSLL/PIS/COFINS/...) que foram declarados.
    id_apuracao vem de /mit/apuracoes/{ano_apuracao}. Só leitura.
    """
    try:
        resposta = chamar("MIT", "CONSAPURACAO316", cnpj, {"idApuracao": id_apuracao})
    except ErroIntegraContador as e:
        raise HTTPException(status_code=400, detail=str(e))
    return ConsultarApuracaoMitOut(contribuinte_cnpj=cnpj, id_apuracao=id_apuracao, resposta=resposta)


def _validar_responsavel_apuracao(dados: dict) -> None:
    """
    `ResponsavelApuracao` (contador responsável da SOMA perante a Receita
    — CPF, CRC, contato) é um dado único configurável no app (tabela
    `configuracao_contador_responsavel`, só SUPER_ADMIN edita — ver
    `lib/actions/configuracoes.ts` no frontend), não uma env var deste
    serviço. O frontend já monta esse bloco (`lib/mit-declaracao.ts`) e
    bloqueia a chamada se a configuração não existir — essa validação
    aqui é só uma segunda trava (falha alto e claro em vez de deixar
    passar um CPF vazio pra Serpro, que já aconteceu uma vez quando isso
    ainda vinha de env var não configurada).
    """
    responsavel = dados.get("DadosIniciais", {}).get("ResponsavelApuracao")
    if not responsavel or not responsavel.get("CpfResponsavel"):
        raise ErroIntegraContador(
            "Payload do MIT sem ResponsavelApuracao.CpfResponsavel — configure o contador "
            "responsável em Configurações > Contador responsável antes de declarar."
        )


@app.post(
    "/contribuintes/{cnpj}/mit/apuracao/declarar",
    response_model=DeclararMitOut,
    dependencies=[Depends(exigir_token_interno)],
)
def declarar_apuracao_mit(cnpj: str, corpo: DeclararMitIn):
    """
    Encerra uma apuração do MIT (MIT.ENCAPURACAO314) — IRPJ/CSLL/PIS/COFINS
    de quem é Lucro Presumido/Real. Tem efeito legal real: cria (ou
    sobrescreve, se já existir uma apuração em edição no mesmo período)
    uma apuração que a Receita enfileira pra encerramento na DCTFWeb
    (não é imediato — usar /mit/situacao-encerramento/{protocolo} pra
    acompanhar). Nunca serve do cache (regra já existe em
    serpro_client.chamar() pra toda rota "Declarar"). O payload em `dados`
    já vem pronto do frontend (montado a partir do faturamento e do
    cálculo de Lucro Presumido, incluindo `ResponsavelApuracao` — dado do
    contador da SOMA, não da empresa cliente) — validado aqui de novo
    antes de repassar.
    """
    try:
        _validar_responsavel_apuracao(corpo.dados)
        resposta = chamar("MIT", "ENCAPURACAO314", cnpj, corpo.dados)
    except ErroIntegraContador as e:
        raise HTTPException(status_code=400, detail=str(e))
    return DeclararMitOut(contribuinte_cnpj=cnpj, resposta=resposta)


@app.get(
    "/contribuintes/{cnpj}/mit/situacao-encerramento",
    response_model=SituacaoEncerramentoMitOut,
    dependencies=[Depends(exigir_token_interno)],
)
def consultar_situacao_encerramento_mit(cnpj: str, protocolo_encerramento: str):
    """
    Consulta o andamento do encerramento de uma apuração do MIT
    (MIT.SITUACAOENC315) usando o `protocoloEncerramento` devolvido por
    /mit/apuracao/declarar. Feito pra polling: TTL de cache bem curto
    (30s, ver catalogo.py) pra não travar numa resposta velha "em
    processamento" enquanto o status muda de verdade do lado da Receita.

    `protocolo_encerramento` vem como QUERY param, não path — o valor é
    base64 (pode conter `/`), e frameworks web em geral (este incluso)
    não casam `%2F` de forma confiável dentro de um segmento de rota
    mesmo codificado. Descoberto ao vivo: o primeiro polling de um
    encerramento real (ORTOP, 02/09/2026) voltou 404 mesmo com
    encodeURIComponent aplicado nos dois lados.
    """
    try:
        resposta = chamar("MIT", "SITUACAOENC315", cnpj, {"protocoloEncerramento": protocolo_encerramento})
    except ErroIntegraContador as e:
        raise HTTPException(status_code=400, detail=str(e))
    return SituacaoEncerramentoMitOut(
        contribuinte_cnpj=cnpj, protocolo_encerramento=protocolo_encerramento, resposta=resposta
    )


@app.get(
    "/contribuintes/{cnpj}/dctfweb/guia/{ano_pa}/{mes_pa}",
    response_model=GerarGuiaDctfWebOut,
    dependencies=[Depends(exigir_token_interno)],
)
def gerar_guia_dctfweb(cnpj: str, ano_pa: str, mes_pa: str):
    """
    Gera o PDF da guia (DARF) de um período já encerrado na DCTFWeb
    (DCTFWEB.GERARGUIA31, categoria GERAL_MENSAL) — inclusive o que foi
    encerrado via MIT, já que a apuração do MIT vira uma declaração da
    DCTFWeb por baixo dos panos. Só funciona depois que
    /mit/situacao-encerramento confirmar status ENCERRADA pro período. Rota
    "Emitir": serve do cache normalmente (reemitir o mesmo PDF no mesmo dia
    não deveria gastar chamada nova).
    """
    try:
        resposta = chamar("DCTFWEB", "GERARGUIA31", cnpj, {"categoria": "GERAL_MENSAL", "anoPA": ano_pa, "mesPA": mes_pa})
    except ErroIntegraContador as e:
        raise HTTPException(status_code=400, detail=str(e))
    return GerarGuiaDctfWebOut(contribuinte_cnpj=cnpj, ano_pa=ano_pa, mes_pa=mes_pa, resposta=resposta)


@app.get(
    "/contribuintes/{cnpj}/dctfweb/xml/{ano_pa}/{mes_pa}",
    response_model=ConsultarXmlDctfWebOut,
    dependencies=[Depends(exigir_token_interno)],
)
def consultar_xml_dctfweb(cnpj: str, ano_pa: str, mes_pa: str):
    """
    Consulta o XML de uma declaração da DCTFWeb (DCTFWEB.CONSXMLDECLARACAO38)
    — devolve o XML já assinado (se transmitida) ou o rascunho ainda sem
    assinatura (se "EM ANDAMENTO", ex.: logo depois de um encerramento do
    MIT). Só leitura, sem efeito legal — usado pra diagnosticar por que
    uma declaração está travada antes de decidir se precisa do fluxo de
    assinatura + TRANSDECLARACAO310.
    """
    try:
        resposta = chamar("DCTFWEB", "CONSXMLDECLARACAO38", cnpj, {"categoria": "GERAL_MENSAL", "anoPA": ano_pa, "mesPA": mes_pa})
    except ErroIntegraContador as e:
        raise HTTPException(status_code=400, detail=str(e))
    return ConsultarXmlDctfWebOut(contribuinte_cnpj=cnpj, ano_pa=ano_pa, mes_pa=mes_pa, resposta=resposta)


@app.post(
    "/contribuintes/{cnpj}/dctfweb/transmitir/{ano_pa}/{mes_pa}",
    response_model=TransmitirDctfWebOut,
    dependencies=[Depends(exigir_token_interno)],
)
def transmitir_declaracao_dctfweb(cnpj: str, ano_pa: str, mes_pa: str):
    """
    Fecha de vez uma declaração da DCTFWeb que ficou "EM ANDAMENTO" (ex.:
    logo depois de um encerramento do MIT, que só prepara os dados —
    quem efetivamente transmite a declaração é este passo). Efeito legal
    real, igual ao MIT: 1) consulta o XML atual (CONSXMLDECLARACAO38),
    2) assina digitalmente o elemento `ConteudoDeclaracao` com o
    certificado da PRÓPRIA SOMA (contratante do Integra Contador,
    atuando por procuração — nunca o certificado da empresa cliente),
    3) transmite via DCTFWEB.TRANSDECLARACAO310.

    Assinatura feita com `signxml` (biblioteca de terceiros madura),
    não com o `xml_signer.py` hand-rolled usado pra DPS. Histórico: 4
    tentativas reais (ORTOP, 02/09/2026) copiando/ajustando o perfil da
    DPS na mão foram todas recusadas — RSA-SHA1 puro, depois SHA-256 só
    no SignatureMethod, depois SHA-256 nos dois mas com C14N
    não-exclusivo hand-rolled (só validado pra DPS, que tem 1 namespace
    só), depois C14N exclusivo (explicitamente rejeitado: "[TRANS09]
    CanonicalizationMethod inválido"). A verificação independente com
    `signxml.XMLVerifier` (não a minha própria função) provou que a
    tentativa de C14N não-exclusivo hand-rolled realmente produzia uma
    assinatura matematicamente inválida — o hand-roll nunca foi
    projetado pra documentos com mais de 1 namespace (a DCTFWeb tem 3:
    default + tns1 + xsi), e o XML da DCTFWeb expôs exatamente esse
    limite. RSA-SHA256 + C14N 1.0 não-exclusivo via signxml verificado
    localmente (assinatura + conteúdo referenciado inalterado) antes de
    ir pra produção.
    """
    try:
        resposta_xml = chamar("DCTFWEB", "CONSXMLDECLARACAO38", cnpj, {"categoria": "GERAL_MENSAL", "anoPA": ano_pa, "mesPA": mes_pa})
        dados_xml = json.loads(resposta_xml["dados"])
        xml_original = base64.b64decode(dados_xml["XMLStringBase64"]).decode("utf-8")

        # Sem numeroReciboEntrega, o CONSXMLDECLARACAO38 devolve a declaração
        # MAIS RECENTE do período. Se ela já tem recibo, é a que já foi
        # transmitida, e não existe retificadora "em andamento" pra
        # transmitir. A API não tem serviço para abrir uma retificadora:
        # quem abre é a própria DCTFWeb, quando recebe um fechamento novo
        # (MIT encerrado, eSocial, Reinf). Caso da 066 (TECHBONE, 11/2026,
        # 18/12/2026): original transmitida em 11/12 só com o INSS, MIT
        # encerrado depois, e a transmissão foi recusada. Para aqui, sem
        # gastar a chamada paga do TRANSDECLARACAO310.
        recibo_match = re.search(r"<numeroRecibo>\s*(\d+)\s*</numeroRecibo>", xml_original)
        if recibo_match:
            data_match = re.search(r"<dataHoraTransmissao>\s*(\d{8})", xml_original)
            quando = ""
            if data_match:
                d = data_match.group(1)
                quando = f" em {d[6:8]}/{d[4:6]}/{d[0:4]}"
            raise ErroIntegraContador(
                f"A DCTFWeb de {mes_pa}/{ano_pa} já foi transmitida{quando} (recibo {recibo_match.group(1)}) "
                "e ainda não há retificadora em andamento para transmitir. Se o MIT acabou de ser encerrado, "
                "a DCTFWeb pode levar um tempo para abrir a retificadora com os débitos dele: tente de novo "
                "mais tarde. Se continuar assim, a retificadora precisa ser aberta na DCTFWeb pelo e-CAC."
            )

        # `ConteudoDeclaracao id="..."` — achado inspecionando um XML real
        # (ORTOP, 02/09/2026); atributo `id` minúsculo, diferente do `Id`
        # usado na DPS.
        id_match = re.search(r'<ConteudoDeclaracao\s+id="([^"]+)"', xml_original)
        if not id_match:
            raise ErroIntegraContador(
                "Não encontrei o elemento ConteudoDeclaracao no XML da DCTFWeb — layout inesperado."
            )
        id_conteudo = id_match.group(1)

        chave_privada, certificado_der, _cadeia_der = obter_chave_e_certificado_para_assinatura()
        certificado_x509 = x509.load_der_x509_certificate(certificado_der)

        raiz_xml = etree.fromstring(xml_original.encode("utf-8"))
        signer = XMLSigner(
            method=SignatureConstructionMethod.enveloped,
            signature_algorithm=SignatureMethod.RSA_SHA256,
            digest_algorithm=DigestAlgorithm.SHA256,
            c14n_algorithm=CanonicalizationMethod.CANONICAL_XML_1_0,
        )
        raiz_assinada = signer.sign(
            raiz_xml,
            key=chave_privada,
            cert=[certificado_x509],
            reference_uri=f"#{id_conteudo}",
            id_attribute="id",
        )
        xml_assinado = etree.tostring(raiz_assinada, xml_declaration=True, encoding="utf-8").decode("utf-8")
        xml_assinado_base64 = base64.b64encode(xml_assinado.encode("utf-8")).decode("ascii")

        resposta = chamar(
            "DCTFWEB",
            "TRANSDECLARACAO310",
            cnpj,
            {"categoria": "GERAL_MENSAL", "anoPA": ano_pa, "mesPA": mes_pa, "xmlAssinadoBase64": xml_assinado_base64},
        )
    except (ErroIntegraContador, ErroCertificadoEscritorio) as e:
        raise HTTPException(status_code=400, detail=str(e))
    return TransmitirDctfWebOut(contribuinte_cnpj=cnpj, ano_pa=ano_pa, mes_pa=mes_pa, resposta=resposta)


@app.get(
    "/contribuintes/{cnpj}/situacao-fiscal",
    response_model=SituacaoFiscalOut,
    dependencies=[Depends(exigir_token_interno)],
)
def consultar_situacao_fiscal(cnpj: str):
    """
    Emite o relatório de Situação Fiscal (Integra-Sitfis). Fluxo em duas
    etapas com espera assíncrona (ver sitfis.py) — a chamada pode demorar
    até ~1 minuto na primeira vez; chamadas seguintes no mesmo dia vêm do
    cache. Exige procuração eletrônica código 00002 no e-CAC (diferente
    do código 00146 usado pelo PGDAS-D).
    """
    try:
        resposta = obter_situacao_fiscal(cnpj)
    except (ErroIntegraContador, ErroSitfis) as e:
        raise HTTPException(status_code=400, detail=str(e))
    except Exception as e:
        # Sem isto, uma exceção inesperada (ex.: resposta da Serpro fora do
        # formato esperado) vira "Internal Server Error" sem detalhe e a
        # tela só mostra erro genérico — foi o que escondeu a causa de ~75
        # empresas falhando na consulta em lote.
        logger.exception("Erro inesperado na Situação Fiscal de %s", cnpj)
        raise HTTPException(
            status_code=502,
            detail=f"Erro inesperado ao consultar a situação fiscal ({type(e).__name__}): {str(e)[:500]}",
        )
    return SituacaoFiscalOut(contribuinte_cnpj=cnpj, resposta=resposta)


# As 8 modalidades de parcelamento do Simples Nacional/MEI repetem a
# mesma família de 5 serviços (Emitir guia / Consultar parcelas pra
# gerar / Consultar pedidos / Consultar detalhe / Consultar detalhe de
# pagamento) — só o sufixo numérico do idServico muda por modalidade.
# Versão "1.0" confirmada por chamada real em todas as 8 (2026-09-02).
_MODALIDADES_PARCELAMENTO: dict[str, dict[str, str]] = {
    "parcsn": {"id_sistema": "PARCSN", "guia": "GERARDAS161", "parcelas": "PARCELASPARAGERAR162", "listar": "PEDIDOSPARC163", "detalhe": "OBTERPARC164"},
    "parcsn-esp": {"id_sistema": "PARCSN-ESP", "guia": "GERARDAS171", "parcelas": "PARCELASPARAGERAR172", "listar": "PEDIDOSPARC173", "detalhe": "OBTERPARC174"},
    "pertsn": {"id_sistema": "PERTSN", "guia": "GERARDAS181", "parcelas": "PARCELASPARAGERAR182", "listar": "PEDIDOSPARC183", "detalhe": "OBTERPARC184"},
    "relpsn": {"id_sistema": "RELPSN", "guia": "GERARDAS191", "parcelas": "PARCELASPARAGERAR192", "listar": "PEDIDOSPARC193", "detalhe": "OBTERPARC194"},
    "parcmei": {"id_sistema": "PARCMEI", "guia": "GERARDAS201", "parcelas": "PARCELASPARAGERAR202", "listar": "PEDIDOSPARC203", "detalhe": "OBTERPARC204"},
    "parcmei-esp": {"id_sistema": "PARCMEI-ESP", "guia": "GERARDAS211", "parcelas": "PARCELASPARAGERAR212", "listar": "PEDIDOSPARC213", "detalhe": "OBTERPARC214"},
    "pertmei": {"id_sistema": "PERTMEI", "guia": "GERARDAS221", "parcelas": "PARCELASPARAGERAR222", "listar": "PEDIDOSPARC223", "detalhe": "OBTERPARC224"},
    "relpmei": {"id_sistema": "RELPMEI", "guia": "GERARDAS231", "parcelas": "PARCELASPARAGERAR232", "listar": "PEDIDOSPARC233", "detalhe": "OBTERPARC234"},
}


def _resolver_modalidade(modalidade: str) -> dict[str, str]:
    servicos = _MODALIDADES_PARCELAMENTO.get(modalidade.lower())
    if not servicos:
        raise HTTPException(status_code=400, detail=f"Modalidade de parcelamento desconhecida: {modalidade}")
    return servicos


@app.get(
    "/contribuintes/{cnpj}/parcelamentos/{modalidade}",
    response_model=ListarParcelamentosSnOut,
    dependencies=[Depends(exigir_token_interno)],
)
def listar_parcelamentos(cnpj: str, modalidade: str):
    """
    Lista os parcelamentos que esse contribuinte já pediu numa modalidade
    (PEDIDOSPARC1XX) — só leitura, devolve os números de parcelamento
    usados depois em /parcelamentos/{modalidade}/{numero_parcelamento}
    pro detalhe. `modalidade` é uma chave de _MODALIDADES_PARCELAMENTO.
    """
    servicos = _resolver_modalidade(modalidade)
    try:
        resposta = chamar(servicos["id_sistema"], servicos["listar"], cnpj, {})
    except ErroIntegraContador as e:
        raise HTTPException(status_code=400, detail=str(e))
    return ListarParcelamentosSnOut(contribuinte_cnpj=cnpj, resposta=resposta)


@app.get(
    "/contribuintes/{cnpj}/parcelamentos/{modalidade}/{numero_parcelamento}",
    response_model=ObterParcelamentoSnOut,
    dependencies=[Depends(exigir_token_interno)],
)
def obter_parcelamento(cnpj: str, modalidade: str, numero_parcelamento: int):
    """Detalhe de um parcelamento (OBTERPARC1XX) — situação, parcelas pagas/total, valor consolidado etc."""
    servicos = _resolver_modalidade(modalidade)
    try:
        resposta = chamar(servicos["id_sistema"], servicos["detalhe"], cnpj, {"numeroParcelamento": numero_parcelamento})
    except ErroIntegraContador as e:
        raise HTTPException(status_code=400, detail=str(e))
    return ObterParcelamentoSnOut(contribuinte_cnpj=cnpj, numero_parcelamento=numero_parcelamento, resposta=resposta)


@app.get(
    "/contribuintes/{cnpj}/parcelamentos/{modalidade}/{numero_parcelamento}/parcelas",
    response_model=ParcelasParaGerarSnOut,
    dependencies=[Depends(exigir_token_interno)],
)
def parcelas_para_gerar(cnpj: str, modalidade: str, numero_parcelamento: int):
    """
    Lista as parcelas disponíveis pra gerar guia (PARCELASPARAGERAR1XX)
    — confirmado (PARCSN) que não recebe numeroParcelamento nenhum.
    """
    servicos = _resolver_modalidade(modalidade)
    try:
        resposta = chamar(servicos["id_sistema"], servicos["parcelas"], cnpj, {})
    except ErroIntegraContador as e:
        raise HTTPException(status_code=400, detail=str(e))
    return ParcelasParaGerarSnOut(contribuinte_cnpj=cnpj, numero_parcelamento=numero_parcelamento, resposta=resposta)


@app.get(
    "/contribuintes/{cnpj}/parcelamentos/{modalidade}/{numero_parcelamento}/guia",
    response_model=GerarGuiaParcelamentoSnOut,
    dependencies=[Depends(exigir_token_interno)],
)
def gerar_guia_parcelamento(cnpj: str, modalidade: str, numero_parcelamento: int, parcela_para_emitir: int):
    """
    Emite o DAS de uma parcela específica desse parcelamento
    (GERARDAS1XX) — `parcela_para_emitir` é a competência da parcela
    (formato AAAAMM). Confirmado (PARCSN) que o PDF vem em
    `docArrecadacaoPdfB64`, não `pdf`.
    """
    servicos = _resolver_modalidade(modalidade)
    try:
        resposta = chamar(
            servicos["id_sistema"],
            servicos["guia"],
            cnpj,
            {"numeroParcelamento": numero_parcelamento, "parcelaParaEmitir": parcela_para_emitir},
        )
    except ErroIntegraContador as e:
        raise HTTPException(status_code=400, detail=str(e))
    return GerarGuiaParcelamentoSnOut(
        contribuinte_cnpj=cnpj,
        numero_parcelamento=numero_parcelamento,
        parcela_para_emitir=parcela_para_emitir,
        resposta=resposta,
    )


@app.get(
    "/contribuintes/{cnpj}/pagamentos",
    response_model=PagamentosOut,
    dependencies=[Depends(exigir_token_interno)],
)
def consultar_pagamentos(cnpj: str, data_inicial: str, data_final: str):
    """
    Pagamentos federais (DAS, DARF) arrecadados no intervalo
    (PAGTOWEB.PAGAMENTOS71) — UMA chamada por empresa traz todos os
    documentos do período (até 100 por página; a resposta diz se encheu a
    página). Datas AAAA-MM-DD. Serve do cache dentro do TTL do catálogo.
    """
    if not (_DATA_ISO.match(data_inicial) and _DATA_ISO.match(data_final)):
        raise HTTPException(status_code=400, detail="Datas no formato AAAA-MM-DD.")
    try:
        resposta = chamar(
            "PAGTOWEB",
            "PAGAMENTOS71",
            cnpj,
            {
                "intervaloDataArrecadacao": {"dataInicial": data_inicial, "dataFinal": data_final},
                "primeiroDaPagina": 0,
                "tamanhoDaPagina": 100,
            },
        )
    except ErroIntegraContador as e:
        raise HTTPException(status_code=400, detail=str(e))
    return PagamentosOut(contribuinte_cnpj=cnpj, data_inicial=data_inicial, data_final=data_final, resposta=resposta)


@app.get(
    "/contribuintes/{cnpj}/pagamentos/comprovante/{numero_documento}",
    response_model=ComprovantePagamentoOut,
    dependencies=[Depends(exigir_token_interno)],
)
def emitir_comprovante_pagamento(cnpj: str, numero_documento: str):
    """
    Comprovante de arrecadação (PDF) de um pagamento
    (PAGTOWEB.COMPARRECADACAO72). Cada emissão é cobrada — o catálogo
    guarda 180 dias, então baixar de novo não emite de novo.
    """
    if not re.fullmatch(r"[0-9A-Za-z.-]{1,17}", numero_documento):
        raise HTTPException(status_code=400, detail="Número de documento inválido.")
    try:
        resposta = chamar("PAGTOWEB", "COMPARRECADACAO72", cnpj, {"numeroDocumento": numero_documento})
    except ErroIntegraContador as e:
        raise HTTPException(status_code=400, detail=str(e))
    return ComprovantePagamentoOut(contribuinte_cnpj=cnpj, numero_documento=numero_documento, resposta=resposta)
