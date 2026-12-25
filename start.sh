#!/usr/bin/env bash
# One-command start: checks Node, installs app deps if needed, opens the board at http://localhost:8085 (or http://grok.board:8085 after ./add-host.sh)
set -euo pipefail
cd "$(dirname "$0")/app"

if ! command -v node >/dev/null 2>&1; then
  echo "Node.js is not installed. Install Node 18 or newer (https://nodejs.org or 'brew install node'), then run ./start.sh again."
  exit 1
fi
major="$(node -p 'process.versions.node.split(".")[0]')"
if [ "$major" -lt 18 ]; then
  echo "Node $(node -v) is too old. Install Node 18 or newer, then run ./start.sh again."
  exit 1
fi

# The webhook settings live in app/.env.local. Create it from the template once; never overwrite it.
if [ ! -f .env.local ]; then
  cp .env.example .env.local
  echo "Created app/.env.local. Fill in ACTION_BOARD_WEBHOOK_URL there so app answers reach Six."
fi

if [ ! -d node_modules ]; then
  echo "Installing app dependencies (first run only)..."
  npm install
fi

exec npx vite --port 8085 --strictPort --open
