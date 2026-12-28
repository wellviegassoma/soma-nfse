# Compila o SOMA Agente com o csc.exe do .NET Framework 4.x (já vem no Windows).
# Com -Publicar, copia o executável para frontend\public\agente e grava a versão e o
# SHA-256 em frontend\src\lib\produtividade-agente.json: depois do commit e do deploy,
# os agentes instalados baixam e se trocam sozinhos (a versão em Agente.cs tem de subir).
# Saída: bin\SomaAgente.exe — roda em qualquer Windows 10/11 sem instalar nada.
param([switch]$Publicar)
$ErrorActionPreference = "Stop"
$fw = "$env:WINDIR\Microsoft.NET\Framework64\v4.0.30319"
$raiz = Split-Path -Parent $MyInvocation.MyCommand.Path
New-Item -ItemType Directory -Force "$raiz\bin" | Out-Null
& "$fw\csc.exe" /nologo /target:winexe /optimize+ /platform:anycpu `
  "/out:$raiz\bin\SomaAgente.exe" `
  /r:System.dll /r:System.Core.dll /r:System.Drawing.dll /r:System.Windows.Forms.dll `
  /r:System.Web.Extensions.dll /r:System.Management.dll `
  "/r:$fw\WPF\UIAutomationClient.dll" "/r:$fw\WPF\UIAutomationTypes.dll" "/r:$fw\WPF\WindowsBase.dll" `
  "$raiz\src\Agente.cs" "$raiz\src\Maquina.cs" "$raiz\src\Instalacao.cs" "$raiz\src\Entrada.cs"
if ($LASTEXITCODE -ne 0) { throw "Falha na compilação." }
Write-Host "OK: $raiz\bin\SomaAgente.exe"
if ($Publicar) {
  $fonte = Get-Content "$raiz\src\Agente.cs" -Raw -Encoding UTF8
  if ($fonte -notmatch 'public const string Versao = "([0-9.]+)"') { throw "Não achei a versão em Agente.cs." }
  $versao = $Matches[1]
  $front = Join-Path (Split-Path -Parent $raiz) "frontend"
  New-Item -ItemType Directory -Force "$front\public\agente" | Out-Null
  Copy-Item "$raiz\bin\SomaAgente.exe" "$front\public\agente\SomaAgente.exe" -Force
  $sha = (Get-FileHash "$raiz\bin\SomaAgente.exe" -Algorithm SHA256).Hash.ToLower()
  $json = "{ ""versao"": ""$versao"", ""sha256"": ""$sha"" }" + [Environment]::NewLine
  [IO.File]::WriteAllText("$front\src\lib\produtividade-agente.json", $json, (New-Object Text.UTF8Encoding $false))
  Write-Host "Publicado para o próximo deploy: versão $versao, SHA-256 $sha"
}
