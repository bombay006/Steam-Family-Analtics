#!/bin/sh
# Steam Family Analytics: un solo proceso en http://127.0.0.1:8000
set -e
cd "$(dirname "$0")/backend"

PY=$(command -v python3 || command -v python) || { echo "Instala Python 3.10+"; exit 1; }
[ -x .venv/bin/python ] || "$PY" -m venv .venv
.venv/bin/python -m pip install -q --disable-pip-version-check -r requirements.txt

if [ ! -f ../frontend/dist/index.html ]; then
  command -v npm >/dev/null || { echo "Falta frontend/dist y no hay Node.js para compilarlo"; exit 1; }
  (cd ../frontend && npm install --no-audit --no-fund && npm run build)
fi

echo "Steam Family Analytics en http://127.0.0.1:8000  (Ctrl+C para cerrar)"
( sleep 2; (xdg-open http://127.0.0.1:8000 || open http://127.0.0.1:8000) >/dev/null 2>&1 ) &
exec .venv/bin/python -m uvicorn main:app --host 127.0.0.1 --port 8000
