"""
nfse-engine — motor fiscal de NFS-e Nacional como serviço HTTP interno.

Stateless: não tem banco próprio, recebe tudo (dados do prestador, do
tomador, do serviço e o certificado em bytes) a cada requisição, vindo do
frontend (soma-nfse/frontend, que descriptografa o certificado guardado
no Supabase antes de chamar este serviço). Só o frontend fala com este
serviço — sem domínio público, e toda rota exige o header
X-Internal-Token (ver auth.py).

A lógica fiscal (dps_builder, xml_signer, sefin_nacional_client,
certificado, validadores) foi portada quase sem alteração do nfse-engine
original (mesmo código já validado contra notas reais aceitas) — ver
docs/spec.md na raiz do monorepo para o histórico dessa decisão.

Rotas ainda não portadas (não são bloqueio pra emitir/consultar):
/municipios, /cep, /cnpj, /codigos-tributacao-nacional, /codigos-nbs.
"""

from __future__ import annotations

import base64
import tempfile
from pathlib import Path

from dotenv import load_dotenv

load_dotenv()  # só facilita rodar localmente com backend/.env — em produção
# (Railway) as variáveis já vêm injetadas no processo, load_dotenv() não faz nada.

from fastapi import Depends, FastAPI, HTTPException
from fastapi.responses import JSONResponse, Response

import danfse
import nfe_distribuicao as nfe_distribuicao_mod
import emissor
import relatorio
from auth import exigir_token_interno
from certificado import carregar_certificado_pfx, limpar_certificado_temporario
from certificado_temp import certificado_temporario
from nfse_client import ClienteNFSeNacional
from petropolis_client import ClientePetropolis, ErroGuiaNaoConsolidada, ErroPetropolis
from schemas import (
    BuscarNotasRequest,
    BuscarNotasResponse,
    CancelamentoOut,
    CancelarNotaRequest,
    CancelarNotaResponse,
    DanfseRequest,
    DiagnosticoBuscaOut,
    EmitirNotaRequest,
    EmitirNotaResponse,
    GuiaIssPetropolisRequest,
    NFeCienciaRequest,
    NFeDanfeRequest,
    NFeDistribuicaoRequest,
    DiagnosticoPetropolisRequest,
    NotaEncontradaOut,
    ParametrosServicoRequest,
    RelatorioFaturamentoRequest,
)
from sefin_nacional_client import ClienteSefinNacional, ErroSefinNacional

app = FastAPI(title="nfse-engine", docs_url=None, redoc_url=None)


@app.get("/health")
def health():
    return {"status": "ok"}


@app.post("/notas/emitir", response_model=EmitirNotaResponse, dependencies=[Depends(exigir_token_interno)])
def emitir_nota(req: EmitirNotaRequest):
    pfx_bytes = base64.b64decode(req.certificado.pfx_base64)
    prestador = emissor.DadosPrestadorEmissao(
        codigo_municipio_ibge=req.prestador.codigo_municipio_ibge,
        cnpj=req.prestador.cnpj,
        ambiente=req.prestador.ambiente,
        inscricao_municipal=req.prestador.inscricao_municipal,
        telefone_emissor=req.prestador.telefone_emissor,
        email_emissor=req.prestador.email_emissor,
        opcao_simples_nacional=req.prestador.opcao_simples_nacional,
        regime_apuracao_simples=req.prestador.regime_apuracao_simples,
        regime_especial_tributacao=req.prestador.regime_especial_tributacao,
        serie_dps=req.prestador.serie_dps,
    )
    try:
        with certificado_temporario(pfx_bytes) as caminho_pfx:
            resultado = emissor.emitir_nota(
                prestador=prestador,
                caminho_pfx_local=caminho_pfx,
                senha_certificado=req.certificado.senha,
                tomador_documento=req.tomador_documento,
                tomador_nome=req.tomador_nome,
                codigo_tributacao_nacional=req.codigo_tributacao_nacional,
                descricao_servico=req.descricao_servico,
                valor_servico=req.valor_servico,
                numero_dps=req.numero_dps,
                data_competencia=req.data_competencia,
                codigo_tributacao_municipal=req.codigo_tributacao_municipal,
                tomador_email=req.tomador_email,
                tomador_telefone=req.tomador_telefone,
                tomador_inscricao_municipal=req.tomador_inscricao_municipal,
                tomador_cep=req.tomador_cep,
                tomador_logradouro=req.tomador_logradouro,
                tomador_numero=req.tomador_numero,
                tomador_complemento=req.tomador_complemento,
                tomador_bairro=req.tomador_bairro,
                tomador_codigo_municipio=req.tomador_codigo_municipio,
                codigo_nbs=req.codigo_nbs,
                tipo_retencao_issqn=req.tipo_retencao_issqn,
                aliquota_issqn_informada=req.aliquota_issqn_informada,
                cst_pis_cofins=req.cst_pis_cofins,
                valor_bc_pis_cofins=req.valor_bc_pis_cofins,
                aliquota_pis=req.aliquota_pis,
                aliquota_cofins=req.aliquota_cofins,
                valor_pis_proprio=req.valor_pis_proprio,
                valor_cofins_proprio=req.valor_cofins_proprio,
                tipo_retencao_pis_cofins=req.tipo_retencao_pis_cofins,
                percentual_total_tributos_federal=req.percentual_total_tributos_federal,
                percentual_total_tributos_estadual=req.percentual_total_tributos_estadual,
                percentual_total_tributos_municipal=req.percentual_total_tributos_municipal,
                percentual_total_tributos_simples=req.percentual_total_tributos_simples,
                valor_retido_inss=req.valor_retido_inss,
                valor_retido_irrf=req.valor_retido_irrf,
                valor_retido_contribuicoes_sociais=req.valor_retido_contribuicoes_sociais,
                ibscbs_cst=req.ibscbs_cst,
                ibscbs_cclasstrib=req.ibscbs_cclasstrib,
                ibscbs_cind_op=req.ibscbs_cind_op,
            )
    except emissor.ErroEmissao as e:
        raise HTTPException(status_code=422, detail=str(e))

    return EmitirNotaResponse(
        sucesso=resultado.sucesso,
        numero_dps=resultado.numero_dps,
        id_dps=resultado.id_dps,
        xml_dps_assinado=resultado.xml_dps_assinado,
        chave_acesso=resultado.chave_acesso,
        xml_nfse=resultado.xml_nfse,
        erros=resultado.erros,
    )


@app.post("/notas/cancelar", response_model=CancelarNotaResponse, dependencies=[Depends(exigir_token_interno)])
def cancelar_nota(req: CancelarNotaRequest):
    pfx_bytes = base64.b64decode(req.certificado.pfx_base64)
    try:
        with certificado_temporario(pfx_bytes) as caminho_pfx:
            resultado = emissor.cancelar_nota(
                ambiente=req.ambiente,
                caminho_pfx_local=caminho_pfx,
                senha_certificado=req.certificado.senha,
                chave_nfse=req.chave_nfse,
                autor_documento=req.autor_documento,
                motivo_codigo=req.motivo_codigo,
                motivo_descricao=req.motivo_descricao,
            )
    except emissor.ErroEmissao as e:
        raise HTTPException(status_code=422, detail=str(e))

    return CancelarNotaResponse(
        sucesso=resultado.sucesso,
        chave_nfse=resultado.chave_nfse,
        xml_evento_assinado=resultado.xml_evento_assinado,
        erros=resultado.erros,
    )


@app.post("/notas/danfse", dependencies=[Depends(exigir_token_interno)])
def gerar_danfse(req: DanfseRequest):
    with tempfile.TemporaryDirectory(prefix="nfse_engine_danfse_") as pasta:
        caminho_pdf = str(Path(pasta) / "danfse.pdf")
        try:
            danfse.gerar_danfse_pdf(req.xml_nfse, caminho_pdf, cancelada=req.cancelada)
        except danfse.ErroDanfse as e:
            raise HTTPException(status_code=422, detail=str(e))
        pdf_bytes = Path(caminho_pdf).read_bytes()
    return Response(content=pdf_bytes, media_type="application/pdf")


@app.post("/notas/buscar", response_model=BuscarNotasResponse, dependencies=[Depends(exigir_token_interno)])
def buscar_notas(req: BuscarNotasRequest):
    pfx_bytes = base64.b64decode(req.certificado.pfx_base64)
    try:
        with certificado_temporario(pfx_bytes) as caminho_pfx:
            with ClienteNFSeNacional(
                caminho_pfx, req.certificado.senha, ambiente=req.ambiente, cnpj_consulta=req.cnpj_consulta,
            ) as cliente:
                notas, ultimo_nsu, diagnostico = cliente.buscar_notas_do_mes(
                    ano=req.ano, mes=req.mes, nsu_inicial=req.nsu_inicial, max_lotes=req.max_lotes,
                    meses_anteriores=req.meses_anteriores,
                )
    except Exception as e:
        raise HTTPException(status_code=422, detail=str(e))

    return BuscarNotasResponse(
        notas=[NotaEncontradaOut(**vars(n)) for n in notas],
        ultimo_nsu=ultimo_nsu,
        cancelamentos=[
            CancelamentoOut(chave_acesso=chave, motivo=motivo)
            for chave, motivo in diagnostico.cancelamentos.items()
        ],
        diagnostico=DiagnosticoBuscaOut(
            total_documentos_vistos=diagnostico.total_documentos_vistos,
            documentos_sem_xml_decodificavel=diagnostico.documentos_sem_xml_decodificavel,
            documentos_sem_data_reconhecida=diagnostico.documentos_sem_data_reconhecida,
            documentos_com_data_fora_do_mes=diagnostico.documentos_com_data_fora_do_mes,
            resumo_texto=diagnostico.resumo_texto(req.ano, req.mes),
        ),
    )


@app.post("/relatorios/faturamento", dependencies=[Depends(exigir_token_interno)])
def gerar_relatorio_faturamento(req: RelatorioFaturamentoRequest):
    with tempfile.TemporaryDirectory(prefix="nfse_engine_relatorio_") as pasta:
        caminho_pdf = str(Path(pasta) / "relatorio.pdf")
        relatorio.gerar_relatorio_pdf(
            caminho_saida=caminho_pdf,
            nome_empresa=req.nome_empresa,
            cnpj_empresa=req.cnpj_empresa,
            ano=req.ano,
            mes=req.mes,
            notas=req.notas,
        )
        pdf_bytes = Path(caminho_pdf).read_bytes()
    return Response(content=pdf_bytes, media_type="application/pdf")


@app.post("/parametros-municipio", dependencies=[Depends(exigir_token_interno)])
def consultar_parametros_servico(req: ParametrosServicoRequest):
    pfx_bytes = base64.b64decode(req.certificado.pfx_base64)
    try:
        with certificado_temporario(pfx_bytes) as caminho_pfx:
            cert_path, key_path = carregar_certificado_pfx(caminho_pfx, req.certificado.senha)
            try:
                with ClienteSefinNacional(cert_path, key_path, ambiente=req.ambiente) as sefin:
                    return sefin.consultar_parametros_servico(req.codigo_municipio, req.codigo_servico)
            finally:
                limpar_certificado_temporario(cert_path, key_path)
    except ErroSefinNacional as e:
        raise HTTPException(status_code=422, detail=str(e))


# A busca de guia de ISS (Nota Carioca) mudou pra um serviço separado —
# ver nota-carioca-service/ na raiz do monorepo. Precisa de um Chromium
# real (Playwright) pra contornar bloqueio de fingerprint TLS do site da
# Prefeitura, dependência pesada demais pra colocar nesse serviço.


def _resposta_guia_pdf(pdf_bytes: bytes, resumo: dict) -> Response:
    return Response(
        content=pdf_bytes,
        media_type="application/pdf",
        headers={
            "X-Valor-Servicos": f"{resumo['valor_servicos']:.2f}",
            "X-Valor-Iss": f"{resumo['valor_iss']:.2f}",
            "X-Servicos-Retidos": f"{resumo.get('servicos_retidos', 0.0):.2f}",
            "X-Iss-Retido": f"{resumo.get('iss_retido', 0.0):.2f}",
        },
    )


@app.post("/petropolis/guia-iss", dependencies=[Depends(exigir_token_interno)])
def buscar_guia_iss_petropolis(req: GuiaIssPetropolisRequest):
    try:
        with ClientePetropolis(req.login, req.senha_md5) as cliente:
            pdf_bytes, resumo = cliente.buscar_guia_iss(req.cnpj, req.competencia, req.cmc)
    except ErroGuiaNaoConsolidada as e:
        # Não é bem um erro — é um estado válido (período ainda aberto).
        # Devolve o resumo pro frontend perguntar se o usuário quer
        # consolidar, em vez de só mostrar uma mensagem de erro.
        return JSONResponse(
            status_code=200,
            content={
                "consolidado": False,
                "mensagem": str(e),
                "valor_servicos": round(e.resumo["valor_servicos"], 2),
                "valor_iss": round(e.resumo["valor_iss"], 2),
                "servicos_retidos": round(e.resumo.get("servicos_retidos", 0.0), 2),
                "iss_retido": round(e.resumo.get("iss_retido", 0.0), 2),
            },
        )
    except ErroPetropolis as e:
        raise HTTPException(status_code=422, detail=str(e))

    return _resposta_guia_pdf(pdf_bytes, resumo)


@app.post("/petropolis/guia-iss-retido", dependencies=[Depends(exigir_token_interno)])
def buscar_guia_iss_retido_petropolis(req: GuiaIssPetropolisRequest):
    """Boleto do ISS retido como tomador (débito ISRSN) — ver
    ClientePetropolis.buscar_guia_iss_retido. Só emite guia de débito já existente."""
    if not req.competencia:
        raise HTTPException(status_code=422, detail="Informe a competência (AAAA-MM).")
    try:
        with ClientePetropolis(req.login, req.senha_md5) as cliente:
            pdf_bytes, valor = cliente.buscar_guia_iss_retido(req.cnpj, req.competencia, req.cmc)
    except ErroPetropolis as e:
        raise HTTPException(status_code=422, detail=str(e))
    return Response(
        content=pdf_bytes,
        media_type="application/pdf",
        headers={"X-Valor-Guia": f"{valor:.2f}"},
    )


@app.post("/petropolis/clientes-contador", dependencies=[Depends(exigir_token_interno)])
def listar_clientes_contador_petropolis():
    """Só leitura — lista (CMC, nome) dos clientes do login único do escritório."""
    try:
        with ClientePetropolis() as cliente:
            clientes = cliente.listar_clientes_contador()
    except ErroPetropolis as e:
        raise HTTPException(status_code=422, detail=str(e))
    return {"clientes": clientes}


@app.post("/petropolis/faturamento", dependencies=[Depends(exigir_token_interno)])
def consultar_faturamento_petropolis(req: GuiaIssPetropolisRequest):
    """Só leitura — ver ClientePetropolis.consultar_faturamento."""
    if not req.competencia:
        raise HTTPException(status_code=422, detail="Informe a competência (AAAA-MM).")
    try:
        with ClientePetropolis(req.login, req.senha_md5) as cliente:
            resumo = cliente.consultar_faturamento(req.cnpj, req.competencia, req.cmc)
    except ErroPetropolis as e:
        raise HTTPException(status_code=422, detail=str(e))
    return {
        "valor_servicos": round(resumo["valor_servicos"], 2),
        "valor_iss": round(resumo["valor_iss"], 2),
        "normal": round(resumo["normal"], 2),
        "retida": round(resumo["retida"], 2),
        "cancelada": round(resumo["cancelada"], 2),
        "linhas": resumo.get("linhas", []),
    }


@app.post("/petropolis/pagamento-iss", dependencies=[Depends(exigir_token_interno)])
def verificar_pagamento_iss_petropolis(req: GuiaIssPetropolisRequest):
    """SÓ LEITURA — a guia de ISS da competência foi paga?"""
    if not req.competencia:
        raise HTTPException(status_code=422, detail="Informe a competência (AAAA-MM).")
    try:
        with ClientePetropolis(req.login, req.senha_md5) as cliente:
            return cliente.verificar_pagamento_iss(req.cnpj, req.competencia, req.cmc)
    except ErroPetropolis as e:
        raise HTTPException(status_code=422, detail=str(e))


@app.post("/petropolis/diagnostico", dependencies=[Depends(exigir_token_interno)])
def diagnosticar_petropolis(req: DiagnosticoPetropolisRequest):
    """SÓ LEITURA — descreve uma página do ISS de Petrópolis (lista fixa,
    só GET) pra achar onde o site mostra a guia paga."""
    try:
        with ClientePetropolis(req.login, req.senha_md5) as cliente:
            return cliente.diagnosticar(req.cnpj, req.cmc, req.pagina, req.params or {})
    except ErroPetropolis as e:
        raise HTTPException(status_code=422, detail=str(e))


@app.post("/petropolis/consolidar-e-emitir-guia", dependencies=[Depends(exigir_token_interno)])
def consolidar_e_emitir_guia_petropolis(req: GuiaIssPetropolisRequest):
    try:
        with ClientePetropolis(req.login, req.senha_md5) as cliente:
            pdf_bytes, resumo = cliente.consolidar_e_buscar_guia(req.cnpj, req.competencia, req.cmc)
    except ErroPetropolis as e:
        raise HTTPException(status_code=422, detail=str(e))

    return _resposta_guia_pdf(pdf_bytes, resumo)


# ---------------------------------------------------------------------------
# NF-e de compra (modelo 55) — Distribuição DF-e + Ciência da Operação
# ---------------------------------------------------------------------------


@app.post("/nfe/distribuicao", dependencies=[Depends(exigir_token_interno)])
def nfe_distribuicao(req: NFeDistribuicaoRequest):
    pfx_bytes = base64.b64decode(req.certificado.pfx_base64)
    try:
        with certificado_temporario(pfx_bytes) as caminho_pfx:
            r = nfe_distribuicao_mod.distribuir(
                caminho_pfx, req.certificado.senha, req.cnpj, req.uf, req.ult_nsu, req.max_chamadas,
            )
    except Exception as e:
        raise HTTPException(status_code=422, detail=f"{type(e).__name__}: {e}")
    return vars(r)


@app.post("/nfe/ciencia", dependencies=[Depends(exigir_token_interno)])
def nfe_ciencia(req: NFeCienciaRequest):
    chaves = [c for c in (req.chaves or []) if len(c) == 44 and c.isdigit()]
    if not chaves:
        return {"resultados": []}
    pfx_bytes = base64.b64decode(req.certificado.pfx_base64)
    try:
        with certificado_temporario(pfx_bytes) as caminho_pfx:
            resultados = nfe_distribuicao_mod.dar_ciencia(caminho_pfx, req.certificado.senha, req.cnpj, chaves)
    except Exception as e:
        raise HTTPException(status_code=422, detail=f"{type(e).__name__}: {e}")
    return {"resultados": resultados}


@app.post("/nfe/danfe", dependencies=[Depends(exigir_token_interno)])
def nfe_danfe(req: NFeDanfeRequest):
    """DANFE no layout oficial (biblioteca BrazilFiscalReport, LGPL)."""
    from brazilfiscalreport.danfe import Danfe

    try:
        with tempfile.TemporaryDirectory(prefix="nfe_danfe_") as pasta:
            caminho = str(Path(pasta) / "danfe.pdf")
            Danfe(xml=req.xml).output(caminho)
            pdf_bytes = Path(caminho).read_bytes()
    except Exception as e:
        raise HTTPException(status_code=422, detail=f"Não foi possível gerar o DANFE: {e}")
    return Response(content=pdf_bytes, media_type="application/pdf")
