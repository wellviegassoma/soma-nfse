# Instala o SOMA Agente para o usuário atual do Windows (fase 1, sem MSI).
#
# Uso, no PowerShell do próprio usuário da máquina (não precisa ser administrador):
#   .\instalar.ps1 -Config C:\caminho\config.json
#
# O config.json sai de /admin/produtividade/dispositivos ("Gerar token").
# Copia o executável para %LOCALAPPDATA%\Programs\SomaAgente, agenda o início
# a cada logon e já deixa rodando.
param([Parameter(Mandatory = $true)][string]$Config)
$ErrorActionPreference = "Stop"
$raiz = Split-Path -Parent $MyInvocation.MyCommand.Path
$exe = Join-Path $raiz "bin\SomaAgente.exe"
if (-not (Test-Path $exe)) { throw "Não achei $exe. Rode .\build.ps1 antes." }
if (-not (Test-Path $Config)) { throw "Não achei o config.json em $Config." }

$destino = Join-Path $env:LOCALAPPDATA "Programs\SomaAgente"
Get-Process SomaAgente -ErrorAction SilentlyContinue | Stop-Process -Force
New-Item -ItemType Directory -Force $destino | Out-Null
Copy-Item $exe (Join-Path $destino "SomaAgente.exe") -Force
Copy-Item $Config (Join-Path $destino "config.json") -Force

$alvo = Join-Path $destino "SomaAgente.exe"
$acao = New-ScheduledTaskAction -Execute $alvo
$gatilho = New-ScheduledTaskTrigger -AtLogOn -User "$env:USERDOMAIN\$env:USERNAME"
$ajustes = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -ExecutionTimeLimit ([TimeSpan]::Zero) -RestartCount 3 -RestartInterval (New-TimeSpan -Minutes 1)
Register-ScheduledTask -TaskName "SOMA Agente" -Action $acao -Trigger $gatilho -Settings $ajustes -Force | Out-Null
Start-ScheduledTask -TaskName "SOMA Agente"
Write-Host "Instalado em $destino e iniciado. O ícone aparece na bandeja, ao lado do relógio."
