# SOMA Agente — Produtividade

Programa Windows que registra o uso do computador e envia para o painel
`/admin/produtividade` do soma-nfse. Desenho completo em `docs/produtividade.md`.

## O que faz (versão 0.5.0)

- A cada 5 s lê a janela em primeiro plano: programa, título e, no Chrome, Edge,
  Brave e Firefox, o endereço da aba (sem os parâmetros depois do `?`).
- Mede há quanto tempo não há teclado nem mouse; passou do limite (3 min), vira
  bloco "ocioso". **Não registra o que é digitado.**
- Conta quantas teclas, cliques e cópias houve em cada bloco (`src/Entrada.cs`,
  Raw Input, sem gancho de teclado). Só a quantidade: nunca qual tecla nem o
  que foi copiado, e nada no que a lista de exclusão oculta.
- Junta em blocos, cortados nos múltiplos de 5 minutos do relógio, e envia a
  cada 5 minutos para `/api/produtividade/ingest` com o token do dispositivo.
- Recebe do servidor, a cada envio, as regras de categoria, a lista "Nunca
  capturar", o expediente e o ritmo dos prints. Guarda uma cópia em disco para
  valer também quando o dia começa sem internet.
- **Lista de exclusão**: item marcado com "ocultar" (bancos, saúde, senhas) vira
  `(privado)` ainda na máquina — programa, título e endereço não são enviados.
- **Print**: em uso classificado como improdutivo, dentro do expediente e fora
  da lista de exclusão, captura o monitor em uso (JPEG, 1280 px de largura) e
  envia para `/api/produtividade/captura`. O servidor confere as mesmas travas
  de novo antes de guardar.
- **Inventário**, no primeiro minuto e uma vez por dia: fabricante, modelo,
  série, processador, memória (pentes e encaixes), discos (tipo e saúde),
  unidades, Windows, programas instalados, tempo do último boot e travamentos
  dos últimos 7 dias.
- **Saúde**: mede CPU, memória e espaço em disco a cada minuto e envia um
  resumo por hora cheia (média e pico).
- Sem internet, guarda blocos em `fila.json`, prints em `capturas\` e saúde em
  `saude.json`, e envia depois.
- Fica com ícone na bandeja; o menu "Situação" mostra o último envio.

- **Instalador**: o próprio `SomaAgente.exe`, aberto fora da pasta de instalação,
  pede o código de instalação, troca pelo token em `/api/produtividade/parear`,
  copia a si mesmo, grava o `config.json` e se registra para iniciar com o Windows.
- **Atualização automática**: cada resposta do servidor traz a versão publicada e
  o SHA-256 do executável. Se for mais nova, o agente baixa
  `/agente/SomaAgente.exe` do mesmo servidor, confere o SHA-256, troca o arquivo
  e reinicia. Falhou: fica como estava e tenta de novo em 1 hora.

Ainda não faz: assinatura digital do executável (o Windows mostra o aviso do
SmartScreen na primeira execução).

Tudo roda como usuário comum, sem serviço e sem administrador. O que o Windows
só entrega a administrador fica de fora: o desgaste detalhado do SSD (SMART) e,
em algumas máquinas, o tempo de boot.

## Compilar

Não precisa instalar nada: usa o compilador do .NET Framework que vem no Windows.

```powershell
.\build.ps1
```

Sai `bin\SomaAgente.exe` (cerca de 20 KB), que roda em qualquer Windows 10/11.
Por isso o código é C# 5: sem interpolação de string, sem `?.`, sem `out var`.

## Publicar uma versão nova

1. Suba `Versao` em `src/Agente.cs`.
2. `.\build.ps1 -Publicar` — compila, copia o executável para
   `frontend/public/agente/` e grava versão e SHA-256 em
   `frontend/src/lib/produtividade-agente.json`.
3. Commit dos dois arquivos e deploy. No envio seguinte (até 5 minutos), cada
   agente ligado baixa a versão nova e se troca sozinho.

## Instalar numa máquina

1. No painel, em Produtividade → Dispositivos, escolha a pessoa, dê um nome à
   máquina e clique em "Gerar código de instalação" (vale 30 minutos, uma vez).
   Para reinstalar numa máquina que já existe: "Código de instalação" na linha dela.
2. Na máquina, logado como a pessoa que usa, baixe
   `https://nfse.somaintegrada.com.br/agente/SomaAgente.exe`, abra e digite o código.
   Sem janela (script): `SomaAgente.exe --instalar ABCD-2345`.

O `instalar.ps1` (config.json copiado à mão, início por tarefa agendada) é das
fases 1 a 3 e ficou só como referência.

Para remover: `.\desinstalar.ps1`. Para cortar o envio sem ir até a máquina:
"Revogar" no painel.

## Testar sem mexer no agente instalado

```powershell
.\bin\SomaAgente.exe --teste C:\pasta\de\teste
```

Usa o `config.json` e guarda os dados nessa pasta, e convive com o agente
instalado na mesma máquina. Com `--servidor http://127.0.0.1:porta --instalar CODIGO`
testa o pareamento contra um servidor local, sem copiar nem registrar nada.
Atenção: nesse modo a atualização automática troca o executável que está
rodando — teste com uma cópia do `.exe`, não com o de `bin\`.

## Arquivos na máquina

| Caminho | O que é |
|---|---|
| `%LOCALAPPDATA%\Programs\SomaAgente\SomaAgente.exe` | o agente |
| `%LOCALAPPDATA%\Programs\SomaAgente\config.json` | endereço do painel e token |
| `%LOCALAPPDATA%\SomaAgente\fila.json` | blocos ainda não enviados |
| `%LOCALAPPDATA%\SomaAgente\capturas\` | prints ainda não enviados |
| `%LOCALAPPDATA%\SomaAgente\saude.json` | horas de saúde ainda não enviadas |
| `%LOCALAPPDATA%\SomaAgente\config-servidor.json` | última configuração recebida |
| `%LOCALAPPDATA%\SomaAgente\agente.log` | registro de erros (até 1 MB) |

## Limites conhecidos

- O executável não é assinado: o SmartScreen pode avisar na primeira execução.
  Assinatura e MSI entram na fase 4.
- Aplicativos da Microsoft Store aparecem como `applicationframehost`.
- Janela anônima do Chrome não é detectável (o título não muda); a do Edge é,
  pelo "InPrivate" no título.
- O expediente é conferido pelo relógio da máquina, que precisa estar no
  horário de Brasília. O servidor confere de novo pelo horário real.
- Atualizar o agente = rodar o `instalar.ps1` de novo na máquina.
- Ler o endereço liga o modo de acessibilidade do navegador, o que pode deixá-lo
  um pouco mais lento em páginas muito pesadas.
