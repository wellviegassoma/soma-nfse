"""Testes do leiaute da DPS/evento (NT 009 v1.02 × 1.01).

Rodar na pasta backend:  python -m unittest test_leiaute -v

A estrutura 1.02 foi conferida contra os XSDs oficiais de 08/12/2026
(esquemas-xsd-v1.02-20261208.zip, gov.br/nfse) e autorizada na produção
restrita em 12/12/2026; aqui ficam as regras que mudaram, para não
regredirem.
"""

import os
import re
import unittest
from datetime import date, datetime
from unittest import mock

import dps_builder as b
import evento_builder as eb
import leiaute


def _dados(ibs: bool, producao: bool, nbs: bool = True) -> b.DadosDPS:
    trib = b.DadosTributacao(cst_pis_cofins="00", percentual_total_tributos_simples=6.0)
    if ibs:
        trib.ibscbs_cst, trib.ibscbs_cclasstrib, trib.ibscbs_cind_op = "200", "200029", "030101"
    return b.DadosDPS(
        "3303906", "3", 12, datetime(2026, 12, 12, 10, 0), date(2026, 12, 1),
        b.DadosPrestador("12345678000195", inscricao_municipal="123"),
        b.DadosTomador("12345678909", "Fulano"),
        b.DadosServico("040101", "Consulta", 100.0, codigo_nbs="123012200" if nbs else None),
        trib, ambiente_producao=producao,
    )


def _ordem(xml: str, *tags: str) -> list[int]:
    return [xml.index(f"<{t}>") for t in tags]


class TestLeiauteDPS(unittest.TestCase):
    def setUp(self):
        self._env = mock.patch.dict(os.environ, {}, clear=False)
        self._env.start()
        os.environ.pop("NFSE_LEIAUTE_PRODUCAO", None)

    def tearDown(self):
        self._env.stop()

    def test_restrita_sempre_102(self):
        for ibs in (False, True):
            xml, _ = b.gerar_xml_dps(_dados(ibs, producao=False))
            self.assertIn('<DPS versao="1.02"', xml)

    def test_producao_continua_no_leiaute_antigo_por_padrao(self):
        xml, _ = b.gerar_xml_dps(_dados(False, producao=True))
        self.assertIn('<DPS versao="1.00"', xml)
        self.assertNotIn("<finNFSe>", xml)
        xml, _ = b.gerar_xml_dps(_dados(True, producao=True))
        self.assertIn('<DPS versao="1.01"', xml)
        self.assertIn("<gIBSCBS><CST>200</CST>", xml)

    def test_producao_102_por_configuracao(self):
        os.environ["NFSE_LEIAUTE_PRODUCAO"] = "1.02"
        xml, _ = b.gerar_xml_dps(_dados(True, producao=True))
        self.assertIn('<DPS versao="1.02"', xml)
        self.assertEqual(leiaute.url_sefin("producao"), "https://sefin.nfse.gov.br/v2")

    def test_estrutura_102(self):
        xml, _ = b.gerar_xml_dps(_dados(True, producao=False))
        # finNFSe e indDest saem do IBSCBS e vão para infDPS
        a, c = _ordem(xml, "tpEmit", "cLocEmi")
        self.assertLess(a, xml.index("<finNFSe>0</finNFSe>"))
        self.assertLess(xml.index("<finNFSe>0</finNFSe>"), c)
        self.assertLess(xml.index("</toma>"), xml.index("<indDest>0</indDest>"))
        self.assertLess(xml.index("<indDest>0</indDest>"), xml.index("<serv>"))
        ibscbs = xml[xml.index("<IBSCBS>"):]
        self.assertNotIn("finNFSe", ibscbs)
        self.assertNotIn("indDest", ibscbs)
        # CST/cClassTrib direto em <trib>, sem <gIBSCBS>
        self.assertIn("<valores><trib><CST>200</CST><cClassTrib>200029</cClassTrib></trib></valores>", ibscbs)
        # xDescServ depois de cNBS
        n, d = _ordem(xml, "cNBS", "xDescServ")
        self.assertLess(n, d)

    def test_102_sem_ibscbs_ainda_leva_finnfse_e_inddest(self):
        xml, _ = b.gerar_xml_dps(_dados(False, producao=False, nbs=False))
        self.assertIn("<finNFSe>0</finNFSe>", xml)
        self.assertIn("<indDest>0</indDest>", xml)
        self.assertNotIn("<IBSCBS>", xml)

    def test_101_mantem_ordem_antiga_do_cserv(self):
        xml, _ = b.gerar_xml_dps(_dados(False, producao=True))
        d, n = _ordem(xml, "xDescServ", "cNBS")
        self.assertLess(d, n)


class TestEventoCancelamento(unittest.TestCase):
    def _gerar(self, chave: str, producao: bool):
        return eb.gerar_xml_evento_cancelamento(eb.DadosCancelamento(
            chave, "12345678000195", "1", "Erro na emissão da nota", datetime(2026, 12, 12, 10, 0),
            ambiente_producao=producao,
        ))

    def test_chave_alfanumerica_nt009(self):
        chave = "3303906223607717900012200000000000032612000034NA73"
        with mock.patch.dict(os.environ, {"NFSE_LEIAUTE_PRODUCAO": "1.01"}):
            xml, id_pedido = self._gerar(chave, producao=False)
        self.assertIn('versao="1.02"', xml)
        self.assertIn(f"<chNFSe>{chave}</chNFSe>", xml)
        self.assertEqual(id_pedido, f"PRE{chave}101101")

    def test_chave_numerica_antiga_e_versao_producao(self):
        chave = "33039062236077179000122000000000000226110000312345"
        with mock.patch.dict(os.environ, {"NFSE_LEIAUTE_PRODUCAO": "1.01"}):
            xml, _ = self._gerar(chave, producao=True)
        self.assertIn('versao="1.01"', xml)

    def test_chave_invalida(self):
        with self.assertRaises(eb.ErroDadosEvento):
            self._gerar("123", producao=False)
        self.assertTrue(re.fullmatch(r"[0-9A-Z]{50}", eb.normalizar_chave_nfse("3303906223607717900012200000000000032612000034na73")))


if __name__ == "__main__":
    unittest.main()
