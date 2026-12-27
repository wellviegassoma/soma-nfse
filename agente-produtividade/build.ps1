# Compila o SOMA Agente com o csc.exe do .NET Framework 4.x (já vem no Windows).
# Saída: bin\SomaAgente.exe — roda em qualquer Windows 10/11 sem instalar nada.
$ErrorActionPreference = "Stop"
$fw = "$env:WINDIR\Microsoft.NET\Framework64\v4.0.30319"
$raiz = Split-Path -Parent $MyInvocation.MyCommand.Path
New-Item -ItemType Directory -Force "$raiz\bin" | Out-Null
& "$fw\csc.exe" /nologo /target:winexe /optimize+ /platform:anycpu `
  "/out:$raiz\bin\SomaAgente.exe" `
  /r:System.dll /r:System.Core.dll /r:System.Drawing.dll /r:System.Windows.Forms.dll `
  /r:System.Web.Extensions.dll /r:System.Management.dll `
  "/r:$fw\WPF\UIAutomationClient.dll" "/r:$fw\WPF\UIAutomationTypes.dll" "/r:$fw\WPF\WindowsBase.dll" `
  "$raiz\src\Agente.cs" "$raiz\src\Maquina.cs"
if ($LASTEXITCODE -ne 0) { throw "Falha na compilação." }
Write-Host "OK: $raiz\bin\SomaAgente.exe"
