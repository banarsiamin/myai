# myai — All Features List (example ke saath)

myai tumhara apna offline AI hai. Koi token nahi, koi limit nahi, koi paid API nahi.
Sab kuch tumhare Mac par chalta hai. Internet sirf free cheezein laane ke liye
(licensed clip/music/photo, nayi library, online suggestion check), phir cache se offline.

Chalana: `bash start.sh` → browser me http://127.0.0.1:3877/
VS Code / Antigravity me: folder kholo → F5 → `myai: Open Panel`

---

## 1. Chat (bina VS Code ke bhi)
Hindi / Hinglish / English me baat, sawaal-jawab, likhna, samjhana.
Example: "Dewas ke baare me 10 line Hindi me likho"
Example: "Is paragraph ko chhota karke do"

## 2. Voice Chat (bolkar baat)
Mic dabao, bolo, myai sunega (offline Whisper), jawab bolega bhi.
Example: Mic dabakar bolo — "Kal ke liye 4 Short ke topic batao"

## 3. Voice Studio (ElevenLabs jaisa, offline)
Voice chunna, speed/pitch badalna, preview sunna, Hindi narration.
Apni khud ki awaaz ka clone sirf tumhari recording + marzi se.
Example: Voice tab me Hindi voice chuno, speed 1.1 karo, preview suno

## 4. Vision (Gemini jaisa, offline)
Photo/screenshot dekhega, text padhega (OCR), thumbnail par salah dega,
image se generation prompt banayega, code ke screenshot se error samjhayega.
Example: Thumbnail upload karo → "Isme kya sudhaar karu?"
Example: Error ka screenshot do → wajah + fix

## 5. Docs Chat (RAG)
PDF/document padhkar jawab, source ke saath. Sab offline.
Example: Apni project PDF dalo → "Isme payment wala hissa kahan hai?"

## 6. Tasks (kaam karwana)
Kaam likho, plan banega, tum approve karo tabhi file/command chalega.
Example: "Ek folder me aaj ke Shorts ki list wali file banao"

## 7. Coding Agent (Cursor jaisa) — jo bolo, vo karega
- Code chat: current file/project samajhkar jawab
- Inline edit: code select karo, instruction do, diff dekho, Apply/Reject
- Agent mode: multi-file feature banana, test chalana, error fix loop
- Error/wrong code fix: error paste ya screenshot, wajah Hinglish me, fix + dobara test
- Code review: SQL injection, XSS, galat code, score ke saath
- Autocomplete: setting se on/off
Example: "Login form validation ke saath banao"
Example: Error paste karo → "Ye error fix karo"
Example: Code select karke Cmd+Alt+E → "Ise fast karo"

## 8. Naya Layout / Design
Landing page, dashboard, admin panel, e-commerce, portfolio,
school/coaching website, YouTube channel page, mobile UI.
Live preview, bolkar badlav.
Example: "Dewas coaching ka landing page design karo"
Example: "Header bada karo, colour neela karo, dark mode lagao"

## 9. Poora Project Banana (Scaffold)
PHP+MySQL (XAMPP), Laravel, Node+Express, React, MERN, Python.
Chalta hua starter, CRUD example, run commands ke saath.
Example: "PHP MySQL me student management project banao"

## 10. Nayi Library Download + Install
Coding me library lage to khud pehchanega, proposal dikhayega,
tum Approve karo to npm/pip/composer se install, verify + audit.
Example: "axios install karo"
Example: Error "Cannot find module express" → myai install ka proposal dega

## 11. Auto Video (ek click me script se poora video) 🚀
Topic ya poori script do — scene, chalta clip, motion, transition,
effect, Hindi caption, voice, music, sound effect, thumbnail,
title/description/tags — sab auto.
Example: Topic likho — "Dewas Tekri subah ka nazara" → Auto video banao
Example: Batch me 10 topic ek saath do, sab banenge, queue me 1-1 ghante gap

## 12. Live Moving Video (2D slideshow nahi)
Script ke har scene ke liye matching chalta clip.
Online free stock (licence+credit save), offline cache,
AI moving video option, photo-parallax sirf aakhri fallback.
Example: Live Video tab → script dalo → Mixed mode → banao

## 13. Short / Reel Pipeline
Topic se Hindi script, voice, licensed/cached image, captions, 9:16 MP4.
Example: "Kingfisher machhli pakadti hai — is par Short banao"

## 14. Video Editor Studio 🎬
- Timeline: clip kaatna, jodna, trim, order, split, duplicate
- Transition, slow-motion, reverse, zoom/pan, stabilization
- Colour grade (Dewas warm look), filter, green screen, logo/watermark
- Hindi text animation, auto captions, subtitle file (SRT/VTT)
- Voiceover, music mixing, noise saaf, loudness barabar
- Lambe video se auto Short, best frame se thumbnail
- Bolkar editing
Example: "Pehle 5 second kaat do, music lagao, Hindi captions dalo"
Example: Apna clip dalo, Dewas grade lagao, Reel format me export karo

## 15. Image Generation (offline)
ComfyUI setup ke saath image banana, Dewas style negative prompt laga hua.
Example: "Dewas Tekri mandir subah ki roshni me — image banao"

## 16. Post / Thumbnail Maker
1:1, 4:5, 9:16, 16:9 thumbnail, Hindi text, caption/hashtags, batch variants.
Example: "Avengers video ke liye thumbnail banao, bada Hindi text"

## 17. Audio Library (copyright-safe)
Free licensed music/SFX load, licence/author save, offline cache,
voice ke neeche auto-mix, credit description me khud lagega.
Example: Audio Library tab → "calm background music" search → video me lagao

## 18. Upload + Schedule (YouTube / Facebook / Instagram)
Queue se auto upload, 1-1 ghante gap, sab platforms.
YouTube OAuth, Facebook Page, Instagram Reels (Business/Creator account).
Example: 4 Short queue me dalo → 5, 6, 7, 8 baje khud public honge

## 19. Batch Templates
Daily Shorts, Dewas series, wildlife series — ek saath kai video.
Example: Dewas series template → 4 jagah ke naam do → 4 Short taiyaar

## 20. Auto Suggestions (khud seekhna) 💡
Online check karke coding/video ke naye ideas, source ke saath.
Khud ki health check. Implement dabao, approval se laga dega.
Example: Suggestions tab kholo → "Naya Short topic" wala suggestion Implement karo

## 21. Health Dashboard
Ollama, models, FFmpeg, voice, ComfyUI, YouTube, Meta — sab status ek jagah.
Example: Kuch na chale to Health tab dekho, laal wala bata dega kya band hai

## 22. Unlimited — koi token, koi limit nahi ♾️
Kitne bhi video, kitni bhi lambi queue, kitna bhi code.
Sirf bahari limits: YouTube/Instagram ki upload limit,
free stock site ki rate limit, Mac ki speed/disk.

---

## Suraksha (hamesha)
- Bina tumhari approval ke na file badlegi, na command chalega, na upload hoga
- Khatarnak command (rm -rf, sudo, curl|sh) hamesha block
- Password kabhi nahi maangta; YouTube/Meta permission unki apni screen se
- Copyright: sirf licensed/original cheezein, credit ke saath; AI visual ko asli footage nahi bolta
- Kisi aur ki awaaz clone nahi hoti

## Sachchai
- Local model cloud AI (ChatGPT/Claude/Gemini) jitna taqatwar nahi hai,
  par roz ke coding + video kaam ke liye kaafi hai, aur bilkul muft + offline hai
- MacBook Air M4 16GB par lambe render slow ho sakte hain, ek time par ek bhaari kaam

---

## v2.0 — Studio Pro (naya)
- Coding IDE: project scan/architecture, security audit, Git checkpoint/rollback,
  API Studio, Database assistant, XAMPP + PHP version, Artisan assistant,
  Hostinger deployment plan, test generation, screenshot-to-code. `.env` protected.
  Example: "Mere Laravel project ka flow samjhao" / "Security audit karo"
- Video/Image/Social Studio Pro: storyboard, long video se Shorts batch,
  beat sync, image edit/upscale, poster/carousel, brand kit, sab social sizes.
  Example: "Is 30-minute video se 10 best Shorts nikalo"
- Model Manager: size/RAM, benchmark, RAM-aware model, download resume,
  unload, cache, external SSD. Example: "Mere liye sahi model chuno"
- Audio Pro: Hindi/English/Urdu TTS plan, noise saaf, ducking, beat detect.
  Example: "Is video ki voice clear karo, music neeche rakho"

## v2.1 — Output UI + Piper auto-detect
- **📁 Output tab**: saare outputs UI me play/preview/download, filter/search,
  metadata/source report, delete confirmation, Finder approval, auto-refresh.
  Example: Short banao → "📁 Output me dekho" dabao → wahi play karo.
- **Piper auto-detect**: .env placeholder ho tab bhi .venv/bin/piper +
  models/hi_IN-pratham-medium.onnx khud mil jayega. Voice test Output me suno.
- **ComfyUI checkpoint status**: checkpoint nahi hai to saaf dikhega,
  setup.sh se SDXL Turbo/SD1.5 download (resume ke saath).

## v2.3 — Output delete asaan
- **Bada 🗑️ Delete button** har output card par (web + extension panel).
  Example: Output tab → kisi purane Short par laal Delete dabao → naam/size dekhkar confirm.
- **Bulk delete**: checkbox + Select All + "Selected delete karo".
  Example: 10 purane test output tick karke ek saath delete.
- **Trash + Restore**: galti se delete ho to Trash se wapas; permanent delete alag button.
- **Purane output saaf karo**: 7/30 din purane ya sirf metadata/test, space preview ke saath.
  Example: "30 din purane sab" chuno → preview dekho → saaf karo → Trash khaali karke space bachao.
