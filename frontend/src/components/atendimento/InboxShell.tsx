import type { ReactNode } from "react";
import { requireUser } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { TicketListRealtime } from "./TicketListRealtime";
import type { TicketResumo } from "@/lib/atendimento/types";

export async function InboxShell({
  aba,
  selectedTicketId,
  children,
}: {
  aba: string;
  selectedTicketId?: string;
  children: ReactNode;
}) {
  const user = await requireUser();
  const supabase = await createClient();

  let query = supabase
    .from("atendimento_tickets")
    .select(
      "id, protocolo, status, departamento_id, atendente_id, aberto_em, ultima_mensagem_em, ultima_mensagem_preview, ultima_mensagem_remetente_tipo, nao_lida, contato:atendimento_contatos(id, nome, telefone, company_id, avatar_url), departamento:atendimento_departamentos(nome), atendente:profiles(full_name)",
    )
    .limit(100);

  if (aba === "fila") {
    // Igual ao Digisac: a fila mostra por ordem de chegada (quem espera há
    // mais tempo no topo) e numera a posição (#1, #2...). Mensagem nova não
    // muda a ordem.
    query = query.eq("status", "FILA").order("aberto_em", { ascending: true });
  } else {
    if (aba === "minhas") {
      query = query.eq("atendente_id", user.id).eq("status", "ABERTO");
    }
    // aba === "todas": sem filtro extra.
    query = query
      .order("ultima_mensagem_em", { ascending: false, nullsFirst: false })
      .order("aberto_em", { ascending: false });
  }

  // "Minhas (5)" e "Fila (5)" no Digisac contam chamados, não mensagens não
  // lidas — as duas contagens saem independentes da aba selecionada.
  const [{ data, error }, { count: totalFila }, { count: totalMinhas }, { data: departamentos }] =
    await Promise.all([
      query,
      supabase
        .from("atendimento_tickets")
        .select("id", { count: "exact", head: true })
        .eq("status", "FILA"),
      supabase
        .from("atendimento_tickets")
        .select("id", { count: "exact", head: true })
        .eq("atendente_id", user.id)
        .eq("status", "ABERTO"),
      supabase.from("atendimento_departamentos").select("id, nome").eq("ativo", true).order("nome"),
    ]);
  if (error) throw error;
  const tickets = (data ?? []) as unknown as TicketResumo[];

  return (
    <div className="grid h-full grid-cols-[320px_1fr] grid-rows-[minmax(0,1fr)] overflow-hidden">
      <TicketListRealtime
        tickets={tickets}
        aba={aba}
        selectedTicketId={selectedTicketId}
        totalFila={totalFila ?? 0}
        totalMinhas={totalMinhas ?? 0}
        departamentos={departamentos ?? []}
      />
      <div className="flex min-w-0 flex-col overflow-hidden">{children}</div>
    </div>
  );
}
