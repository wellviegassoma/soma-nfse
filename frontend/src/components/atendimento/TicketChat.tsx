"use client";

import { Fragment, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  ArrowLeftRight,
  Check,
  CheckCheck,
  ChevronLeft,
  CircleAlert,
  Clock,
  Copy,
  Download,
  FileText,
  MessageCircle,
  MessageCircleMore,
  Mic,
  Network,
  PanelLeft,
  Pause,
  PhoneOff,
  Play,
  Plus,
  SendHorizontal,
  Trash2,
  X,
} from "lucide-react";
import { cn } from "@/lib/cn";
import { useAtendimentoRealtime } from "@/lib/atendimento/useRealtimeChannel";
import type { Mensagem, TicketDetalhe } from "@/lib/atendimento/types";
import { formatarDiaChip, formatarHora, iniciais, mesmoDia, separarLinks } from "./formatos";

// Tela de conversa no padrão visual do Digisac (docs/atendimento-visual.md,
// seção 4b). Por dentro a conversa do Digisac usa a geração "legada" (fonte
// 14.4px, raio 4), diferente do resto do app — reproduzido de propósito.

export function TicketChat({
  ticket,
  mensagensIniciais,
  departamentos,
  nomesAtendentes,
  assuntos,
  atendentesPorDepartamento,
  todosAtendentes,
}: {
  ticket: TicketDetalhe;
  mensagensIniciais: Mensagem[];
  departamentos: { id: string; nome: string }[];
  nomesAtendentes: Record<string, string>;
  assuntos: { id: string; nome: string }[];
  atendentesPorDepartamento: Record<string, { id: string; nome: string }[]>;
  todosAtendentes: { id: string; nome: string }[];
}) {
  const router = useRouter();
  const [mensagens, setMensagens] = useState(mensagensIniciais);
  const [texto, setTexto] = useState("");
  const [enviando, setEnviando] = useState(false);
  const [erro, setErro] = useState<string | null>(null);
  const [modal, setModal] = useState<"transferir" | "fechar" | "comentario" | null>(null);
  const [painelAberto, setPainelAberto] = useState(false);
  const fimRef = useRef<HTMLDivElement>(null);
  const campoRef = useRef<HTMLTextAreaElement>(null);
  const seletorArquivoRef = useRef<HTMLInputElement>(null);
  // Anexo escolhido (botão +, Ctrl+V de print ou arrastar pra conversa) —
  // vai junto com o texto, que vira a legenda.
  const [anexo, setAnexo] = useState<File | null>(null);
  const [arrastando, setArrastando] = useState(false);
  const gravacao = useGravacaoAudio();

  useAtendimentoRealtime<Mensagem>(
    `atendimento-ticket-${ticket.id}`,
    { event: "*", table: "atendimento_mensagens", filter: `ticket_id=eq.${ticket.id}` },
    (payload) => {
      const nova = payload.new as Mensagem | undefined;
      if (!nova?.id) return;
      // INSERT acrescenta; UPDATE troca no lugar (status de entrega/leitura).
      setMensagens((atuais) =>
        atuais.some((m) => m.id === nova.id)
          ? atuais.map((m) => (m.id === nova.id ? { ...m, ...nova, atendente: m.atendente } : m))
          : [...atuais, nova],
      );
    },
  );

  useEffect(() => {
    fimRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [mensagens.length]);

  // Campo cresce até 5 linhas, como um input de uma linha que estica.
  useEffect(() => {
    const campo = campoRef.current;
    if (!campo) return;
    campo.style.height = "auto";
    campo.style.height = `${Math.min(campo.scrollHeight, 5 * 21 + 18)}px`;
  }, [texto]);

  async function postarMensagem(corpo: string, interno: boolean) {
    const resposta = await fetch("/api/atendimento/mensagens", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ticket_id: ticket.id, corpo, interno }),
    });
    const dados = await resposta.json().catch(() => ({}));
    if (!resposta.ok) throw new Error(dados.error || "Falha ao enviar mensagem.");
  }

  async function postarArquivo(arquivo: File, legenda: string, gravado: boolean) {
    const dados = new FormData();
    dados.set("ticket_id", ticket.id);
    dados.set("arquivo", arquivo);
    dados.set("legenda", legenda);
    if (gravado) dados.set("gravado", "1");
    const resposta = await fetch("/api/atendimento/mensagens/midia", { method: "POST", body: dados });
    const corpo = await resposta.json().catch(() => ({}));
    if (!resposta.ok) throw new Error(corpo.error || "Falha ao enviar o arquivo.");
  }

  async function enviar() {
    if ((!texto.trim() && !anexo) || enviando) return;
    setEnviando(true);
    setErro(null);
    try {
      if (anexo) {
        await postarArquivo(anexo, texto.trim(), false);
        setAnexo(null);
      } else {
        await postarMensagem(texto.trim(), false);
      }
      setTexto("");
    } catch (e) {
      setErro((e as Error).message);
    } finally {
      setEnviando(false);
    }
  }

  function escolherAnexo(arquivo: File | undefined | null) {
    if (!arquivo) return;
    if (arquivo.size > 4 * 1024 * 1024) {
      setErro("Arquivo maior que 4 MB. Por enquanto o limite de envio pelo sistema é 4 MB.");
      return;
    }
    setErro(null);
    setAnexo(arquivo);
    campoRef.current?.focus();
  }

  async function concluirGravacao() {
    const arquivo = await gravacao.parar();
    if (!arquivo) return;
    setEnviando(true);
    setErro(null);
    try {
      await postarArquivo(arquivo, "", true);
    } catch (e) {
      setErro((e as Error).message);
    } finally {
      setEnviando(false);
    }
  }

  async function assumir() {
    await fetch(`/api/atendimento/tickets/${ticket.id}/assumir`, { method: "POST" });
    router.refresh();
  }

  const nomeContato = ticket.contato?.nome || ticket.contato?.telefone || "Sem nome";
  const fechado = ticket.status === "FECHADO";

  return (
    <div className="flex h-full min-w-0">
      <div
        className="relative flex min-w-0 flex-1 flex-col bg-[#EFEFEF]"
        onDragOver={(e) => {
          if (fechado || !e.dataTransfer.types.includes("Files")) return;
          e.preventDefault();
          setArrastando(true);
        }}
        onDragLeave={(e) => {
          if (e.currentTarget === e.target) setArrastando(false);
        }}
        onDrop={(e) => {
          if (fechado) return;
          e.preventDefault();
          setArrastando(false);
          escolherAnexo(e.dataTransfer.files[0]);
        }}
      >
        {arrastando && (
          <div className="pointer-events-none absolute inset-0 z-20 flex items-center justify-center border-4 border-dashed border-at-pill-active-border bg-white/70 text-[16px] font-semibold text-at-primary">
            Solte o arquivo para anexar
          </div>
        )}
        {/* Cabeçalho do chamado — 56px */}
        <div className="flex h-14 shrink-0 items-center gap-2 border-b border-at-border bg-at-page-bg px-2">
          <Link
            href="/atendimento"
            aria-label="Fechar conversa"
            className="flex h-10 w-10 items-center justify-center text-at-nav-bg"
          >
            <ChevronLeft size={24} />
          </Link>
          <FotoContato nome={nomeContato} url={ticket.contato?.avatar_url} tamanho={36} />
          <span className="max-w-[220px] truncate text-[12px] font-semibold leading-3 text-[#222222]">
            {nomeContato}
          </span>
          {ticket.contato?.conexao?.nome && (
            <span className="flex h-[21px] items-center gap-1 rounded-2xl bg-at-chip-connection px-2.5 text-[9.36px] leading-none text-white">
              <MessageCircle size={12} fill="currentColor" />
              {ticket.contato.conexao.nome}
            </span>
          )}
          {ticket.departamento?.nome && (
            <span className="flex h-[22px] items-center gap-1 rounded-2xl bg-at-chip-department px-2.5 text-[9.36px] leading-none text-white">
              <Network size={14} />
              {ticket.departamento.nome}
            </span>
          )}
          {ticket.atendente?.full_name && (
            <span className="flex h-[19px] items-center rounded-2xl bg-at-chip-attendant px-2.5 text-[9.36px] leading-none text-white">
              {ticket.atendente.full_name}
            </span>
          )}

          <div className="ml-auto flex items-center">
            {ticket.status === "FILA" && (
              <button
                type="button"
                onClick={assumir}
                className="mr-3 h-8 rounded-full bg-at-primary px-4 text-[14px] font-semibold text-at-primary-fg hover:opacity-90"
              >
                Assumir
              </button>
            )}
            {!fechado && (
              <>
                <BotaoIcone rotulo="Transferir chamado" onClick={() => setModal("transferir")}>
                  <ArrowLeftRight size={16} />
                </BotaoIcone>
                <BotaoIcone rotulo="Fechar chamado" onClick={() => setModal("fechar")} perigo>
                  <PhoneOff size={16} />
                </BotaoIcone>
              </>
            )}
            <BotaoIcone rotulo="Exibir/ocultar menu lateral" onClick={() => setPainelAberto((v) => !v)}>
              <PanelLeft size={16} />
            </BotaoIcone>
          </div>
        </div>

        {/* Área de mensagens */}
        <div
          className="min-h-0 flex-1 overflow-y-auto px-[75px] py-4"
          style={{
            backgroundColor: "#EFEFEF",
            backgroundImage: "radial-gradient(rgba(82,101,140,0.07) 1.2px, transparent 1.2px)",
            backgroundSize: "22px 22px",
          }}
        >
          <div className="flex flex-col gap-6">
            {mensagens.map((mensagem, i) => {
              const anterior = mensagens[i - 1];
              const novoDia = !anterior || !mesmoDia(anterior.created_at, mensagem.created_at);
              return (
                <Fragment key={mensagem.id}>
                  {novoDia && (
                    <div className="flex justify-center">
                      <span className="rounded-[5px] bg-at-date-chip p-3.5 text-[11.7px] font-semibold leading-none text-white">
                        {formatarDiaChip(mensagem.created_at)}
                      </span>
                    </div>
                  )}
                  <MensagemBolha mensagem={mensagem} nomeContato={nomeContato} nomesAtendentes={nomesAtendentes} />
                </Fragment>
              );
            })}
          </div>
          <div ref={fimRef} />
        </div>

        {erro && (
          <div className="flex items-center gap-2 border-t border-[#f5c2c7] bg-[#f8d7da] px-4 py-2 text-[14px] text-[#842029]">
            <CircleAlert size={16} />
            {erro}
          </div>
        )}

        {/* Compositor — 58px */}
        {fechado ? (
          <div className="flex h-[58px] shrink-0 items-center justify-center border-t border-[rgba(82,101,140,0.15)] bg-at-composer-bg text-[14px] text-at-text-muted">
            Chamado fechado.
          </div>
        ) : (
          <div className="shrink-0 border-t border-[rgba(82,101,140,0.15)] bg-at-composer-bg">
            {anexo && <PreviaAnexo arquivo={anexo} onRemover={() => setAnexo(null)} />}
            <div className="flex min-h-[58px] items-end gap-2 p-2">
              <input
                ref={seletorArquivoRef}
                type="file"
                className="hidden"
                onChange={(e) => {
                  escolherAnexo(e.target.files?.[0]);
                  e.target.value = "";
                }}
              />
              {gravacao.gravando ? (
                <>
                  <BotaoIcone rotulo="Descartar gravação" onClick={gravacao.cancelar} perigo>
                    <Trash2 size={16} />
                  </BotaoIcone>
                  <div className="flex h-10 flex-1 items-center gap-2.5 rounded-[20px] border border-at-border-input bg-white px-4 text-[14px] text-at-text">
                    <span className="h-2.5 w-2.5 animate-pulse rounded-full bg-at-close-ticket" />
                    Gravando {gravacao.duracaoTexto}
                  </div>
                  <button
                    type="button"
                    onClick={concluirGravacao}
                    aria-label="Enviar áudio"
                    title="Enviar áudio"
                    className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-at-primary text-white"
                  >
                    <SendHorizontal size={16} />
                  </button>
                </>
              ) : (
                <>
                  <BotaoIcone rotulo="Anexar arquivo" onClick={() => seletorArquivoRef.current?.click()} cor="text-at-primary">
                    <Plus size={16} />
                  </BotaoIcone>
                  <BotaoIcone rotulo="Escrever comentários" onClick={() => setModal("comentario")} cor="text-at-nav-bg">
                    <MessageCircleMore size={16} />
                  </BotaoIcone>
                  <textarea
                    ref={campoRef}
                    rows={1}
                    value={texto}
                    onChange={(e) => setTexto(e.target.value)}
                    onPaste={(e) => {
                      // Ctrl+V de um print vira anexo, como no WhatsApp Web.
                      const arquivo = e.clipboardData.files[0];
                      if (arquivo) {
                        e.preventDefault();
                        escolherAnexo(arquivo);
                      }
                    }}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" && !e.shiftKey) {
                        e.preventDefault();
                        enviar();
                      }
                    }}
                    placeholder={anexo ? "Adicionar legenda (opcional)" : "Digite uma mensagem"}
                    className="min-h-10 flex-1 resize-none rounded-[20px] border border-at-border-input bg-white px-4 py-[9px] text-[14px] leading-[21px] text-at-text outline-none placeholder:text-at-text-muted"
                  />
                  {texto.trim() || anexo ? (
                    <button
                      type="button"
                      onClick={enviar}
                      disabled={enviando}
                      aria-label="Enviar"
                      title="Enviar"
                      className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-at-primary text-white disabled:opacity-60"
                    >
                      <SendHorizontal size={16} />
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={async () => {
                        setErro(null);
                        const motivo = await gravacao.iniciar();
                        if (motivo) setErro(motivo);
                      }}
                      disabled={enviando}
                      aria-label="Gravar áudio"
                      title="Gravar áudio"
                      className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-at-primary text-white disabled:opacity-60"
                    >
                      <Mic size={16} />
                    </button>
                  )}
                </>
              )}
            </div>
          </div>
        )}
      </div>

      {painelAberto && (
        <PainelContato ticket={ticket} nomeContato={nomeContato} onFechar={() => setPainelAberto(false)} />
      )}

      {modal === "transferir" && (
        <TransferirModal
          ticketId={ticket.id}
          departamentos={departamentos}
          atendentesPorDepartamento={atendentesPorDepartamento}
          todosAtendentes={todosAtendentes}
          onCancelar={() => setModal(null)}
          onConcluido={() => {
            setModal(null);
            router.refresh();
          }}
        />
      )}
      {modal === "fechar" && (
        <FecharModal
          ticketId={ticket.id}
          assuntos={assuntos}
          onCancelar={() => setModal(null)}
          onConcluido={() => {
            setModal(null);
            router.refresh();
          }}
        />
      )}
      {modal === "comentario" && (
        <ComentarioModal
          onCancelar={() => setModal(null)}
          onSalvar={async (corpo) => {
            await postarMensagem(corpo, true);
            setModal(null);
          }}
        />
      )}
    </div>
  );
}

function BotaoIcone({
  rotulo,
  onClick,
  perigo,
  cor = "text-at-icon-header",
  children,
}: {
  rotulo: string;
  onClick: () => void;
  perigo?: boolean;
  cor?: string;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={rotulo}
      title={rotulo}
      className={cn(
        "flex h-10 w-12 shrink-0 items-center justify-center rounded-full hover:bg-black/5",
        perigo ? "text-at-close-ticket" : cor,
      )}
    >
      {children}
    </button>
  );
}

function FotoContato({ nome, url, tamanho }: { nome: string; url?: string | null; tamanho: number }) {
  const estilo = { width: tamanho, height: tamanho };
  if (url) {
    // eslint-disable-next-line @next/next/no-img-element -- foto vem do WhatsApp, URL externa variável
    return <img src={url} alt="" style={estilo} className="shrink-0 rounded-full object-cover" />;
  }
  return (
    <span
      style={{ ...estilo, fontSize: Math.round(tamanho * 0.36) }}
      className="flex shrink-0 items-center justify-center rounded-full bg-at-avatar-fallback font-semibold text-at-primary"
    >
      {iniciais(nome)}
    </span>
  );
}

// ---------------------------------------------------------------------------
// Bolhas
// ---------------------------------------------------------------------------

function MensagemBolha({
  mensagem,
  nomeContato,
  nomesAtendentes,
}: {
  mensagem: Mensagem;
  nomeContato: string;
  nomesAtendentes: Record<string, string>;
}) {
  // Eventos do chamado (início, transferência, fim) viram a faixa larga.
  if (mensagem.remetente_tipo === "SISTEMA") {
    // O Digisac termina a faixa com data e hora; só acrescenta se o texto
    // gravado ainda não traz uma data.
    const jaTemData = /\d{2}\/\d{2}\/\d{4}/.test(mensagem.corpo ?? "");
    return (
      <div className="rounded-[4px] border border-at-system-border bg-at-system-bg px-5 py-3 text-center text-[14.4px] leading-[21.6px] text-at-system-text">
        {mensagem.corpo}
        {!jaTemData && ` - ${formatarDiaChip(mensagem.created_at)} ${formatarHora(mensagem.created_at, true)}`}
      </div>
    );
  }

  // O join só vem na carga inicial; mensagem chegada via Realtime usa o mapa
  // de nomes. ATENDENTE sem atendente_id = mandada pelo celular vinculado.
  const nomeAtendente = mensagem.atendente_id
    ? mensagem.atendente?.full_name || nomesAtendentes[mensagem.atendente_id] || "Atendente"
    : mensagem.remetente_tipo === "BOT"
      ? "Bot"
      : "Enviado pelo celular";

  const hora = formatarHora(mensagem.created_at);

  if (mensagem.interno) {
    return (
      <div className="flex justify-end">
        <div className="max-w-[464px] rounded-[4px] bg-at-note-bg p-2 text-black">
          <div className="flex items-baseline gap-2">
            <i className="text-[14.4px] font-semibold leading-[21.6px]">{nomeAtendente}</i>
            <small className="ml-auto pl-2 text-[12.6px] leading-[18.9px]">{hora}</small>
          </div>
          <CorpoMensagem mensagem={mensagem} />
        </div>
      </div>
    );
  }

  const nossa = mensagem.remetente_tipo === "ATENDENTE" || mensagem.remetente_tipo === "BOT";

  if (nossa) {
    return (
      <div className="flex justify-end">
        <div className="max-w-[464px] rounded-[4px] bg-at-bubble-out p-2 text-black">
          <div className="flex items-center gap-2">
            <i className="text-[14.4px] font-semibold leading-[21.6px]">{nomeAtendente}</i>
            <small className="ml-auto pl-2 text-[12.6px] leading-[18.9px]">{hora}</small>
            <Ticks status={mensagem.status} />
          </div>
          <CorpoMensagem mensagem={mensagem} />
        </div>
      </div>
    );
  }

  return (
    <div className="flex justify-start">
      <div className="max-w-[464px] rounded-[4px] border border-at-bubble-in-border bg-white p-2 text-at-chat-text">
        <div className="flex items-baseline gap-2">
          <span className="text-[14.4px] font-semibold leading-[21.6px]">{nomeContato}</span>
          <small className="ml-auto pl-2 text-[12.6px] leading-[18.9px]">{hora}</small>
        </div>
        <CorpoMensagem mensagem={mensagem} />
      </div>
    </div>
  );
}

function Ticks({ status }: { status: string }) {
  if (status === "LIDA") return <CheckCheck size={15} className="shrink-0 text-at-tick-read" aria-label="Lida" />;
  if (status === "ENTREGUE") return <CheckCheck size={15} className="shrink-0 text-at-text-muted" aria-label="Entregue" />;
  if (status === "ENVIADA") return <Check size={15} className="shrink-0 text-at-text-muted" aria-label="Enviada" />;
  if (status === "FALHOU") return <CircleAlert size={15} className="shrink-0 text-at-close-ticket" aria-label="Falhou" />;
  return <Clock size={13} className="shrink-0 text-at-text-muted" aria-label="Enviando" />;
}

function CorpoMensagem({ mensagem }: { mensagem: Mensagem }) {
  // Quando a mídia foi baixada, o corpo é só o rótulo ("[Imagem]") — não
  // repete o rótulo embaixo da mídia.
  const soRotulo = !!mensagem.midia_url && /^\[[^\]]+\]$/.test((mensagem.corpo ?? "").trim());
  return (
    <>
      <VisualizadorMidia mensagem={mensagem} />
      {mensagem.corpo && !soRotulo && (
        <div className="whitespace-pre-wrap break-words text-[14.4px] leading-[21.6px]">
          {separarLinks(mensagem.corpo).map((parte, i) =>
            parte.tipo === "link" ? (
              <a key={i} href={parte.valor} target="_blank" rel="noreferrer" className="text-at-nav-bg hover:underline">
                {parte.valor}
              </a>
            ) : (
              <Fragment key={i}>{parte.valor}</Fragment>
            ),
          )}
        </div>
      )}
    </>
  );
}

// midia_url só vem preenchido quando o whatsapp-connector conseguiu baixar o
// arquivo — sem isso, o rótulo em `corpo` (ex.: "[Imagem]") é o que aparece.
function VisualizadorMidia({ mensagem }: { mensagem: Mensagem }) {
  if (!mensagem.midia_url) return null;
  const src = `/api/atendimento/midia/${mensagem.id}`;

  if (mensagem.midia_tipo === "image") {
    return (
      <a href={src} target="_blank" rel="noreferrer" className="my-1 block">
        {/* eslint-disable-next-line @next/next/no-img-element -- rota própria autenticada */}
        <img src={src} alt="Imagem" className="max-h-[360px] max-w-[360px] object-contain" />
      </a>
    );
  }
  if (mensagem.midia_tipo === "sticker") {
    // eslint-disable-next-line @next/next/no-img-element -- rota própria autenticada
    return <img src={src} alt="Figurinha" className="my-1 h-32 w-32 object-contain" />;
  }
  if (mensagem.midia_tipo === "video") {
    return <video controls src={src} className="my-1 max-h-[360px] max-w-[360px]" />;
  }
  if (mensagem.midia_tipo === "audio") {
    return <PlayerAudio src={src} />;
  }
  if (mensagem.midia_tipo === "document") {
    return (
      <a
        href={src}
        target="_blank"
        rel="noreferrer"
        className="my-1 flex items-center gap-1.5 text-[14.4px] leading-[21.6px] text-at-nav-bg hover:underline"
      >
        <Download size={16} />
        Abrir documento
      </a>
    );
  }
  return null;
}

// Player do Digisac: play · trilho · botão de velocidade "1.5 ×" · duração.
const VELOCIDADES = [1, 1.5, 2];

function PlayerAudio({ src }: { src: string }) {
  const audioRef = useRef<HTMLAudioElement>(null);
  const [tocando, setTocando] = useState(false);
  const [progresso, setProgresso] = useState(0);
  const [duracao, setDuracao] = useState(0);
  const [atual, setAtual] = useState(0);
  const [velocidade, setVelocidade] = useState(1.5);

  useEffect(() => {
    if (audioRef.current) audioRef.current.playbackRate = velocidade;
  }, [velocidade]);

  function alternar() {
    const audio = audioRef.current;
    if (!audio) return;
    if (audio.paused) void audio.play();
    else audio.pause();
  }

  function mmss(segundos: number) {
    if (!Number.isFinite(segundos)) return "00:00";
    const s = Math.floor(segundos);
    return `${String(Math.floor(s / 60)).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}`;
  }

  return (
    <div className="flex w-[340px] max-w-full items-start gap-5 py-2">
      <audio
        ref={audioRef}
        src={src}
        preload="metadata"
        onPlay={() => setTocando(true)}
        onPause={() => setTocando(false)}
        onEnded={() => {
          setTocando(false);
          setProgresso(0);
        }}
        onLoadedMetadata={(e) => setDuracao(e.currentTarget.duration)}
        onTimeUpdate={(e) => {
          const a = e.currentTarget;
          setAtual(a.currentTime);
          setProgresso(a.duration ? a.currentTime / a.duration : 0);
        }}
      />
      <button type="button" onClick={alternar} aria-label={tocando ? "Pausar" : "Tocar"} className="mt-1 text-at-audio-control">
        {tocando ? <Pause size={24} fill="currentColor" /> : <Play size={24} fill="currentColor" />}
      </button>
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-3">
          <input
            type="range"
            min={0}
            max={1000}
            value={Math.round(progresso * 1000)}
            onChange={(e) => {
              const a = audioRef.current;
              if (a && a.duration) a.currentTime = (Number(e.target.value) / 1000) * a.duration;
            }}
            aria-label="Posição do áudio"
            className="h-1 flex-1 cursor-pointer accent-at-checkbox-border"
          />
          <button
            type="button"
            onClick={() => setVelocidade((v) => VELOCIDADES[(VELOCIDADES.indexOf(v) + 1) % VELOCIDADES.length])}
            className="flex h-8 w-14 items-center justify-center gap-0.5 rounded-full bg-at-audio-control text-[14px] font-semibold leading-none text-white"
          >
            {velocidade}
            <X size={10} />
          </button>
        </div>
        <span className="text-[12px] leading-[18px] text-at-audio-control">
          {mmss(tocando || atual > 0 ? atual : duracao)}
        </span>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Menu lateral do contato (412px)
// ---------------------------------------------------------------------------

function PainelContato({
  ticket,
  nomeContato,
  onFechar,
}: {
  ticket: TicketDetalhe;
  nomeContato: string;
  onFechar: () => void;
}) {
  const [copiado, setCopiado] = useState(false);
  const empresa = ticket.contato?.company;

  return (
    <aside className="flex w-[412px] shrink-0 flex-col overflow-y-auto border-l border-[rgba(82,101,140,0.15)] bg-white">
      <div className="flex items-center justify-between px-5 pt-5">
        <button type="button" onClick={onFechar} aria-label="Fechar menu lateral" className="text-at-text-muted">
          <X size={16} />
        </button>
      </div>
      <div className="flex flex-col items-center gap-2 border-b border-at-border px-4 pb-6 pt-2">
        <FotoContato nome={nomeContato} url={ticket.contato?.avatar_url} tamanho={150} />
        <span className="mt-2 text-[18px] font-medium leading-[21.6px] text-at-chat-text">{nomeContato}</span>
        {ticket.contato?.telefone && (
          <span className="text-[14.4px] leading-[21.6px] text-at-chat-text">{ticket.contato.telefone}</span>
        )}
      </div>

      <SecaoPainel rotulo="Empresa">
        {empresa ? (
          <Link href={`/admin/empresas/${empresa.id}`} className="text-[14.4px] text-at-nav-bg hover:underline">
            {empresa.codigo_cliente && `#${empresa.codigo_cliente} `}
            {empresa.trade_name || empresa.legal_name}
          </Link>
        ) : (
          <span className="text-[14px] text-at-placeholder">Sem empresa vinculada</span>
        )}
      </SecaoPainel>

      <SecaoPainel rotulo="Protocolo de atendimento">
        <div className="flex items-center justify-between gap-3">
          <span className="text-[14.4px] text-at-chat-text">{ticket.protocolo}</span>
          <button
            type="button"
            onClick={async () => {
              await navigator.clipboard.writeText(ticket.protocolo);
              setCopiado(true);
              setTimeout(() => setCopiado(false), 1500);
            }}
            className="flex h-[30px] items-center gap-1.5 rounded-[20px] border border-at-nav-bg bg-at-nav-bg px-5 text-[14.4px] font-medium text-white"
          >
            <Copy size={14} />
            {copiado ? "Copiado" : "Copiar"}
          </button>
        </div>
      </SecaoPainel>

      <SecaoPainel rotulo="Departamento do chamado">
        <span className="text-[14.4px] text-at-chat-text">{ticket.departamento?.nome ?? "—"}</span>
      </SecaoPainel>
      <SecaoPainel rotulo="Atendente">
        <span className="text-[14.4px] text-at-chat-text">{ticket.atendente?.full_name ?? "Na fila"}</span>
      </SecaoPainel>
    </aside>
  );
}

function SecaoPainel({ rotulo, children }: { rotulo: string; children: React.ReactNode }) {
  return (
    <div className="mx-4 border-b border-at-border px-1 py-2.5">
      <div className="mb-1.5 px-1 text-[14.4px] font-medium leading-[21.6px] text-at-side-label">{rotulo}</div>
      <div className="px-1">{children}</div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Modais
// ---------------------------------------------------------------------------

function FundoModal({ children, onFechar }: { children: React.ReactNode; onFechar: () => void }) {
  useEffect(() => {
    function aoTeclar(e: KeyboardEvent) {
      if (e.key === "Escape") onFechar();
    }
    window.addEventListener("keydown", aoTeclar);
    return () => window.removeEventListener("keydown", aoTeclar);
  }, [onFechar]);
  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-at-overlay p-7"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onFechar();
      }}
    >
      {children}
    </div>
  );
}

// Select em pílula do Digisac (40px, raio 25, ícone à esquerda).
function SelectPilula({
  value,
  onChange,
  disabled,
  children,
}: {
  value: string;
  onChange: (valor: string) => void;
  disabled?: boolean;
  children: React.ReactNode;
}) {
  return (
    <select
      value={value}
      disabled={disabled}
      onChange={(e) => onChange(e.target.value)}
      className={cn(
        "h-10 w-full rounded-[25px] border border-at-border-input pl-4 pr-2 text-[14px] text-at-text outline-none",
        disabled ? "bg-at-field-disabled" : "bg-white",
        !value && "text-at-placeholder",
      )}
    >
      {children}
    </select>
  );
}

// Botões do modal "legado" (Transferir / Fechar): 42px, raio 32, padding 10 40.
function BotaoLegado({
  tipo,
  onClick,
  disabled,
  children,
}: {
  tipo: "cancelar" | "confirmar";
  onClick: () => void;
  disabled?: boolean;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      className={cn(
        "h-[42px] rounded-[32px] px-10 text-[14.4px] font-semibold leading-[21.6px] text-white disabled:opacity-60",
        tipo === "cancelar" ? "bg-at-btn-legacy-secondary" : "bg-at-btn-legacy-primary",
      )}
    >
      {children}
    </button>
  );
}

function TransferirModal({
  ticketId,
  departamentos,
  atendentesPorDepartamento,
  todosAtendentes,
  onCancelar,
  onConcluido,
}: {
  ticketId: string;
  departamentos: { id: string; nome: string }[];
  atendentesPorDepartamento: Record<string, { id: string; nome: string }[]>;
  todosAtendentes: { id: string; nome: string }[];
  onCancelar: () => void;
  onConcluido: () => void;
}) {
  const [departamentoId, setDepartamentoId] = useState("");
  const [atendenteId, setAtendenteId] = useState("");
  const [comentario, setComentario] = useState("");
  const [erro, setErro] = useState<string | null>(null);
  const [enviando, setEnviando] = useState(false);

  // Sem ninguém cadastrado no departamento, mostra todo mundo em vez de um
  // seletor vazio.
  const atendentesDisponiveis = departamentoId
    ? atendentesPorDepartamento[departamentoId]?.length
      ? atendentesPorDepartamento[departamentoId]
      : todosAtendentes
    : [];

  async function salvar() {
    if (!departamentoId || !comentario.trim()) {
      setErro("Selecione o departamento e escreva um comentário.");
      return;
    }
    setEnviando(true);
    setErro(null);
    const resposta = await fetch(`/api/atendimento/tickets/${ticketId}/transferir`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        departamento_id: departamentoId,
        atendente_id: atendenteId || null,
        comentario: comentario.trim(),
      }),
    });
    const dados = await resposta.json().catch(() => ({}));
    setEnviando(false);
    if (!resposta.ok) {
      setErro(dados.error || "Falha ao transferir.");
      return;
    }
    onConcluido();
  }

  return (
    <FundoModal onFechar={onCancelar}>
      <div role="dialog" aria-modal="true" className="relative w-[500px] max-w-full rounded-2xl bg-white p-2.5">
        <button type="button" onClick={onCancelar} aria-label="Fechar" className="absolute right-4 top-4 text-[20px] leading-none text-at-chat-text/60">
          ×
        </button>
        <h5 className="pb-6 pt-4 text-center text-[18px] font-medium leading-[27px] text-at-chat-text">
          Transferir chamado
        </h5>
        <div className="space-y-4 px-4">
          <div>
            <label className="mb-2 block text-[14px] leading-[21px] text-at-chat-text">Transferir para departamento</label>
            <SelectPilula
              value={departamentoId}
              onChange={(v) => {
                setDepartamentoId(v);
                setAtendenteId("");
              }}
            >
              <option value="">Selecione</option>
              {departamentos.map((dep) => (
                <option key={dep.id} value={dep.id}>
                  {dep.nome}
                </option>
              ))}
            </SelectPilula>
          </div>
          <div>
            <label className="mb-2 block text-[14px] leading-[21px] text-at-chat-text">Transferir para atendente (opcional)</label>
            <SelectPilula value={atendenteId} onChange={setAtendenteId} disabled={!departamentoId}>
              <option value="">Selecione</option>
              {atendentesDisponiveis.map((at) => (
                <option key={at.id} value={at.id}>
                  {at.nome}
                </option>
              ))}
            </SelectPilula>
          </div>
          <div>
            <label className="mb-2 block text-[14px] leading-[21px] text-at-chat-text">Adicionar comentário</label>
            <textarea
              value={comentario}
              onChange={(e) => setComentario(e.target.value)}
              placeholder="Adicionar comentário"
              rows={3}
              className="h-20 w-full resize-none rounded-[20px] border border-at-border-input px-4 py-2 text-[14px] text-at-text outline-none placeholder:text-at-placeholder"
            />
          </div>
          {erro && <p className="text-[14px] text-at-close-ticket">{erro}</p>}
        </div>
        <div className="flex justify-center gap-8 pb-6 pt-8">
          <BotaoLegado tipo="cancelar" onClick={onCancelar} disabled={enviando}>
            Cancelar
          </BotaoLegado>
          <BotaoLegado tipo="confirmar" onClick={salvar} disabled={enviando}>
            {enviando ? "Salvando..." : "Salvar"}
          </BotaoLegado>
        </div>
      </div>
    </FundoModal>
  );
}

function FecharModal({
  ticketId,
  assuntos,
  onCancelar,
  onConcluido,
}: {
  ticketId: string;
  assuntos: { id: string; nome: string }[];
  onCancelar: () => void;
  onConcluido: () => void;
}) {
  const [assuntoId, setAssuntoId] = useState("");
  const [resumo, setResumo] = useState("");
  const [erro, setErro] = useState<string | null>(null);
  const [enviando, setEnviando] = useState(false);

  async function confirmar() {
    setEnviando(true);
    setErro(null);
    const resposta = await fetch(`/api/atendimento/tickets/${ticketId}/fechar`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ assunto_id: assuntoId || null, resumo }),
    });
    setEnviando(false);
    if (!resposta.ok) {
      const dados = await resposta.json().catch(() => ({}));
      setErro(dados.error || "Falha ao fechar o chamado.");
      return;
    }
    onConcluido();
  }

  return (
    <FundoModal onFechar={onCancelar}>
      <div role="dialog" aria-modal="true" className="mt-[10vh] w-[600px] max-w-full rounded-2xl bg-white p-2.5 text-center">
        {/* Ícone de alerta: círculo laranja com "!" */}
        <div className="relative mx-auto mt-9 h-[87px] w-[87px] rounded-full border-[3.6px] border-at-alert-warn">
          <span className="absolute left-1/2 top-[11px] h-[34px] w-[5px] -translate-x-1/2 rounded-[2px] bg-[#F0AD4E]" />
          <span className="absolute bottom-[14px] left-1/2 h-[7px] w-[7px] -translate-x-1/2 rounded-full bg-[#F0AD4E]" />
        </div>
        <h2 className="mt-5 text-[28.8px] font-medium leading-[34.56px] text-at-chat-text">Fechar chamado</h2>
        <p className="mt-2 text-[18px] font-light leading-[27px] text-[#222222]">
          Você tem certeza que deseja fechar o chamado?
        </p>
        <div className="mt-6 space-y-4 px-4 text-left">
          <div>
            <label className="mb-2 block text-[14px] leading-[21px] text-at-chat-text">Assunto do chamado</label>
            <SelectPilula value={assuntoId} onChange={setAssuntoId}>
              <option value="">Selecione</option>
              {assuntos.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.nome}
                </option>
              ))}
            </SelectPilula>
          </div>
          <div>
            <label className="mb-2 block text-[14px] leading-[21px] text-at-chat-text">Resumo do atendimento</label>
            <textarea
              value={resumo}
              onChange={(e) => setResumo(e.target.value)}
              placeholder="Resumo do atendimento"
              rows={3}
              className="h-20 w-full resize-none rounded-[20px] border border-at-border-input px-4 py-2 text-[14px] text-at-text outline-none placeholder:text-at-placeholder"
            />
          </div>
          {erro && <p className="text-[14px] text-at-close-ticket">{erro}</p>}
        </div>
        <div className="flex justify-center gap-8 pb-6 pt-8">
          <BotaoLegado tipo="cancelar" onClick={onCancelar} disabled={enviando}>
            Cancelar
          </BotaoLegado>
          <BotaoLegado tipo="confirmar" onClick={confirmar} disabled={enviando}>
            {enviando ? "Fechando..." : "Fechar chamado"}
          </BotaoLegado>
        </div>
      </div>
    </FundoModal>
  );
}

// Nota interna — modal da geração nova (800px), igual ao "Adicionar
// comentário" do Digisac. Vai pra linha do tempo como bolha amarela.
function ComentarioModal({
  onCancelar,
  onSalvar,
}: {
  onCancelar: () => void;
  onSalvar: (corpo: string) => Promise<void>;
}) {
  const [corpo, setCorpo] = useState("");
  const [erro, setErro] = useState<string | null>(null);
  const [salvando, setSalvando] = useState(false);

  async function salvar() {
    if (!corpo.trim()) return;
    setSalvando(true);
    setErro(null);
    try {
      await onSalvar(corpo.trim());
    } catch (e) {
      setErro((e as Error).message);
      setSalvando(false);
    }
  }

  return (
    <FundoModal onFechar={onCancelar}>
      <div
        role="dialog"
        aria-modal="true"
        className="relative mt-[20vh] w-[800px] max-w-full rounded-2xl bg-white p-6 shadow-[0_0_8px_rgba(0,0,0,0.1)]"
      >
        <button type="button" onClick={onCancelar} aria-label="Fechar" className="absolute right-6 top-6 text-at-primary">
          <X size={24} />
        </button>
        <h2 className="text-center text-[20px] font-semibold leading-5 text-at-text">Adicionar comentário</h2>
        <label className="mt-10 block text-[14px] font-medium leading-[17.5px] text-at-checkbox-border">Comentário</label>
        <textarea
          autoFocus
          value={corpo}
          onChange={(e) => setCorpo(e.target.value)}
          placeholder="Digite um comentário"
          className="mt-0.5 h-20 w-full resize-none rounded-[20px] border border-at-border-input px-4 py-2 text-[14px] text-at-text outline-none placeholder:text-at-placeholder"
        />
        {erro && <p className="mt-2 text-[14px] text-at-close-ticket">{erro}</p>}
        <div className="mt-4 grid grid-cols-2 gap-4">
          <button
            type="button"
            onClick={onCancelar}
            className="h-10 rounded-full border border-at-primary text-[16px] font-semibold text-at-primary"
          >
            Fechar
          </button>
          <button
            type="button"
            onClick={salvar}
            disabled={!corpo.trim() || salvando}
            className="h-10 rounded-full bg-at-primary text-[16px] font-semibold text-at-primary-fg disabled:bg-at-border disabled:text-at-checkbox-border"
          >
            {salvando ? "Salvando..." : "Salvar"}
          </button>
        </div>
      </div>
    </FundoModal>
  );
}

// ---------------------------------------------------------------------------
// Anexo e gravação de áudio
// ---------------------------------------------------------------------------

function PreviaAnexo({ arquivo, onRemover }: { arquivo: File; onRemover: () => void }) {
  // Miniatura lida por FileReader (data URL) e guardada junto com o arquivo
  // que a gerou: o setState só acontece no callback assíncrono, não direto no
  // efeito, e trocar de arquivo já esconde a miniatura antiga sem precisar zerar.
  const [leitura, setLeitura] = useState<{ arquivo: File; url: string } | null>(null);
  useEffect(() => {
    if (!arquivo.type.startsWith("image/")) return;
    const leitor = new FileReader();
    leitor.onload = () => {
      if (typeof leitor.result === "string") setLeitura({ arquivo, url: leitor.result });
    };
    leitor.readAsDataURL(arquivo);
    return () => leitor.abort();
  }, [arquivo]);
  const miniatura = leitura?.arquivo === arquivo ? leitura.url : null;

  const tamanho =
    arquivo.size >= 1024 * 1024
      ? `${(arquivo.size / 1024 / 1024).toFixed(1).replace(".", ",")} MB`
      : `${Math.max(1, Math.round(arquivo.size / 1024))} KB`;

  return (
    <div className="flex items-center gap-3 border-b border-[rgba(82,101,140,0.15)] px-4 py-2">
      {miniatura ? (
        // eslint-disable-next-line @next/next/no-img-element -- prévia local (blob:) do arquivo escolhido
        <img src={miniatura} alt="" className="h-12 w-12 rounded-[4px] object-cover" />
      ) : (
        <span className="flex h-12 w-12 items-center justify-center rounded-[4px] bg-white text-at-nav-bg">
          <FileText size={22} />
        </span>
      )}
      <div className="min-w-0 flex-1">
        <div className="truncate text-[14px] font-medium text-at-text">{arquivo.name || "Imagem colada"}</div>
        <div className="text-[12px] text-at-text-muted">{tamanho}</div>
      </div>
      <button type="button" onClick={onRemover} aria-label="Remover anexo" className="text-at-text-muted hover:text-at-text">
        <X size={18} />
      </button>
    </div>
  );
}

// Grava pelo microfone do navegador. O Chrome grava WebM/Opus; o conector
// converte pra OGG/Opus, que é o formato de mensagem de voz do WhatsApp.
function useGravacaoAudio() {
  const [gravando, setGravando] = useState(false);
  const [segundos, setSegundos] = useState(0);
  const gravadorRef = useRef<MediaRecorder | null>(null);
  const pedacosRef = useRef<Blob[]>([]);
  const relogioRef = useRef<ReturnType<typeof setInterval> | null>(null);

  function liberar() {
    if (relogioRef.current) clearInterval(relogioRef.current);
    relogioRef.current = null;
    gravadorRef.current?.stream.getTracks().forEach((t) => t.stop());
    gravadorRef.current = null;
    setGravando(false);
    setSegundos(0);
  }

  // Se sair da conversa gravando, desliga o microfone.
  useEffect(() => liberar, []);

  async function iniciar(): Promise<string | null> {
    if (typeof MediaRecorder === "undefined" || !navigator.mediaDevices?.getUserMedia) {
      return "Este navegador não permite gravar áudio.";
    }
    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    } catch {
      return "Sem acesso ao microfone. Libere o microfone para este site no navegador.";
    }
    const tipo = ["audio/ogg;codecs=opus", "audio/webm;codecs=opus", "audio/webm"].find((t) =>
      MediaRecorder.isTypeSupported(t),
    );
    const gravador = new MediaRecorder(stream, tipo ? { mimeType: tipo } : undefined);
    pedacosRef.current = [];
    gravador.ondataavailable = (e) => {
      if (e.data.size > 0) pedacosRef.current.push(e.data);
    };
    gravador.start();
    gravadorRef.current = gravador;
    setGravando(true);
    setSegundos(0);
    relogioRef.current = setInterval(() => setSegundos((s) => s + 1), 1000);
    return null;
  }

  function parar(): Promise<File | null> {
    const gravador = gravadorRef.current;
    if (!gravador) return Promise.resolve(null);
    return new Promise((resolve) => {
      gravador.onstop = () => {
        const tipo = gravador.mimeType || "audio/webm";
        const extensao = tipo.includes("ogg") ? "ogg" : "webm";
        const blob = new Blob(pedacosRef.current, { type: tipo.split(";")[0] });
        liberar();
        resolve(blob.size > 0 ? new File([blob], `audio.${extensao}`, { type: blob.type }) : null);
      };
      gravador.stop();
    });
  }

  function cancelar() {
    const gravador = gravadorRef.current;
    if (gravador) {
      gravador.onstop = null;
      if (gravador.state !== "inactive") gravador.stop();
    }
    liberar();
  }

  const duracaoTexto = `${String(Math.floor(segundos / 60)).padStart(2, "0")}:${String(segundos % 60).padStart(2, "0")}`;
  return { gravando, duracaoTexto, iniciar, parar, cancelar };
}
