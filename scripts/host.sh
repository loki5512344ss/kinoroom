#!/usr/bin/env bash
# Run KinoRoom on your domain with automatic HTTPS:
#   bun run host watch.example.com
set -euo pipefail
cd "$(dirname "$0")/.."

address=${1:?"usage: bun run host <domain>"}
case $address in
  *://*) public=$address ;;
  *) public="https://$address" ;;
esac
port=${PORT:-3000}

if command -v caddy >/dev/null; then
  caddy=(caddy)
elif command -v nix >/dev/null; then
  caddy=(nix run nixpkgs#caddy --)
else
  echo "Install caddy first: https://caddyserver.com/docs/install" >&2
  exit 1
fi

HOST=127.0.0.1 PORT=$port TRUST_PROXY=1 NODE_ENV=production PUBLIC_URL=$public bun src/server.js &
server=$!
trap 'kill "$server" 2>/dev/null || true' EXIT

"${caddy[@]}" reverse-proxy --from "$address" --to "127.0.0.1:$port"
