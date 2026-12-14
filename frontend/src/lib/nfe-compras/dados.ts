import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { buscarTudoPaginado } from "@/lib/supabase/paginacao";
import type { ClasseItem, ClasseNota } from "./classificar";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Db = SupabaseClient<any, any, any>;

export type ItemCompra = {
  id: string;
  nota_id: string;
  numero: number;
  descricao: string | null;
  ncm: string | null;
  cfop: string | null;
  quantidade: number | null;
  unidade: string | null;
  valor_unitario: number | null;
  valor_total: number | null;
  classe_auto: ClasseItem;
  classe_manual: ClasseItem | null;
  motivo_classe: string | null;
};

export type NotaCompra = {
  id: string;
  company_id: string;
  chave: string;
  numero: string | null;
  serie: string | null;
  data_emissao: string | null;
  emitente_cnpj: string | null;
  emitente_nome: string | null;
  emitente_uf: string | null;
  natureza_operacao: string | null;
  valor_produtos: number | null;
  valor_icms_st: number | null;
  valor_ipi: number | null;
  valor_total: number | null;
  situacao: "AUTORIZADA" | "CANCELADA" | "DENEGADA";
  completa: boolean;
  ciencia_estado: "PENDENTE" | "ENVIADA" | "ERRO" | "NAO_SE_APLICA";
  ciencia_erro: string | null;
  classe: ClasseNota;
  conferencia: "PENDENTE" | "CONFERIDA" | "NAO_RECONHECIDA";
  observacao: string | null;
  itens: ItemCompra[];
  empresa?: { legal_name: string; codigo_cliente: string | null } | null;
};

const SELECT_NOTA =
  "id, company_id, chave, numero, serie, data_emissao, emitente_cnpj, emitente_nome, emitente_uf, natureza_operacao, valor_produtos, valor_icms_st, valor_ipi, valor_total, situacao, completa, ciencia_estado, ciencia_erro, classe, conferencia, observacao";

export function proximoMes(competencia: string): string {
  const [a, m] = competencia.split("-").map(Number);
  return m === 12 ? `${a + 1}-01-01` : `${a}-${String(m + 1).padStart(2, "0")}-01`;
}

/** Compras NF-e de uma competência ("YYYY-MM"), de uma empresa ou de todas. */
export async function carregarComprasDoMes(
  db: Db,
  competencia: string,
  companyId?: string,
): Promise<NotaCompra[]> {
  const notas = await buscarTudoPaginado<Omit<NotaCompra, "itens">>((from, to) => {
    let q = db
      .from("nfe_compras")
      .select(`${SELECT_NOTA}, empresa:companies(legal_name, codigo_cliente)`)
      .gte("competencia", `${competencia}-01`)
      .lt("competencia", proximoMes(competencia));
    if (companyId) q = q.eq("company_id", companyId);
    return q.order("data_emissao", { ascending: false }).order("id").range(from, to) as never;
  });
  if (notas.length === 0) return [];

  const ids = notas.map((n) => n.id);
  const itens: ItemCompra[] = [];
  for (let i = 0; i < ids.length; i += 200) {
    const parte = await buscarTudoPaginado<ItemCompra>((from, to) =>
      db
        .from("nfe_compras_itens")
        .select(
          "id, nota_id, numero, descricao, ncm, cfop, quantidade, unidade, valor_unitario, valor_total, classe_auto, classe_manual, motivo_classe",
        )
        .in("nota_id", ids.slice(i, i + 200))
        .order("numero")
        .range(from, to),
    );
    itens.push(...parte);
  }
  const porNota = new Map<string, ItemCompra[]>();
  for (const it of itens) porNota.set(it.nota_id, [...(porNota.get(it.nota_id) ?? []), it]);
  return notas.map((n) => ({ ...n, itens: porNota.get(n.id) ?? [] }));
}

export function totaisCompras(notas: NotaCompra[]) {
  const ativas = notas.filter((n) => n.situacao === "AUTORIZADA");
  const soma = (xs: NotaCompra[]) => xs.reduce((s, n) => s + Number(n.valor_total ?? 0), 0);
  const imob = ativas.filter((n) => n.classe === "IMOBILIZADO");
  const verificar = ativas.filter((n) => n.classe === "VERIFICAR");
  return {
    quantidade: ativas.length,
    total: soma(ativas),
    imobilizado: { quantidade: imob.length, total: soma(imob) },
    verificar: { quantidade: verificar.length, total: soma(verificar) },
    aguardandoXml: ativas.filter((n) => !n.completa).length,
    canceladas: notas.length - ativas.length,
  };
}
