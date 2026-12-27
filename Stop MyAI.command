#!/usr/bin/env bash
# MyAI band karo — backend + queue worker saaf tareeke se.
# Ollama band NAHI hota (wo alag app hai, chaho to khud band karo).
set -u
SELF_DIR="$(cd "$(dirname "$0")" && pwd)"
PROJECT=""
for cand in "${MYAI_HOME:-}" "$SELF_DIR" \
            "$(cat "$HOME/.myai_home" 2>/dev/null || true)" \
            "$HOME/myai" "/Applications/XAMPP/xamppfiles/htdocs/myai"; do
  if [ -n "$cand" ] && [ -f "$cand/backend/server.js" ]; then PROJECT="$cand"; break; fi
done
[ -n "$PROJECT" ] && cd "$PROJECT"
echo "🛑 MyAI band kar raha hu..."

stop_pid() { # pidfile, naam
  if [ -f "$1" ]; then
    PID="$(cat "$1" 2>/dev/null || true)"
    if [ -n "${PID:-}" ] && kill -0 "$PID" 2>/dev/null; then
      kill "$PID" 2>/dev/null && echo "✅ $2 band (pid $PID)"
      sleep 1; kill -9 "$PID" 2>/dev/null || true
    else
      echo "ℹ️  $2 pehle se band tha"
    fi
    rm -f "$1"
  else
    echo "ℹ️  $2 ka pid nahi mila (shayad pehle se band hai)"
  fi
}
stop_pid data/myai.pid "Backend"
stop_pid data/worker.pid "Queue worker"
echo "✅ MyAI band ho gaya. Dobara chalana ho to MyAI.command double-click karo."
echo "   (Ollama chalta rahega — band karna ho to Ollama app se Quit karo.)"
echo ""
[ "${MYAI_NO_PAUSE:-0}" = "1" ] || read -r -p "Band karne ke liye Enter dabao..." _
