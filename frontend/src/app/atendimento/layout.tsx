import Image from "next/image";
import Link from "next/link";
import { Inter } from "next/font/google";
import { ArrowLeft, ChartColumn, History, MessageCircleMore, Radio, Tablet } from "lucide-react";
import { requireAtendimentoAccess, requireUser } from "@/lib/auth";
import { AtendimentoPresenca } from "@/components/atendimento/AtendimentoPresenca";
import { createClient } from "@/lib/supabase/server";

// Visual do módulo copiado das medidas do Digisac (docs/atendimento-visual.md),
// pra equipe não precisar reaprender a tela. Inter só aqui dentro: o resto
// do SOMA Gestão continua com Geist.
const inter = Inter({ subsets: ["latin"], display: "swap" });

export default async function AtendimentoLayout({
  children,
}: LayoutProps<"/atendimento">) {
  await requireAtendimentoAccess();
  const user = await requireUser();

  const supabase = await createClient();
  const { count: desconectadas } = await supabase
    .from("atendimento_conexoes")
    .select("id", { count: "exact", head: true })
    .neq("status", "CONECTADO");

  return (
    <div className={`${inter.className} flex h-dvh flex-col bg-at-page-bg text-[14px] text-at-text`}>
      <header className="flex h-[60px] shrink-0 items-center bg-at-nav-bg px-4">
        <Link href="/atendimento" className="flex items-center gap-2" aria-label="SOMA Atendimento">
          <Image src="/soma-icon.png" alt="" width={32} height={32} className="h-8 w-8" priority />
          <span className="text-[18px] font-semibold tracking-tight text-white">SOMA</span>
        </Link>

        <nav className="ml-auto flex items-center">
          <IconeBarra href="/atendimento" rotulo="Chat">
            <MessageCircleMore size={20} />
          </IconeBarra>
          <IconeBarra href="/atendimento/agora" rotulo="Agora">
            <Radio size={20} />
          </IconeBarra>
          <IconeBarra href="/atendimento/historico" rotulo="Histórico de chamados">
            <History size={20} />
          </IconeBarra>
          <IconeBarra href="/atendimento/estatisticas" rotulo="Estatísticas de atendimento">
            <ChartColumn size={20} />
          </IconeBarra>
          <IconeBarra href="/atendimento/conexoes" rotulo="Conexões" contador={desconectadas ?? 0}>
            <Tablet size={20} />
          </IconeBarra>
          <IconeBarra href="/admin" rotulo="Voltar ao SOMA Gestão">
            <ArrowLeft size={20} />
          </IconeBarra>
        </nav>
      </header>
      <div className="min-h-0 flex-1">{children}</div>
      <AtendimentoPresenca userId={user.id} />
    </div>
  );
}

// Ícone branco 20px, passo de 60px, tooltip escuro embaixo com o nome —
// igual à barra do Digisac.
function IconeBarra({
  href,
  rotulo,
  contador = 0,
  children,
}: {
  href: string;
  rotulo: string;
  contador?: number;
  children: React.ReactNode;
}) {
  return (
    <Link
      href={href}
      aria-label={rotulo}
      className="group relative flex h-[60px] w-[60px] items-center justify-center text-white/90 hover:text-white"
    >
      {children}
      {contador > 0 && (
        <span className="absolute left-[34px] top-[10px] flex h-[18px] min-w-[18px] items-center justify-center rounded-full bg-at-badge-count px-[4.4px] text-[11px] font-semibold leading-none text-white">
          {contador}
        </span>
      )}
      <span className="pointer-events-none absolute top-[66px] z-50 hidden whitespace-nowrap rounded-[5px] bg-at-tooltip-bg px-2.5 py-[5px] text-[14.4px] leading-[21.6px] text-white group-hover:block">
        {rotulo}
      </span>
    </Link>
  );
}
