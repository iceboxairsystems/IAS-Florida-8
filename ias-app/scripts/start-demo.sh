#!/usr/bin/env bash
# Double-click launcher for the local demo (Mac, Linux). Windows uses scripts/start-demo.ps1.
# Finds Node.js 22+ (or installs a private copy under .local/node, nothing system-wide),
# installs the project's packages the first time, then runs `npm run local`.
# Usage: bash scripts/start-demo.sh [--check]   (--check: only make sure Node is ready)
set -euo pipefail
cd "$(dirname "$0")/.."

say() { printf '%s\n  %s\n' "$1" "$2"; }
pause_on_exit() {
  local code=$?
  if [ "$code" -ne 0 ] && [ -t 0 ] && [ "${IAS_NO_PAUSE:-}" != "1" ]; then
    printf '\nSomething went wrong (see above). Press Enter to close.\nAlgo falló (mira arriba). Pulsa Enter para cerrar.\n'
    read -r _ || true
  fi
}
trap pause_on_exit EXIT

NEEDED_MAJOR=22
node_ok() { command -v "$1" >/dev/null 2>&1 && [ "$("$1" -p 'process.versions.node.split(".")[0]' 2>/dev/null || echo 0)" -ge "$NEEDED_MAJOR" ]; }

PORTABLE=".local/node"
if [ "${IAS_PORTABLE_NODE:-}" != "1" ] && node_ok node; then
  say "Node.js $(node -v) found." "Node.js $(node -v) encontrado."
elif [ -x "$PORTABLE/bin/node" ] && node_ok "$PORTABLE/bin/node"; then
  export PATH="$PWD/$PORTABLE/bin:$PATH"
  say "Using the private Node.js $(node -v) in .local/node." "Usando el Node.js privado $(node -v) de .local/node."
else
  os="$(uname -s)"; arch="$(uname -m)"
  case "$os" in Darwin) plat=darwin ;; Linux) plat=linux ;; *) echo "Unsupported system: $os"; exit 1 ;; esac
  case "$arch" in arm64|aarch64) cpu=arm64 ;; x86_64|amd64) cpu=x64 ;; *) echo "Unsupported CPU: $arch"; exit 1 ;; esac
  say "Node.js $NEEDED_MAJOR is not installed: downloading a private copy (about 50 MB, one time)…" \
      "Node.js $NEEDED_MAJOR no está instalado: descargando una copia privada (unos 50 MB, una sola vez)…"
  file="$(curl -fsSL "https://nodejs.org/dist/latest-v${NEEDED_MAJOR}.x/SHASUMS256.txt" | awk -v p="$plat-$cpu.tar.gz" '$2 ~ p {print $2; exit}')"
  [ -n "$file" ] || { echo "Could not find a Node.js download for $plat-$cpu."; exit 1; }
  rm -rf "$PORTABLE.tmp" && mkdir -p "$PORTABLE.tmp"
  curl -fL --progress-bar -o "$PORTABLE.tmp/node.tar.gz" "https://nodejs.org/dist/latest-v${NEEDED_MAJOR}.x/$file"
  tar -xzf "$PORTABLE.tmp/node.tar.gz" -C "$PORTABLE.tmp"
  rm -rf "$PORTABLE" && mv "$PORTABLE.tmp/${file%.tar.gz}" "$PORTABLE" && rm -rf "$PORTABLE.tmp"
  export PATH="$PWD/$PORTABLE/bin:$PATH"
  say "Node.js $(node -v) ready (private copy)." "Node.js $(node -v) listo (copia privada)."
fi

if [ "${1:-}" = "--check" ]; then
  echo "node=$(command -v node) npm=$(npm -v)"
  exit 0
fi

if [ ! -d node_modules ] || [ package-lock.json -nt node_modules/.package-lock.json ]; then
  say "Installing the project's packages (first time, a few minutes)…" "Instalando los paquetes del proyecto (la primera vez, unos minutos)…"
  npm install --no-audit --no-fund
fi

exec npm run local -- "$@"
