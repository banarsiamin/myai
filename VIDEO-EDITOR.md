# myai Video Editor Studio 🎬

Coding ke saath-saath ab video editing bhi — sab offline, FFmpeg se, koi paid API nahi.
Web app me **🎬 Video Editor** tab kholo: `bash start.sh` → http://127.0.0.1:3877/

## Kya-kya hota hai

### Timeline
- Apne clip/photo/audio import karo (file chuno ya Mac ka path paste karo)
- Clip order badlo (↑↓), duplicate, delete, split (kitne second par kaatna hai)
- Har clip ka trim start/end aur speed (slow-mo 0.5, tez 1.5/2)
- Project save/load (JSON, `data/editor/projects.json`)
- Preview proxy — pehle chhota fast render dekho, phir final export

### Editing
- Cut/merge, transitions: fade, dissolve, wipe, slide, circle open (xfade)
- Speed/slow-mo/reverse, rotate/flip, zoom/pan, photo par Ken Burns motion
- Format: 9:16 Short/Reel, 16:9 YouTube, 1:1, 4:5 — blur-background fill ya crop fill
- Stabilization: deshake (default) ya vidstab two-pass (`effects.stabilize: "vidstab"`)
- Denoise (hqdn3d), sharpen

### Colour / effects
- Brightness/contrast/saturation slider (project JSON me)
- Presets: **Dewas warm grade** (default style), cinematic, vintage, black & white, vivid, soft
- LUT `.cube` file load (`effects.lut`)
- Vignette, film grain, blur background, **chroma key green screen**
  (`effects.chromaKey: {color, similarity, blend, backgroundColor}`)
- Logo/watermark overlay — position + opacity + size

### Text / subtitles
- Hindi title/hook/caption/lower-third styles, animation: fade, slide, typewriter
- Auto captions Whisper se (`pip3 install faster-whisper`, ek baar model, phir offline)
  — SRT/VTT export + video par burn-in, timing edit project JSON me

### Audio
- Voiceover upload/record karke jodo, music library track (copyright-safe) select
- Har track ka volume, music **ducking** (voice aate hi music dheema), fade in/out
- Noise reduction (afftdn), loudness normalize (loudnorm, YouTube -14 LUFS)
- SFX kisi bhi second par, original audio mute

### AI assist
- **Auto Short**: lambe video se scene detect karke best hisse jodkar 9:16 Short
- **Silence removal**: pause/khamoshi auto kaat do
- Auto captions, best-frame thumbnail + Hindi title
- Upscale: FFmpeg lanczos + sharpen (asli AI upscale ke liye Real-ESRGAN optional, slow)
- Background remove: `pip3 install rembg pillow` (photo ke liye; video frame-by-frame slow)
- **Bolkar edit karo**: "pehle 5 second kaat do, music lagao, captions Hindi me, Dewas grade"
  → plan dikhega → Approve → render. Bina approval kuch nahi hota.

### Export
- Presets: YouTube 1080p, Shorts/Reel 1080×1920, Instagram 4:5, WhatsApp chhota, H.265 HQ
- Quality (CRF) slider, batch export sab format ek saath
- Queue me daalo to YouTube/Facebook/Instagram 1-ghante gap se jayega

## Sachchai — Premiere/CapCut se farak
- Ye **render-based** editor hai: timeline par scrub karke live preview nahi milta,
  preview proxy render karke dekhna padta hai (chhote clip par seconds, lambe par minute).
- M4 Air (fanless) par 1080×1920 render garam/slow ho sakta hai — ek time par ek render,
  lambe video ke liye pehle proxy, phir raat ko final export best hai.
- Auto captions/thumbnail/scene-detect madad hai, jaadu nahi — hook aur kahani tumhari nazar maangti hai.
- Stock/AI clip live jaisa lagta hai, us jagah ki asli recording nahi — description me disclosure rakho.

## Self-improvement / Suggestions 💡
**💡 Suggestions** tab: myai khud check karta hai —
- Online ho to free public sources: npm registry (library update/deprecated),
  GitHub trending, Hacker News, Dev.to — har suggestion par source + date.
  YouTube trending ka free API bina key ke nahi hai, isliye video ideas
  Dewas/wildlife templates + tumhari queue history se aate hain.
- Self-check: Node/FFmpeg/Ollama models/RAM/disk/editor health + upgrade plan.
- Har suggestion: kyun, mehnat, fayda. **Implement** dabane par pehle plan/diff,
  phir tumhari approval — khud se code change ya upload kabhi nahi.
- Roz/hafta yaad dilane ka setting hai; offline me cache + local suggestions chalte hain.

## 🚀 Script-to-Video AUTO (v1.5) — ek click me poora video
Web app ka **🚀 Auto Video** tab: topic ya poora script do, baaki sab auto —
scene split, har scene moving clip (online free stock licence+credit ke saath
cache, offline cache/AI/parallax labelled), camera motion, transition,
grade/effect, Hindi caption animation, scene-wise voice, music + SFX + ambient
(copyright-safe, ducking), thumbnail, title/description/tags, source report,
sab format export aur upload queue (1-ghanta gap, YouTube/FB/IG).
Progress live dikhta hai; fail ho to Retry/resume — bache scene cache se
reuse hote hain. Batch me unlimited topics (ek line = ek topic).
myai me koi token/limit nahi hai — [UNLIMITED.md](UNLIMITED.md) dekho.
