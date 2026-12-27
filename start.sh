#!/usr/bin/env bash
# myai start karo: backend (+ queue worker agar hai) + browser hint.
# Band karne ke liye: isi Terminal me Ctrl+C (worker bhi saath band hoga).
# Ollama app/serve pehle se chalu rakho (ollama serve) — warna chat nahi chalega.
set -u
cd "$(dirname "$0")"
mkdir -p data data/assets cache/assets output queue workspace models

# .env load karo (agar hai) — PORT, model naam, keys yahi se aate hain
if [ -f .env ]; then
  set -a
  # shellcheck disable=SC1091
  . ./.env
  set +a
fi
PORT="${PORT:-3877}"
OLLAMA_URL="${OLLAMA_URL:-http://127.0.0.1:11434}"

# Port busy hai to pehle batao (shayad myai pehle se chal raha hai)
if command -v curl >/dev/null 2>&1 && curl -s -m 2 "http://127.0.0.1:${PORT}/health" >/dev/null 2>&1; then
  echo "ℹ️  myai pehle se chal raha lagta hai: http://127.0.0.1:${PORT}/"
  echo "   Dobara start nahi kar raha. Band karna ho to purane Terminal me Ctrl+C,"
  echo "   ya dekho kaun hai: lsof -i :${PORT}"
  exit 0
fi

# Ollama check (sirf warning — backend phir bhi start hoga, template fallback chalega)
if command -v curl >/dev/null 2>&1 && ! curl -s -m 2 "${OLLAMA_URL}/api/tags" >/dev/null 2>&1; then
  echo "⚠️  Ollama jawab nahi de raha (${OLLAMA_URL})."
  echo "   Ollama app kholo ya doosre Terminal me: ollama serve"
  echo "   (Backend start kar raha hu — chat/script ke liye Ollama chahiye hoga.)"
fi

# Queue worker agar maujood hai to background me chalao
WORKER=""
for candidate in backend/worker.js queue/worker.js worker.js backend/queue-worker.js; do
  if [ -f "$candidate" ]; then WORKER="$candidate"; break; fi
done
WORKER_PID=""
if [ -n "$WORKER" ]; then
  echo "▶️  Queue worker start: $WORKER"
  node "$WORKER" &
  WORKER_PID=$!
fi

cleanup() {
  if [ -n "$WORKER_PID" ]; then
    kill "$WORKER_PID" 2>/dev/null || true
  fi
}
trap cleanup INT TERM EXIT

echo ""
echo "✅ myai web app (bina VS Code): http://127.0.0.1:${PORT}/"
echo "   Browser me ye link kholo — Chat / Voice / Tasks / Short-Reel / Queue"
echo "   (Auto-open chahiye to: OPEN_BROWSER=1 bash start.sh)"
echo "🛑 Band karne ke liye: isi Terminal me Ctrl+C"
echo ""

if [ "${OPEN_BROWSER:-0}" = "1" ] && command -v open >/dev/null 2>&1; then
  ( sleep 1; open "http://127.0.0.1:${PORT}/" ) &
fi

node backend/server.js
