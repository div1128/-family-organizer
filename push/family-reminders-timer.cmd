@echo off
title Family reminders timer
set "SELF=%~f0"
powershell.exe -NoProfile -ExecutionPolicy Bypass -Command "Invoke-Expression ((Get-Content -Raw -LiteralPath $env:SELF) -split ('#P' + 'S#'), 2)[1]"
echo.
pause
exit /b
#PS#
# Family reminders timer for Windows. Double-click this file to set it up, change the token or remove it.
# Every 5 minutes, while this PC is on and you are signed in, it asks GitHub to run the "Phone reminders" job.
# The job itself decides what is due since its last run, so extra runs never send a reminder twice.
# The GitHub token is kept only on this PC, encrypted for this Windows user. No administrator rights needed.
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
$TaskName = 'Family reminders timer'
$Dir = Join-Path $env:LOCALAPPDATA 'FamilyReminders'
$TokenPage = 'https://github.com/settings/personal-access-tokens/new?name=family-reminders-timer&expires_in=365&actions=write'

# The part that runs every 5 minutes
$Runner = @'
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
[Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor 3072
$Log = Join-Path $PSScriptRoot 'log.txt'
$Warned = Join-Path $PSScriptRoot 'warned.txt'
function Write-Log($Text) {
  $old = @(); if (Test-Path -LiteralPath $Log) { $old = @(Get-Content -LiteralPath $Log -Tail 300) }
  Set-Content -LiteralPath $Log -Value ($old + ((Get-Date -Format 'yyyy-MM-dd HH:mm:ss') + '  ' + $Text))
}
try {
  $secure = (Get-Content -Raw -LiteralPath (Join-Path $PSScriptRoot 'token.txt')).Trim() | ConvertTo-SecureString
  $token = (New-Object Net.NetworkCredential('', $secure)).Password
  Invoke-RestMethod -Method Post -TimeoutSec 30 -ContentType 'application/json' -Body '{"ref":"main"}' `
    -Uri 'https://api.github.com/repos/div1128/-family-organizer/actions/workflows/reminders.yml/dispatches' `
    -Headers @{ Authorization = "Bearer $token"; Accept = 'application/vnd.github+json' } -UserAgent 'family-reminders-timer' | Out-Null
  Write-Log 'Started the reminder job.'
  if (Test-Path -LiteralPath $Warned) { Remove-Item -LiteralPath $Warned }
  $Result = 'ok'
} catch {
  $status = 0; if ($_.Exception.Response) { $status = [int]$_.Exception.Response.StatusCode }
  Write-Log "Could not start the job (status $status)."
  $Result = "$status"
  # A wrong or expired token never fixes itself, so say so, once a day. No internet is just tried again.
  $today = Get-Date -Format 'yyyy-MM-dd'
  if (-not $Quiet -and (401, 403, 404) -contains $status -and -not ((Test-Path -LiteralPath $Warned) -and (Get-Content -Raw -LiteralPath $Warned).Trim() -eq $today)) {
    Set-Content -LiteralPath $Warned -Value $today
    (New-Object -ComObject WScript.Shell).Popup('Family phone reminders have stopped: GitHub no longer accepts the token. Open the timer setup file again to add a new one.', 120, 'Family reminders', 48) | Out-Null
  }
}
'@

function Test-Run { $Quiet = $true; . (Join-Path $Dir 'run.ps1'); return $Result }

function Remove-Timer {
  if (Get-ScheduledTask -TaskName $TaskName -ErrorAction SilentlyContinue) { Unregister-ScheduledTask -TaskName $TaskName -Confirm:$false }
  if (Test-Path -LiteralPath $Dir) { Remove-Item -LiteralPath $Dir -Recurse -Force }
}

function Install-Timer {
  Write-Host ''
  Write-Host 'Your browser will open the GitHub page that makes a token. On that page:'
  Write-Host '  1. Repository access: choose "Only select repositories", then "-family-organizer".'
  Write-Host '  2. Permissions: check that Actions says "Read and write".'
  Write-Host '  3. Click "Generate token", then the copy button next to the token.'
  Write-Host ''
  Read-Host 'Press Enter to open the page' | Out-Null
  $before = Get-Clipboard -Raw -ErrorAction SilentlyContinue
  if ($before -match 'github_pat_') { Set-Clipboard -Value ' ' }
  Start-Process $TokenPage
  New-Item -ItemType Directory -Force -Path $Dir | Out-Null
  Set-Content -LiteralPath (Join-Path $Dir 'run.ps1') -Value $Runner
  while ($true) {
    Write-Host 'Waiting for you to copy the token. You do not need to paste it anywhere...'
    $token = ''
    while (-not $token) {
      Start-Sleep -Milliseconds 700
      $clip = Get-Clipboard -Raw -ErrorAction SilentlyContinue
      if ($clip -match '(github_pat_[A-Za-z0-9_]{20,})') { $token = $Matches[1] }
    }
    ConvertTo-SecureString $token -AsPlainText -Force | ConvertFrom-SecureString | Set-Content -LiteralPath (Join-Path $Dir 'token.txt')
    Write-Host 'Got it. Checking it with GitHub...'
    $r = Test-Run
    if ($r -eq 'ok') { Set-Clipboard -Value ' '; break }
    if ($r -eq '401') { Write-Host 'GitHub says this token is not valid. Make a new one and copy it.' -ForegroundColor Yellow }
    elseif ($r -eq '403' -or $r -eq '404') { Write-Host 'The token works, but it is missing something. On GitHub, edit it: choose the repository "-family-organizer" and set Actions to "Read and write". Then copy it again, or make a new one.' -ForegroundColor Yellow }
    else { Write-Host 'Could not reach GitHub. Check the internet connection.' -ForegroundColor Yellow }
    Read-Host 'Press Enter to try again' | Out-Null
  }
  $action = New-ScheduledTaskAction -Execute 'conhost.exe' -Argument ('--headless powershell.exe -NoProfile -ExecutionPolicy Bypass -File "' + (Join-Path $Dir 'run.ps1') + '"')
  $trigger = New-ScheduledTaskTrigger -Once -At (Get-Date).AddMinutes(1) -RepetitionInterval (New-TimeSpan -Minutes 5)
  $settings = New-ScheduledTaskSettingsSet -StartWhenAvailable -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -MultipleInstances IgnoreNew -ExecutionTimeLimit (New-TimeSpan -Minutes 4)
  Register-ScheduledTask -TaskName $TaskName -Action $action -Trigger $trigger -Settings $settings -Description 'Starts the family phone reminders job on GitHub every 5 minutes.' -Force | Out-Null
  Write-Host ''
  Write-Host 'Done. The timer is on, and starts again by itself when you sign in to Windows.' -ForegroundColor Green
  Write-Host 'You can close this window. To change or remove the timer, open this file again.'
}

try {
  if (Get-ScheduledTask -TaskName $TaskName -ErrorAction SilentlyContinue) {
    Write-Host 'The family reminders timer is already on.'
    $log = Join-Path $Dir 'log.txt'
    if (Test-Path -LiteralPath $log) { Write-Host 'Last runs:'; Get-Content -LiteralPath $log -Tail 3 | ForEach-Object { Write-Host "  $_" } }
    $c = Read-Host 'Type 1 to add a new token, 2 to remove the timer, or just press Enter to leave it on'
    if ($c -eq '1') { Install-Timer } elseif ($c -eq '2') { Remove-Timer; Write-Host 'The timer is removed. You can also delete the token on GitHub.' }
  } else { Install-Timer }
} catch { Write-Host ('Something went wrong: ' + $_.Exception.Message) -ForegroundColor Red }
