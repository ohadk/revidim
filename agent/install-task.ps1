# Registers the sync agent as a scheduled task that starts with Windows (before anyone logs in) and restarts if it stops.
# Run by the installer: powershell -ExecutionPolicy Bypass -File install-task.ps1 -Dir "<install folder>" [-Remove]
param([Parameter(Mandatory = $true)][string]$Dir, [switch]$Remove)
$ErrorActionPreference = 'Stop'
$name = 'RevidimSync'
$data = Join-Path $env:ProgramData 'RevidimSync'

if (Get-ScheduledTask -TaskName $name -ErrorAction SilentlyContinue) {
  Stop-ScheduledTask -TaskName $name -ErrorAction SilentlyContinue
  Unregister-ScheduledTask -TaskName $name -Confirm:$false
}
if ($Remove) {
  if (Test-Path $data) { Remove-Item -Recurse -Force $data }   # local copy + protected keys of this PC
  exit 0
}

# data folder: SYSTEM + Administrators only (it holds the local copy of Revidim's data and the protected keys)
New-Item -ItemType Directory -Force -Path $data | Out-Null
icacls $data /inheritance:r /grant:r '*S-1-5-18:(OI)(CI)F' '*S-1-5-32-544:(OI)(CI)F' | Out-Null

$action = New-ScheduledTaskAction -Execute (Join-Path $Dir 'node.exe') -Argument ('"' + (Join-Path $Dir 'agent.mjs') + '"') -WorkingDirectory $Dir
$trigger = New-ScheduledTaskTrigger -AtStartup
$settings = New-ScheduledTaskSettingsSet -ExecutionTimeLimit ([TimeSpan]::Zero) -RestartCount 999 -RestartInterval (New-TimeSpan -Minutes 1) `
  -StartWhenAvailable -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -MultipleInstances IgnoreNew
$principal = New-ScheduledTaskPrincipal -UserId 'S-1-5-18' -LogonType ServiceAccount -RunLevel Highest
Register-ScheduledTask -TaskName $name -Action $action -Trigger $trigger -Settings $settings -Principal $principal `
  -Description 'Revidim -> cloud sync (every 5 minutes). Status: http://127.0.0.1:4310' -Force | Out-Null
Start-ScheduledTask -TaskName $name
