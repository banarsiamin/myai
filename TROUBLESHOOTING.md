# TROUBLESHOOTING — myai me problem aaye to pehle ye dekho

Pehle 30-second wala check:

```bash
curl http://127.0.0.1:3877/health     # backend zinda hai?
curl http://127.0.0.1:11434/api/tags  # Ollama zinda hai? models dikhe?
ollama list                           # kaunse model download hain
```

Backend band ho to: `cd ~/myai && bash start.sh`
Ollama band ho to: Ollama app kholo, ya `ollama serve`.

---

## 1. "Ollama down hai / jawab nahi aa raha"

- Ollama app khula hai? Menu bar me llama icon dekho. Nahi hai to app kholo
  ya Terminal me `ollama serve` chalao (wo Terminal khula rakho).
- `curl http://127.0.0.1:11434/api/tags` — jawab aaya to Ollama theek hai.
- `.env` me `OLLAMA_URL=http://127.0.0.1:11434` sahi hai? Badla ho to
  backend restart karo (Ctrl+C, phir `bash start.sh`).
- Pehla jawab slow hona normal hai — model RAM me load ho raha hota hai.

## 2. "Model missing / model not found"

```bash
ollama list
ollama pull qwen3:8b
ollama pull qwen2.5-coder:7b
ollama pull nomic-embed-text
```

- Naam exact likho — `qwen3:8b` hai, `qwen3-8b` nahi.
- Download beech me ruka ho to wahi `ollama pull` dobara chalao,
  wahi se aage badhega.
- `.env` / VS Code Settings me model naam wahi hai jo `ollama list` me hai?

## 3. Hindi captions me dabbe (□□□) ya tooti hui Hindi

FFmpeg ko Devanagari font nahi mil raha.

- `.env` me font path set karo (macOS ka apna font):
  ```bash
  FONT_PATH=/System/Library/Fonts/Supplemental/DevanagariMT.ttc
  ```
- File hai ya nahi check karo:
  ```bash
  ls /System/Library/Fonts/Supplemental/ | grep -i devanagari
  ```
- Na mile to koi Devanagari font (jaise Noto Sans Devanagari) download karke
  `~/Library/Fonts/` me rakho aur `FONT_PATH` us par set karo.
- Font badalne ke baad backend restart karo aur Short dobara banao —
  purani MP4 nahi badlegi.

## 4. Mic kaam nahi kar raha / voice sun nahi raha

- Browser ko mic permission chahiye: address bar ke paas lock/site settings
  → Microphone → **Allow**. `127.0.0.1` par browser mic allow karta hai.
- macOS permission: System Settings → Privacy & Security → Microphone →
  apna browser (Chrome/Safari) ON karo. Badalne ke baad browser restart karo.
- Sahi mic chuna hai? System Settings → Sound → Input me level hil raha hai
  bolne par?
- Sun to raha hai par jawab nahi: faster-whisper install hai?
  ```bash
  python3 -c "import faster_whisper; print('ok')"
  pip3 install faster-whisper
  ```
  Pehli baar `small` model (~500MB) download hoga — uske liye ek baar
  internet chahiye. Offline pehli baar chalaya to yahi atke ga.
- Bol nahi raha (awaaz nahi): Piper model path `.env` me sahi hai?
  ```bash
  ls "$PIPER_MODEL"     # .onnx file dikhni chahiye, saath me .onnx.json bhi
  ```
  Piper na ho to macOS `say` chalega — Hindi voice **Lekha** add karo:
  System Settings → Accessibility → Spoken Content → System Voice.

## 5. ComfyUI down hai / image nahi ban rahi

- ComfyUI alag se chalana padta hai, myai use khud start nahi karta:
  ```bash
  cd ~/ComfyUI && source venv/bin/activate
  python main.py --listen 127.0.0.1 --port 8188
  ```
- Browser me http://127.0.0.1:8188 khul raha hai? Nahi khul raha to
  ComfyUI band hai ya crash hua — uske Terminal me error dekho.
- `.env` me `COMFYUI_URL=http://127.0.0.1:8188` hai?
- Model file sahi jagah hai?
  `~/ComfyUI/models/checkpoints/sd_xl_turbo_1.0_fp16.safetensors`
- RAM full hone par ComfyUI crash hota hai — pehle Ollama model band karo:
  `ollama stop qwen3:8b`, phir image banao. (Ek heavy kaam ek time par.)
- ComfyUI na bhi ho to Short/Reel banta hai — licensed stock ya original
  visual se. Image generation optional hai.

## 6. YouTube quota / token expired

Poori guide: `YOUTUBE-OAUTH.md`. Jaldi wala ilaaj:

- `quotaExceeded` → aaj ke ~6 upload ho gaye (10,000 units/day, ek upload
  ~1,600). Kal try karo ya Studio se manual upload karo.
- `invalid_grant` / token expired → Queue tab se dobara **Connect YouTube**.
  App Testing mode me hai to token har 7 din expire hoga — Google Cloud me
  app **Publish** kar do.
- `redirect_uri_mismatch` → Desktop app type ka client banao, ya redirect
  URI exact `http://127.0.0.1:3877/oauth/youtube/callback` add karo.
- Galat channel → https://myaccount.google.com/permissions se permission
  hatao, sahi account se dobara connect karo.

## 7. Port busy hai (3877 / 11434 / 8188)

Error: `EADDRINUSE` ya "address already in use" — matlab myai pehle se
chal raha hai, ya koi aur app us port par hai.

```bash
lsof -i :3877        # kaun use kar raha hai (PID dikhega)
```

- Apna hi purana myai hai to browser me http://127.0.0.1:3877/ kholo —
  shayad sab theek chal raha hai, dobara start karne ki zaroorat hi nahi.
- Band karna ho to us Terminal me Ctrl+C, ya:
  ```bash
  kill <PID>         # lsof me dikha PID daalo
  ```
- Port badalna ho to `.env` me `PORT=3878` karo aur backend restart karo.
  Dhyaan do: YouTube redirect URL me bhi naya port aayega
  (`http://127.0.0.1:3878/oauth/youtube/callback`) — Google Cloud me bhi
  update karna padega. Isliye 3877 hi rakho to behtar.

## 8. RAM full / Mac bahut slow / garam

- Rule yaad karo: **ek time par ek heavy kaam** (chat / code / image / render).
- Activity Monitor → Memory: "Memory Pressure" peela/laal hai to kuch band karo:
  ```bash
  ollama ps                  # RAM me kaunsa model hai
  ollama stop qwen3:8b       # use hatao
  ```
- ComfyUI chal raha hai to use band karo (uske Terminal me Ctrl+C) jab
  image ka kaam na ho.
- Browser ke bahut saare tab bhi RAM khaate hain — render ke time band kar do.
- Fanless Air lambe kaam par garam hokar slow hoga — normal hai.
  Sakht satah par rakho, bistar/razai par nahi, beech me break do.
- 14B+ model pull kiya hai to use hata do: `ollama rm <naam>` — 16GB par
  8B class hi sahi hai (`MODELS.md`).

## 9. Short/Reel nahi ban raha

- FFmpeg hai? `ffmpeg -version`. Na ho to `brew install ffmpeg`.
- Script nahi ban rahi → Ollama check karo (point 1–2). Ollama band ho to
  template fallback se script banti hai, par quality kam hogi.
- Image nahi mil rahi → offline ho to cache/original visual use hoga, ye
  normal hai. Online me Pexels/Pixabay key `.env` me hai? Key galat ho to
  wo source skip ho jayega, video phir bhi banega.
- Output kahan hai: `~/myai/output/` — MP4 + `metadata.txt` +
  `asset-license.json` wahi milenge.
- Disk full? `df -h` dekho. Purane `output/` video saaf karo.

## 10. Extension (VS Code / Antigravity) panel nahi khul raha

- Backend chal raha hai? Extension backend se baat karta hai —
  `bash start.sh` chalao ya panel se backend start karo.
- Settings me `offlineAi.backendUrl` = `http://127.0.0.1:3877` hai?
- F5 se nayi window khuli hai? Command wahi chalega:
  `Cmd+Shift+P` → **myai: Open Panel**.
- Model naam Settings me `qwen3:8b` / `qwen2.5-coder:7b` exact hai?

## 11. `.env` badla par asar nahi hua

Backend `.env` start ke time padhta hai. Badalne ke baad restart karo:
Terminal me **Ctrl+C**, phir `bash start.sh`.

## Phir bhi atke to ye jaankari ikatthi karo

```bash
node --version; ffmpeg -version | head -1; python3 --version; ollama --version
ollama list
curl http://127.0.0.1:3877/health
```

Aur error ka exact message copy karo — "nahi chal raha" se ilaaj nahi hota,
error ki line se hota hai.
