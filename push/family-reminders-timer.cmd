@echo off
title Family reminders timer
set "SELF=%~f0"
powershell.exe -NoProfile -ExecutionPolicy Bypass -Command "Invoke-Expression ((Get-Content -Raw -LiteralPath $env:SELF) -split ('#P' + 'S#'), 2)[1]"
echo.
pause
exit /b
#PS#
# Family reminders timer for Windows. Double-click this file to set it up, change it or remove it.
# While this PC is on and you are signed in, it asks GitHub to run the "Phone reminders" job every 5 minutes, and also
# within about a minute of a change to the family board, so that a reminder set for a few minutes ahead is on time.
# The job itself decides what is due since its last run, so extra runs never send a reminder twice.
# The GitHub token and the family code are kept only on this PC, encrypted for this Windows user. From the board it only
# reads the number that goes up with each change. No administrator rights needed.
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
$TaskName = 'Family reminders timer'
$Dir = Join-Path $env:LOCALAPPDATA 'FamilyReminders'
$TokenPage = 'https://github.com/settings/personal-access-tokens/new?name=family-reminders-timer&expires_in=365&actions=write'
$BoardPage = 'https://div1128.github.io/-family-organizer/'

# The part that runs every 5 minutes, and watches the board in between
$Runner = @'
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
[Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor 3072
$Log = Join-Path $PSScriptRoot 'log.txt'
$Key = 'AIzaSyDiHLPVXIu6k5lJ46DzmSjAabrw9FIO8WI' # public web key, the same as in the app
function Write-Log($Text) {
  $old = @(); if (Test-Path -LiteralPath $Log) { $old = @(Get-Content -LiteralPath $Log -Tail 300) }
  Set-Content -LiteralPath $Log -Value ($old + ((Get-Date -Format 'yyyy-MM-dd HH:mm:ss') + '  ' + $Text))
}
function Get-Secret($Name) {
  $file = Join-Path $PSScriptRoot $Name; if (-not (Test-Path -LiteralPath $file)) { return '' }
  $secure = (Get-Content -Raw -LiteralPath $file).Trim() | ConvertTo-SecureString
  return (New-Object Net.NetworkCredential('', $secure)).Password
}
function Set-Secret($Name, $Value) { ConvertTo-SecureString $Value -AsPlainText -Force | ConvertFrom-SecureString | Set-Content -LiteralPath (Join-Path $PSScriptRoot $Name) }
function Get-Status($Err) { if ($Err.Exception.Response) { return [int]$Err.Exception.Response.StatusCode }; return 0 }
# A message on the screen, once a day for each problem
function Show-Problem($Name, $Text) {
  $file = Join-Path $PSScriptRoot "warned-$Name.txt"; $today = Get-Date -Format 'yyyy-MM-dd'
  if ($Quiet -or ((Test-Path -LiteralPath $file) -and (Get-Content -Raw -LiteralPath $file).Trim() -eq $today)) { return }
  Set-Content -LiteralPath $file -Value $today
  (New-Object -ComObject WScript.Shell).Popup($Text, 120, 'Family reminders', 48) | Out-Null
}
# Asks GitHub to run the job. Returns 'ok' or the error number.
function Start-Reminders($Why) {
  try {
    $token = Get-Secret 'token.txt'
    Invoke-RestMethod -Method Post -TimeoutSec 30 -ContentType 'application/json' -Body '{"ref":"main"}' `
      -Uri 'https://api.github.com/repos/div1128/-family-organizer/actions/workflows/reminders.yml/dispatches' `
      -Headers @{ Authorization = "Bearer $token"; Accept = 'application/vnd.github+json' } -UserAgent 'family-reminders-timer' | Out-Null
    Write-Log "Started the reminder job ($Why)."
    return 'ok'
  } catch {
    $status = Get-Status $_
    Write-Log "Could not start the job (status $status)."
    # A wrong or expired token never fixes itself. No internet is just tried again.
    if ((401, 403, 404) -contains $status) { Show-Problem 'token' 'Family phone reminders have stopped: GitHub no longer accepts the token. Open the timer setup file again to add a new one.' }
    return "$status"
  }
}
# Signs in to the board's database like any family device, and keeps that sign-in for next time
function Connect-Board {
  $refresh = Get-Secret 'signin.txt'
  if ($refresh) {
    try {
      $r = Invoke-RestMethod -Method Post -TimeoutSec 20 -Uri "https://securetoken.googleapis.com/v1/token?key=$Key" -Body @{ grant_type = 'refresh_token'; refresh_token = $refresh }
      return $r.id_token
    } catch { if ((Get-Status $_) -ne 400) { throw } }
  }
  $r = Invoke-RestMethod -Method Post -TimeoutSec 20 -ContentType 'application/json' -Uri "https://identitytoolkit.googleapis.com/v1/accounts:signUp?key=$Key" -Body '{"returnSecureToken":true}'
  Set-Secret 'signin.txt' $r.refreshToken
  return $r.idToken
}
# The board's change number: 'gone' if there is no board with this code any more, '' if it can't be read now
function Get-Change($Family, $SignIn) {
  try {
    $r = Invoke-RestMethod -TimeoutSec 20 -Headers @{ Authorization = "Bearer $SignIn" } `
      -Uri "https://firestore.googleapis.com/v1/projects/family-board-3b600/databases/(default)/documents/families/${Family}?mask.fieldPaths=rev&mask.fieldPaths=next"
    if ($r.fields.next) { return 'gone' }
    return [string]$r.fields.rev.integerValue
  } catch { if ((Get-Status $_) -eq 404) { return 'gone' }; return '' }
}
if (-not $Setup) {
  $begin = Get-Date; $family = ''; $signIn = ''; $seen = ''
  try { $family = Get-Secret 'family.txt'; if ($family) { $signIn = Connect-Board; $seen = Get-Change $family $signIn } } catch { Write-Log 'Could not read the board. Trying again in 5 minutes.' }
  Start-Reminders 'every 5 minutes' | Out-Null
  $lastStart = Get-Date; $waiting = $false
  if ($seen -eq 'gone') { Write-Log 'The family code no longer opens the board.'; Show-Problem 'family' 'The family code has changed. Phone reminders still work, but ones added at the last minute can be late. Open the timer setup file again to add the new code.' }
  elseif ($signIn) {
    # Look at the board every 20 seconds. Start the job after a change, at most once a minute
    while (((Get-Date) - $begin).TotalSeconds -lt 270) {
      Start-Sleep -Seconds 20
      $change = Get-Change $family $signIn
      if ($change -eq 'gone') { break }
      if ($change -and $change -ne $seen) { if ($seen) { $waiting = $true }; $seen = $change }
      if ($waiting -and ((Get-Date) - $lastStart).TotalSeconds -ge 60) { Start-Reminders 'the board changed' | Out-Null; $lastStart = Get-Date; $waiting = $false }
    }
  }
}
'@

function Remove-Timer {
  if (Get-ScheduledTask -TaskName $TaskName -ErrorAction SilentlyContinue) { Stop-ScheduledTask -TaskName $TaskName; Unregister-ScheduledTask -TaskName $TaskName -Confirm:$false }
  if (Test-Path -LiteralPath $Dir) { Remove-Item -LiteralPath $Dir -Recurse -Force }
}

# Waits until something that fits is copied anywhere on this PC
function Wait-Copy($Pattern) {
  while ($true) {
    $clip = Get-Clipboard -Raw -ErrorAction SilentlyContinue
    if ($clip -match $Pattern) { return $Matches[1] }
    Start-Sleep -Milliseconds 700
  }
}

function Add-Token {
  Write-Host ''
  Write-Host 'GITHUB TOKEN. Your browser will open the GitHub page that makes a token. On that page:'
  Write-Host '  1. Repository access: choose "Only select repositories", then "-family-organizer".'
  Write-Host '  2. Permissions: check that Actions says "Read and write".'
  Write-Host '  3. Click "Generate token", then the copy button next to the token.'
  Write-Host ''
  Read-Host 'Press Enter to open the page' | Out-Null
  if ((Get-Clipboard -Raw -ErrorAction SilentlyContinue) -match 'github_pat_') { Set-Clipboard -Value ' ' }
  Start-Process $TokenPage
  while ($true) {
    Write-Host 'Waiting for you to copy the token. You do not need to paste it anywhere...'
    Set-Secret 'token.txt' (Wait-Copy '(github_pat_[A-Za-z0-9_]{20,})')
    Write-Host 'Got it. Checking it with GitHub...'
    $r = Start-Reminders 'setup'
    if ($r -eq 'ok') { Set-Clipboard -Value ' '; return }
    if ($r -eq '401') { Write-Host 'GitHub says this token is not valid. Make a new one and copy it.' -ForegroundColor Yellow }
    elseif ($r -eq '403' -or $r -eq '404') { Write-Host 'The token works, but it is missing something. On GitHub, edit it: choose the repository "-family-organizer" and set Actions to "Read and write". Then copy it again, or make a new one.' -ForegroundColor Yellow }
    else { Write-Host 'Could not reach GitHub. Check the internet connection.' -ForegroundColor Yellow }
    Read-Host 'Press Enter to try again' | Out-Null
  }
}

function Add-Family {
  Write-Host ''
  Write-Host 'FAMILY LINK. The family board will open in your browser. On the board:'
  Write-Host '  1. If it is locked, unlock it with the parent PIN.'
  Write-Host '  2. Click the "Family" button at the bottom, then "Copy link".'
  Write-Host 'The link stays on this PC.'
  Write-Host ''
  Read-Host 'Press Enter to open the board' | Out-Null
  if ((Get-Clipboard -Raw -ErrorAction SilentlyContinue) -match 'family=') { Set-Clipboard -Value ' ' }
  Start-Process $BoardPage
  while ($true) {
    Write-Host 'Waiting for you to copy the family link...'
    $code = Wait-Copy '[?&]family=([a-z0-9]{20,})'
    Write-Host 'Got it. Checking it...'
    $change = ''; try { $change = Get-Change $code (Connect-Board) } catch { }
    if ($change -and $change -ne 'gone') { Set-Secret 'family.txt' $code; return }
    if ($change -eq 'gone') { Write-Host 'No family board opens with this link. Copy the link again from the board.' -ForegroundColor Yellow }
    else { Write-Host 'Could not reach the board. Check the internet connection.' -ForegroundColor Yellow }
    Read-Host 'Press Enter to try again' | Out-Null
  }
}

function Install-Timer([bool]$NewToken, [bool]$NewFamily) {
  if (Get-ScheduledTask -TaskName $TaskName -ErrorAction SilentlyContinue) { Stop-ScheduledTask -TaskName $TaskName }
  New-Item -ItemType Directory -Force -Path $Dir | Out-Null
  Set-Content -LiteralPath (Join-Path $Dir 'run.ps1') -Value $Runner
  $Setup = $true; $Quiet = $true; . (Join-Path $Dir 'run.ps1')
  if ($NewToken -or -not (Get-Secret 'token.txt')) { Add-Token }
  if ($NewFamily -or -not (Get-Secret 'family.txt')) { Add-Family }
  Get-ChildItem -LiteralPath $Dir -Filter 'warned*.txt' | Remove-Item
  $action = New-ScheduledTaskAction -Execute 'conhost.exe' -Argument ('--headless powershell.exe -NoProfile -ExecutionPolicy Bypass -File "' + (Join-Path $Dir 'run.ps1') + '"')
  $trigger = New-ScheduledTaskTrigger -Once -At (Get-Date).AddMinutes(1) -RepetitionInterval (New-TimeSpan -Minutes 5)
  $settings = New-ScheduledTaskSettingsSet -StartWhenAvailable -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -MultipleInstances IgnoreNew -ExecutionTimeLimit (New-TimeSpan -Minutes 10)
  Register-ScheduledTask -TaskName $TaskName -Action $action -Trigger $trigger -Settings $settings -Description 'Starts the family phone reminders job on GitHub every 5 minutes and when the board changes.' -Force | Out-Null
  Write-Host ''
  Write-Host 'Done. The timer is on, and starts again by itself when you sign in to Windows.' -ForegroundColor Green
  Write-Host 'You can close this window. To change or remove the timer, open this file again.'
}

try {
  $on = Get-ScheduledTask -TaskName $TaskName -ErrorAction SilentlyContinue
  if ($on -and (Test-Path -LiteralPath (Join-Path $Dir 'family.txt'))) {
    Write-Host 'The family reminders timer is already on.'
    $log = Join-Path $Dir 'log.txt'
    if (Test-Path -LiteralPath $log) { Write-Host 'Last runs:'; Get-Content -LiteralPath $log -Tail 3 | ForEach-Object { Write-Host "  $_" } }
    $c = Read-Host 'Type 1 to add a new token, 2 to add a new family link, 3 to remove the timer, or just press Enter to leave it on'
    if ($c -eq '1') { Install-Timer $true $false } elseif ($c -eq '2') { Install-Timer $false $true }
    elseif ($c -eq '3') { Remove-Timer; Write-Host 'The timer is removed. You can also delete the token on GitHub.' }
  } else {
    if ($on) { Write-Host 'Updating the timer. Your GitHub token is kept.' }
    Install-Timer $false $false
  }
} catch { Write-Host ('Something went wrong: ' + $_.Exception.Message) -ForegroundColor Red }
