# OpenHome OS Installer for Windows PowerShell
# Usage: irm https://github.com/smazumdar261-IN/openhome-os/raw/main/go.ps1|iex
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'

$stage = Join-Path ([System.IO.Path]::GetTempPath()) ("openhome-" + [System.Guid]::NewGuid().ToString('N').Substring(0, 8))
New-Item -ItemType Directory -Path $stage -Force | Out-Null

try {
  $key = $env:OPENHOME_KEY
  if ([string]::IsNullOrWhiteSpace($key)) {
    $key = Read-Host "Enter your OpenHome App Key (get one from @openhome_app_access_bot)"
  }
  $key = ($key -replace '\s', '').ToUpper()
  if ([string]::IsNullOrWhiteSpace($key)) { throw "App Key is required." }

  Write-Host ">> Opening OpenHome OS Installer..." -ForegroundColor Cyan
  [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
  $exe = Join-Path $stage 'openhome-installer-windows-x86_64.exe'
  $url = "https://openhome-cloud-broker.openhome-os.workers.dev/installer/download?key=$key&os=windows"

  try {
    Invoke-WebRequest -Uri $url -OutFile $exe -UseBasicParsing | Out-Null
  } catch {
    throw "Invalid or revoked App Key (or installer build still publishing). Ask @openhome_app_access_bot."
  }

  $p = Start-Process -FilePath $exe -PassThru -Wait
  if ($p.ExitCode -ne 0) { exit $p.ExitCode }
} finally {
  Remove-Item -Recurse -Force -ErrorAction SilentlyContinue $stage
}
