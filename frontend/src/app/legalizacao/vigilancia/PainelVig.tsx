"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState, useTransition } from "react";
import { cn } from "@/lib/cn";
import { formatarCpfCnpj } from "@/lib/formatters";
import { dataBr } from "@/lib/conselho-classe-regras";
import { CFG, instrucao, passosDe, rotulosPassos, type PassoVig, type PassoVigOuFim, type TipoCiclo } from "@/lib/vigilancia-regras";
import { ConsultarCnesButton } from "../cnes/ConsultarCnesButton";
import {
  anexarExistente,
  confirmarAnaliseVig,
  marcarEmDia,
  reabrirPorAlteracao,
  registrarEnvioCnes,
  desvincularSeiVig,
  dispensarVig,
  lerLicencaAnexada,
  vincularSeiVig,
  marcarPendenciaVig,
  registrarDocumentos,
  registrarExigencia,
  registrarLicenca,
  registrarProtocolo,
  registrarTaxa,
  resolverPendenciaVig,
  responderExigencia,
  voltarPassoVig,
} from "@/lib/actions/vigilancia";
import { Regua } from "../conselho/Regua";
import { BlocoPendencia, Botoes, Campo, MarcarPendencia, inputCls, useUpload } from "../conselho/PainelCiclo";

type Resultado = { ok: true; mensagem?: string } | { ok: false; erro: string };

type Detalhe = {
  ciclo: Record<string, unknown> & {
    id: string;
    company_id: string;
    periodo: number;
    passo: PassoVigOuFim;
    taxa_aplica: boolean;
    exigencia_aplica: boolean;
    company: { id: string; codigo_cliente: string | null; legal_name: string; person_type: string; cnpj: string | null; cpf: string | null; municipality_name: string | null };
  };
  eventos: { id: string; detalhe: string; created_at: string; autor: string | null }[];
  historico: { id: string; periodo: number; passo: string; licenca_numero: string | null; licenca_emissao: string | null; licenca_validade: string | null; dispensa_motivo: string | null }[];
  sei: { numero: string; situacao: string; ultimo_andamento_em: string | null; ultimo_andamento_texto: string | null } | null;
  seiOpcoes: { id: string; numero: string; tipo: string | null; situacao: string; data: string | null }[];
  alvaras: { cnes: string; numero: string | null; emissao: string | null }[];
  docVigente: { id: string; numero: string | null; data_emissao: string | null; data_vencimento: string | null; nome_arquivo: string } | null;
  cnesEstab: { cnes: string; url: string | null; desativado: boolean; ultima: string | null }[];
};

const MOTIVOS_VIG = [
  "Aguardando documentos do cliente",
  "Aguardando pagamento da taxa",
  "Débito ou pendência no órgão",
  "Vistoria agendada",
  "Endereço ou atividade a confirmar",
];

const s = (v: unknown) => (typeof v === "string" ? v : null);
const hojeLocal = () => new Date().toLocaleDateString("sv-SE", { timeZone: "America/Sao_Paulo" });
const SEI_TEXTO: Record<string, string> = {
  EM_ANDAMENTO: "em andamento",
  EXIGENCIA: "em exigência",
  LICENCA_EMITIDA: "licença emitida",
  CONCLUIDO: "concluído",
};

export function PainelVig({
  tipo,
  detalhe,
  hrefFechar,
  hrefProximo,
  posicaoFila,
}: {
  tipo: TipoCiclo;
  detalhe: Detalhe;
  hrefFechar: string;
  hrefProximo: string;
  posicaoFila: string | null;
}) {
  const router = useRouter();
  const [pendente, startTransition] = useTransition();
  const [erro, setErro] = useState<string | null>(null);
  const [ok, setOk] = useState<string | null>(null);
  const { ciclo } = detalhe;
  const passo = ciclo.passo;
  const cfg = CFG[tipo];
  const PASSO_VIG_LABEL = rotulosPassos(tipo);
  const PASSOS = passosDe(tipo);
  const cnes = tipo === "CNES";
  const pendencia = s(ciclo.pendencia_motivo);
  const pulados = tipo === "CNES" ? [] : [...(ciclo.taxa_aplica ? [] : ["TAXA"]), ...(ciclo.exigencia_aplica ? [] : ["EXIGENCIA"])];

  function executar(fn: () => Promise<Resultado>, irProximo = true) {
    setErro(null);
    setOk(null);
    startTransition(async () => {
      const r = await fn();
      if (!r.ok) return setErro(r.erro);
      if (irProximo) router.push(hrefProximo);
      else {
        setOk(r.mensagem ?? "Salvo.");
        router.refresh();
      }
    });
  }

  const vence = s(ciclo.vence_em);
  return (
    <aside className="flex flex-col gap-4 self-start rounded-xl border border-border bg-surface p-4 shadow-sm lg:sticky lg:top-20">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          {posicaoFila && <div className="text-[11px] text-foreground/50">Fila · {posicaoFila}</div>}
          <div className="truncate text-base font-semibold text-foreground">
            {ciclo.company.codigo_cliente && <span className="mr-1 text-foreground/40">#{ciclo.company.codigo_cliente}</span>}
            {ciclo.company.legal_name}
          </div>
          <div className="text-xs text-foreground/50">
            {ciclo.company.person_type === "PF" ? "PF · " : ""}
            {formatarCpfCnpj(ciclo.company.person_type === "PF" ? ciclo.company.cpf : ciclo.company.cnpj)} · {s(ciclo.municipio_nome) ?? "sem município"} ·{" "}
            {ciclo.periodo}
          </div>
          <div className="mt-1 text-xs">
            {vence ? (
              <span className="font-medium text-foreground/80">Vence {dataBr(vence)}</span>
            ) : (
              <span className="text-warning">Sem vencimento</span>
            )}
            <span className="text-foreground/50"> · {s(ciclo.vencimento_origem)}</span>
          </div>
        </div>
        <Link href={hrefFechar} className="rounded-md px-2 py-1 text-sm text-foreground/50 hover:bg-surface-muted" aria-label="Fechar">
          ✕
        </Link>
      </div>

      <Regua
        passo={passo === "EM_DIA" ? "CONCLUIDO" : passo}
        pendencia={!!pendencia}
        grande
        passos={PASSOS}
        rotulos={PASSO_VIG_LABEL}
        pulados={passo === "EM_DIA" ? [...PASSOS].slice(1) : pulados}
      />

      {cnes && (
        <div className="flex flex-col gap-1 rounded-md border border-border px-3 py-2 text-xs text-foreground/70">
          <div className="flex items-center justify-between gap-2">
            <span className="font-semibold text-foreground/80">No DataSUS</span>
            <ConsultarCnesButton companyId={ciclo.company_id} />
          </div>
          {detalhe.cnesEstab.length === 0 && <span className="text-foreground/50">Nenhum CNES encontrado para este CNPJ/CPF.</span>}
          {detalhe.cnesEstab.map((e) => (
            <span key={e.cnes}>
              {e.url ? (
                <a href={e.url} target="_blank" rel="noopener noreferrer" className="font-medium text-brand hover:underline">
                  CNES {e.cnes} ↗
                </a>
              ) : (
                `CNES ${e.cnes}`
              )}
              {e.ultima && ` · atualizado em ${dataBr(e.ultima)}`}
              {e.desativado && <span className="text-danger"> · desativado</span>}
            </span>
          ))}
          {s(ciclo.cnes_executor) && (
            <span className="text-foreground/50">
              Quem atualiza: {s(ciclo.cnes_executor) === "SOMA" ? "SOMA" : `${s(ciclo.cnes_parceiro) ?? "parceira"} (parceira)`}
            </span>
          )}
        </div>
      )}

      {!cnes && (s(ciclo.municipio_ibge) === "3303906" || detalhe.sei || detalhe.seiOpcoes.length > 0) &&
        passo !== "DISPENSADO" && (
          <ProcessoSei
            detalhe={detalhe}
            pendente={pendente}
            onVincular={(v) => executar(() => vincularSeiVig(ciclo.id, v), false)}
            onDesvincular={() => executar(() => desvincularSeiVig(ciclo.id), false)}
          />
        )}

      {detalhe.alvaras.length > 0 && (
        <div className="flex flex-col gap-1 rounded-md border border-border px-3 py-2 text-xs text-foreground/70">
          {detalhe.alvaras.map((a) => (
            <span key={a.cnes}>
              <span className="font-semibold text-foreground/80">CNES {a.cnes}:</span> alvará {a.numero}
              {a.emissao && ` de ${dataBr(a.emissao)}`}
            </span>
          ))}
        </div>
      )}

      {pendencia && !["CONCLUIDO", "DISPENSADO", "EM_DIA"].includes(passo) && (
        <BlocoPendencia motivo={pendencia} pendente={pendente} onResolver={(obs) => executar(() => resolverPendenciaVig(ciclo.id, obs), false)} />
      )}

      {!["CONCLUIDO", "DISPENSADO", "EM_DIA"].includes(passo) && (
        <div className="rounded-lg bg-brand/5 px-3 py-2 text-xs text-foreground/80">
          <span className="font-semibold text-brand">{PASSO_VIG_LABEL[passo]}:</span> {instrucao(tipo, passo as PassoVig)}
        </div>
      )}

      {passo === "ANALISE" && <Analise tipo={tipo} ciclo={ciclo} pendente={pendente} executar={executar} />}
      {passo === "DOCUMENTOS" && <Documentos ciclo={ciclo} pendente={pendente} executar={executar} />}
      {passo === "TAXA" && <Taxa tipo={tipo} ciclo={ciclo} pendente={pendente} executar={executar} />}
      {passo === "PROTOCOLO" && !cnes && <Protocolo ciclo={ciclo} pendente={pendente} executar={executar} />}
      {passo === "PROTOCOLO" && cnes && <EnvioCnes ciclo={ciclo} pendente={pendente} executar={executar} />}
      {passo === "EXIGENCIA" && <Exigencia ciclo={ciclo} pendente={pendente} executar={executar} />}
      {passo === "LICENCA" && !cnes && <Licenca tipo={tipo} ciclo={ciclo} pendente={pendente} executar={executar} />}
      {passo === "LICENCA" && cnes && (
        <div className="rounded-md border border-border px-3 py-2 text-xs text-foreground/70">
          Atualização enviada em {dataBr(s(ciclo.protocolado_em))}
          {s(ciclo.processo_numero) ? ` (protocolo ${s(ciclo.processo_numero)})` : ""}. Quando o DataSUS mostrar a data nova, a linha volta para Em
          dia sozinha. Para conferir agora, use &quot;Consultar&quot; acima.
        </div>
      )}
      {passo === "EM_DIA" && cnes && (
        <div className="rounded-md bg-success-soft px-3 py-2 text-xs text-success">
          <span className="font-semibold">CNES em dia</span>
          {s(ciclo.vence_em) ? ` — vence em ${dataBr(s(ciclo.vence_em))}. Volta para a fila 30 dias antes.` : ""}
        </div>
      )}
      {passo === "EM_DIA" && !cnes && (
        <div className="rounded-md bg-success-soft px-3 py-2 text-xs text-success">
          <span className="font-semibold">Alvará em dia</span> — {s(ciclo.vencimento_origem) ?? "não vence"}. Sem trabalho este ano, a não ser que
          haja alteração contratual.
        </div>
      )}
      {detalhe.docVigente && passo !== "CONCLUIDO" && (
        <a
          href={`/api/legalizacao/documentos/${detalhe.docVigente.id}?abrir=1`}
          target="_blank"
          rel="noopener noreferrer"
          className="flex items-center justify-between gap-2 rounded-md border border-border px-3 py-2 text-xs hover:bg-surface-muted"
        >
          <span>
            <span className="font-semibold text-foreground/80">{cfg.Doc} atual</span>
            {detalhe.docVigente.numero && <span className="text-foreground/60"> · nº {detalhe.docVigente.numero}</span>}
            {detalhe.docVigente.data_emissao && <span className="text-foreground/60"> · emitid{tipo === "ALVARA" ? "o" : "a"} {dataBr(detalhe.docVigente.data_emissao)}</span>}
            {detalhe.docVigente.data_vencimento && <span className="text-foreground/60"> · vence {dataBr(detalhe.docVigente.data_vencimento)}</span>}
          </span>
          <span className="shrink-0 font-medium text-brand">Abrir ↗</span>
        </a>
      )}
      {tipo === "ALVARA" && ["EM_DIA", "CONCLUIDO", "DISPENSADO"].includes(passo) && (
        <ReabrirAlteracao pendente={pendente} onReabrir={(m) => executar(() => reabrirPorAlteracao(ciclo.id, m), false)} />
      )}
      {passo === "DISPENSADO" && <div className="rounded-md bg-surface-muted px-3 py-2 text-xs">Dispensada: {s(ciclo.dispensa_motivo)}</div>}
      {passo === "CONCLUIDO" && (
        <div className="flex flex-col gap-1 rounded-md bg-success-soft px-3 py-2 text-xs text-success">
          <span className="font-semibold">
            {cfg.Doc} {s(ciclo.licenca_numero) ? `nº ${s(ciclo.licenca_numero)} ` : ""}emitid{tipo === "ALVARA" ? "o" : "a"} em{" "}
            {dataBr(s(ciclo.licenca_emissao))}
            {s(ciclo.licenca_validade) && `, válida até ${dataBr(s(ciclo.licenca_validade))}`}
          </span>
          <a href={`/api/legalizacao/conselho/${ciclo.id}/licenca`} target="_blank" className="underline">
            Abrir {tipo === "ALVARA" ? "o alvará" : "a licença"}
          </a>
        </div>
      )}

      {erro && <div className="rounded-md bg-danger-soft px-3 py-2 text-xs text-danger">{erro}</div>}
      {ok && <div className="rounded-md bg-success-soft px-3 py-2 text-xs text-success">{ok}</div>}

      <div className="flex flex-wrap gap-3 border-t border-border pt-3 text-xs">
        {!pendencia && !["CONCLUIDO", "DISPENSADO", "EM_DIA"].includes(passo) && (
          <MarcarPendencia pendente={pendente} motivos={MOTIVOS_VIG} onMarcar={(m) => executar(() => marcarPendenciaVig(ciclo.id, m), false)} />
        )}
        {passo !== "ANALISE" && (
          <button
            type="button"
            className="text-foreground/50 hover:text-foreground hover:underline"
            onClick={() => {
              const m = prompt("Voltar um passo. Por quê?");
              if (m) executar(() => voltarPassoVig(ciclo.id, m), false);
            }}
          >
            Voltar um passo
          </button>
        )}
        <Link href={`/legalizacao/empresas/${ciclo.company_id}`} className="text-foreground/50 hover:text-foreground hover:underline">
          Ficha do cliente
        </Link>
      </div>

      {detalhe.historico.length > 0 && (
        <div className="border-t border-border pt-3">
          <div className="mb-1 text-xs font-semibold text-foreground/70">Anos anteriores</div>
          {detalhe.historico.map((h) => (
            <div key={h.id} className="flex justify-between text-xs text-foreground/70">
              <span className="font-medium">{h.periodo}</span>
              <span>
                {PASSO_VIG_LABEL[h.passo as PassoVigOuFim]}
                {h.licenca_numero ? ` · nº ${h.licenca_numero}` : ""}
                {h.licenca_validade ? ` · até ${dataBr(h.licenca_validade)}` : ""}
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
              <span className="text-foreground/80">{e.detalhe}</span>
              {e.autor && <span className="text-foreground/45"> · {e.autor}</span>}
            </li>
          ))}
        </ol>
      </div>
    </aside>
  );
}

type PropsPasso = {
  ciclo: Detalhe["ciclo"];
  pendente: boolean;
  executar: (fn: () => Promise<Resultado>, irProximo?: boolean) => void;
};

function Analise({ tipo, ciclo, pendente, executar }: PropsPasso & { tipo: TipoCiclo }) {
  const sugestao = s(ciclo.analise_sugestao);
  const alertas = (ciclo.analise_alertas as string[]) ?? [];
  const alvara = tipo === "ALVARA";
  const [modo, setModo] = useState<"confirmar" | "dispensar" | "emdia">(sugestao === "DISPENSAR" ? "dispensar" : "confirmar");
  const [motivo, setMotivo] = useState(
    sugestao === "DISPENSAR"
      ? alvara
        ? "Não tem estabelecimento próprio"
        : tipo === "CNES"
          ? "Não presta serviço de saúde"
          : "Não exerce atividade sujeita à Vigilância Sanitária"
      : "",
  );
  const [obs, setObs] = useState("");
  return (
    <div className="flex flex-col gap-3">
      <div className="rounded-md border border-border px-3 py-2 text-xs">
        <div className="font-semibold text-foreground/80">
          Sugestão do sistema:{" "}
          <span className={cn(sugestao === "CONFIRMAR" ? "text-success" : sugestao === "DISPENSAR" ? "text-foreground/60" : "text-warning")}>
            {sugestao === "CONFIRMAR" ? "precisa" : sugestao === "DISPENSAR" ? "dispensar" : "verificar"}
          </span>
        </div>
        {alertas.map((a) => (
          <div key={a} className="text-foreground/60">
            {a}
          </div>
        ))}
      </div>
      <div className="flex rounded-lg border border-border p-0.5 text-xs">
        {(alvara ? (["confirmar", "emdia", "dispensar"] as const) : (["confirmar", "dispensar"] as const)).map((m) => (
          <button
            key={m}
            type="button"
            onClick={() => setModo(m)}
            className={cn("flex-1 rounded-md py-1.5 font-medium", modo === m ? "bg-foreground text-background" : "text-foreground/60")}
          >
            {m === "confirmar"
              ? alvara
                ? "Precisa de alvará"
                : tipo === "CNES"
                  ? "Precisa cadastrar"
                  : "Precisa de licença"
              : m === "emdia"
                ? "Já tem alvará"
                : "Dispensar este ano"}
          </button>
        ))}
      </div>
      {modo === "confirmar" ? (
        <Botoes pendente={pendente} rotulo="Confirmar" onSalvar={() => executar(() => confirmarAnaliseVig([ciclo.id]))} />
      ) : modo === "emdia" ? (
        <div className="flex flex-col gap-2">
          <p className="text-[11px] text-foreground/60">
            O cliente já tem alvará válido. Se o arquivo já está no sistema, marque em dia. Se não está, anexe o existente (vai direto para o
            último passo).
          </p>
          <Campo rotulo="Observação (opcional)">
            <input className={inputCls} value={obs} onChange={(e) => setObs(e.target.value)} placeholder="Ex.: alvará definitivo de 2019" />
          </Campo>
          <Botoes pendente={pendente} rotulo="Marcar em dia" onSalvar={() => executar(() => marcarEmDia(ciclo.id, obs))} />
          <button
            type="button"
            disabled={pendente}
            onClick={() => executar(() => anexarExistente(ciclo.id), false)}
            className="h-9 rounded-lg border border-border text-sm font-medium hover:bg-surface-muted"
          >
            Anexar o alvará existente
          </button>
        </div>
      ) : (
        <>
          <Campo rotulo="Motivo da dispensa">
            <input className={inputCls} value={motivo} onChange={(e) => setMotivo(e.target.value)} placeholder="Ex.: atende só em hospital, sem consultório" />
          </Campo>
          <Botoes pendente={pendente} rotulo="Dispensar" onSalvar={() => executar(() => dispensarVig([ciclo.id], motivo))} />
        </>
      )}
    </div>
  );
}

function Documentos({ ciclo, pendente, executar }: PropsPasso) {
  const [pedidos, setPedidos] = useState(s(ciclo.docs_pedidos_em) ?? "");
  const [recebidos, setRecebidos] = useState(hojeLocal());
  return (
    <div className="flex flex-col gap-3">
      <div className="grid grid-cols-2 gap-2">
        <Campo rotulo="Pedidos ao cliente em">
          <input type="date" className={inputCls} value={pedidos} onChange={(e) => setPedidos(e.target.value)} />
        </Campo>
        <Campo rotulo="Recebidos em">
          <input type="date" className={inputCls} value={recebidos} onChange={(e) => setRecebidos(e.target.value)} />
        </Campo>
      </div>
      <p className="text-[11px] text-foreground/50">
        {ciclo.taxa_aplica ? "Próximo passo: Taxa." : "Este município não tem taxa cadastrada: o próximo passo é o Protocolo."}
      </p>
      <Botoes pendente={pendente} onSalvar={() => executar(() => registrarDocumentos(ciclo.id, pedidos, recebidos))} />
    </div>
  );
}

function Taxa({ tipo, ciclo, pendente, executar }: PropsPasso & { tipo: TipoCiclo }) {
  const up = useUpload(ciclo.company_id, ciclo.id, "taxa", tipo === "ALVARA" ? "alvara" : "vigilancia");
  const [valor, setValor] = useState("");
  const [pago, setPago] = useState(hojeLocal());
  return (
    <div className="flex flex-col gap-3">
      <Campo rotulo="Guia da taxa (opcional)">{up.input}</Campo>
      <div className="grid grid-cols-2 gap-2">
        <Campo rotulo="Valor (R$)">
          <input className={inputCls} inputMode="decimal" value={valor} onChange={(e) => setValor(e.target.value)} placeholder="350,00" />
        </Campo>
        <Campo rotulo="Paga em">
          <input type="date" className={inputCls} value={pago} onChange={(e) => setPago(e.target.value)} />
        </Campo>
      </div>
      <Botoes
        pendente={pendente || up.subindo}
        onSalvar={() => {
          const v = valor ? Number(valor.replace(/\./g, "").replace(",", ".")) : null;
          executar(() => registrarTaxa(ciclo.id, v, pago, up.arq));
        }}
      />
    </div>
  );
}

function Protocolo({ ciclo, pendente, executar }: PropsPasso) {
  const [numero, setNumero] = useState(s(ciclo.processo_numero) ?? "");
  const [em, setEm] = useState(hojeLocal());
  return (
    <div className="flex flex-col gap-3">
      <div className="grid grid-cols-[1fr_130px] gap-2">
        <Campo rotulo="Número do processo">
          <input className={inputCls} value={numero} onChange={(e) => setNumero(e.target.value)} placeholder="PMP.000927/2026" />
        </Campo>
        <Campo rotulo="Protocolado em">
          <input type="date" className={inputCls} value={em} onChange={(e) => setEm(e.target.value)} />
        </Campo>
      </div>
      <p className="text-[11px] text-foreground/50">Em Petrópolis o SEI preenche sozinho: use &quot;Atualizar pelo SEI&quot; no topo da aba.</p>
      <Botoes pendente={pendente} onSalvar={() => executar(() => registrarProtocolo(ciclo.id, numero, em))} />
    </div>
  );
}

function Exigencia({ ciclo, pendente, executar }: PropsPasso) {
  const [em, setEm] = useState(hojeLocal());
  const [obs, setObs] = useState("");
  return (
    <div className="flex flex-col gap-3">
      {s(ciclo.exigencia_descricao) && <div className="rounded-md border border-border px-3 py-2 text-xs">O órgão pediu: {s(ciclo.exigencia_descricao)}</div>}
      <div className="grid grid-cols-[130px_1fr] gap-2">
        <Campo rotulo="Respondida em">
          <input type="date" className={inputCls} value={em} onChange={(e) => setEm(e.target.value)} />
        </Campo>
        <Campo rotulo="Observação">
          <input className={inputCls} value={obs} onChange={(e) => setObs(e.target.value)} />
        </Campo>
      </div>
      <Botoes pendente={pendente} rotulo="Exigência respondida" onSalvar={() => executar(() => responderExigencia(ciclo.id, em, obs))} />
    </div>
  );
}

function Licenca({ tipo, ciclo, pendente, executar }: PropsPasso & { tipo: TipoCiclo }) {
  const alvara = tipo === "ALVARA";
  const up = useUpload(ciclo.company_id, ciclo.id, alvara ? "alvara" : "licenca", alvara ? "alvara" : "vigilancia");
  const [numero, setNumero] = useState("");
  const [emissao, setEmissao] = useState("");
  const [validade, setValidade] = useState("");
  // Município de alvará indeterminado (ex.: Rio): já vem marcado, e continua
  // marcado se o documento não trouxer uma data de validade.
  const regraIndeterminada = alvara && (s(ciclo.vencimento_origem) ?? "").startsWith("Indeterminado");
  const [indeterminado, setIndeterminado] = useState(regraIndeterminada);
  const [exig, setExig] = useState("");
  const [abrirExig, setAbrirExig] = useState(false);
  const [lida, setLida] = useState<{ pathname: string; tom: "ok" | "aviso"; texto: string } | null>(null);

  // Arquivo anexado: a IA lê o documento e preenche número, emissão e validade.
  const pathname = up.arq?.pathname ?? null;
  const leitura = lida && lida.pathname === pathname ? lida : null;
  const lendo = !!pathname && !leitura;
  useEffect(() => {
    if (!pathname) return;
    let ativo = true;
    const falha = "Não consegui ler o documento. Preencha os campos à mão.";
    lerLicencaAnexada(ciclo.id, pathname)
      .then((r) => {
        if (!ativo) return;
        if (!r.ok) return setLida({ pathname, tom: "aviso", texto: r.erro });
        if (r.numero) setNumero(r.numero);
        if (r.emissao) setEmissao(r.emissao);
        setValidade(r.validade ?? "");
        setIndeterminado(alvara && (r.validadeIndeterminada || (!r.validade && regraIndeterminada)));
        const achou = [r.numero && "número", r.emissao && "emissão", r.validade ? "validade" : alvara && (r.validadeIndeterminada || regraIndeterminada) ? "validade indeterminada" : null].filter(Boolean);
        setLida(
          r.aviso
            ? { pathname, tom: "aviso", texto: `${achou.length ? `Li do documento: ${achou.join(", ")}. ` : ""}${r.aviso}` }
            : { pathname, tom: "ok", texto: `Preenchido pelo documento (${achou.join(", ")}). Confira antes de concluir.` },
        );
      })
      .catch(() => ativo && setLida({ pathname, tom: "aviso", texto: falha }));
    return () => {
      ativo = false;
    };
  }, [pathname, ciclo.id, alvara, regraIndeterminada]);

  return (
    <div className="flex flex-col gap-3">
      {s(ciclo.processo_numero) && (
        <div className="text-xs text-foreground/60">
          Processo {s(ciclo.processo_numero)}
          {s(ciclo.protocolado_em) && `, protocolado em ${dataBr(s(ciclo.protocolado_em))}`}
        </div>
      )}
      <Campo rotulo={alvara ? "Alvará (PDF ou imagem)" : "Licença emitida (PDF ou imagem)"}>{up.input}</Campo>
      {lendo && <div className="text-[11px] text-foreground/60">Lendo o documento para preencher os campos…</div>}
      {leitura && <div className={cn("text-[11px]", leitura.tom === "ok" ? "text-success" : "text-warning")}>{leitura.texto}</div>}
      <Campo rotulo="Número">
        <input className={inputCls} value={numero} onChange={(e) => setNumero(e.target.value)} />
      </Campo>
      {/* Duas colunas: em três o campo de data cortava o ano e um ano digitado errado passava despercebido. */}
      <div className="grid grid-cols-2 gap-2">
        <Campo rotulo="Emissão">
          <input type="date" min="1950-01-01" max="9999-12-31" className={inputCls} value={emissao} onChange={(e) => setEmissao(e.target.value)} />
        </Campo>
        <Campo rotulo="Validade">
          <input
            type="date"
            min="1950-01-01"
            max="9999-12-31"
            className={cn(inputCls, indeterminado && "opacity-50")}
            disabled={indeterminado}
            value={indeterminado ? "" : validade}
            onChange={(e) => setValidade(e.target.value)}
          />
        </Campo>
      </div>
      {alvara && (
        <label className="flex items-center gap-2 text-xs text-foreground/70">
          <input
            type="checkbox"
            checked={indeterminado}
            onChange={(e) => setIndeterminado(e.target.checked)}
            className="h-4 w-4 rounded border-border accent-brand"
          />
          Validade indeterminada (não vence)
        </label>
      )}
      <Botoes
        pendente={pendente || up.subindo || lendo}
        rotulo="Concluir"
        onSalvar={() =>
          executar(() =>
            up.arq
              ? alvara && !indeterminado && !validade
                ? Promise.resolve({ ok: false, erro: "Informe a validade ou marque validade indeterminada." } as Resultado)
                : registrarLicenca(ciclo.id, numero, emissao, indeterminado ? "" : validade, up.arq)
              : Promise.resolve({ ok: false, erro: `Anexe ${alvara ? "o alvará" : "a licença"}: sem ele a obrigação não fica concluída.` } as Resultado),
          )
        }
      />
      <div className="border-t border-border pt-2 text-xs">
        {!abrirExig ? (
          <button type="button" className="font-medium text-warning hover:underline" onClick={() => setAbrirExig(true)}>
            {alvara ? "A prefeitura fez exigência ou marcou vistoria" : "O órgão fez exigência ou marcou vistoria"}
          </button>
        ) : (
          <div className="flex flex-col gap-2">
            <Campo rotulo="O que o órgão pediu">
              <input className={inputCls} value={exig} onChange={(e) => setExig(e.target.value)} placeholder="Ex.: planta baixa atualizada; vistoria em 10/03" />
            </Campo>
            <button
              type="button"
              disabled={pendente}
              className="h-9 rounded-lg border border-warning/40 bg-warning-soft text-sm font-medium text-warning"
              onClick={() => executar(() => registrarExigencia(ciclo.id, exig), false)}
            >
              Registrar exigência
            </button>
          </div>
        )}
      </div>
    </div>
  );
}

function ProcessoSei({
  detalhe,
  pendente,
  onVincular,
  onDesvincular,
}: {
  detalhe: Detalhe;
  pendente: boolean;
  onVincular: (idOuNumero: string) => void;
  onDesvincular: () => void;
}) {
  const [numero, setNumero] = useState("");
  const vinculadoId = s(detalhe.ciclo.sei_processo_id);
  const { sei } = detalhe;
  if (vinculadoId && sei) {
    return (
      <div className="flex flex-col gap-1 rounded-md border border-brand/30 bg-brand/5 px-3 py-2 text-xs text-foreground/80">
        <div className="flex items-center justify-between gap-2">
          <span>
            <span className="font-semibold">Processo no SEI:</span>{" "}
            <Link href={`/legalizacao/sei/${vinculadoId}`} className="text-brand hover:underline">
              {sei.numero}
            </Link>{" "}
            · {SEI_TEXTO[sei.situacao] ?? sei.situacao}
          </span>
          <button type="button" disabled={pendente} onClick={onDesvincular} className="text-foreground/50 hover:text-foreground hover:underline">
            Desvincular
          </button>
        </div>
        {sei.ultimo_andamento_texto && (
          <span className="text-foreground/55">
            Último andamento{sei.ultimo_andamento_em ? ` (${dataBr(sei.ultimo_andamento_em)})` : ""}: {sei.ultimo_andamento_texto}
          </span>
        )}
        <span className="text-[11px] text-foreground/45">O passo anda sozinho pela situação deste processo (botão &quot;Atualizar pelo SEI&quot;).</span>
      </div>
    );
  }
  return (
    <div className="flex flex-col gap-2 rounded-md border border-dashed border-border px-3 py-2 text-xs text-foreground/70">
      <span className="font-semibold text-foreground/80">Vincular a um processo do SEI</span>
      {detalhe.seiOpcoes.length > 0 ? (
        <div className="flex flex-col gap-1">
          {detalhe.seiOpcoes.map((o) => (
            <div key={o.id} className="flex items-center justify-between gap-2">
              <span>
                <span className="font-medium">{o.numero}</span>
                <span className="text-foreground/50">
                  {" "}
                  · {o.tipo ?? "—"} · {SEI_TEXTO[o.situacao] ?? o.situacao}
                  {o.data ? ` · ${dataBr(o.data)}` : ""}
                </span>
              </span>
              <button type="button" disabled={pendente} onClick={() => onVincular(o.id)} className="shrink-0 font-medium text-brand hover:underline">
                Vincular
              </button>
            </div>
          ))}
        </div>
      ) : (
        <span className="text-foreground/50">Nenhum processo do SEI ligado a este cliente.</span>
      )}
      <div className="flex gap-2">
        <input className={cn(inputCls, "h-8 flex-1 text-xs")} placeholder="Ou digite o número: PMP.000927/2026" value={numero} onChange={(e) => setNumero(e.target.value)} />
        <button
          type="button"
          disabled={pendente || numero.trim().length < 3}
          onClick={() => onVincular(numero)}
          className="rounded-md border border-border bg-surface px-2 font-medium hover:bg-surface-muted disabled:opacity-40"
        >
          Vincular
        </button>
      </div>
    </div>
  );
}

function ReabrirAlteracao({ pendente, onReabrir }: { pendente: boolean; onReabrir: (motivo: string) => void }) {
  const [aberto, setAberto] = useState(false);
  const [motivo, setMotivo] = useState("");
  if (!aberto)
    return (
      <button type="button" className="self-start text-xs font-medium text-warning hover:underline" onClick={() => setAberto(true)}>
        Reabrir por alteração contratual
      </button>
    );
  return (
    <div className="flex flex-col gap-2 rounded-md border border-warning/40 px-3 py-2 text-xs">
      <Campo rotulo="Qual alteração (feita fora do sistema)">
        <input className={inputCls} value={motivo} onChange={(e) => setMotivo(e.target.value)} placeholder="Ex.: mudou de endereço em 10/01" />
      </Campo>
      <button type="button" disabled={pendente} onClick={() => onReabrir(motivo)} className="h-8 rounded-md bg-warning-soft font-medium text-warning">
        Reabrir a obrigação
      </button>
    </div>
  );
}

function EnvioCnes({ ciclo, pendente, executar }: PropsPasso) {
  const [executor, setExecutor] = useState<"SOMA" | "PARCEIRO">(s(ciclo.cnes_executor) === "PARCEIRO" ? "PARCEIRO" : "SOMA");
  const [parceiro, setParceiro] = useState(s(ciclo.cnes_parceiro) ?? "");
  const [em, setEm] = useState(hojeLocal());
  const [protocolo, setProtocolo] = useState("");
  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-col gap-1 text-sm">
        <label className="flex items-center gap-2">
          <input type="radio" checked={executor === "SOMA"} onChange={() => setExecutor("SOMA")} />A SOMA fez a atualização
        </label>
        <label className="flex items-center gap-2">
          <input type="radio" checked={executor === "PARCEIRO"} onChange={() => setExecutor("PARCEIRO")} />
          Mandamos para a empresa parceira
        </label>
      </div>
      {executor === "PARCEIRO" && (
        <Campo rotulo="Empresa parceira">
          <input className={inputCls} value={parceiro} onChange={(e) => setParceiro(e.target.value)} placeholder="Nome da empresa que faz o CNES" />
        </Campo>
      )}
      <div className="grid grid-cols-[130px_1fr] gap-2">
        <Campo rotulo="Enviado em">
          <input type="date" className={inputCls} value={em} onChange={(e) => setEm(e.target.value)} />
        </Campo>
        <Campo rotulo="Protocolo (se houver)">
          <input className={inputCls} value={protocolo} onChange={(e) => setProtocolo(e.target.value)} />
        </Campo>
      </div>
      <p className="text-[11px] text-foreground/50">O próximo ano já começa lembrando quem faz o CNES deste cliente.</p>
      <Botoes pendente={pendente} onSalvar={() => executar(() => registrarEnvioCnes(ciclo.id, executor, parceiro, em, protocolo))} />
    </div>
  );
}
