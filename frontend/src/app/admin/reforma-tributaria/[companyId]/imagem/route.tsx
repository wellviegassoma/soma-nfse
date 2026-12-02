import { ImageResponse } from "next/og";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { autorizarApi } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { carregarBasesReforma } from "@/lib/reforma-tributaria/dados";
import { montarComunicado, type Comunicado } from "@/lib/reforma-tributaria/comunicado";

// Imagem (PNG 1080×1350, formato de post) da análise da Reforma para mandar
// ao cliente pelo WhatsApp. Só existe depois que a análise foi salva — a
// conclusão é a decisão do contador (ver lib/reforma-tributaria/comunicado.ts).

const LARGURA = 1080;
const ALTURA = 1350;

const COR = {
  fundo: "#f5f7fb",
  azul: "#1d4ed8",
  azulEscuro: "#1e3a8a",
  azulClaro: "#dbe6ff",
  texto: "#0f172a",
  cinza: "#64748b",
  linha: "#e2e8f0",
  verde: "#15803d",
  verdeClaro: "#dcfce7",
  amarelo: "#a16207",
  amareloClaro: "#fef3c7",
  branco: "#ffffff",
};

const brl = (v: number) => v.toLocaleString("pt-BR", { style: "currency", currency: "BRL", maximumFractionDigits: 0 });
const MESES = ["jan", "fev", "mar", "abr", "mai", "jun", "jul", "ago", "set", "out", "nov", "dez"];
const mesCurto = (c: string) => {
  const [a, m] = c.split("-");
  return `${MESES[Number(m) - 1]}/${a.slice(2)}`;
};

export async function GET(req: Request, ctx: RouteContext<"/admin/reforma-tributaria/[companyId]/imagem">) {
  const { companyId } = await ctx.params;
  const negado = await autorizarApi("empresas.ver");
  if (negado) return negado;

  // Mesmos percentuais da tela que gerou o texto (custos/b2b na URL, em %).
  const sp = new URL(req.url).searchParams;
  const pctUrl = (v: string | null) => {
    const n = v == null ? NaN : Number(v);
    return Number.isFinite(n) && n >= 0 && n <= 100 ? n / 100 : undefined;
  };
  const supabase = await createClient();
  const [base] = await carregarBasesReforma(supabase, {
    companyId,
    custosCreditaveisPct: pctUrl(sp.get("custos")),
    percentualB2b: pctUrl(sp.get("b2b")),
  });
  const c = base ? montarComunicado(base) : null;
  if (!c) {
    return Response.json({ error: "Salve a análise deste cliente antes de gerar a imagem." }, { status: 404 });
  }

  const [regular, negrito] = await Promise.all([
    readFile(join(process.cwd(), "assets/fonts/LiberationSans-Regular.ttf")),
    readFile(join(process.cwd(), "assets/fonts/LiberationSans-Bold.ttf")),
  ]);
  const logo = new URL("/soma-logo.png", req.url).toString();
  const baixar = new URL(req.url).searchParams.get("download") === "1";

  const resposta = new ImageResponse(<Arte c={c} logo={logo} />, {
    width: LARGURA,
    height: ALTURA,
    fonts: [
      { name: "Sans", data: regular, weight: 400, style: "normal" },
      { name: "Sans", data: negrito, weight: 700, style: "normal" },
    ],
  });
  const headers = new Headers(resposta.headers);
  headers.set("Cache-Control", "no-store");
  if (baixar) {
    const arquivo = `analise-reforma-${c.nome.normalize("NFD").replace(/[^\w]+/g, "-").replace(/^-|-$/g, "").toLowerCase()}.png`;
    headers.set("Content-Disposition", `attachment; filename="${arquivo}"`);
  }
  return new Response(resposta.body, { status: 200, headers });
}

function Arte({ c, logo }: { c: Comunicado; logo: string }) {
  const mudar = c.decisao === "MUDAR";
  const maxOpcao = Math.max(...c.opcoes.map((o) => o.valor), 1);
  const maxMes = Math.max(...c.receitaMensal.map((m) => m.valor), 1);
  const temMeses = c.receitaMensal.some((m) => m.valor > 0);
  const hoje = new Date().toLocaleDateString("pt-BR", { timeZone: "America/Sao_Paulo" });

  return (
    <div
      style={{
        width: "100%",
        height: "100%",
        display: "flex",
        flexDirection: "column",
        background: COR.fundo,
        fontFamily: "Sans",
        color: COR.texto,
        padding: "56px 64px",
      }}
    >
      {/* Cabeçalho */}
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
        <div style={{ display: "flex", alignItems: "center" }}>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={logo} width={84} height={84} alt="" style={{ borderRadius: 18 }} />
          <div style={{ display: "flex", flexDirection: "column", marginLeft: 22 }}>
            <div style={{ fontSize: 30, fontWeight: 700, color: COR.azulEscuro }}>SOMA Contabilidade</div>
            <div style={{ fontSize: 24, color: COR.cinza }}>Análise da Reforma Tributária</div>
          </div>
        </div>
        <div style={{ fontSize: 22, color: COR.cinza }}>{hoje}</div>
      </div>

      {/* Cliente */}
      <div style={{ display: "flex", flexDirection: "column", marginTop: 40 }}>
        <div style={{ fontSize: 48, fontWeight: 700, lineHeight: 1.1 }}>{c.nome}</div>
        <div style={{ fontSize: 24, color: COR.cinza, marginTop: 10 }}>
          {[c.documento, `Hoje: ${c.regimeAtualNome}`].filter(Boolean).join("  ·  ")}
        </div>
      </div>

      {/* Faturamento */}
      <div
        style={{
          display: "flex",
          flexDirection: "column",
          marginTop: 32,
          background: COR.branco,
          borderRadius: 24,
          padding: "28px 32px",
          border: `2px solid ${COR.linha}`,
        }}
      >
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-end" }}>
          <div style={{ fontSize: 24, color: COR.cinza }}>Faturamento dos últimos 12 meses</div>
          <div style={{ fontSize: 40, fontWeight: 700, color: COR.azulEscuro }}>{brl(c.receita12m)}</div>
        </div>
        {temMeses && (
          <div style={{ display: "flex", alignItems: "flex-end", height: 150, marginTop: 22 }}>
            {c.receitaMensal.map((m) => (
              <div
                key={m.competencia}
                style={{ display: "flex", flexDirection: "column", alignItems: "center", flex: 1, margin: "0 5px" }}
              >
                <div
                  style={{
                    width: "100%",
                    height: Math.max(4, Math.round((m.valor / maxMes) * 118)),
                    background: COR.azul,
                    borderRadius: 6,
                  }}
                />
                <div style={{ fontSize: 15, color: COR.cinza, marginTop: 8 }}>{mesCurto(m.competencia)}</div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Comparação */}
      <div
        style={{
          display: "flex",
          flexDirection: "column",
          marginTop: 28,
          background: COR.branco,
          borderRadius: 24,
          padding: "28px 32px",
          border: `2px solid ${COR.linha}`,
        }}
      >
        <div style={{ fontSize: 24, color: COR.cinza }}>
          {c.metrica === "imposto"
            ? `Impostos estimados por ano em ${c.ano}, com CBS e IBS`
            : `Quanto fica com você por ano em ${c.ano}, depois dos impostos`}
        </div>
        {c.opcoes.map((o) => {
          const cor = o.escolhida ? (mudar ? "#f59e0b" : COR.verde) : o.atual ? COR.azul : "#94a3b8";
          return (
            <div key={o.id} style={{ display: "flex", flexDirection: "column", marginTop: 20 }}>
              <div style={{ display: "flex", justifyContent: "space-between", fontSize: 25 }}>
                <div style={{ display: "flex", fontWeight: o.escolhida ? 700 : 400 }}>
                  {o.nome}
                  {o.atual ? <span style={{ color: COR.cinza, fontWeight: 400, marginLeft: 10 }}>(atual)</span> : null}
                </div>
                <div style={{ fontWeight: 700 }}>{brl(o.valor)}</div>
              </div>
              <div style={{ display: "flex", height: 22, marginTop: 8, background: "#eef2f7", borderRadius: 11 }}>
                <div
                  style={{
                    width: `${Math.max(3, (o.valor / maxOpcao) * 100)}%`,
                    background: cor,
                    borderRadius: 11,
                  }}
                />
              </div>
            </div>
          );
        })}
      </div>

      {/* Conclusão */}
      <div
        style={{
          display: "flex",
          flexDirection: "column",
          marginTop: 28,
          borderRadius: 24,
          padding: "30px 34px",
          background: mudar ? COR.amareloClaro : COR.verdeClaro,
          border: `3px solid ${mudar ? "#facc15" : "#4ade80"}`,
        }}
      >
        <div style={{ fontSize: 24, fontWeight: 700, color: mudar ? COR.amarelo : COR.verde, letterSpacing: 2 }}>
          CONCLUSÃO DA ANÁLISE
        </div>
        <div style={{ fontSize: 38, fontWeight: 700, marginTop: 10, lineHeight: 1.2 }}>
          {mudar
            ? c.pessoaFisica
              ? `Recomendamos ${c.destinoNome}`
              : `Recomendamos mudar para o ${c.destinoNome}`
            : c.pessoaFisica
              ? "Recomendamos continuar como pessoa física"
              : `Recomendamos manter o ${c.regimeAtualNome}`}
        </div>
        <div style={{ fontSize: 26, marginTop: 10, color: COR.texto }}>
          {mudar
            ? c.ganhoAno
              ? `${c.pessoaFisica ? "Cerca de" : "Economia estimada de"} ${brl(c.ganhoAno)} por ano${c.pessoaFisica ? " a mais com você" : ""}`
              : "Vamos conversar para explicar os detalhes da mudança"
            : "É a opção mais vantajosa hoje — não é preciso mudar nada"}
        </div>
      </div>

      {/* Rodapé */}
      <div style={{ display: "flex", marginTop: "auto", fontSize: 18, color: COR.cinza, lineHeight: 1.4 }}>
        Simulação com base na LC 214/2025 e no faturamento registrado.
        {c.aliquotaEstimada ? ` Alíquotas de ${c.ano} ainda estimadas.` : ""} Valores aproximados, sujeitos a revisão.
      </div>
    </div>
  );
}
