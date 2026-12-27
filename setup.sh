#!/usr/bin/env bash
# myai setup — Amin ke MacBook Air M4 16GB ke hisaab se.
# Jo pehle se installed hai use dobara install NAHI karega.
# Sirf missing models/voice ke liye poochhega (ek baar download, phir offline).
# Koi paid API nahi. Detail guide: SETUP-MAC.md
set -u
cd "$(dirname "$0")"
echo "== myai setup =="

# ---------- folders ----------
mkdir -p data data/assets cache cache/assets cache/audio-library cache/audio-import cache/voice-profiles cache/stock-video output queue workspace models templates
for d in data data/assets cache/assets output queue workspace models templates; do
  [ -f "$d/.gitkeep" ] || touch "$d/.gitkeep"
done
echo "✅ Folders ready: data/ data/assets/ cache/assets/ output/ queue/ workspace/ models/ templates/"

# ---------- .env (na ho to example se banao, kabhi overwrite nahi) ----------
if [ -f .env ]; then
  echo "✅ .env pehle se hai — use chhua nahi (tumhari keys safe hain)"
else
  cat > .env <<'EOF'
# myai settings — ye file secret hai, GitHub par kabhi commit mat karo.
# Guide: SETUP-MAC.md (keys) + YOUTUBE-OAUTH.md (YouTube)
PORT=3877
OLLAMA_URL=http://127.0.0.1:11434
OLLAMA_MODEL=qwen3:8b
OLLAMA_CODER_MODEL=qwen2.5-coder:7b
WHISPER_MODEL=small
PIPER_BIN=.venv/bin/piper
PIPER_MODEL=models/hi_IN-pratham-medium.onnx
PYTHON_BIN=.venv/bin/python
SAY_VOICE=Lekha
FONT_PATH=/System/Library/Fonts/Supplemental/DevanagariMT.ttc
COMFYUI_URL=http://127.0.0.1:8188
PEXELS_API_KEY=
PIXABAY_API_KEY=
YOUTUBE_CLIENT_ID=
YOUTUBE_CLIENT_SECRET=
YOUTUBE_REDIRECT_URI=http://127.0.0.1:3877/oauth/youtube/callback
META_ACCESS_TOKEN=
META_APP_ID=
META_APP_SECRET=
FACEBOOK_PAGE_ID=
FACEBOOK_PAGE_ACCESS_TOKEN=
INSTAGRAM_USER_ID=
META_PUBLIC_VIDEO_BASE_URL=
OPENVERSE_API_TOKEN=
OLLAMA_VISION_MODEL=gemma3:4b
GEMINI_API_KEY=
EOF
  echo "✅ .env bana diya (keys khaali hain — SETUP-MAC.md dekh kar bharo)"
fi


# ---------- .env auto-fix: Piper/Python sahi path (keys ko haath nahi) ----------
# Amin ke case me PIPER_MODEL=/path/to/... placeholder tha aur voice models/ me thi.
# Backend auto-detect to karta hi hai, par .env bhi sahi kar dete hain.
fix_env() { # key, value — sirf wahi line badlo/jodo, baaki .env as-is
  if grep -q "^$1=" .env 2>/dev/null; then
    python3 - "$1" "$2" <<'PYEOF'
import sys
key, val = sys.argv[1], sys.argv[2]
lines = open('.env').read().splitlines()
open('.env', 'w').write('\n'.join(
    (key + '=' + val) if l.startswith(key + '=') else l for l in lines) + '\n')
PYEOF
  else
    echo "$1=$2" >> .env
  fi
}
PIPER_BIN_DETECTED=""
[ -x ".venv/bin/piper" ] && PIPER_BIN_DETECTED="$PWD/.venv/bin/piper"
[ -z "$PIPER_BIN_DETECTED" ] && [ -x "venv/bin/piper" ] && PIPER_BIN_DETECTED="$PWD/venv/bin/piper"
[ -z "$PIPER_BIN_DETECTED" ] && command -v piper >/dev/null 2>&1 && PIPER_BIN_DETECTED="$(command -v piper)"
PIPER_MODEL_DETECTED=""
for f in models/hi_IN-pratham-medium.onnx models/hi_IN-*.onnx models/*.onnx; do
  [ -f "$f" ] && { PIPER_MODEL_DETECTED="$PWD/$f"; break; }
done
if [ -n "$PIPER_BIN_DETECTED" ]; then
  fix_env PIPER_BIN "$PIPER_BIN_DETECTED"; echo "✅ .env PIPER_BIN=$PIPER_BIN_DETECTED"
fi
if [ -n "$PIPER_MODEL_DETECTED" ]; then
  fix_env PIPER_MODEL "$PIPER_MODEL_DETECTED"; echo "✅ .env PIPER_MODEL=$PIPER_MODEL_DETECTED"
fi
if [ -x ".venv/bin/python" ]; then
  fix_env PYTHON_BIN "$PWD/.venv/bin/python"; echo "✅ .env PYTHON_BIN=$PWD/.venv/bin/python (.venv ke packages use honge)"
fi

# ---------- helpers ----------
ask() { # sawal -> 0 agar haan
  local ans=""
  read -r -p "$1 [y/N] " ans || ans=""
  [ "$ans" = "y" ] || [ "$ans" = "Y" ]
}
check() { # naam, command, version-args...
  local name="$1"; shift
  if command -v "$1" >/dev/null 2>&1; then
    echo "✅ $name: $($* 2>/dev/null | head -n 1)"
    return 0
  else
    echo "❌ $name nahi mila"
    return 1
  fi
}

# ---------- pehle se installed check (reinstall nahi) ----------
echo ""
echo "== Pehle se installed check =="
check "Node" node --version || echo "   Install: https://nodejs.org (LTS) ya brew install node"
check "FFmpeg" ffmpeg -version || echo "   Install: brew install ffmpeg"
HAVE_PYTHON=0
check "Python" python3 --version && HAVE_PYTHON=1 || echo "   Install: brew install python3"
HAVE_OLLAMA=0
check "Ollama" ollama --version && HAVE_OLLAMA=1 || echo "   Install: https://ollama.com se Mac app, ya brew install ollama"
echo "ℹ️  XAMPP myai ke liye zaroori nahi — backend Node par chalta hai."

# ---------- Ollama models (sirf missing wale) ----------
if [ "$HAVE_OLLAMA" = "1" ]; then
  echo ""
  echo "== Ollama models (16GB RAM ke hisaab se, ek baar download phir offline) =="
  INSTALLED="$(ollama list 2>/dev/null || true)"
  if [ -z "$INSTALLED" ]; then
    echo "⚠️  Ollama serve band lag raha hai — pehle Ollama app kholo ya: ollama serve"
    echo "   Phir ye chalao:"
    echo "     ollama pull qwen3:8b"
    echo "     ollama pull qwen2.5-coder:7b"
    echo "     ollama pull nomic-embed-text"
  else
    echo "$INSTALLED"
    for spec in "qwen3:8b|chat + Hindi script (~5.2GB)" \
                "qwen2.5-coder:7b|coding / Cursor-like (~4.7GB)" \
                "nomic-embed-text|document search/RAG (~274MB)"; do
      model="${spec%%|*}"; desc="${spec#*|}"
      if printf '%s\n' "$INSTALLED" | grep -q "^${model}"; then
        echo "✅ $model pehle se download hai"
      elif ask "❌ $model missing hai ($desc). Abhi download karu?"; then
        ollama pull "$model"
      else
        echo "   Baad me: ollama pull $model"
      fi
    done
  fi
fi

# ---------- Voice + PDF (Python packages) ----------
if [ "$HAVE_PYTHON" = "1" ]; then
  echo ""
  echo "== Voice + PDF (offline) =="
  PYBIN="python3"; [ -x ".venv/bin/python" ] && PYBIN=".venv/bin/python"
  echo "ℹ️  Python check: $PYBIN"
  if "$PYBIN" -c "import faster_whisper" >/dev/null 2>&1; then
    echo "✅ Whisper OK — faster-whisper install hai"
  elif ask "❌ faster-whisper nahi hai (offline voice sunne ke liye). Install karu? pip3 install faster-whisper"; then
    pip3 install faster-whisper
    echo "   Pehli voice chat par 'small' model (~500MB) ek baar download hoga, phir offline."
  else
    echo "   Baad me: pip3 install faster-whisper"
  fi

  if [ -x ".venv/bin/piper" ] || command -v piper >/dev/null 2>&1 || "$PYBIN" -c "import piper_tts" >/dev/null 2>&1; then
    echo "✅ Piper OK — Hindi bolna ready hai"
  elif ask "ℹ️  Piper nahi hai (abhi macOS 'say' voice chalegi). Behtar Hindi voice ke liye install karu? pip3 install piper-tts"; then
    pip3 install piper-tts
  else
    echo "   Baad me: pip3 install piper-tts"
  fi

  if ls models/hi_IN-*.onnx >/dev/null 2>&1; then
    echo "✅ Piper Hindi voice models/ me hai: $(ls models/hi_IN-*.onnx | head -n 1) (.env auto-fix ho gaya hai)"
  elif ask "ℹ️  Piper Hindi voice (hi_IN-pratham-medium, ~60MB) models/ me download karu?"; then
    base="https://huggingface.co/rhasspy/piper-voices/resolve/main/hi/hi_IN/pratham/medium"
    curl -L -o models/hi_IN-pratham-medium.onnx "$base/hi_IN-pratham-medium.onnx" && \
    curl -L -o models/hi_IN-pratham-medium.onnx.json "$base/hi_IN-pratham-medium.onnx.json" && \
    fix_env PIPER_MODEL "$PWD/models/hi_IN-pratham-medium.onnx"; echo "✅ Voice aa gayi, .env PIPER_MODEL set ho gaya"
  else
    echo "   Baad me SETUP-MAC.md step 4 dekho (doosri Hindi awaazein bhi hain)."
  fi

  if "$PYBIN" -c "import pypdf" >/dev/null 2>&1; then
    echo "✅ PDF OK — pypdf install hai"
  elif ask "❌ pypdf nahi hai (document/PDF chat ke liye). Install karu? pip3 install pypdf"; then
    pip3 install pypdf
  else
    echo "   Baad me: pip3 install pypdf"
  fi
fi

# ---------- ComfyUI (optional, offline image) ----------
echo ""
echo "== ComfyUI (optional — offline AI image) =="
COMFY_DIR="${COMFYUI_DIR:-$HOME/ComfyUI}"
if [ -d "$COMFY_DIR" ] && [ -f "$COMFY_DIR/main.py" ]; then
  echo "✅ ComfyUI mil gaya: $COMFY_DIR"
  echo "   Chalao: cd $COMFY_DIR && source venv/bin/activate && python main.py --listen 127.0.0.1 --port 8188"
  if ls "$COMFY_DIR"/models/checkpoints/*.safetensors >/dev/null 2>&1; then
    echo "✅ Checkpoint model hai: $(ls "$COMFY_DIR"/models/checkpoints/*.safetensors | head -n 1)"
  else
    echo "⚠️  Checkpoint nahi hai — $COMFY_DIR/models/checkpoints/ khaali hai, image generation nahi chalegi."
    echo "   Options (ek baar download, phir offline; M4 16GB):"
    echo "   1) SDXL Turbo ~6.9GB (recommended, myai workflow isi ke liye) — Stability AI Community Licence"
    echo "   2) SD 1.5 ~4.3GB (halka, quality kam) — CreativeML Open RAIL-M licence"
    echo "   Licence ki shartein model page par padh lo."
    CKPT_CHOICE=""
    read -r -p "Kaunsa download karu? [1=SDXL Turbo / 2=SD1.5 / N=skip] " CKPT_CHOICE || CKPT_CHOICE=""
    mkdir -p "$COMFY_DIR/models/checkpoints"
    if [ "$CKPT_CHOICE" = "1" ]; then
      echo "⬇️  SDXL Turbo download (resume support: beech me ruke to setup dobara chalao)…"
      curl -L -C - -o "$COMFY_DIR/models/checkpoints/sd_xl_turbo_1.0_fp16.safetensors" \
        https://huggingface.co/stabilityai/sdxl-turbo/resolve/main/sd_xl_turbo_1.0_fp16.safetensors && \
      echo "✅ Checkpoint aa gaya. ComfyUI restart karo, phir Health tab me dikhega."
    elif [ "$CKPT_CHOICE" = "2" ]; then
      echo "⬇️  SD 1.5 download (resume support)…"
      curl -L -C - -o "$COMFY_DIR/models/checkpoints/v1-5-pruned-emaonly.safetensors" \
        https://huggingface.co/runwayml/stable-diffusion-v1-5/resolve/main/v1-5-pruned-emaonly.safetensors && \
      fix_env COMFYUI_CHECKPOINT "v1-5-pruned-emaonly.safetensors" && \
      echo "✅ Checkpoint aa gaya (.env COMFYUI_CHECKPOINT set). ComfyUI restart karo."
    else
      echo "   Skip kiya. Baad me: bash setup.sh dobara chalao, ya manual:"
      echo "   curl -L -C - -o \"$COMFY_DIR/models/checkpoints/sd_xl_turbo_1.0_fp16.safetensors\" https://huggingface.co/stabilityai/sdxl-turbo/resolve/main/sd_xl_turbo_1.0_fp16.safetensors"
    fi
  fi
elif ask "ℹ️  ComfyUI nahi hai. Offline image ke liye $COMFY_DIR me install karu? (git clone + venv + requirements, ~1-2GB; SDXL model alag se)"; then
  if command -v git >/dev/null 2>&1 && [ "$HAVE_PYTHON" = "1" ]; then
    git clone https://github.com/comfyanonymous/ComfyUI.git "$COMFY_DIR" && \
    cd "$COMFY_DIR" && python3 -m venv venv && \
    ./venv/bin/pip install --upgrade pip && \
    ./venv/bin/pip install torch torchvision torchaudio && \
    ./venv/bin/pip install -r requirements.txt && \
    cd - >/dev/null && \
    echo "✅ ComfyUI install ho gaya. Ab SDXL Turbo model lao (SETUP-MAC.md step 6), phir:" && \
    echo "   cd $COMFY_DIR && source venv/bin/activate && python main.py --listen 127.0.0.1 --port 8188"
  else
    echo "❌ git ya python3 missing hai — pehle wo install karo, phir SETUP-MAC.md step 6."
  fi
else
  echo "   Skip kiya. Bina ComfyUI ke bhi Short/Reel/post banta hai (stock/original visual)."
  echo "   Baad me chahiye to SETUP-MAC.md step 6 follow karo."
fi

echo ""
echo "== Notes =="
echo "- Backend zero-dependency hai: npm install nahi chahiye."
echo "- Free stock keys (Pexels/Pixabay) aur YouTube OAuth: SETUP-MAC.md step 8 + YOUTUBE-OAUTH.md"
echo "- Models ~/.ollama/models me hain — backup le lo to dusri machine par bina download chalega."
echo "- cache/assets me licensed images licence metadata ke saath save hoti hain, offline reuse hoti hain."
echo ""
echo "== Agla step =="
echo "0. One-click: Desktop shortcut banao ->  bash install-desktop.sh"
echo "   Phir roz bas Desktop par MyAI.command double-click (sab khud chalega,"
echo "   browser khud khulega). Band: Stop MyAI.command double-click."
echo "1. Backend + web app:  bash start.sh   phir browser me http://127.0.0.1:3877/"
echo "   (bina VS Code/Antigravity — Chat, Voice, Tasks, Short, Queue sab wahi)"
echo "2. Extension: folder VS Code/Antigravity me kholo, F5, Cmd+Shift+P -> myai: Open Panel"
echo "3. Offline test: Wi-Fi band karo, chat + voice + Short banao (SETUP-MAC.md step 11)"
echo "Setup khatm. ✅"
