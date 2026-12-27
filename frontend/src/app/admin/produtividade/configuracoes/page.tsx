import { requirePermissao } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { Alert } from "@/components/ui/Alert";
import { COLUNAS_CONFIG, CONFIG_PADRAO, type ConfigProdutividade } from "@/lib/produtividade";
import { FormConfiguracao } from "./FormConfiguracao";

export const metadata = { title: "Configurações — Produtividade — Painel SOMA" };

/**
 * Produtividade → Configurações: expediente, almoço previsto, limite de
 * ociosidade e o ritmo dos prints. Cada agente pega a configuração nova no
 * envio seguinte (até 5 minutos), sem reinstalar nada.
 */
export default async function ConfiguracoesPage() {
  await requirePermissao("produtividade.ver");
  const supabase = await createClient();
  const { data, error } = await supabase.from("produtividade_configuracao").select(COLUNAS_CONFIG).maybeSingle();
  if (error) {
    return (
      <Alert>
        Não consegui ler a configuração ({error.message}). Se for a primeira vez, falta aplicar a migration
        <code className="mx-1">20261227150000_fase_ed_produtividade_categorias_prints.sql</code>.
      </Alert>
    );
  }
  const cfg: ConfigProdutividade = { ...CONFIG_PADRAO, ...((data ?? {}) as Partial<ConfigProdutividade>) };
  return (
    <div className="flex flex-col gap-6">
      <div>
        <h1 className="text-xl font-semibold text-foreground">Configurações</h1>
        <p className="text-sm text-foreground/60">Vale para todas as máquinas em até 5 minutos.</p>
      </div>
      <FormConfiguracao inicial={cfg} />
    </div>
  );
}
