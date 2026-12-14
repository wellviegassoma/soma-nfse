// Etiqueta de cada item de NF-e de compra (e da nota inteira).
//
// Atenção: o CFOP que vem na NF-e é o do FORNECEDOR (5102/6102 = venda), não
// o de entrada do cliente — ele não diz se a compra foi para o imobilizado.
// Por isso a regra olha o NCM (o que é o produto) e o valor unitário:
//
//   IMOBILIZADO  NCM de bem durável (máquina, equipamento médico/odontológico,
//                informática, móvel, ar-condicionado, veículo…) com valor
//                unitário ≥ R$ 1.200 (abaixo disso pode ir direto para despesa,
//                RIR/2018 art. 313).
//   VERIFICAR    valor unitário ≥ R$ 1.200 com NCM que não é de bem durável
//                típico — alguém precisa olhar.
//   CONSUMO      o resto das compras: material de consumo, insumo, mercadoria,
//                bem durável barato.
//   OUTROS       remessas, comodato, bonificação, demonstração, conserto,
//                devolução — não são compra.

export type ClasseItem = "IMOBILIZADO" | "VERIFICAR" | "CONSUMO" | "OUTROS";
export type ClasseNota = ClasseItem | "SEM_ITENS";

export const LIMITE_IMOBILIZADO = 1200;

// Prefixos de NCM de bens duráveis. Fora de propósito: consumíveis dentro
// desses capítulos (seringas/agulhas 9018.31/32, pilhas 8506, lâmpadas 8539,
// fios 8544, tomadas 8536) não estão na lista.
const NCM_DURAVEL = [
  "8415", // ar-condicionado
  "8418", // refrigerador, freezer
  "8419", // autoclave, esterilizador, aquecedor
  "8421", // purificador, filtro, centrífuga
  "8422", "8423", "8424", "8428",
  "8443", // impressora, multifuncional
  "8450", "8451",
  "8467", // ferramenta
  "8470", "8471", "8472", // computador, notebook, calculadora
  "8479", // máquina com função própria
  "8508", "8509", "8516",
  "8517", // telefone, celular, roteador
  "8518", "8519", "8521", "8525", "8526", "8527", "8528", // áudio, vídeo, monitor, TV
  "8531", // alarme
  "8543",
  "8701", "8702", "8703", "8704", "8711", "8716", // veículos
  "9006", "9011", "9012", // câmera, microscópio
  "901811", "901812", "901813", "901814", "901819", "901820", // eletrodiagnóstico, US, RM, UV
  "901841", "901849", // equipo e aparelhos odontológicos
  "901850", "901890", // instrumentos e aparelhos médicos
  "9019", // mecanoterapia, fisioterapia, oxigenoterapia
  "9020", "9021", "9022", // raio-X
  "9025", "9026", "9027", "9031", "9032",
  "9401", "9402", "9403", // móveis, mobiliário médico
  "9405", // luminária
  "9504",
];

// CFOP do fornecedor que não representa compra.
function cfopNaoECompra(cfop: string): boolean {
  const c = cfop.replace(/\D/g, "");
  if (c.length !== 4) return false;
  const resto = c.slice(1);
  // 5.2xx/6.2xx devoluções; 5.9xx/6.9xx remessas (bonificação 910, comodato
  // 908/909, demonstração 912/913, conserto 915/916, outras 949…)
  if (resto.startsWith("2") || resto.startsWith("9")) return true;
  // 5.4xx de ST e 5.1xx de venda são compra; 5.5xx (venda de ativo do
  // fornecedor) é compra também; 5.6xx crédito de ICMS, 5.3xx serviço de
  // comunicação/energia (energia é despesa, fica em consumo).
  return resto.startsWith("6");
}

export function ehNcmDuravel(ncm: string | null | undefined): boolean {
  const n = (ncm ?? "").replace(/\D/g, "");
  return !!n && NCM_DURAVEL.some((p) => n.startsWith(p));
}

export function classificarItem(item: {
  ncm: string | null;
  cfop: string | null;
  valor_unitario: number | null;
  quantidade?: number | null;
  valor_total?: number | null;
}): { classe: ClasseItem; motivo: string } {
  if (item.cfop && cfopNaoECompra(item.cfop)) {
    return { classe: "OUTROS", motivo: `CFOP ${item.cfop}: remessa, devolução ou bonificação` };
  }
  const unit =
    item.valor_unitario ??
    (item.valor_total != null && item.quantidade ? item.valor_total / item.quantidade : 0);
  const duravel = ehNcmDuravel(item.ncm);
  if (duravel && unit >= LIMITE_IMOBILIZADO) {
    return { classe: "IMOBILIZADO", motivo: `Bem durável (NCM ${item.ncm}) com valor unitário ≥ R$ 1.200` };
  }
  if (unit >= LIMITE_IMOBILIZADO) {
    return { classe: "VERIFICAR", motivo: `Valor unitário ≥ R$ 1.200 (NCM ${item.ncm ?? "—"})` };
  }
  return {
    classe: "CONSUMO",
    motivo: duravel ? "Bem durável abaixo de R$ 1.200 (pode ir para despesa)" : "Material de consumo / mercadoria",
  };
}

const PRIORIDADE: ClasseItem[] = ["IMOBILIZADO", "VERIFICAR", "CONSUMO", "OUTROS"];

export function classeDaNota(classesItens: ClasseItem[]): ClasseNota {
  if (classesItens.length === 0) return "SEM_ITENS";
  for (const c of PRIORIDADE) if (classesItens.includes(c)) return c;
  return "OUTROS";
}

export function classeEfetiva(item: { classe_auto: ClasseItem; classe_manual: ClasseItem | null }): ClasseItem {
  return item.classe_manual ?? item.classe_auto;
}

export const ROTULO_CLASSE: Record<ClasseNota, string> = {
  IMOBILIZADO: "Ativo imobilizado",
  VERIFICAR: "Verificar (valor alto)",
  CONSUMO: "Consumo / mercadoria",
  OUTROS: "Remessa / outros",
  SEM_ITENS: "Aguardando XML",
};

// Cores das etiquetas (Tailwind). Imobilizado em roxo forte para saltar aos olhos.
export const COR_CLASSE: Record<ClasseNota, string> = {
  IMOBILIZADO: "bg-violet-100 text-violet-800 ring-violet-300 dark:bg-violet-500/20 dark:text-violet-200 dark:ring-violet-400/40",
  VERIFICAR: "bg-amber-100 text-amber-800 ring-amber-300 dark:bg-amber-500/20 dark:text-amber-200 dark:ring-amber-400/40",
  CONSUMO: "bg-sky-100 text-sky-800 ring-sky-300 dark:bg-sky-500/20 dark:text-sky-200 dark:ring-sky-400/40",
  OUTROS: "bg-zinc-100 text-zinc-700 ring-zinc-300 dark:bg-zinc-500/20 dark:text-zinc-300 dark:ring-zinc-400/40",
  SEM_ITENS: "bg-white text-zinc-500 ring-zinc-300 dark:bg-transparent dark:text-zinc-400 dark:ring-zinc-500/40",
};
