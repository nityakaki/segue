#!/usr/bin/env bash
# Start Segue: builds the web app if needed, then serves everything on http://localhost:8765
set -euo pipefail
cd "$(dirname "$0")"

if [ ! -d .venv ]; then
  python3 -m venv .venv
  .venv/bin/pip install -q -r requirements.txt
fi
if [ ! -d web/dist ]; then
  (cd web && npm install --silent && npm run build --silent)
fi

echo "Segue is starting on http://localhost:8765"
exec .venv/bin/python -m segue
