import Link from "next/link";
import { Card } from "@/components/ui/Card";
import { temPermissao } from "@/lib/auth";
import { listarRegrasVig } from "@/lib/vigilancia";
import { CFG, descreverRegra, type TipoCiclo } from "@/lib/vigilancia-regras";
import { RegraForm } from "./RegraForm";

export async function PaginaCalendarios({ tipo }: { tipo: TipoCiclo }) {
  const cfg = CFG[tipo];
  const [{ municipios }, podeEditar] = await Promise.all([listarRegrasVig(tipo), temPermissao("legalizacao.editar")]);
  const semRegra = municipios.filter((m) => !m.regra).length;
  return (
    <div className="flex flex-col gap-5">
      <div>
        <Link href={cfg.rota} className="text-sm text-foreground/60 hover:underline">
          ← {cfg.nome}
        </Link>
        <h1 className="mt-1 text-xl font-semibold text-foreground">Calendários por município</h1>
        <p className="text-sm text-foreground/60">
          {tipo === "ALVARA"
            ? "Cada município tem a sua regra: indeterminado (o alvará não vence, como no Rio), data fixa, meses após a emissão ou validade própria (a escrita em cada alvará). Ao salvar, quem já tem alvará válido fica em dia e as obrigações abertas ganham o vencimento novo."
            : "Cada município tem a sua regra: data fixa (o mesmo vencimento para todos os clientes) ou meses após a última licença (cada cliente vence numa data). Ao salvar, as obrigações abertas do município ganham o vencimento novo."}
          {semRegra > 0 && ` ${semRegra} município(s) a definir.`}
        </p>
      </div>
      <Card className="divide-y divide-border overflow-hidden">
        {municipios.map((m) => (
          <details key={m.ibge} className="group px-4 py-3" open={false}>
            <summary className="flex cursor-pointer flex-wrap items-center gap-x-6 gap-y-1 text-sm">
              <span className="w-48 font-semibold">
                {m.nome}
                {m.uf ? `-${m.uf}` : ""}
              </span>
              <span className="w-24 text-foreground/60">{m.clientes} cliente(s)</span>
              <span className={m.regra ? "text-foreground/80" : "text-warning"}>{descreverRegra(m.regra)}</span>
              {m.regra?.tem_taxa && <span className="text-xs text-foreground/60">tem taxa</span>}
              {podeEditar && <span className="ml-auto text-xs text-brand group-open:hidden">Editar</span>}
            </summary>
            {podeEditar && (
              <div className="mt-3">
                <RegraForm tipo={tipo} ibge={m.ibge} nome={m.nome} uf={m.uf} regra={m.regra} />
              </div>
            )}
          </details>
        ))}
      </Card>
    </div>
  );
}
