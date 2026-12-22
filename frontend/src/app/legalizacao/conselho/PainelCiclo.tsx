"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, useTransition, type ReactNode } from "react";
import { upload } from "@vercel/blob/client";
import { cn } from "@/lib/cn";
import { formatarCpfCnpj } from "@/lib/formatters";
import {
  ENVIO_MEIO_LABEL,
  MOTIVOS_PENDENCIA,
  PASSO_INSTRUCAO,
  PASSO_LABEL,
  REDUCAO_PREVIA_LABEL,
  REDUCAO_SITUACAO_LABEL,
  dataBr,
  diasAte,
  rotuloConselho,
  rotuloSigla,
  type Passo,
  type PassoOuFim,
} from "@/lib/conselho-classe-regras";
import {
  confirmarAnalise,
  definirConselhoNaAnalise,
  trocarConselhoNaAnalise,
  dispensar,
  marcarPendencia,
  registrarBoleto,
  registrarCertificado,
  registrarEnvio,
  registrarPagamento,
  registrarReducao,
  resolverPendencia,
  voltarPasso,
  type ResultadoAcao,
} from "@/lib/actions/conselho-classe";
import { Regua } from "./Regua";
import { SeletorSigla } from "./SeletorSigla";

type Arquivo = { url: string; pathname: string; nome: string };

type Detalhe = {
  ciclo: Record<string, unknown> & {
    id: string;
    company_id: string;
    periodo: number;
    passo: PassoOuFim;
    company: { id: string; codigo_cliente: string | null; legal_name: string; cnpj: string | null };
    conselho: {
      id: string;
      sigla: string;
      uf: string;
      nome_outro: string | null;
      inscricao: string | null;
      rt_nome: string | null;
      rt_registro: string | null;
      confirmado_em: string | null;
      justificativa_cnae: string | null;
    } | null;
  };
  eventos: { id: string; acao: string; passo_de: string | null; passo_para: string | null; detalhe: string | null; created_at: string; autor: string | null }[];
  historico: { id: string; periodo: number; passo: string; reducao_situacao: string | null; boleto_valor: number | null; pago_em: string | null; certificado_nome_arquivo: string | null }[];
  calendario: { nome: string | null; vencimento: string; reducao_inicio: string | null; reducao_fim: string | null; link_portal: string | null } | null;
  cofre: { id: string; servico: string; usuario: string | null } | null;
  irmas: { id: string; passo: PassoOuFim; conselho: string }[];
};

const hojeLocal = () => new Date().toLocaleDateString("sv-SE", { timeZone: "America/Sao_Paulo" });
const s = (v: unknown) => (typeof v === "string" ? v : null);

export function PainelCiclo({
  detalhe,
  hoje,
  hrefFechar,
  hrefProximo,
  posicaoFila,
  siglas,
}: {
  siglas: string[];
  detalhe: Detalhe;
  hoje: string;
  hrefFechar: string;
  hrefProximo: string;
  posicaoFila: string | null;
}) {
  const router = useRouter();
  const [pendente, startTransition] = useTransition();
  const [erro, setErro] = useState<string | null>(null);
  const [ok, setOk] = useState<string | null>(null);
  const { ciclo, calendario, cofre } = detalhe;
  const cons = ciclo.conselho;
  const passo = ciclo.passo;
  const pendencia = s(ciclo.pendencia_motivo);
  const empresaHref = `/legalizacao/empresas/${ciclo.company_id}`;

  /** Roda a ação; em sucesso vai para o próximo da fila (ou só recarrega). */
  function executar(fn: () => Promise<ResultadoAcao>, irProximo = true) {
    setErro(null);
    setOk(null);
    startTransition(async () => {
      const r = await fn();
      if (!r.ok) {
        setErro(r.erro);
        return;
      }
      if (irProximo) router.push(hrefProximo);
      else {
        setOk(r.mensagem ?? "Salvo.");
        router.refresh();
      }
    });
  }

  return (
    <aside className="flex flex-col gap-4 self-start rounded-xl border border-border bg-surface p-4 shadow-sm lg:sticky lg:top-20">
      {/* Cabeçalho */}
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          {posicaoFila && <div className="text-[11px] text-foreground/50">Fila · {posicaoFila}</div>}
          <div className="truncate text-base font-semibold text-foreground">
            {ciclo.company.codigo_cliente && <span className="mr-1 text-foreground/40">#{ciclo.company.codigo_cliente}</span>}
            {ciclo.company.legal_name}
          </div>
          <div className="text-xs text-foreground/50">
            {formatarCpfCnpj(ciclo.company.cnpj)} ·{" "}
            {cons ? (
              <>
                <span className="font-medium text-foreground/80">{rotuloConselho(cons)}</span>
                {cons.inscricao ? ` · PJ ${cons.inscricao}` : " · sem nº de inscrição"}
              </>
            ) : (
              "sem conselho"
            )}{" "}
            · {ciclo.periodo}
          </div>
        </div>
        <Link href={hrefFechar} className="rounded-md px-2 py-1 text-sm text-foreground/50 hover:bg-surface-muted" aria-label="Fechar">
          ✕
        </Link>
      </div>

      <Regua passo={passo} pulaReducao={!ciclo.reducao_aplica} pendencia={!!pendencia} grande />

      {detalhe.irmas.length > 0 && (
        <div className="rounded-md border border-border px-3 py-2 text-xs text-foreground/70">
          <span className="font-semibold text-foreground/80">Esta empresa também tem em {ciclo.periodo}:</span>{" "}
          {detalhe.irmas.map((i, n) => (
            <span key={i.id}>
              {n > 0 && " · "}
              <Link href={`/legalizacao/conselho?ano=${ciclo.periodo}&p=todos&item=${i.id}`} className="text-brand hover:underline">
                {i.conselho} ({PASSO_LABEL[i.passo]})
              </Link>
            </span>
          ))}
          {passo === "ANALISE" && (
            <div className="mt-1 text-foreground/50">
              Se este conselho for engano, use &quot;Dispensar este ano&quot; e marque &quot;Tirar do cadastro&quot; (ou &quot;Trocar
              conselho&quot; para o certo: se ele já existir, esta é dispensada como duplicada).
            </div>
          )}
        </div>
      )}

      {pendencia && passo !== "CONCLUIDO" && passo !== "DISPENSADO" && (
        <BlocoPendencia motivo={pendencia} pendente={pendente} onResolver={(obs) => executar(() => resolverPendencia(ciclo.id, obs), false)} />
      )}

      {passo !== "CONCLUIDO" && passo !== "DISPENSADO" && (
        <div className="rounded-lg bg-brand/5 px-3 py-2 text-xs text-foreground/80">
          <span className="font-semibold text-brand">{PASSO_LABEL[passo]}:</span> {PASSO_INSTRUCAO[passo as Passo]}
        </div>
      )}

      {/* Formulário do passo */}
      {passo === "ANALISE" && <PassoAnalise detalhe={detalhe} pendente={pendente} executar={executar} siglas={siglas} />}
      {passo === "REDUCAO" && <PassoReducao detalhe={detalhe} hoje={hoje} pendente={pendente} executar={executar} />}
      {passo === "BOLETO" && <PassoBoleto detalhe={detalhe} pendente={pendente} executar={executar} empresaHref={empresaHref} />}
      {passo === "ENVIO" && <PassoEnvio detalhe={detalhe} pendente={pendente} executar={executar} />}
      {passo === "PAGAMENTO" && <PassoPagamento detalhe={detalhe} pendente={pendente} executar={executar} />}
      {passo === "CERTIFICADO" && <PassoCertificado detalhe={detalhe} pendente={pendente} executar={executar} empresaHref={empresaHref} />}
      {(passo === "CONCLUIDO" || passo === "DISPENSADO") && <Encerrado detalhe={detalhe} />}

      {erro && <div className="rounded-md bg-danger-soft px-3 py-2 text-xs text-danger">{erro}</div>}
      {ok && <div className="rounded-md bg-success-soft px-3 py-2 text-xs text-success">{ok}</div>}

      {/* Ações secundárias */}
      <div className="flex flex-wrap gap-3 border-t border-border pt-3 text-xs">
        {!pendencia && passo !== "CONCLUIDO" && passo !== "DISPENSADO" && (
          <MarcarPendencia pendente={pendente} onMarcar={(m) => executar(() => marcarPendencia(ciclo.id, m), false)} />
        )}
        {passo !== "ANALISE" && (
          <button
            type="button"
            className="text-foreground/50 hover:text-foreground hover:underline"
            onClick={() => {
              const m = prompt("Voltar um passo. Por quê?");
              if (m) executar(() => voltarPasso(ciclo.id, m), false);
            }}
          >
            Voltar um passo
          </button>
        )}
        <Link href={`${empresaHref}/conselho`} className="text-foreground/50 hover:text-foreground hover:underline">
          Conselhos da empresa
        </Link>
        {cofre ? null : (
          <Link href={`${empresaHref}/cofre-senhas`} className="text-foreground/50 hover:text-foreground hover:underline">
            Cofre de senhas
          </Link>
        )}
        {calendario?.link_portal && (
          <a href={calendario.link_portal} target="_blank" rel="noopener noreferrer" className="text-brand hover:underline">
            Portal {calendario.nome ?? ""} ↗
          </a>
        )}
      </div>

      {/* Histórico */}
      {detalhe.historico.length > 0 && (
        <div className="border-t border-border pt-3">
          <div className="mb-1 text-xs font-semibold text-foreground/70">Anos anteriores</div>
          {detalhe.historico.map((h) => (
            <div key={h.id} className="flex justify-between text-xs text-foreground/70">
              <span className="font-medium">{h.periodo}</span>
              <span>
                {PASSO_LABEL[h.passo as PassoOuFim]}
                {h.reducao_situacao ? ` · redução ${REDUCAO_SITUACAO_LABEL[h.reducao_situacao].toLowerCase()}` : ""}
                {h.boleto_valor != null ? ` · R$ ${Number(h.boleto_valor).toLocaleString("pt-BR", { minimumFractionDigits: 2 })}` : ""}
              </span>
            </div>
          ))}
        </div>
      )}

      <div className="border-t border-border pt-3">
        <div className="mb-1 text-xs font-semibold text-foreground/70">O que aconteceu</div>
        <ol className="flex max-h-56 flex-col gap-1.5 overflow-y-auto">
          {detalhe.eventos.map((e) => (
            <li key={e.id} className="text-xs">
              <span className="text-foreground/45">
                {new Date(e.created_at).toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo", dateStyle: "short", timeStyle: "short" })}
              </span>{" "}
              <span className="text-foreground/80">{e.detalhe ?? e.acao}</span>
              {e.autor && <span className="text-foreground/45"> · {e.autor}</span>}
            </li>
          ))}
        </ol>
      </div>
    </aside>
  );
}

// ---------------------------------------------------------------------------

type PropsPasso = {
  detalhe: Detalhe;
  pendente: boolean;
  executar: (fn: () => Promise<ResultadoAcao>, irProximo?: boolean) => void;
};

export function Botoes({ pendente, onSalvar, rotulo = "Salvar e ir para o próximo" }: { pendente: boolean; onSalvar: () => void; rotulo?: string }) {
  return (
    <button
      type="button"
      disabled={pendente}
      onClick={onSalvar}
      className="h-10 w-full rounded-lg bg-brand text-sm font-medium text-brand-foreground hover:bg-brand-hover disabled:opacity-50"
    >
      {pendente ? "Salvando…" : `${rotulo} →`}
    </button>
  );
}

export function Campo({ rotulo, children }: { rotulo: string; children: ReactNode }) {
  return (
    <label className="flex flex-col gap-1 text-xs text-foreground/70">
      <span className="font-medium">{rotulo}</span>
      {children}
    </label>
  );
}

export const inputCls = "h-9 rounded-md border border-border bg-surface px-2 text-sm text-foreground";

export function useUpload(companyId: string, cicloId: string, tipo: string, pasta = "conselho") {
  const [arq, setArq] = useState<Arquivo | null>(null);
  const [subindo, setSubindo] = useState(false);
  const [erro, setErro] = useState<string | null>(null);
  const input = (
    <div className="flex flex-col gap-1">
      <input
        type="file"
        accept="application/pdf,image/jpeg,image/png"
        className="text-xs"
        onChange={async (e) => {
          const f = e.target.files?.[0];
          setArq(null);
          setErro(null);
          if (!f) return;
          setSubindo(true);
          try {
            const b = await upload(`legalizacao/${pasta}/${companyId}/${cicloId}-${tipo}-${f.name}`, f, {
              access: "private",
              handleUploadUrl: "/api/legalizacao/upload",
            });
            setArq({ url: b.url, pathname: b.pathname, nome: f.name });
          } catch (err) {
            setErro(err instanceof Error ? err.message : "Falha no envio do arquivo.");
          } finally {
            setSubindo(false);
          }
        }}
      />
      {subindo && <span className="text-[11px] text-foreground/50">Enviando…</span>}
      {arq && <span className="text-[11px] text-success">✓ {arq.nome}</span>}
      {erro && <span className="text-[11px] text-danger">{erro}</span>}
    </div>
  );
  return { arq, subindo, input };
}

function PassoAnalise({ detalhe, pendente, executar, siglas }: PropsPasso & { siglas: string[] }) {
  const { ciclo } = detalhe;
  const cons = ciclo.conselho;
  const alertas = (ciclo.analise_alertas as string[]) ?? [];
  const sugestao = s(ciclo.analise_sugestao);
  // Nada pré-escolhido: o conselho tem de ser uma escolha consciente (CRM
  // vinha marcado e um clique distraído gravava CRM em empresa sem CRM).
  const [sigla, setSigla] = useState("");
  const [uf, setUf] = useState("RJ");
  const [motivo, setMotivo] = useState(cons ? "" : "Sem atividade que exija conselho de classe");
  const [tirar, setTirar] = useState(false);
  const [modo, setModo] = useState<"confirmar" | "trocar" | "dispensar">(sugestao === "DISPENSAR" ? "dispensar" : "confirmar");
  const [tirarAntigo, setTirarAntigo] = useState(true);
  const escolhido = sigla ? `${rotuloSigla(sigla)}-${uf}` : null;

  return (
    <div className="flex flex-col gap-3">
      <div className="rounded-md border border-border px-3 py-2 text-xs">
        <div className="font-semibold text-foreground/80">
          Sugestão do sistema:{" "}
          <span className={cn(sugestao === "CONFIRMAR" ? "text-success" : sugestao === "DISPENSAR" ? "text-foreground/60" : "text-warning")}>
            {sugestao === "CONFIRMAR" ? "confirmar" : sugestao === "DISPENSAR" ? "dispensar" : "verificar"}
          </span>
        </div>
        {cons?.justificativa_cnae && <div className="text-foreground/60">CNAE: {cons.justificativa_cnae}</div>}
        {alertas.map((a) => (
          <div key={a} className="text-warning">
            ⚠ {a}
          </div>
        ))}
      </div>

      <div className="flex rounded-lg border border-border p-0.5 text-xs">
        {(cons ? (["confirmar", "trocar", "dispensar"] as const) : (["confirmar", "dispensar"] as const)).map((m) => (
          <button
            key={m}
            type="button"
            onClick={() => setModo(m)}
            className={cn("flex-1 rounded-md py-1.5 font-medium", modo === m ? "bg-foreground text-background" : "text-foreground/60")}
          >
            {m === "confirmar" ? (cons ? "Confirmar" : "Precisa de conselho") : m === "trocar" ? "Trocar conselho" : "Dispensar este ano"}
          </button>
        ))}
      </div>

      {modo === "confirmar" && cons && (
        <Botoes pendente={pendente} rotulo={`Confirmar ${rotuloConselho(cons)}`} onSalvar={() => executar(() => confirmarAnalise([ciclo.id]))} />
      )}
      {((modo === "confirmar" && !cons) || modo === "trocar") && (
        <div className="flex flex-col gap-2">
          {modo === "trocar" && cons && (
            <p className="text-xs text-foreground/60">
              Hoje está como <b>{rotuloConselho(cons)}</b>. Escolha o conselho certo:
            </p>
          )}
          <div className="grid grid-cols-[1fr_70px] gap-2">
            <Campo rotulo="Conselho">
              <SeletorSigla siglas={siglas} inicial="" className={inputCls} onChange={setSigla} />
            </Campo>
            <Campo rotulo="UF">
              <input className={inputCls} maxLength={2} value={uf} onChange={(e) => setUf(e.target.value.toUpperCase())} />
            </Campo>
          </div>
          {modo === "trocar" && cons && (
            <label className="flex items-center gap-2 text-xs text-foreground/70">
              <input type="checkbox" checked={tirarAntigo} onChange={(e) => setTirarAntigo(e.target.checked)} />
              Tirar {rotuloConselho(cons)} do cadastro da empresa (não volta a ser sugerido)
            </label>
          )}
          <Botoes
            pendente={pendente}
            rotulo={escolhido ? (modo === "trocar" ? `Trocar para ${escolhido}` : `Definir ${escolhido}`) : "Escolha o conselho"}
            onSalvar={() =>
              executar(() =>
                modo === "trocar" ? trocarConselhoNaAnalise(ciclo.id, sigla, uf, tirarAntigo) : definirConselhoNaAnalise(ciclo.id, sigla, uf),
              )
            }
          />
        </div>
      )}
      {modo === "dispensar" && (
        <div className="flex flex-col gap-2">
          <Campo rotulo="Motivo da dispensa">
            <input className={inputCls} value={motivo} onChange={(e) => setMotivo(e.target.value)} placeholder="Ex.: empresa não exerce mais atividade médica" />
          </Campo>
          {cons && (
            <label className="flex items-center gap-2 text-xs text-foreground/70">
              <input type="checkbox" checked={tirar} onChange={(e) => setTirar(e.target.checked)} />
              Tirar {rotuloConselho(cons)} do cadastro da empresa (não volta a ser sugerido)
            </label>
          )}
          <Botoes pendente={pendente} rotulo="Dispensar" onSalvar={() => executar(() => dispensar([ciclo.id], motivo, tirar))} />
        </div>
      )}
    </div>
  );
}

const REQUISITOS_CREMERJ = [
  "No máximo dois sócios, pelo menos um médico",
  "Só atividade médica, sem exames complementares",
  "Sem filial e sem contratar serviço médico de terceiros (PF ou PJ)",
  "Empresa e sócios médicos sem débito de anos anteriores",
];

function PassoReducao({ detalhe, hoje, pendente, executar }: PropsPasso & { hoje: string }) {
  const { ciclo, calendario } = detalhe;
  const previa = s(ciclo.reducao_previa);
  const motivos = (ciclo.reducao_previa_motivos as string[]) ?? [];
  const jaPedido = s(ciclo.reducao_situacao) === "PEDIDO";
  const aFazer = s(ciclo.reducao_situacao) === "A_FAZER";
  const [situacao, setSituacao] = useState<string>(jaPedido ? "DEFERIDO" : previa === "NAO_APTA" ? "NAO_APTA" : "PEDIDO");
  const [protocolo, setProtocolo] = useState("");
  const [pedidoEm, setPedidoEm] = useState(hojeLocal());
  const [obs, setObs] = useState("");
  const [checks, setChecks] = useState<boolean[]>(REQUISITOS_CREMERJ.map(() => false));
  const fim = calendario?.reducao_fim ?? null;
  const dias = fim ? diasAte(hoje, fim) : null;

  const opcoes = jaPedido
    ? [
        ["DEFERIDO", "Deferida"],
        ["INDEFERIDO", "Indeferida"],
      ]
    : [
        ["PEDIDO", "Apta — pedido feito"],
        ["A_FAZER", "Apta — ainda não feito"],
        ["NAO_PEDIR", "Apta — não vamos pedir"],
        ["NAO_APTA", "Não apta"],
      ];

  return (
    <div className="flex flex-col gap-3">
      {fim && (
        <div className={cn("rounded-md px-3 py-2 text-xs", dias != null && dias < 0 ? "bg-danger-soft text-danger" : dias != null && dias <= 10 ? "bg-warning-soft text-warning" : "bg-surface-muted text-foreground/70")}>
          Janela do pedido: {dataBr(calendario?.reducao_inicio)} a {dataBr(fim)}
          {dias != null && (dias < 0 ? " · encerrada" : ` · fecha em ${dias} dia(s)`)}
        </div>
      )}
      {jaPedido ? (
        <div className="rounded-md border border-border px-3 py-2 text-xs">
          Pedido feito em {dataBr(s(ciclo.reducao_pedido_em))} · protocolo <b>{s(ciclo.reducao_protocolo)}</b>. Registre o resultado quando sair.
        </div>
      ) : (
        <div className="rounded-md border border-border px-3 py-2 text-xs">
          {aFazer && <div className="mb-2 font-semibold text-warning">Já conferida como apta: falta fazer o pedido de redução.</div>}
          <div className="font-semibold">
            Pré-classificação:{" "}
            <span className={cn(previa === "PROVAVEL_APTA" ? "text-success" : previa === "NAO_APTA" ? "text-danger" : "text-warning")}>
              {previa ? REDUCAO_PREVIA_LABEL[previa] : "—"}
            </span>
          </div>
          <ul className="mt-1 list-disc pl-4 text-foreground/70">
            {motivos.map((m) => (
              <li key={m}>{m}</li>
            ))}
          </ul>
          <div className="mt-2 font-semibold text-foreground/80">Requisitos do CREMERJ (confira):</div>
          {REQUISITOS_CREMERJ.map((r, i) => (
            <label key={r} className="mt-1 flex items-start gap-2">
              <input type="checkbox" className="mt-0.5" checked={checks[i]} onChange={(e) => setChecks((c) => c.map((v, j) => (j === i ? e.target.checked : v)))} />
              <span>{r}</span>
            </label>
          ))}
        </div>
      )}

      <div className="flex flex-col gap-1">
        {opcoes.map(([v, r]) => (
          <label key={v} className="flex items-center gap-2 text-sm">
            <input type="radio" name="situacao" checked={situacao === v} onChange={() => setSituacao(v)} />
            {r}
          </label>
        ))}
      </div>
      {situacao === "PEDIDO" && (
        <div className="grid grid-cols-2 gap-2">
          <Campo rotulo="Protocolo">
            <input className={inputCls} value={protocolo} onChange={(e) => setProtocolo(e.target.value)} />
          </Campo>
          <Campo rotulo="Data do pedido">
            <input type="date" className={inputCls} value={pedidoEm} onChange={(e) => setPedidoEm(e.target.value)} />
          </Campo>
        </div>
      )}
      <Campo rotulo={situacao === "NAO_PEDIR" ? "Por que não pedir?" : "Observação (opcional)"}>
        <input className={inputCls} value={obs} onChange={(e) => setObs(e.target.value)} />
      </Campo>
      <Botoes
        pendente={pendente}
        rotulo={situacao === "PEDIDO" ? "Registrar pedido" : "Salvar e ir para o próximo"}
        onSalvar={() =>
          executar(() => registrarReducao(ciclo.id, situacao as "PEDIDO", protocolo, pedidoEm, obs))
        }
      />
      {situacao === "A_FAZER" && (
        <p className="text-[11px] text-foreground/50">A empresa fica neste passo, marcada como apta, até você registrar o pedido.</p>
      )}
      {situacao === "PEDIDO" && (
        <p className="text-[11px] text-foreground/50">Com o pedido feito, a empresa fica neste passo até você registrar se foi deferida ou indeferida.</p>
      )}
    </div>
  );
}

function Acesso({ detalhe, empresaHref }: { detalhe: Detalhe; empresaHref: string }) {
  const { cofre, calendario } = detalhe;
  return (
    <div className="flex flex-col gap-1 rounded-md border border-border px-3 py-2 text-xs">
      {calendario?.link_portal && (
        <a href={calendario.link_portal} target="_blank" rel="noopener noreferrer" className="font-medium text-brand hover:underline">
          Abrir portal {calendario.nome ?? ""} ↗
        </a>
      )}
      {cofre ? (
        <span>
          Acesso no cofre: <b>{cofre.servico}</b>
          {cofre.usuario ? ` · usuário ${cofre.usuario}` : ""} ·{" "}
          <Link href={`${empresaHref}/cofre-senhas`} className="text-brand hover:underline">
            ver senha
          </Link>
        </span>
      ) : (
        <span className="text-warning">
          Sem acesso ligado ao conselho.{" "}
          <Link href={`${empresaHref}/conselho`} className="underline">
            Ligar um acesso do cofre
          </Link>{" "}
          ou marque pendência &quot;Sem acesso ao portal&quot;.
        </span>
      )}
    </div>
  );
}

function PassoBoleto({ detalhe, pendente, executar, empresaHref }: PropsPasso & { empresaHref: string }) {
  const { ciclo, calendario } = detalhe;
  const up = useUpload(ciclo.company_id, ciclo.id, "boleto");
  const [valor, setValor] = useState("");
  const [venc, setVenc] = useState(calendario?.vencimento ?? "");
  const red = s(ciclo.reducao_situacao);
  return (
    <div className="flex flex-col gap-3">
      <Acesso detalhe={detalhe} empresaHref={empresaHref} />
      {red && <div className="text-xs text-foreground/60">Redução: {REDUCAO_SITUACAO_LABEL[red]} — confira se o boleto já veio com o valor certo.</div>}
      <Campo rotulo="Boleto (PDF ou imagem)">{up.input}</Campo>
      <div className="grid grid-cols-2 gap-2">
        <Campo rotulo="Valor (R$)">
          <input className={inputCls} inputMode="decimal" value={valor} onChange={(e) => setValor(e.target.value)} placeholder="1.180,00" />
        </Campo>
        <Campo rotulo="Vencimento">
          <input type="date" className={inputCls} value={venc} onChange={(e) => setVenc(e.target.value)} />
        </Campo>
      </div>
      <Botoes
        pendente={pendente || up.subindo}
        onSalvar={() => {
          const v = Number(valor.replace(/\./g, "").replace(",", "."));
          executar(() =>
            up.arq ? registrarBoleto(ciclo.id, v, venc, up.arq) : Promise.resolve({ ok: false, erro: "Anexe o boleto." } as ResultadoAcao),
          );
        }}
      />
    </div>
  );
}

function PassoEnvio({ detalhe, pendente, executar }: PropsPasso) {
  const { ciclo } = detalhe;
  const [meio, setMeio] = useState("ECONTADOR");
  const [quando, setQuando] = useState(hojeLocal());
  return (
    <div className="flex flex-col gap-3">
      <a href={`/api/legalizacao/conselho/${ciclo.id}/boleto`} target="_blank" className="text-xs font-medium text-brand hover:underline">
        Abrir o boleto ({s(ciclo.boleto_nome_arquivo)}) ↗
      </a>
      <div className="grid grid-cols-2 gap-2">
        <Campo rotulo="Enviado por">
          <select className={inputCls} value={meio} onChange={(e) => setMeio(e.target.value)}>
            {Object.entries(ENVIO_MEIO_LABEL).map(([k, v]) => (
              <option key={k} value={k}>
                {v}
              </option>
            ))}
          </select>
        </Campo>
        <Campo rotulo="Data">
          <input type="date" className={inputCls} value={quando} onChange={(e) => setQuando(e.target.value)} />
        </Campo>
      </div>
      <Botoes pendente={pendente} onSalvar={() => executar(() => registrarEnvio([ciclo.id], quando, meio))} />
    </div>
  );
}

function PassoPagamento({ detalhe, pendente, executar }: PropsPasso) {
  const { ciclo } = detalhe;
  const up = useUpload(ciclo.company_id, ciclo.id, "comprovante");
  const [quando, setQuando] = useState(hojeLocal());
  return (
    <div className="flex flex-col gap-3">
      <div className="text-xs text-foreground/70">
        Boleto de R$ {Number(ciclo.boleto_valor ?? 0).toLocaleString("pt-BR", { minimumFractionDigits: 2 })}, vence{" "}
        {dataBr(s(ciclo.boleto_vencimento))}. Enviado em {dataBr(s(ciclo.enviado_em))}.
      </div>
      <Campo rotulo="Pago em">
        <input type="date" className={inputCls} value={quando} onChange={(e) => setQuando(e.target.value)} />
      </Campo>
      <Campo rotulo="Comprovante (opcional)">{up.input}</Campo>
      <Botoes pendente={pendente || up.subindo} onSalvar={() => executar(() => registrarPagamento(ciclo.id, quando, up.arq))} />
    </div>
  );
}

function PassoCertificado({ detalhe, pendente, executar, empresaHref }: PropsPasso & { empresaHref: string }) {
  const { ciclo } = detalhe;
  const up = useUpload(ciclo.company_id, ciclo.id, "certificado");
  const [validade, setValidade] = useState("");
  return (
    <div className="flex flex-col gap-3">
      <Acesso detalhe={detalhe} empresaHref={empresaHref} />
      <Campo rotulo="Certificado de regularidade do ano">{up.input}</Campo>
      <Campo rotulo="Válido até (se constar)">
        <input type="date" className={inputCls} value={validade} onChange={(e) => setValidade(e.target.value)} />
      </Campo>
      <Botoes
        pendente={pendente || up.subindo}
        rotulo="Concluir"
        onSalvar={() =>
          executar(() =>
            up.arq
              ? registrarCertificado(ciclo.id, validade, up.arq)
              : Promise.resolve({ ok: false, erro: "Anexe o certificado: sem ele a obrigação não fica concluída." } as ResultadoAcao),
          )
        }
      />
    </div>
  );
}

function Encerrado({ detalhe }: { detalhe: Detalhe }) {
  const { ciclo } = detalhe;
  if (ciclo.passo === "DISPENSADO") {
    return <div className="rounded-md bg-surface-muted px-3 py-2 text-xs">Dispensada: {s(ciclo.dispensa_motivo)}</div>;
  }
  const links: [string, string | null][] = [
    ["boleto", s(ciclo.boleto_nome_arquivo)],
    ["comprovante", s(ciclo.comprovante_nome_arquivo)],
    ["certificado", s(ciclo.certificado_nome_arquivo)],
  ];
  return (
    <div className="flex flex-col gap-1 rounded-md bg-success-soft px-3 py-2 text-xs text-success">
      <span className="font-semibold">Concluída em {dataBr(s(ciclo.concluido_em))}</span>
      {links
        .filter(([, n]) => n)
        .map(([k, n]) => (
          <a key={k} href={`/api/legalizacao/conselho/${ciclo.id}/${k}`} target="_blank" className="underline">
            {k[0].toUpperCase() + k.slice(1)}: {n}
          </a>
        ))}
    </div>
  );
}

export function BlocoPendencia({ motivo, pendente, onResolver }: { motivo: string; pendente: boolean; onResolver: (obs: string) => void }) {
  const [obs, setObs] = useState("");
  return (
    <div className="flex flex-col gap-2 rounded-md bg-danger-soft px-3 py-2 text-xs text-danger">
      <span className="font-semibold">Pendência: {motivo}</span>
      <div className="flex gap-2">
        <input className={cn(inputCls, "h-8 flex-1 text-xs")} placeholder="Como foi resolvida (opcional)" value={obs} onChange={(e) => setObs(e.target.value)} />
        <button type="button" disabled={pendente} onClick={() => onResolver(obs)} className="rounded-md bg-surface px-2 font-medium text-foreground hover:bg-surface-muted">
          Resolver
        </button>
      </div>
    </div>
  );
}

export function MarcarPendencia({
  pendente,
  onMarcar,
  motivos = MOTIVOS_PENDENCIA,
}: {
  pendente: boolean;
  onMarcar: (m: string) => void;
  motivos?: string[];
}) {
  const [aberto, setAberto] = useState(false);
  const [motivo, setMotivo] = useState(motivos[0]);
  const [outro, setOutro] = useState("");
  if (!aberto)
    return (
      <button type="button" className="font-medium text-danger hover:underline" onClick={() => setAberto(true)}>
        Marcar pendência
      </button>
    );
  return (
    <div className="flex w-full flex-col gap-2 rounded-md border border-danger/30 p-2">
      <select className={inputCls} value={motivo} onChange={(e) => setMotivo(e.target.value)}>
        {[...motivos, "Outro"].map((m) => (
          <option key={m}>{m}</option>
        ))}
      </select>
      {motivo === "Outro" && <input className={inputCls} placeholder="Qual?" value={outro} onChange={(e) => setOutro(e.target.value)} />}
      <div className="flex gap-2">
        <button
          type="button"
          disabled={pendente}
          className="rounded-md bg-danger px-3 py-1.5 font-medium text-white"
          onClick={() => onMarcar(motivo === "Outro" ? outro : motivo)}
        >
          Marcar
        </button>
        <button type="button" className="text-foreground/50" onClick={() => setAberto(false)}>
          Cancelar
        </button>
      </div>
    </div>
  );
}
