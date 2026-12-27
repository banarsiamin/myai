# SETUP-MAC — Amin ke MacBook Air M4 (16GB) par myai setup

**Sachchai pehle:** myai offline-first hai aur koi paid API nahi chahiye.
Sirf **pehli baar** internet chahiye — models download karne ke liye.
Uske baad chat, code, voice, Short/Reel/post/image sab offline chalega.
Sirf nayi licensed stock image laana (Pexels/Pixabay/Openverse) aur
YouTube/Instagram upload online kaam hai.

Tumhare Mac par pehle se hai, setup inhe **dobara install nahi karega**:
Node 22, FFmpeg 8, Ollama 0.40, Python, XAMPP.

---

## 0. Folder kahan rakho

Behtar jagah `~/myai` hai (XAMPP/htdocs me bhi chalega, par repo ke liye
saaf nahi rahega). Terminal kholo:

```bash
cd ~/myai
```

## 1. Pehle se installed hai ya nahi — check karo

```bash
node --version        # v22.x dikhna chahiye
ffmpeg -version       # 8.x dikhna chahiye (pehli line)
python3 --version     # 3.10 ya upar
pip3 --version
ollama --version      # 0.40.x
ollama list           # abhi khaali hoga — models abhi pull nahi hue
```

Koi ek missing ho tabhi install karo (jo hai use chhodo):

```bash
brew install node        # sirf Node missing ho to
brew install ffmpeg      # sirf FFmpeg missing ho to
brew install python3     # sirf Python missing ho to
# Ollama missing ho to: https://ollama.com se Mac app, ya: brew install ollama
```

> XAMPP myai ke liye zaroori nahi hai. Backend Node par chalta hai,
> Apache/MySQL band bhi ho to myai chalega.

## 2. Ek-command setup (recommended)

```bash
cd ~/myai
bash setup.sh
```

`setup.sh` ye karega:

1. Node / FFmpeg / Python / Ollama detect karega — jo hai use reinstall nahi karega.
2. Folders banayega: `data/`, `data/assets/`, `cache/assets/`, `output/`,
   `queue/`, `workspace/`, `models/`, `templates/`.
3. `.env` file na ho to example se bana dega (keys khaali — baad me bharna).
4. Har missing cheez ke liye **poochhega** `[y/N]` — models, faster-whisper,
   Piper + Hindi voice, pypdf, ComfyUI (optional). `y` dabao to download,
   Enter dabao to skip (baad me khud chala sakte ho, commands neeche hain).

Backend **zero-dependency** hai — `npm install` nahi chahiye.

## 3. Ollama models pull karo (ek baar, kul ~10.3GB)

Pehle Ollama app kholo, ya Terminal me:

```bash
ollama serve        # ye Terminal khula rakho; ya Ollama Mac app khol lo
```

Doosre Terminal me:

```bash
ollama pull qwen3:8b            # ~5.2GB — chat + Hindi script (main model)
ollama pull qwen2.5-coder:7b    # ~4.7GB — coding / Cursor-like features
ollama pull nomic-embed-text    # ~274MB — document/PDF search (RAG)
ollama list                     # teeno dikhne chahiye
```

Test:

```bash
ollama run qwen3:8b "Dewas ke baare me Hindi me 2 line batao"
```

> **16GB rule:** ek time par ek heavy model. Chat **ya** code **ya** render.
> 14B+ model mat pull karo — slow chalega aur RAM full hogi. Detail: `MODELS.md`.

## 4. Voice — sunna (faster-whisper) + bolna (Piper Hindi)

```bash
pip3 install faster-whisper     # offline speech-to-text
pip3 install piper-tts          # offline text-to-speech
```

- faster-whisper ka `small` model (~500MB) **pehli voice chat par** ek baar
  download hoga, phir hamesha offline. Zyada sahi chahiye to
  `WHISPER_MODEL=medium` (~1.5GB, slow) — `.env` me set karo.
- Piper Hindi voice alag se download karo (2 files, ~60MB):

```bash
cd ~/myai/models
curl -L -O https://huggingface.co/rhasspy/piper-voices/resolve/main/hi/hi_IN/pratham/medium/hi_IN-pratham-medium.onnx
curl -L -O https://huggingface.co/rhasspy/piper-voices/resolve/main/hi/hi_IN/pratham/medium/hi_IN-pratham-medium.onnx.json
cd ~/myai
```

Phir `.env` me ye line set karo (path apne hisaab se):

```bash
PIPER_MODEL=models/hi_IN-pratham-medium.onnx   # relative bhi chalega; backend auto-detect karta hai, setup.sh absolute sahi path likh deta hai
```

Doosri Hindi awaazein bhi hain: https://huggingface.co/rhasspy/piper-voices
(`hi/hi_IN/` folder dekho — jo pasand aaye uski `.onnx` + `.onnx.json` dono lo).

> Piper na ho to bhi kaam chalega: macOS ki apni `say` voice use hogi.
> Hindi voice ke liye: System Settings → Accessibility → Spoken Content →
> System Voice → **Lekha** (Hindi) add karo. `.env` me `SAY_VOICE=Lekha` rakho.

## 5. PDF padhna (pypdf) — document chat ke liye

```bash
pip3 install pypdf
```

## 6. ComfyUI (optional) — offline image generation, Apple Silicon

Ye optional hai. Bina iske bhi Short/Reel/post banta hai (licensed stock
image ya original visual se). Apni AI image khud banana ho to lagao.
Disk: ComfyUI + SDXL Turbo milakar ~10GB jagah rakho.

```bash
cd ~                              # myai ke bahar rakho: ~/ComfyUI
git clone https://github.com/comfyanonymous/ComfyUI.git
cd ComfyUI
python3 -m venv venv
source venv/bin/activate
pip install --upgrade pip
pip install torch torchvision torchaudio   # Apple Silicon (MPS) wala build
pip install -r requirements.txt
```

SDXL Turbo model download karke sahi jagah rakho (~6.9GB, ek baar):

```bash
cd ~/ComfyUI/models/checkpoints
curl -L -O https://huggingface.co/stabilityai/sdxl-turbo/resolve/main/sd_xl_turbo_1.0_fp16.safetensors
```

ComfyUI chalao (sirf apne Mac par, bahar ke liye band):

```bash
cd ~/ComfyUI
source venv/bin/activate
python main.py --listen 127.0.0.1 --port 8188
# Browser me test: http://127.0.0.1:8188
```

Phir myai ki `.env` me:

```bash
COMFYUI_URL=http://127.0.0.1:8188
```

**M4 16GB par SDXL Turbo settings:** size 512×512 ya 768×768, steps 1–4,
CFG/guidance 1 (Turbo ko zyada steps nahi chahiye), batch size 1.
Ek image me kuch seconds se ~1 minute lag sakta hai. ComfyUI chalte time
Ollama ka bada model saath mat chalao — RAM full hogi (`MODELS.md` dekho).

## 7. Diffusers (optional, ComfyUI ka alternative)

Agar ComfyUI nahi chahiye aur Python se seedha image banana hai:

```bash
pip3 install diffusers transformers accelerate safetensors
# torch pehle se na ho to: pip3 install torch torchvision torchaudio
```

Apple Silicon par device `mps` use hota hai. SDXL Turbo model pehli baar
Hugging Face se download hoga (~7GB), phir cache se offline chalega.
**Ek hi chuno — ComfyUI ya Diffusers.** Dono lagane se disk/RAM waste hoga.
Aam user ke liye ComfyUI asaan hai (browser UI milta hai).

## 8. Free stock-photo keys — Pexels + Pixabay (optional, online ke liye)

Online hone par myai copyright-safe images la sakta hai. Dono keys **free**
hain, card nahi chahiye:

1. **Pexels:** https://www.pexels.com/api/ → account banao → "Your API Key" copy karo.
2. **Pixabay:** https://pixabay.com/api/docs/ → account banao → API key page par dikhegi.

`.env` me daalo (kabhi GitHub par commit mat karo):

```bash
PEXELS_API_KEY=tumhari-pexels-key
PIXABAY_API_KEY=tumhari-pixabay-key
```

Key na ho to bhi chalega — Openverse (CC-licensed) aur cache wali images
use hongi. Har bahari image ka licence + author + source save hota hai.
**Random Google image kabhi use nahi hoti** — channel ki safety ke liye.

## 9. `.env` file — saari settings ek jagah

`bash setup.sh` pehli baar `.env` bana dega. Khud banana ho to
`config.example.json` dekh kar ye values bharo:

```bash
PORT=3877
OLLAMA_URL=http://127.0.0.1:11434
OLLAMA_MODEL=qwen3:8b
OLLAMA_CODER_MODEL=qwen2.5-coder:7b
WHISPER_MODEL=small
PIPER_MODEL=models/hi_IN-pratham-medium.onnx   # relative bhi chalega; backend auto-detect karta hai, setup.sh absolute sahi path likh deta hai
SAY_VOICE=Lekha
COMFYUI_URL=http://127.0.0.1:8188
PEXELS_API_KEY=
PIXABAY_API_KEY=
YOUTUBE_CLIENT_ID=
YOUTUBE_CLIENT_SECRET=
```

YouTube upload ke liye alag guide hai: **`YOUTUBE-OAUTH.md`**.

> ⚠️ `.env` me secret keys hoti hain. `.gitignore` use repo se bahar rakhta
> hai — phir bhi `git add .env` kabhi mat karo, aur key kisi ko bhejo mat.

## 10. Chalao

```bash
cd ~/myai
bash start.sh
# Browser me kholo: http://127.0.0.1:3877/
# Band karne ke liye usi Terminal me Ctrl+C
```

VS Code / Antigravity extension ke liye: folder editor me kholo, **F5** dabao,
nayi window me `Cmd+Shift+P` → **myai: Open Panel**.

## 11. Offline test (sabse zaroori check)

1. Pehle online me ek baar sab chala lo: chat, voice, ek Short —
   taaki Whisper/Piper models download ho jayein.
2. **Wi-Fi band karo.**
3. `bash start.sh` → http://127.0.0.1:3877/ kholo.
4. Check karo:
   - [ ] Chat Hindi me jawab de raha hai (qwen3:8b)
   - [ ] Voice tab: bolne par sun raha hai (Whisper) aur jawab bol raha hai (Piper/`say`)
   - [ ] Task plan ban raha hai
   - [ ] Ek Short/Reel ban raha hai (cache/original visual se) — MP4 `output/` me
   - [ ] Queue dikh rahi hai
5. Ye sab offline chale to setup sahi hai. ✅
   Sirf nayi stock image aur upload ke liye internet lagega — ye normal hai.

## 12. Disk kitni lagegi (andaaz)

| Cheez | Size |
|---|---|
| qwen3:8b + qwen2.5-coder:7b + nomic-embed-text | ~10.3GB |
| faster-whisper small + Piper Hindi voice | ~0.6GB |
| ComfyUI + SDXL Turbo (optional) | ~10GB |
| Cache images + output videos | istemal par nirbhar |

Models `~/.ollama/models` me rehte hain — is folder ka backup le lo to
doosri machine par bina download chalega.

Problem aaye to: **`TROUBLESHOOTING.md`** dekho.


## v2.1 note — Piper/Whisper/PDF + checkpoint + Output
- `.venv` hai to backend wahi python/piper use karega (faster-whisper, piper-tts, pypdf).
  `.env` me placeholder path ho tab bhi `models/*.onnx` se sahi voice chalegi;
  `bash setup.sh` .env auto-fix kar deta hai.
- ComfyUI checkpoint khaali ho to Health me "checkpoint nahi hai" dikhega.
  `bash setup.sh` SDXL Turbo (~6.9GB, recommended) ya SD 1.5 (~4.3GB) download
  ka option dega, resume ke saath, sahi folder `~/ComfyUI/models/checkpoints/` me.
- Jo bhi bane, web app ke **📁 Output tab** me play/preview/download karo —
  manual folder kholna nahi padega.
