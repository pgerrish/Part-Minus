#!/bin/bash
set -e
cd "$(dirname "$0")"
export PATH="/opt/homebrew/bin:/usr/local/bin:$PATH"
if ! command -v node >/dev/null 2>&1; then
  for exe in "$HOME"/.nvm/versions/node/*/bin/node "$HOME"/.volta/bin/node; do
    if [ -x "$exe" ]; then export PATH="$(dirname "$exe"):$PATH"; fi
  done
fi
if ! command -v node >/dev/null 2>&1 || ! node -e 'process.exit(Number(process.versions.node.split(".")[0])>=18 ? 0 : 1)'; then
  printf '%s\n' 'ChatGPT tuning needs Node.js 18 or newer on this Mac.' 'Install a compatible Node.js release from https://nodejs.org/ and reopen this launcher.' 'The five local filters work immediately in Part-Minus.html.'
  /usr/bin/open Part-Minus.html
  exit 0
fi
exec node start.cjs
