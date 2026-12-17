# OpenHome OS Installer for Windows PowerShell
# Usage: irm https://github.com/smazumdar261-IN/openhome-os/raw/main/go.ps1|iex
$ErrorActionPreference = 'Stop'

function Find-Python3 {
  foreach ($cand in @(@('py', '-3'), @('python', $null), @('python3', $null))) {
    $exe = $cand[0]
    $arg = $cand[1]
    try {
      if ($arg) {
        $v = & $exe $arg -c "import sys; print(sys.version_info[0])" 2>$null
      } else {
        $v = & $exe -c "import sys; print(sys.version_info[0])" 2>$null
      }
      if ($LASTEXITCODE -eq 0 -and "$v".Trim() -eq '3') { return $cand }
    } catch {}
  }
  return $null
}

$py = Find-Python3
if (-not $py) {
  Write-Host "Python 3 not found. Install it with: winget install -e --id Python.Python.3.12" -ForegroundColor Yellow
  throw "Python 3 is required."
}
if (-not (Get-Command tar -ErrorAction SilentlyContinue)) {
  throw "'tar' command not found (Windows 10/11 includes tar.exe)."
}
if (-not (Get-Command ssh -ErrorAction SilentlyContinue)) {
  throw "OpenSSH Client ('ssh') not found. Enable OpenSSH Client in Windows Optional Features."
}

$stage = Join-Path ([System.IO.Path]::GetTempPath()) ("openhome-" + [System.Guid]::NewGuid().ToString('N').Substring(0, 8))
New-Item -ItemType Directory -Path $stage -Force | Out-Null
try {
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
  if ($py[1]) {
    & $py[0] $py[1] $entry --bundle $src --plain-menu
  } else {
    & $py[0] $entry --bundle $src --plain-menu
  }
} finally {
  Remove-Item -Recurse -Force -ErrorAction SilentlyContinue $stage
}
