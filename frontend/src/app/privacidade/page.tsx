import { Logo } from "@/components/Logo";
import { Card } from "@/components/ui/Card";

// Página pública (sem login): exigida pela Meta para publicar o app do
// Assistente da SOMA no WhatsApp (docs/assistente-whatsapp.md). Liberada no
// middleware como rota exata.

export const metadata = { title: "Política de Privacidade — SOMA Gestão" };

const ATUALIZADA_EM = "5 de dezembro de 2026";
const CONTATO = "wellington.viegas@somaintegrada.com.br";

export default function PrivacidadePage() {
  return (
    <main className="flex min-h-dvh justify-center bg-background px-4 py-10">
      <div className="w-full max-w-[720px]">
        <div className="mb-8 flex justify-center">
          <Logo />
        </div>
        <Card className="p-6 text-sm leading-relaxed text-foreground sm:p-8">
          <h1 className="mb-1 text-lg font-semibold">Política de Privacidade</h1>
          <p className="mb-6 text-muted">SOMA Gestão e Assistente da SOMA no WhatsApp · atualizada em {ATUALIZADA_EM}</p>

          <h2 className="mb-2 mt-6 font-semibold">1. Quem somos</h2>
          <p>
            O SOMA Gestão é o sistema interno da SOMA Contabilidade Integrada (Petrópolis/RJ). O Assistente da SOMA no
            WhatsApp é uma ferramenta de uso exclusivo da equipe da SOMA para consultar informações desse sistema. Ele não
            atende clientes nem o público.
          </p>

          <h2 className="mb-2 mt-6 font-semibold">2. Quais dados tratamos no assistente</h2>
          <ul className="list-disc space-y-1 pl-5">
            <li>o número de telefone de quem escreve, para conferir se pertence a um membro autorizado da equipe;</li>
            <li>o texto das mensagens enviadas e das respostas, para manter o contexto da conversa e o registro de auditoria.</li>
          </ul>
          <p className="mt-2">
            Mensagens de números que não estão na lista de autorizados são ignoradas e não têm o conteúdo guardado.
          </p>

          <h2 className="mb-2 mt-6 font-semibold">3. Para que usamos</h2>
          <p>
            Só para responder às consultas da equipe sobre o próprio SOMA Gestão e para registrar quem consultou o quê. Não
            usamos esses dados para marketing, não os vendemos e não os compartilhamos com terceiros além dos prestadores
            abaixo.
          </p>

          <h2 className="mb-2 mt-6 font-semibold">4. Prestadores envolvidos</h2>
          <ul className="list-disc space-y-1 pl-5">
            <li>Meta (WhatsApp Business Platform), que transporta as mensagens;</li>
            <li>Anthropic (Claude), que processa a pergunta para montar a resposta;</li>
            <li>Vercel e Supabase, que hospedam o sistema e o banco de dados.</li>
          </ul>

          <h2 className="mb-2 mt-6 font-semibold">5. Por quanto tempo guardamos</h2>
          <p>
            As conversas ficam guardadas enquanto forem úteis à operação do escritório e podem ser apagadas a qualquer
            momento a pedido do membro da equipe. Os registros de auditoria seguem as regras de guarda do escritório.
          </p>

          <h2 className="mb-2 mt-6 font-semibold">6. Seus direitos (LGPD)</h2>
          <p>
            Você pode pedir acesso, correção ou exclusão dos seus dados, ou tirar dúvidas sobre esta política, pelo e-mail{" "}
            <a className="underline" href={`mailto:${CONTATO}`}>
              {CONTATO}
            </a>
            .
          </p>
        </Card>
      </div>
    </main>
  );
}
