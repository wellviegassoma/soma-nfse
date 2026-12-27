# Remove o SOMA Agente do usuário atual. Os dados já enviados continuam no painel.
$ErrorActionPreference = "SilentlyContinue"
Unregister-ScheduledTask -TaskName "SOMA Agente" -Confirm:$false
Get-Process SomaAgente | Stop-Process -Force
Remove-Item -Recurse -Force (Join-Path $env:LOCALAPPDATA "Programs\SomaAgente")
Remove-Item -Recurse -Force (Join-Path $env:LOCALAPPDATA "SomaAgente")
Write-Host "SOMA Agente removido."
