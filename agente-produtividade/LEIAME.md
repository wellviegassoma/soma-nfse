# SOMA Agente — Produtividade

Programa Windows que registra o uso do computador e envia para o painel
`/admin/produtividade` do soma-nfse. Desenho completo em `docs/produtividade.md`.

## O que faz (fase 1, versão 0.1.0)

- A cada 5 s lê a janela em primeiro plano: programa, título e, no Chrome, Edge,
  Brave e Firefox, o endereço da aba (sem os parâmetros depois do `?`).
- Mede há quanto tempo não há teclado nem mouse; passou do limite (3 min), vira
  bloco "ocioso". **Não registra o que é digitado.**
- Junta em blocos, cortados nos múltiplos de 5 minutos do relógio, e envia a
  cada 5 minutos para `/api/produtividade/ingest` com o token do dispositivo.
- Sem internet, guarda em `%LOCALAPPDATA%\SomaAgente\fila.json` e envia depois.
- Fica com ícone na bandeja; o menu "Situação" mostra o último envio.

Ainda não faz: print, categorias, lista de exclusão, inventário e saúde da
máquina (fases 2 e 3).

## Compilar

Não precisa instalar nada: usa o compilador do .NET Framework que vem no Windows.

```powershell
.\build.ps1
```

Sai `bin\SomaAgente.exe` (cerca de 20 KB), que roda em qualquer Windows 10/11.
Por isso o código é C# 5: sem interpolação de string, sem `?.`, sem `out var`.

## Instalar numa máquina

1. No painel, em Produtividade → Dispositivos, escolha a pessoa, dê um nome à
   máquina e clique em "Gerar token". Salve o texto mostrado como `config.json`.
2. Na máquina, logado como a pessoa que usa:

```powershell
.\instalar.ps1 -Config C:\caminho\config.json
```

Para remover: `.\desinstalar.ps1`. Para cortar o envio sem ir até a máquina:
"Revogar" no painel.

## Arquivos na máquina

| Caminho | O que é |
|---|---|
| `%LOCALAPPDATA%\Programs\SomaAgente\SomaAgente.exe` | o agente |
| `%LOCALAPPDATA%\Programs\SomaAgente\config.json` | endereço do painel e token |
| `%LOCALAPPDATA%\SomaAgente\fila.json` | blocos ainda não enviados |
| `%LOCALAPPDATA%\SomaAgente\agente.log` | registro de erros (até 1 MB) |

## Limites conhecidos

- O executável não é assinado: o SmartScreen pode avisar na primeira execução.
  Assinatura e MSI entram na fase 4.
- Aplicativos da Microsoft Store aparecem como `applicationframehost`.
- Ler o endereço liga o modo de acessibilidade do navegador, o que pode deixá-lo
  um pouco mais lento em páginas muito pesadas.
