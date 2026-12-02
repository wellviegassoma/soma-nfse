import { notFound } from "next/navigation";
import { requirePermissao, isSomaStaff } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { Card } from "@/components/ui/Card";
import { Alert } from "@/components/ui/Alert";
import { CadastrarEmpresaForm } from "./CadastrarEmpresaForm";

export const metadata = { title: "Cadastrar empresa — Legalização" };

export default async function CadastrarEmpresaPage(
  props: PageProps<"/legalizacao/processos/[processoId]/cadastrar-empresa">,
) {
  const { processoId } = await props.params;
  await requirePermissao("legalizacao.editar");
  const podeCadastrar = await isSomaStaff();

  const supabase = await createClient();
  const { data: processo } = await supabase
    .from("legalizacao_processos")
    .select("id, nome, cnpj, company_id")
    .eq("id", processoId)
    .maybeSingle();
  if (!processo) notFound();

  const { data: empresas } = await supabase
    .from("companies")
    .select("id, legal_name, trade_name, cnpj, codigo_cliente")
    .eq("ativa", true)
    .order("legal_name", { ascending: true });

  // Empresa que já foi cadastrada por outro caminho (Comercial, cadastro
  // manual): procura pelo CNPJ do processo, pelo código do cliente no início
  // do nome ("413 - Fulano") ou pelo nome igual à razão social.
  const normalizar = (t: string) =>
    t.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/\s+/g, " ").trim();
  const cnpjProcesso = processo.cnpj?.replace(/\D/g, "") ?? "";
  const codigoNoNome = processo.nome.match(/^#?\s*(\d{1,5})\s*[-–—]/)?.[1] ?? null;
  const nomeSemCodigo = normalizar(processo.nome.replace(/^#?\s*\d{1,5}\s*[-–—]\s*/, ""));
  const lista = empresas ?? [];
  const empresaExistente =
    (cnpjProcesso && lista.find((e) => e.cnpj?.replace(/\D/g, "") === cnpjProcesso)) ||
    (codigoNoNome &&
      lista.find(
        (e) =>
          e.codigo_cliente &&
          Number(e.codigo_cliente) === Number(codigoNoNome) &&
          (normalizar(e.legal_name) === nomeSemCodigo || normalizar(e.trade_name ?? "") === nomeSemCodigo),
      )) ||
    lista.find((e) => normalizar(e.legal_name) === nomeSemCodigo || normalizar(e.trade_name ?? "") === nomeSemCodigo) ||
    null;

  return (
    <div className="flex flex-col gap-6">
      <h1 className="text-xl font-semibold text-foreground">Cadastrar empresa — {processo.nome}</h1>

      {processo.company_id ? (
        <Alert tone="warning">Esse processo já tem uma empresa vinculada.</Alert>
      ) : empresaExistente ? (
        <Alert tone="warning">
          Encontramos a empresa desse processo já cadastrada:{" "}
          <strong>
            {empresaExistente.codigo_cliente && `#${empresaExistente.codigo_cliente} `}
            {empresaExistente.trade_name || empresaExistente.legal_name}
          </strong>{" "}
          ({empresaExistente.cnpj ?? "sem CNPJ"}) — ela já foi cadastrada por outro caminho. Confira e
          vincule abaixo: a etapa é concluída sem criar outra empresa.
        </Alert>
      ) : (
        <p className="text-sm text-foreground/60">
          Se a empresa já está cadastrada, escolha “Vincular uma empresa já cadastrada”. Criar empresa nova cria
          a empresa de verdade no sistema.
        </p>
      )}

      {!processo.company_id && (
        <Card className="max-w-lg p-6 sm:p-8">
          <CadastrarEmpresaForm
            processo={processo}
            empresaExistente={empresaExistente}
            empresas={lista}
            podeCriar={podeCadastrar}
          />
        </Card>
      )}
    </div>
  );
}
