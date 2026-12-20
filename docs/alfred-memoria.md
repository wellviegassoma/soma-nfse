# Memória do Alfred — briefing (20/12/2026)

> Pedido do Wellington: o Alfred ser "uma cópia minha". Para isso ele precisa **aprender** como o
> Wellington pensa e decide, e guardar isso num lugar que o Wellington vê, corrige e aprova.
> É a seção 6 de `docs/orquestrador.md` ("Memória da empresa", `agente_memoria`), começando pelo
> Wellington e pelo Alfred.

## O que é uma memória

Uma frase curta, que vale até alguém arquivar. Exemplos:

- *Preferência:* "Relatório para mim: o que precisa de atenção primeiro; o que está em ordem, numa linha."
- *Decisão:* "Cliente do Rio com ISS retido: conferir na Nota Carioca antes de fechar."
- *Regra:* "Consulta paga na Serpro só quando eu pedir, uma empresa por vez."
- *Fato:* "A 147 tem equiparação hospitalar."

**Nunca entra:** senha, token, dado bancário ou documento pessoal. O Alfred recusa e explica.

## Tabela `agente_memoria`

| campo | para quê |
|---|---|
| `conteudo` | a frase (até ~300 caracteres) |
| `tipo` | PREFERENCIA, DECISAO, REGRA, FATO |
| `escopo` | WELLINGTON (como ele quer as coisas), GERAL (a SOMA toda), REGIME (Simples/Presumido), EMPRESA (+ `company_id`) |
| `agentes` | quem lê: `{alfred}` na M1; depois Serena, Newton, Aslan… |
| `status` | PROPOSTA → ATIVA → ARQUIVADA |
| `origem` | WHATSAPP (id da conversa e mensagem), PAINEL, SEMENTE |
| `proposta_por` / `aprovada_por` / `aprovada_em` | quem ensinou e quem aprovou |
| `vezes_usada` / `ultima_vez_usada` | para o Alfred propor arquivar o que nunca usa |

Somente super admin vê e mexe (RLS, igual a `agentes`). Toda mudança vai para `audit_logs`.

## Como uma memória nasce

1. **Você ensina:** "Alfred, anota: …" / "guarda isso". Ele repete o que entendeu, em uma linha.
2. **Ele percebe:** quando você o corrige ("não, para cliente do Rio é sempre…"), ele pergunta no fim:
   *"Guardo isso para as próximas vezes?"* Se você disser "sim", a memória nasce.
3. **Pelo painel:** `/admin/agentes/memoria` — lista por escopo, editar, aprovar, arquivar e escrever uma nova.

E para tirar: "Alfred, esquece aquilo de…" arquiva (não apaga), e "o que você sabe de mim?" lista o que ele guardou.

## Como ela é usada

- As memórias **ativas** de escopo WELLINGTON e GERAL entram nas instruções do Alfred em toda conversa,
  logo depois da identidade (limite ~60 itens, entram no cache do prompt, e o custo quase não muda).
- As de EMPRESA e REGIME **não** entram todas de uma vez: quando o Alfred acha uma empresa,
  a ferramenta `memoria_daEmpresa` traz o que vale para ela.
- O Alfred diz quando segue uma memória que mudou a resposta ("como o senhor prefere, …"), para você ver que aprendeu.

## Fases

- **M1:** tabela, painel, carga no prompt, "anota / esquece / o que você sabe", sementes. Só o Alfred lê.
- **M2:** o Alfred propõe memória quando é corrigido; `memoria_daEmpresa`.
- **M3:** Serena, Newton e Aslan leem a memória (a regra de paridade vale: o mesmo para Serena e Newton).
- **M4:** no boletim semanal, o Alfred propõe arquivar o que não usou em 90 dias e junta memórias repetidas.

## Sementes (o que o Alfred já sabe de você)

Entram como PROPOSTA, para você aprovar no 1º acesso ao painel:

1. Antes de construir algo novo, prefiro um briefing/plano para aprovar.
2. Solução prática e barata; reaproveitar o que já existe no sistema antes de criar do zero.
3. Consulta paga (Serpro/Integra Contador) só quando eu pedir, uma empresa por vez.
4. A meta é a equipe só aprovar exceções: traga o que precisa de atenção e resuma o que está em ordem.
5. Ajuste pedido para a Serena vale para o Newton, e vice-versa (salvo o que é só de um regime).
6. Documentos ao cliente vão pelo eContador/e-mail, não pelo WhatsApp.
7. A SOMA atende PJ da saúde em todo o Brasil; profissão regulamentada da saúde não pode ser MEI.

## Decisões (20/12/2026)

1. "Anota" do Wellington **vale na hora** (ele repete o que entendeu; corrige/arquiva depois).
2. **Só o Wellington ensina.** Se alguém da equipe pedir "anota", o Alfred diz que a memória é do
   Wellington e sugere levar a ele. (O item 2 de "Como nasce" e o painel são só do dono.)
3. Sementes entram como **PROPOSTA** para aprovar no painel.
