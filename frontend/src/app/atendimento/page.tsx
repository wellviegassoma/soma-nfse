import { MessagesSquare } from "lucide-react";
import { InboxShell } from "@/components/atendimento/InboxShell";

export const metadata = { title: "Atendimento — Inbox" };

export default async function AtendimentoPage(props: PageProps<"/atendimento">) {
  const searchParams = await props.searchParams;
  const aba = typeof searchParams.aba === "string" ? searchParams.aba : "fila";

  return (
    <InboxShell aba={aba}>
      <div className="flex h-full flex-col items-center justify-center gap-3 bg-at-page-bg">
        <MessagesSquare size={64} strokeWidth={1.2} className="text-at-text-muted/70" />
        <p className="text-[14px] text-at-text-muted">Selecione um contato para iniciar uma conversa</p>
      </div>
    </InboxShell>
  );
}
