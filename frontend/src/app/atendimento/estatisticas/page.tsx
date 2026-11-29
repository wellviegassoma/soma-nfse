import Link from "next/link";
import { createClient } from "@/lib/supabase/server";

export const metadata = { title: "Atendimento — Estatísticas" };

// Tela das Estatísticas (docs/atendimento-supervisao.md, seção 3). Todo o
// cálculo mora na função SQL atendimento_estatisticas (migration fase_cq).

type LinhaGrupo = {
  chave: string;
  nome: string | null;
  abertos: number;
  fechados: number;
  primeira_resposta_media: number | null;
  primeira_resposta_mediana: number | null;
  atendimento_medio: number | null;
  atendimento_mediana: number | null;
  transferencias_enviadas: number;
};

type Estatisticas = {
  resumo: {
    abertos: number;
    fechados: number;
    transferencias: number;
    sem_resposta: number;
    primeira_resposta_media: number | null;
    primeira_resposta_mediana: number | null;
    atendimento_medio: number | null;
    atendimento_mediana: number | null;
    na_fila_agora: number;
    maior_espera_fila_min: number | null;
  };
  por_dia: { dia: string; abertos: number; fechados: number }[];
  por_departamento: LinhaGrupo[];
  por_atendente: LinhaGrupo[];
};

const DATA = /^\d{4}-\d{2}-\d{2}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MAX_DIAS = 366;

// Categóricas 1 e 2 da paleta validada (skill dataviz): azul e laranja,
// separáveis por daltonismo. O texto nunca usa essas cores.
const COR_ABERTOS = "#2a78d6";
const COR_FECHADOS = "#eb6834";

function hojeSP() {
  return new Date().toLocaleDateString("en-CA", { timeZone: "America/Sao_Paulo" });
}
function somarDias(iso: string, dias: number) {
  const d = new Date(`${iso}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + dias);
  return d.toISOString().slice(0, 10);
}
const diaBr = (iso: string) => iso.split("-").reverse().slice(0, 2).join("/");

// "—", "45 min", "3 h 12 min", "2 d 4 h"
function minutos(valor: number | null) {
  if (valor == null) return "—";
  const m = Math.round(valor);
  if (m < 60) return `${m} min`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h} h ${m % 60} min`;
  return `${Math.floor(h / 24)} d ${h % 24} h`;
}

export default async function EstatisticasPage(props: PageProps<"/atendimento/estatisticas">) {
  const sp = await props.searchParams;
  const texto = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v)?.trim() || null;

  const hoje = hojeSP();
  let ate = texto(sp.ate);
  let de = texto(sp.de);
  ate = ate && DATA.test(ate) ? ate : hoje;
  de = de && DATA.test(de) ? de : somarDias(ate, -29);
  if (de > ate) [de, ate] = [ate, de];
  if (somarDias(de, MAX_DIAS - 1) < ate) de = somarDias(ate, -(MAX_DIAS - 1));
  const departamento = texto(sp.departamento);
  const atendente = texto(sp.atendente);

  const supabase = await createClient();
  const [{ data, error }, { data: departamentos }, { data: atendentesBrutos }] = await Promise.all([
    supabase.rpc("atendimento_estatisticas", {
      p_de: de,
      p_ate: ate,
      p_departamento: departamento && UUID.test(departamento) ? departamento : null,
      p_atendente: atendente && UUID.test(atendente) ? atendente : null,
    }),
    supabase.from("atendimento_departamentos").select("id, nome").order("nome"),
    supabase.from("atendimento_tickets").select("atendente:profiles(id, full_name)").not("atendente_id", "is", null).limit(1000),
  ]);
  if (error) throw new Error(error.message);
  const est = data as Estatisticas;

  const atendentes = new Map<string, string>();
  for (const t of (atendentesBrutos ?? []) as unknown as { atendente: { id: string; full_name: string | null } | null }[]) {
    if (t.atendente) atendentes.set(t.atendente.id, t.atendente.full_name || "Atendente");
  }

  const filtrosAtuais = (novo: Record<string, string>) => {
    const p = new URLSearchParams();
    if (departamento) p.set("departamento", departamento);
    if (atendente) p.set("atendente", atendente);
    for (const [k, v] of Object.entries(novo)) p.set(k, v);
    return `/atendimento/estatisticas?${p}`;
  };
  const inicioMes = `${hoje.slice(0, 8)}01`;
  const atalhos = [
    { rotulo: "Hoje", de: hoje, ate: hoje },
    { rotulo: "7 dias", de: somarDias(hoje, -6), ate: hoje },
    { rotulo: "30 dias", de: somarDias(hoje, -29), ate: hoje },
    { rotulo: "Este mês", de: inicioMes, ate: hoje },
  ];

  const r = est.resumo;
  return (
    <div className="h-full overflow-y-auto">
      <div className="mx-auto max-w-[1232px] px-4 pb-10 pt-10">
        <h1 className="text-[24px] font-semibold text-at-text-strong">Estatísticas de atendimento</h1>

        {/* Filtros numa linha só acima de tudo; GET, então o link guarda o recorte. */}
        <form method="get" className="mt-6 flex flex-wrap items-end gap-3 rounded-[16px] border border-at-border bg-white p-4">
          <div className="flex flex-wrap gap-2">
            {atalhos.map((a) => {
              const ativo = a.de === de && a.ate === ate;
              return (
                <Link
                  key={a.rotulo}
                  href={filtrosAtuais({ de: a.de, ate: a.ate })}
                  className={`flex h-10 items-center rounded-full border px-4 font-semibold ${ativo ? "border-at-pill-active-border bg-at-pill-active-bg text-at-text-strong" : "border-at-border-input bg-white text-at-text"}`}
                >
                  {a.rotulo}
                </Link>
              );
            })}
          </div>
          <Campo rotulo="De">
            <input type="date" name="de" defaultValue={de} className={CLASSE_CAMPO} />
          </Campo>
          <Campo rotulo="Até">
            <input type="date" name="ate" defaultValue={ate} className={CLASSE_CAMPO} />
          </Campo>
          <Campo rotulo="Departamento">
            <select name="departamento" defaultValue={departamento ?? ""} className={CLASSE_CAMPO}>
              <option value="">Todos</option>
              {(departamentos ?? []).map((d) => (
                <option key={d.id} value={d.id}>
                  {d.nome}
                </option>
              ))}
            </select>
          </Campo>
          <Campo rotulo="Atendente">
            <select name="atendente" defaultValue={atendente ?? ""} className={CLASSE_CAMPO}>
              <option value="">Todos</option>
              {[...atendentes].sort((a, b) => a[1].localeCompare(b[1], "pt-BR")).map(([id, nome]) => (
                <option key={id} value={id}>
                  {nome}
                </option>
              ))}
            </select>
          </Campo>
          <button type="submit" className="h-10 rounded-full bg-at-primary px-6 font-semibold text-at-primary-fg">
            Aplicar
          </button>
        </form>

        <p className="mt-3 text-[14px] text-at-text-muted">
          Período de {de.split("-").reverse().join("/")} a {ate.split("-").reverse().join("/")}. Tempos mostram a mediana
          (metade dos chamados levou menos que isso) e, embaixo, a média.
        </p>

        <div className="mt-4 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <Indicador titulo="Chamados abertos" valor={String(r.abertos)} detalhe={`${r.fechados} fechados no período`} />
          <Indicador
            titulo="Tempo até a 1ª resposta"
            valor={minutos(r.primeira_resposta_mediana)}
            detalhe={`média ${minutos(r.primeira_resposta_media)} · ${r.sem_resposta} sem resposta`}
          />
          <Indicador
            titulo="Tempo de atendimento"
            valor={minutos(r.atendimento_mediana)}
            detalhe={`média ${minutos(r.atendimento_medio)} · da abertura ao fechamento`}
          />
          <Indicador
            titulo="Na fila agora"
            valor={String(r.na_fila_agora)}
            detalhe={r.na_fila_agora > 0 ? `maior espera ${minutos(r.maior_espera_fila_min)}` : "ninguém esperando"}
          />
        </div>

        <section className="mt-4 rounded-[16px] border border-at-border bg-white p-6">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 className="text-[16px] font-semibold text-at-text-strong">Chamados por dia</h2>
            <div className="flex items-center gap-4 text-[14px] text-at-text">
              <Legenda cor={COR_ABERTOS} rotulo="Abertos" />
              <Legenda cor={COR_FECHADOS} rotulo="Fechados" />
            </div>
          </div>
          <GraficoPorDia dias={est.por_dia} />
        </section>

        <TabelaGrupo titulo="Por departamento" linhas={est.por_departamento} />
        <TabelaGrupo titulo="Por atendente" linhas={est.por_atendente} />
      </div>
    </div>
  );
}

const CLASSE_CAMPO =
  "h-10 rounded-full border border-at-border-input bg-white px-4 outline-none focus:ring-2 focus:ring-at-primary/20";

function Campo({ rotulo, children }: { rotulo: string; children: React.ReactNode }) {
  return (
    <label className="flex flex-col gap-1">
      <span className="text-[14px] font-medium text-at-text">{rotulo}</span>
      {children}
    </label>
  );
}

function Indicador({ titulo, valor, detalhe }: { titulo: string; valor: string; detalhe: string }) {
  return (
    <div className="rounded-[16px] border border-at-border bg-white p-5">
      <div className="text-[14px] font-medium text-at-text-muted">{titulo}</div>
      <div className="mt-1 text-[28px] font-semibold leading-tight text-at-text-strong">{valor}</div>
      <div className="mt-1 text-[13px] text-at-text-muted">{detalhe}</div>
    </div>
  );
}

function Legenda({ cor, rotulo }: { cor: string; rotulo: string }) {
  return (
    <span className="flex items-center gap-1.5">
      <span className="h-3 w-3 rounded-[3px]" style={{ backgroundColor: cor }} />
      {rotulo}
    </span>
  );
}

// Barras agrupadas por dia, eixo único. Cada dia tem uma área de passagem do
// mouse do tamanho da coluna inteira com o tooltip nativo (<title>), maior que
// as barras finas. A tabela por departamento/atendente é a visão em tabela.
function GraficoPorDia({ dias }: { dias: Estatisticas["por_dia"] }) {
  const largura = 1100;
  const altura = 220;
  const margemEsq = 36;
  const margemBase = 24;
  const areaAltura = altura - margemBase - 8;
  const maximo = Math.max(1, ...dias.map((d) => Math.max(d.abertos, d.fechados)));
  // Escala "redonda" pro eixo: 1, 2, 5, 10, 20, 50...
  const passo = [1, 2, 5, 10, 20, 50, 100, 200, 500, 1000].find((p) => maximo / p <= 4) ?? 1000;
  const topo = Math.ceil(maximo / passo) * passo;
  const coluna = (largura - margemEsq) / Math.max(1, dias.length);
  const barra = Math.max(2, Math.min(16, (coluna - 6) / 2));
  const y = (v: number) => 8 + areaAltura - (v / topo) * areaAltura;
  const mostrarRotuloCada = Math.ceil(dias.length / 15);

  if (dias.every((d) => d.abertos === 0 && d.fechados === 0)) {
    return <p className="py-10 text-center text-at-text-muted">Nenhum chamado no período.</p>;
  }

  return (
    <svg viewBox={`0 0 ${largura} ${altura}`} className="mt-4 w-full" role="img" aria-label="Chamados abertos e fechados por dia">
      {Array.from({ length: topo / passo + 1 }, (_, i) => i * passo).map((v) => (
        <g key={v}>
          <line x1={margemEsq} x2={largura} y1={y(v)} y2={y(v)} stroke="#e5e7eb" strokeWidth={1} />
          <text x={margemEsq - 6} y={y(v) + 4} textAnchor="end" fontSize={11} fill="#6b7280">
            {v}
          </text>
        </g>
      ))}
      {dias.map((d, i) => {
        const x = margemEsq + i * coluna + coluna / 2;
        return (
          <g key={d.dia}>
            <title>{`${diaBr(d.dia)}: ${d.abertos} abertos, ${d.fechados} fechados`}</title>
            <rect x={x - coluna / 2} y={0} width={coluna} height={altura - margemBase} fill="transparent" />
            <rect
              x={x - barra - 1}
              y={y(d.abertos)}
              width={barra}
              height={Math.max(0, y(0) - y(d.abertos))}
              rx={Math.min(4, barra / 2)}
              fill={COR_ABERTOS}
            />
            <rect
              x={x + 1}
              y={y(d.fechados)}
              width={barra}
              height={Math.max(0, y(0) - y(d.fechados))}
              rx={Math.min(4, barra / 2)}
              fill={COR_FECHADOS}
            />
            {i % mostrarRotuloCada === 0 && (
              <text x={x} y={altura - 6} textAnchor="middle" fontSize={11} fill="#6b7280">
                {diaBr(d.dia)}
              </text>
            )}
          </g>
        );
      })}
    </svg>
  );
}

function TabelaGrupo({ titulo, linhas }: { titulo: string; linhas: LinhaGrupo[] }) {
  return (
    <section className="mt-4 overflow-x-auto rounded-[16px] border border-at-border bg-white">
      <h2 className="px-6 pb-2 pt-5 text-[16px] font-semibold text-at-text-strong">{titulo}</h2>
      <table className="w-full min-w-[900px] text-left text-[14px]">
        <thead>
          <tr className="h-10 whitespace-nowrap border-b border-at-border font-medium text-at-text-th">
            <th className="px-6">Nome</th>
            <th className="px-4 text-right">Abertos</th>
            <th className="px-4 text-right">Fechados</th>
            <th className="px-4 text-right">1ª resposta (mediana)</th>
            <th className="px-4 text-right">1ª resposta (média)</th>
            <th className="px-4 text-right">Atendimento (mediana)</th>
            <th className="px-4 text-right">Atendimento (média)</th>
            <th className="px-6 text-right">Transferências</th>
          </tr>
        </thead>
        <tbody>
          {linhas.length === 0 ? (
            <tr>
              <td colSpan={8} className="px-6 py-8 text-center text-at-text-muted">
                Sem chamados no período.
              </td>
            </tr>
          ) : (
            linhas.map((l) => (
              <tr key={l.chave} className="h-[49px] whitespace-nowrap border-b border-at-border last:border-b-0">
                <td className="px-6 font-medium">{l.nome ?? "—"}</td>
                <td className="px-4 text-right tabular-nums">{l.abertos}</td>
                <td className="px-4 text-right tabular-nums">{l.fechados}</td>
                <td className="px-4 text-right tabular-nums">{minutos(l.primeira_resposta_mediana)}</td>
                <td className="px-4 text-right tabular-nums">{minutos(l.primeira_resposta_media)}</td>
                <td className="px-4 text-right tabular-nums">{minutos(l.atendimento_mediana)}</td>
                <td className="px-4 text-right tabular-nums">{minutos(l.atendimento_medio)}</td>
                <td className="px-6 text-right tabular-nums">{l.transferencias_enviadas}</td>
              </tr>
            ))
          )}
        </tbody>
      </table>
    </section>
  );
}
