# Double-click launcher for the local demo on Windows (started by "Start IAS Florida (Windows).cmd").
# Finds Node.js 22+ or installs a private copy under .local\node (nothing system-wide),
# installs the project's packages the first time, then runs `npm run local`.
$ErrorActionPreference = 'Stop'
Set-Location (Join-Path $PSScriptRoot '..')
$needed = 22
function Say($en, $es) { Write-Host $en; Write-Host "  $es" -ForegroundColor DarkGray }
function NodeOk($exe) {
  try { $v = & $exe -p 'process.versions.node.split(".")[0]' 2>$null; return ([int]$v -ge $needed) } catch { return $false }
}
$portable = Join-Path (Get-Location) '.local\node'
if (NodeOk 'node') {
  Say "Node.js $(node -v) found." "Node.js $(node -v) encontrado."
} elseif ((Test-Path (Join-Path $portable 'node.exe')) -and (NodeOk (Join-Path $portable 'node.exe'))) {
  $env:Path = "$portable;$env:Path"
  Say "Using the private Node.js $(node -v) in .local\node." "Usando el Node.js privado $(node -v) de .local\node."
} else {
  $cpu = if ($env:PROCESSOR_ARCHITECTURE -eq 'ARM64') { 'arm64' } else { 'x64' }
  Say "Node.js $needed is not installed: downloading a private copy (about 50 MB, one time)..." "Node.js $needed no está instalado: descargando una copia privada (unos 50 MB, una sola vez)..."
  $sums = (Invoke-WebRequest -UseBasicParsing "https://nodejs.org/dist/latest-v$needed.x/SHASUMS256.txt").Content -split "`n"
  $file = ($sums | Where-Object { $_ -match "win-$cpu\.zip" } | Select-Object -First 1) -replace '^\S+\s+', ''
  $file = $file.Trim()
  if (-not $file) { throw "Could not find a Node.js download for win-$cpu." }
  $tmp = "$portable.tmp"; if (Test-Path $tmp) { Remove-Item -Recurse -Force $tmp }; New-Item -ItemType Directory -Path $tmp | Out-Null
  Invoke-WebRequest -UseBasicParsing "https://nodejs.org/dist/latest-v$needed.x/$file" -OutFile (Join-Path $tmp 'node.zip')
  Expand-Archive -Path (Join-Path $tmp 'node.zip') -DestinationPath $tmp -Force
  if (Test-Path $portable) { Remove-Item -Recurse -Force $portable }
  Move-Item (Join-Path $tmp ($file -replace '\.zip$', '')) $portable
  Remove-Item -Recurse -Force $tmp
  $env:Path = "$portable;$env:Path"
  Say "Node.js $(node -v) ready (private copy)." "Node.js $(node -v) listo (copia privada)."
}
if (-not (Test-Path 'node_modules')) {
  Say "Installing the project's packages (first time, a few minutes)..." "Instalando los paquetes del proyecto (la primera vez, unos minutos)..."
  npm install --no-audit --no-fund
  if ($LASTEXITCODE -ne 0) { throw "npm install failed" }
}
npm run local
