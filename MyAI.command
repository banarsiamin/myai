#!/usr/bin/env bash
# ============================================================
#  MyAI — One-Click Run (double-click karo, sab khud chalega)
#  Ollama + backend + queue worker start, browser khud khulega.
#  Band karna ho to: "Stop MyAI.command" double-click karo.
# ============================================================
set -u

# ---------- myai folder dhoondho (Desktop copy se bhi chale) ----------
SELF_DIR="$(cd "$(dirname "$0")" && pwd)"
PROJECT=""
for cand in "${MYAI_HOME:-}" "$SELF_DIR" \
            "$(cat "$HOME/.myai_home" 2>/dev/null || true)" \
            "$HOME/myai" \
            "/Applications/XAMPP/xamppfiles/htdocs/myai" \
            "$HOME/htdocs/myai" "$HOME/Desktop/myai"; do
  if [ -n "$cand" ] && [ -f "$cand/backend/server.js" ]; then PROJECT="$cand"; break; fi
done
if [ -z "$PROJECT" ]; then
  echo "❌ myai folder nahi mila."
  echo "   Pehle myai folder me jaakar chalao:  bash install-desktop.sh"
  echo "   (wo Desktop shortcut ko sahi folder se jod dega)"
  [ "${MYAI_NO_PAUSE:-0}" = "1" ] || { echo ""; read -r -p "Band karne ke liye Enter dabao..." _; }
  exit 1
fi
cd "$PROJECT"
echo "🚀 MyAI start ho raha hai..."
echo "   Folder: $PROJECT"

# ---------- halka setup check (koi bada download NAHI) ----------
mkdir -p data data/assets cache/assets output queue workspace models
if [ ! -f .env ]; then
  printf 'PORT=3877\nOLLAMA_URL=http://127.0.0.1:11434\nOLLAMA_MODEL=qwen3:8b\nOLLAMA_CODER_MODEL=qwen2.5-coder:7b\nMYAI_AUTOSTART_COMFYUI=0\n' > .env
  echo "ℹ️  .env nahi tha, basic bana diya. Poora setup chahiye to: bash setup.sh"
fi
# Piper path auto-fix (placeholder ho to sahi karo, keys ko haath nahi)
if [ -x ".venv/bin/piper" ] && grep -q '^PIPER_MODEL=/path/to' .env 2>/dev/null; then
  for f in models/hi_IN-*.onnx models/*.onnx; do
    if [ -f "$f" ] && command -v python3 >/dev/null 2>&1; then
      python3 - "$PWD/.venv/bin/piper" "$PWD/$f" <<'PYEOF'
import sys
vals = {'PIPER_BIN': sys.argv[1], 'PIPER_MODEL': sys.argv[2]}
lines = open('.env').read().splitlines(); out = []
for l in lines:
    k = l.split('=', 1)[0] if '=' in l else None
    out.append(k + '=' + vals.pop(k) if k in vals else l)
out += [k + '=' + v for k, v in vals.items()]
open('.env', 'w').write('\n'.join(out) + '\n')
PYEOF
      echo "✅ Hindi voice (Piper) path theek kar diya"
      break
    fi
  done
fi

# .env load
set -a; . ./.env 2>/dev/null || true; set +a
PORT="${PORT:-3877}"
OLLAMA_URL="${OLLAMA_URL:-http://127.0.0.1:11434}"
URL="http://127.0.0.1:${PORT}/"

if ! command -v node >/dev/null 2>&1; then
  echo "❌ Node.js nahi mila. Pehle Node install karo: https://nodejs.org"
  [ "${MYAI_NO_PAUSE:-0}" = "1" ] || { echo ""; read -r -p "Band karne ke liye Enter dabao..." _; }
  exit 1
fi

alive() { curl -s -m 2 "$1" >/dev/null 2>&1; }

if [ "${MYAI_DRY_RUN:-0}" = "1" ]; then
  echo "🧪 DRY RUN: folder=$PROJECT port=$PORT ollama=$OLLAMA_URL"
  alive "${OLLAMA_URL}/api/tags" && echo "   Ollama: chal raha hai" || echo "   Ollama: band hai (start hota)"
  alive "${URL}health" && echo "   Backend: pehle se chal raha hai (duplicate nahi banta)" || echo "   Backend: band hai (start hota)"
  echo "   ComfyUI auto-start: ${MYAI_AUTOSTART_COMFYUI:-0} (default band)"
  exit 0
fi

# ---------- Ollama start (agar band ho) ----------
if alive "${OLLAMA_URL}/api/tags"; then
  echo "✅ Ollama pehle se chal raha hai"
else
  echo "▶️  Ollama start kar raha hu..."
  if [ "$(uname)" = "Darwin" ] && open -a Ollama 2>/dev/null; then
    :
  elif command -v ollama >/dev/null 2>&1; then
    nohup ollama serve >> data/ollama.log 2>&1 &
  else
    echo "⚠️  Ollama install nahi mila — chat nahi chalega, baaki sab chalega."
    echo "   Install: https://ollama.com  phir: ollama pull qwen3:8b"
  fi
  for _ in 1 2 3 4 5 6 7 8 9 10 11 12 13 14 15; do
    alive "${OLLAMA_URL}/api/tags" && break; sleep 1
  done
  alive "${OLLAMA_URL}/api/tags" && echo "✅ Ollama chal gaya" \
    || echo "⚠️  Ollama abhi jawab nahi de raha — thodi der me khud aa jayega, ya Ollama app kholo."
fi

# ---------- ComfyUI (optional, default band — RAM heavy hai) ----------
if [ "${MYAI_AUTOSTART_COMFYUI:-0}" = "1" ]; then
  if alive "http://127.0.0.1:8188/system_stats"; then
    echo "✅ ComfyUI pehle se chal raha hai"
  elif [ -d "$HOME/ComfyUI" ] && [ -x "$HOME/ComfyUI/venv/bin/python" ]; then
    echo "▶️  ComfyUI start kar raha hu (image generation ke liye)..."
    ( cd "$HOME/ComfyUI" && nohup ./venv/bin/python main.py --listen 127.0.0.1 --port 8188 >> "$PROJECT/data/comfyui.log" 2>&1 & )
  else
    echo "⚠️  MYAI_AUTOSTART_COMFYUI=1 hai par ~/ComfyUI nahi mila — skip."
  fi
fi

# ---------- Backend + queue worker (duplicate nahi) ----------
if alive "${URL}health"; then
  echo "✅ MyAI pehle se chal raha hai — dobara start nahi kiya"
else
  echo "▶️  MyAI backend start kar raha hu..."
  nohup node backend/server.js >> data/myai.log 2>&1 &
  echo $! > data/myai.pid
  if [ -f backend/queue-worker.js ]; then
    if [ -f data/worker.pid ] && kill -0 "$(cat data/worker.pid)" 2>/dev/null; then
      echo "✅ Queue worker pehle se chal raha hai"
    else
      nohup node backend/queue-worker.js >> data/worker.log 2>&1 &
      echo $! > data/worker.pid
      echo "✅ Queue worker start (upload queue ke liye)"
    fi
  fi
  for _ in 1 2 3 4 5 6 7 8 9 10 11 12 13 14 15 16 17 18 19 20; do
    alive "${URL}health" && break; sleep 1
  done
fi

if alive "${URL}health"; then
  echo ""
  echo "🎉 MyAI taiyaar hai: $URL"
  echo "   Chat / Voice / Code / Video / 📁 Output — sab browser me hai."
  echo "🛑 Band karna ho to \"Stop MyAI.command\" double-click karo."
  echo "   (Ye Terminal window band karne se MyAI band nahi hoga.)"
  if [ "${MYAI_NO_BROWSER:-0}" != "1" ]; then
    if command -v open >/dev/null 2>&1; then open "$URL"
    elif command -v xdg-open >/dev/null 2>&1; then xdg-open "$URL" >/dev/null 2>&1 &
    fi
  fi
else
  echo "❌ Backend start nahi hua. Log dekho: $PROJECT/data/myai.log"
  tail -5 data/myai.log 2>/dev/null || true
fi
echo ""
[ "${MYAI_NO_PAUSE:-0}" = "1" ] || read -r -p "Ye window band karne ke liye Enter dabao (MyAI chalta rahega)..." _
