# OpenHome OS Installer for Windows PowerShell
# Usage: irm https://github.com/smazumdar261-IN/openhome-os/raw/main/go.ps1|iex
$ErrorActionPreference = 'Stop'

function Find-Python3 {
  foreach ($cand in @(@('py', '-3'), @('python', $null), @('python3', $null))) {
    $exe = $cand[0]; $arg = $cand[1]
    try {
      $v = if ($arg) { & $exe $arg -c "import sys; print(sys.version_info[0])" 2>$null } else { & $exe -c "import sys; print(sys.version_info[0])" 2>$null }
      if ($LASTEXITCODE -eq 0 -and "$v".Trim() -eq '3') { return $cand }
    } catch {}
  }
  return $null
}

$stage = Join-Path ([System.IO.Path]::GetTempPath()) ("openhome-" + [System.Guid]::NewGuid().ToString('N').Substring(0, 8))
New-Item -ItemType Directory -Path $stage -Force | Out-Null
$tempPyWinGet = $false

try {
  $py = Find-Python3
  if (-not $py) {
    if (Get-Command winget -ErrorAction SilentlyContinue) {
      Write-Host ">> Python 3 is missing. Installing temporary Python 3 via winget (will uninstall after OpenHome OS finishes)..." -ForegroundColor Yellow
      & winget install -e --id Python.Python.3.12 --silent --accept-package-agreements --accept-source-agreements
      $env:Path = [System.Environment]::GetEnvironmentVariable('Path','Machine') + ';' + [System.Environment]::GetEnvironmentVariable('Path','User')
      $py = Find-Python3
      if ($py) { $tempPyWinGet = $true }
    }
    if (-not $py) {
      Write-Host "Python 3 not found. Install it from https://www.python.org/downloads/ (include tcl/tk) and retry." -ForegroundColor Red
      throw "Python 3 is required."
    }
  }
  if (-not (Get-Command tar -ErrorAction SilentlyContinue)) { throw "'tar' command not found (Windows 10/11 includes tar.exe)." }
  if (-not (Get-Command ssh -ErrorAction SilentlyContinue)) { throw "OpenSSH Client ('ssh') not found. Enable OpenSSH Client in Windows Optional Features." }

  # If tkinter GUI is missing, install windows-curses temporarily inside $stage\pydeps so it cleans up automatically
  $hasTk = $false
  try {
    if ($py[1]) { & $py[0] $py[1] -c "import tkinter" 2>$null } else { & $py[0] -c "import tkinter" 2>$null }
    if ($LASTEXITCODE -eq 0) { $hasTk = $true }
  } catch {}
  if (-not $hasTk) {
    $pydeps = Join-Path $stage 'pydeps'
    New-Item -ItemType Directory -Path $pydeps -Force | Out-Null
    Write-Host ">> Installing temporary clickable UI helper inside temp folder (auto-removed on exit)..." -ForegroundColor Yellow
    if ($py[1]) { & $py[0] $py[1] -m pip install --no-cache-dir --quiet --target $pydeps windows-curses 2>$null } else { & $py[0] -m pip install --no-cache-dir --quiet --target $pydeps windows-curses 2>$null }
    $env:PYTHONPATH = $pydeps
  }

  $tgz = Join-Path $stage 'a.tgz'
  $src = Join-Path $stage 'src'
  New-Item -ItemType Directory -Path $src -Force | Out-Null
  Write-Host ">> Downloading OpenHome OS installer from GitHub..." -ForegroundColor Cyan
  [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
  try {
    Invoke-WebRequest -Uri 'https://codeload.github.com/smazumdar261-IN/openhome-os/tar.gz/refs/heads/main' -OutFile $tgz -UseBasicParsing
  } catch {
    Invoke-WebRequest -Uri 'https://github.com/smazumdar261-IN/openhome-os/archive/refs/heads/main.tar.gz' -OutFile $tgz -UseBasicParsing
  }
  & tar -xzf $tgz -C $src --strip-components=1
  $entry = Join-Path $src 'install_openhome_router.py'
  if ($py[1]) { & $py[0] $py[1] $entry --bundle $src } else { & $py[0] $entry --bundle $src }
} finally {
  if ($tempPyWinGet -and (Get-Command winget -ErrorAction SilentlyContinue)) {
    Write-Host ">> Removing temporary Python 3 installed for OpenHome OS setup..." -ForegroundColor Yellow
    & winget uninstall -e --id Python.Python.3.12 --silent 2>$null | Out-Null
  }
  Remove-Item -Recurse -Force -ErrorAction SilentlyContinue $stage
}
