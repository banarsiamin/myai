# myai — Offline AI (MVP)

Amin ka apna offline-first AI: **bina VS Code ke browser app** + **VS Code / Antigravity extension** (Cursor-like code editor), **voice chat**, **task mode**, aur social media Reels/Shorts/posts banane + upload queue ke liye. **Koi paid API nahi.** Pehli baar setup me internet chahiye (models download), uske baad sab offline.

Machine: MacBook Air M4, 16GB RAM. Amin ke Mac par pehle se hai: Node v22, FFmpeg 8, Ollama 0.40, Python, XAMPP — setup inhe dobara install nahi karega.

---

## ▶️ One-Click Run (sabse aasan — double-click, sab khud chalega)

Ek baar Desktop shortcut banao:

```bash
cd myai
bash install-desktop.sh
```

Phir roz bas **Desktop par `MyAI.command` double-click** karo — Ollama, backend
aur queue worker khud start honge (pehle se chal rahe hon to duplicate nahi
banega) aur browser me http://127.0.0.1:3877/ khud khul jayega.
Band karna ho to **`Stop MyAI.command`** double-click karo.

- Pehli baar macOS rok sakta hai (Gatekeeper): `MyAI.command` par
  right-click (Control+click) → **Open** → **Open**. Uske baad seedha double-click.
- ComfyUI (image generation, RAM heavy) default band rehta hai. Saath chalana
  ho to `.env` me `MYAI_AUTOSTART_COMFYUI=1` kar do.
- Shortcut project folder se khud judta hai (`~/.myai_home`), folder badlo to
  `bash install-desktop.sh` dobara chala do.

## 1. Pehli baar setup (Mac par, internet ke saath)

```bash
cd myai
bash setup.sh
```

Setup check karega Node / FFmpeg / Python / Ollama, aur confirm karke ye download karega:

| Cheez | Kaam | Size |
|---|---|---|
| `ollama pull qwen3:8b` | Chat + Hindi script | ~5GB |
| `ollama pull qwen2.5-coder:7b` | Coding (Cursor-like) | ~5GB |
| `ollama pull nomic-embed-text` | Document search (aage ka phase) | ~300MB |
| `pip3 install faster-whisper` | Offline voice sunna (STT), pehli baar `small` model ~500MB | ~500MB |
| `pip3 install piper-tts` + Hindi voice | Offline Hindi bolna (TTS), optional | ~100MB |

Khud chalana ho to seedha:

```bash
ollama pull qwen3:8b
ollama pull qwen2.5-coder:7b
ollama pull nomic-embed-text
pip3 install faster-whisper
pip3 install piper-tts
# Hindi Piper voice: https://huggingface.co/rhasspy/piper-voices (hi_IN .onnx + .onnx.json)
# models/ folder me rakho, phir:
export PIPER_MODEL=$PWD/models/hi_IN-....onnx
```

Backend **zero-dependency** hai — `npm install` nahi chahiye. Piper na ho to macOS `say` voice chalegi (Hindi voice: System Settings → Accessibility → Spoken Content → Lekha add karo).

> Note: XAMPP/htdocs me bhi chalega, par repo ke liye behtar jagah `~/myai` hai.

## 2. Bina VS Code ke chalana (standalone web app)

```bash
bash start.sh
# Browser me kholo: http://127.0.0.1:3877/
```

Tabs: **Chat / Voice / Tasks / Short-Reel / Queue**. Phone par bhi wahi Wi-Fi par Mac ka IP use karke khul sakta hai (backend abhi sirf 127.0.0.1 par hai; LAN chahiye to bolo, setting jud jayegi). PWA manifest hai — browser se "Add to Home Screen / Install" kar sakte ho.

### Voice chat
Voice tab → 🎙 dabao → bolo (Hindi/Hinglish/English) → roko. myai offline Whisper se sunega, Ollama se jawab dega, Piper/Mac voice se bolega bhi. "Browser voice" button online-only fallback hai, saaf likha hai.

### Task mode
Tasks tab me kaam likho → myai plan banayega (steps + files + commands) → tum tick karke **Approve** karo tabhi file `workspace/` me banegi ya command chalegi. Bina approval kuch nahi hota, dangerous command block hota hai. Task history save rehti hai.

## 3. VS Code / Antigravity extension (Cursor-like)

**Permanent install (recommended, bina F5 ke):** `myai.vsix` ko Extensions → **...** →
**Install from VSIX...** se lagao (VS Code aur Antigravity dono me), phir apna
**purana project folder** kholo aur `Cmd+Shift+P` → **myai: Open Panel**.
Coding agent khule hue project ko hi apna project samjhega.
Poori guide: [INSTALL-VSIX.md](INSTALL-VSIX.md).
(F5 wala tareeka sirf extension development ke liye hai.)

| Feature | Command | Shortcut |
|---|---|---|
| Panel | myai: Open Panel | `Cmd+Alt+O` |
| Code chat (current file + selection context) | myai: Code Chat | `Cmd+Alt+C` |
| Inline edit (select → instruction → diff → Apply/Reject) | myai: Inline Edit | `Cmd+Alt+E` |
| Code generate / Error fix | myai: Generate Code / Fix Error | — |
| Agent mode (multi-file plan, har edit/command approval) | myai: Agent Mode | `Cmd+Alt+A` |
| Autocomplete | Settings `offlineAi.enableAutocomplete` | default **OFF** (M4 performance) |

Apna .vsix khud banana ho to: `npm run package` → `myai.vsix` banega.

Settings (`myai` search karo): **backendPath** (myai folder, khaali = khud dhoondhega), backendUrl (`http://127.0.0.1:3877`), model (`qwen3:8b`), coderModel (`qwen2.5-coder:7b`), ollamaUrl, enableAutocomplete. Backend band ho to panel me **▶️ Backend Start Karo** button aayega.

## 4. Short pipeline

Topic do → Hindi script (Ollama, na ho to template fallback) → voice (Piper → `say` → silent note) → image (online: Openverse CC-licensed, licence/author/source save; offline: cache; na mile to original visual) → FFmpeg 1080×1920 parallax + Hindi captions → MP4 + `metadata.txt` + `asset-license.json` → queue me **1-1 ghante gap**.

**Licence rule:** random Google image kabhi nahi. Har bahari image ka licence + author + source save hota hai, description me credit auto judta hai.

## 5. Upload queue

Queue `data/store.json` me, 1 ghante gap rule ke saath. YouTube upload abhi stub hai — free YouTube Data API OAuth ke steps endpoint deta hai. Tab tak Studio se scheduled upload karo.

## 6. Apni repo par rakho (GitHub repo naam: `myai`)

```bash
cd myai
git init            # agar pehle se nahi hai
git add .
git commit -m "myai MVP: offline chat, voice, tasks, code editor, Short pipeline"
# GitHub par khaali repo banao naam: myai (README/gitignore bina)
git branch -M main
git remote add origin https://github.com/<tumhara-username>/myai.git
git push -u origin main
```

`.gitignore` models/cache/output/data/workspace/.env ko repo se bahar rakhta hai — code hi jayega, bade model nahi.

## 7. Offline test

Wi-Fi band karo → `bash start.sh` → browser app me chat, voice, task aur ek Short banao. Sab offline chalna chahiye. Sirf nayi licensed image laana online kaam hai; cache ke baad offline reuse.

## 8. M4 16GB limits (sachchai)

- Ek time par ek heavy kaam: chat **ya** code **ya** render. 14B model slow chalega.
- Whisper `small` theek hai; `medium` zyada sahi par slow (`WHISPER_MODEL=medium`).
- Asli AI moving video abhi nahi — image + parallax pipeline hai. Wan/LTX aage ka phase.
- Fanless Air lambe render par garam hokar slow hoga.
- Hindi voice quality Piper voice par depend karegi.

## 9. Backend API

```bash
curl http://127.0.0.1:3877/health
curl http://127.0.0.1:3877/voice/status
curl -X POST http://127.0.0.1:3877/chat -H 'Content-Type: application/json' -d '{"message":"Dewas ke baare me 2 line batao"}'
curl -X POST http://127.0.0.1:3877/tasks/plan -H 'Content-Type: application/json' -d '{"task":"Dewas ke 5 topic ki list banao"}'
curl -X POST http://127.0.0.1:3877/short -H 'Content-Type: application/json' -d '{"topic":"Dewas Tekri sunrise"}'
curl http://127.0.0.1:3877/queue
```

## 10. Aage ke phases

1. YouTube OAuth upload + scheduled publish (free quota)
2. Instagram/Facebook caption pack + jahan possible API
3. Offline image generation (SDXL Turbo/Flux Schnell quantized)
4. Optional moving AI video (Wan 1.3B/LTX 480p)
5. Document/PDF chat (RAG), Post/Image templates (1:1, 4:5, 16:9), Remotion templates

## v1.0 — All phases complete
- **Docs/RAG:** document jodo, sawaal sources ke saath (`/rag/*`)
- **Image:** ComfyUI SDXL Turbo offline (`/image/generate`), diffusers fallback script
- **Post:** 1:1, 4:5, 9:16, 16:9 Hindi post/thumbnail + caption/hashtags
- **Video:** stock video (Pexels/Pixabay free key, licence save) ya image parallax, 4 format, Wan/LTX ComfyUI hook (480p, M4 limit)
- **Upload:** YouTube OAuth resumable + schedule publishAt, queue worker 1-hour gap, IG/FB Graph + caption-pack fallback
- **Batch:** daily-shorts / dewas-series / wildlife-series templates, retry
- **Health:** web UI Health tab — Ollama, FFmpeg, voice, ComfyUI, YouTube, stock, social status

Docs: SETUP-MAC.md · YOUTUBE-OAUTH.md · MODELS.md · TROUBLESHOOTING.md
Commands: `bash setup.sh` → `bash start.sh` → http://127.0.0.1:3877/
Extension: F5 → `myai: Open Panel`; naye commands Create Image / Create Post / Ask My Documents / Health Dashboard.
Package: `npm run package` (.vsix, vsce internet se aayega pehli baar).

## v1.1 — Instagram/Facebook, Live Video, Audio Library, Voice Studio, Vision

### Instagram + Facebook auto upload (YouTube jaisa)
Queue worker ab YouTube ke saath **Facebook Page (resumable upload + server-side schedule)**
aur **Instagram Reels (container → publish)** bhi Meta Graph API se bhejta hai,
1-ghante gap sab platforms par. Setup adhura ho to caption pack fallback.
Poora guide: **META-SETUP.md** — sachchai ye hai ki IG ke liye Business/Creator
account + Page link + Meta app chahiye, App Review lag sakta hai (apne account ke
liye dev mode kaafi hai), aur IG ko video ka **public HTTPS URL** chahiye (local
file seedha nahi jati). FB local file se chalta hai. Password kabhi nahi, token
sirf local `data/meta-tokens.json` (gitignored) ya `.env` me.

### Script-wise LIVE moving video (2D slideshow nahi)
Video tab / `myai: Live Moving Video`: script scenes me tutta hai, har scene ke
liye **chalta hua clip** — pehle free stock (Pexels/Pixabay, licence save),
phir local AI moving (ComfyUI Wan/LTX, 480p M4 limit), photo-parallax sirf
last fallback aur label ke saath. Scene-synced Hindi captions, voice, music
ducking, transitions, slow-mo. Disclosure metadata me saaf likhta hai ki stock/AI
visual hai, asli jagah ki live recording nahi.

### Copyright-safe audio library
Audio Library tab: Openverse CC music/SFX search (commercial-safe licence filter),
download + licence/credit auto save, offline cache. Pixabay Music / YouTube Audio
Library ka API nahi hai — wahan se manual download karke `cache/audio-import/`
se import karo. Video banate time track ID do, music voice ke neeche duck hoga
aur credit description me auto judega. Copyrighted gaane kabhi use nahi honge;
unknown/NC/ND licence wala track system rok deta hai.

### Voice Studio (ElevenLabs-jaisa, offline)
Voice tab: Piper Hindi (fast, licence-safe **default**), Kokoro (quality, Hindi
voice install par verify karo), XTTS/F5 (expressive + apni awaaz clone — lekin
**non-commercial licence caution**, monetised channel ke liye default mat rakho),
Mac voice fallback. Speed/pitch/preview controls. Clone sirf **apni awaaz** ka,
explicit consent attestation ke bina system mana kar deta hai. Kisi aur ki awaaz
clone karna isme allowed hi nahi hai.

### Vision (Gemini-jaisa, offline)
Vision tab / `myai: Vision`: photo describe, OCR text padhna, thumbnail review,
image-to-prompt, document samajhna, screenshot error explain — sab offline
Ollama vision model se (`gemma3:4b` pehle se hai; behtar OCR ke liye optional
`ollama pull qwen2.5vl:7b`, 16GB par ek time par ek hi heavy model). Online
Gemini default **OFF** hai, sirf tum khud key daalo aur opt-in karo tabhi chalega.

Naye endpoints: `/meta/*`, `/video/live`, `/audio/*`, `/voice/studio/*`, `/vision/*`.
Health tab me sab ka status dikhta hai.

## v1.2/v1.3 — Coding Agent: jo bolo, vo karega (+ library install)

Poori guide: [CODING.md](CODING.md). Web app me **💻 Code Agent tab**, VS Code/Antigravity me
`myai: Coding Agent — Jo Bolo Vo Karo` (`Cmd+Alt+G`). Sab kaam `workspace/projects/<naam>/` me.

- **Agent:** Hindi/Hinglish/English me bolo → plan + multi-file **diff** → tum **Approve** karo
  tabhi files lagengi → commands/tests batch approval ke baad → error aaye to root cause
  Hinglish me + fix diff → approve → dobara test (fix loop default 3 baar, Stop button hai).
- **Error fix:** error/stack trace paste karo ya **screenshot** do — relevant files dhoondhkar
  fix diff + regression command milega.
- **Layout/design:** Landing / SaaS / Dashboard / E-commerce / Portfolio / School-coaching /
  YouTube channel / Mobile UI presets, HTML ya React, Hindi content, responsive, dark/light,
  live preview. Badlav bolkar: "header bada karo", "colour neela karo", "dark mode".
- **Project scaffold:** PHP+MySQL (XAMPP), Laravel, Node+Express, React, MERN, Python FastAPI —
  chalta starter + CRUD + README run commands, security defaults ke saath.
- **Code review:** SQL injection, XSS, hardcoded secret, wrong code — file:line + score.
- **Safety:** dangerous command hamesha block, project folder ke bahar/secret file me kabhi
  nahi likhta, bina approval kuch nahi hota.
- **Sachchai:** local 7B coder model cloud Cursor jaisa taqatwar nahi — isiliye har diff
  tum approve karte ho. Ollama band ho to design/scaffold/review ke template hisse chalte
  hain; free-form coding ke liye `ollama pull qwen2.5-coder:7b` chahiye.

### v1.3 — Nayi library khud download/install (approval ke baad)
Coding me nayi npm/pip/composer library lage to myai pehchanega
(import/error/boli se), proposal dikhayega (package, version, kyun, size,
licence, alternative, exact command), aur tumhare **Approve install** ke
baad hi project folder me download+install karega — import verify, npm
audit, history aur rollback ke saath. Offline me cache/wheelhouse, warna
queue. Typosquat par warning + extra approval, sudo/global block.
Web: Code Agent tab → 📦 Nayi library · VS Code: `myai: Library Install Karo`.
Poora guide: [CODING.md](CODING.md) section 6.


## v1.4 — Video Editor studio + Suggestions
- **🎬 Video Editor tab**: timeline (trim/split/duplicate/order), transitions, Dewas grade/filters/LUT, Hindi text + auto captions (SRT/VTT + burn-in), music ducking/voiceover/SFX, green screen, logo overlay, Auto Short, silence removal, thumbnail, export presets + batch + queue (1-ghanta gap). Bolkar edit: "pehle 5 second kaat do, music lagao, captions Hindi me" → plan → approval → render. Poora guide: [VIDEO-EDITOR.md](VIDEO-EDITOR.md)
- **💡 Suggestions tab**: online free sources (npm/GitHub/Hacker News/Dev.to) se coding/video ideas source+date ke saath, myai self-check (models/packages/RAM/disk), Implement = pehle plan/diff phir approval. Offline cache + local templates.

## v1.5 — 🚀 Script-to-Video AUTO + Unlimited
- **🚀 Auto Video tab** (web app) / `myai: Auto Video` command (VS Code/Antigravity): topic ya poora script (Hindi/Hinglish/English) do — ek click me poora video. Scenes auto, har scene moving clip (online free stock Pexels/Pixabay/Openverse licence+credit+cache; offline cache/AI Wan-LTX/parallax labelled fallback), camera motion, transition, grade/effect (Dewas/cinematic/vivid/soft/vintage/B&W), Hindi caption animation (fade/slide/pop), scene-wise voice (Piper/Kokoro/Mac), music + SFX + ambient (copyright-safe library/online free/generated fallback, ducking + loudnorm), thumbnail, title/description/tags, **source report** (har clip/audio ka licence/credit), sab format export (9:16/16:9/1:1/4:5), upload queue 1-ghanta gap (YouTube/Facebook/Instagram).
- **Progress + resume/retry**: job progress percent ke saath dikhta hai; fail ho to Retry — bache hue scene sources cache se reuse, sirf fail wala scene dobara (`retry-scene`). Batch: ek line = ek topic, unlimited list, ek-ek karke banta hai, har ek queue me 1hr gap.
- **♾️ Unlimited self-hosted**: myai me koi token/credit/daily cap nahi; batch/scenes/queue/duration/coding files par artificial cap hata diye (env se apni safety limit laga sakte ho). Bahari API/platform quota aur M4 ki taqat hi asli limit hai — poora sach [UNLIMITED.md](UNLIMITED.md) me. Status: `GET /limits/audit`.
- API: `POST /video/auto`, `POST /video/auto/batch`, `GET /video/auto/jobs`, `POST /video/auto/jobs/:id/retry`, `POST /video/auto/jobs/:id/retry-scene`.

## v2.1 — 📁 Output tab + Piper auto-detect + ComfyUI checkpoint status
- **📁 Output tab** (web app) / `myai: 📁 Output Kholo` (VS Code/Antigravity) / panel ka Output tab:
  jo bhi bane — video/image/audio/post/thumbnail/metadata — sab UI me hi list, type/date
  filter, search, video/audio inline play, image preview, download, metadata/source report,
  delete (confirmation ke saath), "Finder me kholo" (approval ke saath). Naya output bante
  hi auto-refresh (5 second poll + generation ke baad "📁 Output me dekho" button).
  Manual folder baar-baar kholna nahi padega. API: `GET /output/list`, `GET /output/file/:id`
  (Range/seek support), `GET /output/meta/:id`, `DELETE /output/:id` (confirm zaroori),
  `POST /output/open-finder` (approved zaroori).
- **Piper auto-detect**: backend khud `.venv/bin/piper` + `models/*.onnx` dhoondhta hai.
  `.env` me `PIPER_MODEL=/path/to/...` placeholder ho to ignore karke sahi voice chalegi.
  Python bhi `.venv/bin/python` pehle (faster-whisper/piper-tts/pypdf wahi hain).
  `bash setup.sh` `.env` me sahi absolute PIPER_BIN/PIPER_MODEL/PYTHON_BIN likh deta hai
  (baaki keys ko haath nahi lagata). Health me Piper model naam/path/status, Whisper OK,
  PDF OK dikhta hai. Voice test: Voice tab ka "🔊 Piper voice test" ya
  `curl -X POST http://127.0.0.1:3877/voice/test` — wav Output tab me play hoga.
- **ComfyUI checkpoint**: Health/`GET /image/status` saaf batata hai "checkpoint nahi hai"
  jab `~/ComfyUI/models/checkpoints/` khaali ho. `bash setup.sh` confirm karke download
  deta hai — SDXL Turbo ~6.9GB (recommended, Stability AI Community Licence) ya
  SD 1.5 ~4.3GB (halka, CreativeML Open RAIL-M), `curl -L -C -` resume ke saath.
  Bina checkpoint image generation graceful 503 + steps degi, crash nahi.

## v2.3 — 🗑️ Output delete asaan: bada button + bulk + Trash/restore + purane saaf karo
- **Har output card par bada laal "🗑️ Delete karo" button** (web app + extension panel dono).
  Delete se pehle confirmation me file ka naam + size dikhta hai.
- **Bulk delete**: card par checkbox tick karo ya "Sab select karo", phir
  "🗑️ Selected delete karo (count · size)" dabao.
- **Trash (recycle)**: delete ki hui file seedha nahi udti — `output/.trash` me jati hai.
  Output tab me "🗑️ Trash dekho" → **♻️ Restore karo** (purani jagah wapas) ya
  **Permanent delete** (ek file) / **Poora Trash permanent khaali karo**.
  Disk space asal me permanent delete par hi bachega — summary me output ka kul size,
  Trash ka size aur disk free dikhta hai.
- **🧹 Purane output saaf karo**: 7/30 din purane, sirf metadata, sirf test/sample,
  30 din purane video — pehle preview (kitni file, kitni jagah) phir confirmation.
- API: `POST /output/bulk-delete`, `GET /output/cleanup-preview`, `POST /output/cleanup`,
  `GET /output/trash`, `POST /output/trash/restore`, `POST /output/trash/empty`,
  `DELETE /output/trash/:id`, `DELETE /output/:id` (confirm zaroori, `permanent:true` optional).
  Sab safe-path check ke saath — output folder ke bahar ki file kabhi delete nahi hogi.


## v2.4 — Permanent VSIX extension (purane project me bina F5 ke)
- `myai.vsix` package: Extensions → Install from VSIX, phir koi bhi purana
  project kholo — coding agent current workspace ko project samjhega
  (diff + approval safety ke saath, .env/secret kabhi nahi).
- Setting `myai.backendPath` (backend folder, auto-detect default) +
  `myai.backendUrl` (default http://127.0.0.1:3877); purani `offlineAi.*`
  setting bhi chalti hai.
- Backend band ho to panel me saaf laal box + **Backend Start Karo** button.
- Guide: [INSTALL-VSIX.md](INSTALL-VSIX.md)
