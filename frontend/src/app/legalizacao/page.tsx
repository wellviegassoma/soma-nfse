import Link from "next/link";
import { createClient } from "@/lib/supabase/server";
import { Card } from "@/components/ui/Card";
import { BuscaRapidaEmpresa } from "@/components/BuscaRapidaEmpresa";
import { cn } from "@/lib/cn";
import { carregarVisaoGeral, type ResumoAba } from "@/lib/legalizacao-visao";
import { diasAte } from "@/lib/conselho-classe-regras";

export const metadata = { title: "Legalização — Visão geral" };

const DIAS_LIMITE = 45;
type CertificadoVencendo = { company_id: string; expires_at: string };

// Visão geral (21/12/2026): o que precisa de atenção hoje + um painel por aba
// (Conselho, Vigilância, Alvará, CNES), Processos e SEI. Substitui as contagens
// do modelo antigo de "documentos" (Alvarás e licenças / Renovações).
export default async function LegalizacaoPage() {
  const supabase = await createClient();
  const [visao, { data: empresas }, { data: certificados }] = await Promise.all([
    carregarVisaoGeral(),
    supabase.from("companies").select("id, legal_name, trade_name, codigo_cliente").order("legal_name"),
    supabase.rpc("certificados_vencendo_legalizacao") as unknown as Promise<{ data: CertificadoVencendo[] | null }>,
  ]);
  const nome = new Map(
    (empresas ?? []).map((e) => [e.id as string, `${e.codigo_cliente ? `#${e.codigo_cliente} ` : ""}${e.trade_name || e.legal_name}`]),
  );
  const certs = (certificados ?? [])
    .map((c) => ({ ...c, dias: diasAte(visao.hoje, c.expires_at.slice(0, 10)), empresa: nome.get(c.company_id) ?? "—" }))
    .sort((a, b) => a.dias - b.dias);

  return (
    <div className="flex flex-col gap-6">
      <div>
        <h1 className="text-xl font-semibold text-foreground">Visão geral</h1>
        <p className="text-sm text-foreground/60">Campanha {visao.ano}: o que precisa de atenção hoje e como está cada aba.</p>
      </div>

      <BuscaRapidaEmpresa
        empresas={(empresas ?? []).map((e) => ({ id: e.id, legal_name: e.legal_name, trade_name: e.trade_name, codigo_cliente: e.codigo_cliente }))}
        basePath="/legalizacao/empresas"
        placeholder="Buscar empresa e ver a legalização dela..."
      />

      {/* Precisa de atenção */}
      <Card className="overflow-hidden">
        <div className="border-b border-border px-5 py-3 text-sm font-semibold text-foreground/70">Precisa de atenção</div>
        {visao.atencao.length === 0 ? (
          <div className="p-6 text-center text-sm text-success">Nada urgente: tudo em dia.</div>
        ) : (
          <div className="divide-y divide-border">
            {visao.atencao.map((a) => (
              <Link key={a.texto} href={a.href} className="flex items-center justify-between gap-3 px-5 py-2.5 text-sm hover:bg-surface-muted">
                <span className="flex items-center gap-2">
                  <span className={cn("h-2 w-2 shrink-0 rounded-full", a.tom === "perigo" ? "bg-danger" : "bg-warning")} />
                  {a.texto}
                </span>
                <span className="shrink-0 text-xs font-medium text-brand">Abrir →</span>
              </Link>
            ))}
          </div>
        )}
      </Card>

      {/* Um painel por aba */}
      <div className="grid gap-4 md:grid-cols-2">
        {visao.abas.map((a) => (
          <PainelAba key={a.tipo} a={a} ano={visao.ano} />
        ))}
      </div>

      {/* Processos e SEI */}
      <div className="grid gap-4 md:grid-cols-2">
        <Card className="flex flex-col gap-3 p-5">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-semibold text-foreground">Processos societários</h2>
            <Link href="/legalizacao/processos" className="text-xs font-medium text-brand hover:underline">
              Abrir →
            </Link>
          </div>
          <div className="grid grid-cols-4 gap-2 text-center">
            <Numero rotulo="Abertos" valor={visao.processos.abertos} />
            <Numero rotulo="Abertura" valor={visao.processos.porTipo.ABERTURA} />
            <Numero rotulo="Alteração" valor={visao.processos.porTipo.ALTERACAO} />
            <Numero rotulo="Encerramento" valor={visao.processos.porTipo.ENCERRAMENTO} />
          </div>
          {visao.processos.parados > 0 && (
            <p className="text-xs text-warning">{visao.processos.parados} parado(s) há mais de 15 dias.</p>
          )}
        </Card>
        <Card className="flex flex-col gap-3 p-5">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-semibold text-foreground">SEI (Petrópolis)</h2>
            <Link href="/legalizacao/sei" className="text-xs font-medium text-brand hover:underline">
              Abrir →
            </Link>
          </div>
          <div className="grid grid-cols-4 gap-2 text-center">
            <Numero rotulo="Processos" valor={visao.sei.total} />
            <Numero rotulo="Em andamento" valor={visao.sei.andamento} />
            <Numero rotulo="Em exigência" valor={visao.sei.exigencia} perigo={visao.sei.exigencia > 0} />
            <Numero rotulo="Com novidade" valor={visao.sei.novidades} aviso={visao.sei.novidades > 0} />
          </div>
        </Card>
      </div>

      {/* Certificados digitais (não tem aba própria) */}
      <Card className="overflow-hidden">
        <div className="border-b border-border px-5 py-3 text-sm font-semibold text-foreground/70">
          Certificados digitais vencidos ou vencendo em até {DIAS_LIMITE} dias
        </div>
        {certs.length === 0 ? (
          <div className="p-6 text-center text-sm text-foreground/50">Nenhum certificado vencido ou vencendo nos próximos {DIAS_LIMITE} dias.</div>
        ) : (
          <div className="divide-y divide-border">
            {certs.map((c) => (
              <Link
                key={c.company_id}
                href={`/legalizacao/empresas/${c.company_id}`}
                className="flex items-center justify-between gap-4 px-5 py-2.5 hover:bg-surface-muted"
              >
                <div className="min-w-0">
                  <div className="truncate text-sm font-medium text-foreground">{c.empresa}</div>
                  <div className="text-xs text-foreground/50">Certificado A1 vence em {new Date(c.expires_at).toLocaleDateString("pt-BR")}</div>
                </div>
                <span className={cn("shrink-0 rounded-full px-2 py-1 text-xs font-medium", c.dias < 0 ? "bg-danger/10 text-danger" : "bg-warning/10 text-warning")}>
                  {c.dias < 0 ? `Vencido há ${Math.abs(c.dias)} dia(s)` : `Vence em ${c.dias} dia(s)`}
                </span>
              </Link>
            ))}
          </div>
        )}
      </Card>
    </div>
  );
}

function PainelAba({ a, ano }: { a: ResumoAba; ano: number }) {
  if (!a.total) {
    return (
      <Card className="flex flex-col gap-2 p-5">
        <h2 className="text-sm font-semibold text-foreground">{a.nome}</h2>
        <p className="text-sm text-foreground/60">As obrigações de {ano} ainda não foram geradas.</p>
        <Link href={`${a.rota}/gerar?ano=${ano}`} className="text-xs font-medium text-brand hover:underline">
          Ver a prévia e gerar →
        </Link>
      </Card>
    );
  }
  const ativas = a.total - a.dispensadas;
  const pctAnalise = a.total ? Math.round(((a.total - a.analise) / a.total) * 100) : 0;
  const pctEmDia = ativas ? Math.round((a.emDia / ativas) * 100) : 0;
  return (
    <Card className="flex flex-col gap-3 p-5">
      <div className="flex items-center justify-between">
        <h2 className="text-sm font-semibold text-foreground">{a.nome}</h2>
        <Link href={a.rota} className="text-xs font-medium text-brand hover:underline">
          Abrir →
        </Link>
      </div>
      <div className="grid grid-cols-2 gap-3">
        <Barra rotulo="Análise feita" pct={pctAnalise} detalhe={`${a.total - a.analise} de ${a.total}`} cor="bg-brand" />
        <Barra
          rotulo={a.tipo === "CONSELHO" ? "Concluídas" : "Em dia ou concluídas"}
          pct={pctEmDia}
          detalhe={`${a.emDia} de ${ativas}`}
          cor="bg-success"
        />
      </div>
      <div className="grid grid-cols-4 gap-2 text-center">
        <Numero rotulo="Análise" valor={a.analise} href={a.rota} />
        <Numero rotulo="Em andamento" valor={a.andamento} href={`${a.rota}?p=todos`} />
        <Numero rotulo="Vencidas" valor={a.vencidas} perigo={a.vencidas > 0} href={`${a.rota}?p=todos`} />
        <Numero rotulo="Pendência" valor={a.pendencias} aviso={a.pendencias > 0} href={`${a.rota}?p=pendencia`} />
      </div>
      <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-foreground/55">
        {a.vencendo30 > 0 && <span className="text-warning">{a.vencendo30} vencem em 30 dias</span>}
        <span>{a.dispensadas} dispensada(s)</span>
        {a.aDefinir > 0 && (
          <Link href={`${a.rota}/calendarios`} className="hover:underline">
            {a.aDefinir} em município com calendário a definir
          </Link>
        )}
        {a.fora > 0 && <span className="text-warning">{a.fora} fora da campanha</span>}
      </div>
    </Card>
  );
}

function Barra({ rotulo, pct, detalhe, cor }: { rotulo: string; pct: number; detalhe: string; cor: string }) {
  return (
    <div>
      <div className="flex justify-between text-[11px] text-foreground/60">
        <span>{rotulo}</span>
        <span>
          {detalhe} · {pct}%
        </span>
      </div>
      <div className="mt-1 h-1.5 rounded-full bg-surface-muted">
        <div className={cn("h-1.5 rounded-full", cor)} style={{ width: `${pct}%` }} />
      </div>
    </div>
  );
}

function Numero({ rotulo, valor, perigo, aviso, href }: { rotulo: string; valor: number; perigo?: boolean; aviso?: boolean; href?: string }) {
  const corpo = (
    <div className={cn("rounded-lg px-2 py-2", perigo ? "bg-danger-soft" : aviso ? "bg-warning-soft" : "bg-surface-muted")}>
      <div className={cn("text-lg font-semibold", perigo ? "text-danger" : aviso ? "text-warning" : "text-foreground")}>{valor}</div>
      <div className="text-[11px] text-foreground/60">{rotulo}</div>
    </div>
  );
  return href ? (
    <Link href={href} className="hover:opacity-80">
      {corpo}
    </Link>
  ) : (
    corpo
  );
}
