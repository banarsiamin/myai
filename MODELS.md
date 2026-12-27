# MODELS — MacBook Air M4, 16GB RAM par kya chalega (sachchai wali table)

**Ek hi rule yaad rakho: ek time par ek heavy kaam.**
Chat **ya** code **ya** image **ya** render. Do bade model saath chalaye to
RAM full hogi, Mac slow hoga, aur fanless Air garam hokar aur slow ho jayega.
myai isi hisaab se bana hai — kaam ek-ek karke queue me hota hai.

Size andaaz hai (quantization par nirbhar). "RAM" matlab chalte time kitni
memory lagegi — 16GB me macOS + browser bhi apna hissa lete hain,
isliye ~11–12GB se zyada ka model aaram se nahi chalega.

---

## Table

| Kaam | Model | Disk | RAM (chalte time) | M4 16GB par haal |
|---|---|---|---|---|
| Chat + Hindi script | `qwen3:8b` (Ollama) | ~5.2GB | ~6GB | ✅ Main model. Hindi/Hinglish achha, speed theek |
| Coding (Cursor-like) | `qwen2.5-coder:7b` (Ollama) | ~4.7GB | ~5.5GB | ✅ Code chat/edit/generate ke liye sahi size |
| Document search (RAG) | `nomic-embed-text` (Ollama) | ~274MB | ~0.5GB | ✅ Halka hai, saath chal sakta hai |
| Voice sunna (STT) | faster-whisper `small` | ~500MB | ~1–2GB | ✅ Default. Hindi samajh theek |
| Voice sunna, zyada sahi | faster-whisper `medium` | ~1.5GB | ~3GB | ⚠️ Sahi zyada, par slow. `WHISPER_MODEL=medium` |
| Hindi bolna (TTS) | Piper `hi_IN-pratham-medium` | ~60MB | ~0.2GB | ✅ Bahut halka, tez |
| Image banana | SDXL Turbo (fp16) | ~6.9GB | ~8–10GB | ⚠️ Chalega, par us time Ollama band rakho. 512–768px, 1–4 steps |
| Image, behtar quality | Flux.1 Schnell (GGUF Q4/Q5) | ~7–12GB (text encoder alag) | ~10–12GB | ⚠️ Chal sakta hai par slow (minute+ per image), baaki sab band karo |
| AI video (chhota) | Wan 2.1/2.2 **1.3B** | ~3–6GB | ~8GB+ | ⚠️ 480p, chhoti clip, bahut slow. Aage ka phase |
| AI video (chhota) | LTX-Video (quantized) | ~6–10GB | ~10GB+ | ⚠️ 480p par try ho sakta hai, garam hoga. Aage ka phase |
| Bada chat model | 14B class (koi bhi) | ~9GB | ~10–11GB | ❌ Chalega par slow; 8B hi rakho |
| Bahut bada model | 32B+ | 20GB+ | 16GB se zyada | ❌ Mat pull karo — swap hoga, Mac atak jayega |

## Kaunsa kab use hota hai

- **Chat / Hindi script / Short ki script** → `qwen3:8b`
- **Code chat, inline edit, generate, error fix, agent mode** → `qwen2.5-coder:7b`
  (autocomplete default OFF hai — 16GB par har keystroke par model chalana
  slow padta hai; chahiye to Settings me on karo)
- **PDF/document search** → `nomic-embed-text` (sirf search ke liye hai,
  jawab qwen3 deta hai)
- **Voice chat** → Whisper sunta hai → qwen3 jawab deta hai → Piper bolta hai.
  Teeno ek ke baad ek chalte hain, isliye RAM me fit ho jata hai.
- **Short/Reel render** → FFmpeg (CPU) + Piper/`say`. Render ke time chat
  model chal sakta hai, par do render saath mat karo.
- **Image** → ComfyUI me SDXL Turbo. Image banate time Ollama ka model
  unload kar do (neeche command hai), warna dono milkar RAM full kar denge.

## Model download commands (ek baar, phir offline)

```bash
ollama pull qwen3:8b
ollama pull qwen2.5-coder:7b
ollama pull nomic-embed-text
pip3 install faster-whisper piper-tts pypdf
# Piper Hindi voice + ComfyUI/SDXL Turbo: SETUP-MAC.md dekho
```

## RAM khaali karne ke commands

```bash
ollama ps                          # abhi kaunsa model RAM me hai
ollama stop qwen3:8b               # model RAM se hatao
ollama stop qwen2.5-coder:7b
```

ComfyUI band karna ho to uske Terminal me `Ctrl+C`.
Mac slow lage to Activity Monitor kholo → Memory tab → dekho kaun zyada
kha raha hai. "Memory Pressure" graph hara (green) rehna chahiye;
peela/laal ho to ek heavy kaam band karo.

## Garmi aur speed ki sachchai

- MacBook Air me fan nahi hai. Lambe render ya lagatar image banane par
  machine garam hokar khud slow ho jayegi (thermal throttle) — ye normal
  hai, kharab nahi ho rahi. Beech me break do, band bistar par mat rakho.
- Pehli baar model load hone me kuch seconds lagte hain; uske baad jawab
  tez aata hai. Model kuch der use na ho to Ollama use RAM se hata deta hai,
  agla jawab phir thoda slow hoga — ye bhi normal hai.
- Asli moving AI video (Wan/LTX) is machine par "try karne" wali cheez hai,
  roz ka kaam nahi. Roz ke Short/Reel ke liye image + parallax + captions
  wali pipeline hi sahi hai — tez bhi, copyright-safe bhi.

## Disk safai

```bash
ollama list                        # download hue model + size
ollama rm <model-naam>             # jo nahi chahiye use hatao
du -sh ~/myai/output ~/myai/cache  # output/cache kitna bada hai
```

`output/` aur `cache/` purane ho jayein to haath se saaf kar sakte ho —
upload ho chuke video wahan rakhna zaroori nahi.
