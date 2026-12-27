# myai v1.5 → v2.0 Migration Guide

## Kuch delete nahi hoga
`data/ cache/ output/ workspace/ models/` aur tumhari settings bilkul safe hain.
v2.0 sirf naye code files jodta hai, purana data format nahi badalta.

## Upgrade steps (Mac)
1. Naya `myai-complete.zip` kholo.
2. Andar ki files purane `myai` folder me overwrite/paste karo.
   - `data/cache/output/workspace` folder delete mat karna.
3. Chalao:
   ```bash
   cd ~/myai
   bash start.sh
   ```
4. Browser: http://127.0.0.1:3877/ → naya **⭐ Studio Pro v2** tab dikhega.
5. VS Code/Antigravity: F5 → `myai: Studio Pro v2` command.

## Naya kya hai (v2.0)
- Coding IDE: project scan/architecture, security audit (SQLi/XSS/CSRF/secrets),
  Git checkpoint/rollback, API Studio, Database assistant (migration/CRUD/backup plan),
  XAMPP detection + PHP version, Laravel Artisan assistant, deployment plan (Hostinger),
  test generation, optimization hints, screenshot-to-code plan. `.env` kabhi padha nahi jata.
- Video/Image/Social Studio Pro: storyboard, long video → Shorts batch, beat detect/sync,
  image edit (upscale/restoration/variations/batch resize/product background/logo banner),
  poster/carousel (Hindi motivational/festival/business/product), brand kit, sab social sizes.
- Model Manager: model list size/RAM ke saath, RAM-aware selection, benchmark,
  download resume, unload, cache manager, offline detect, external SSD path.
- Audio Pro: Hindi/English/Urdu TTS plan, noise/echo kam + loudness, audio extract,
  transcription hook, beat detect, music ducking, SFX plan.

## Safety (pehle jaisi)
- Har file change / command / install / publish par approval.
- Git checkpoint, diff preview, rollback. Original media kabhi overwrite nahi.
- AI-generated visual ko asli recording kabhi nahi bola jata — label lagta hai.

## Sachchai / limits
- Ollama, ComfyUI, Whisper, Piper, rembg, XAMPP, MySQL — ye tumhare Mac par
  installed hon tabhi unke live features chalenge; na hon to myai saaf setup steps dega,
  fake result nahi dega.
- M4 Air 16GB: ek time par ek bhaari kaam, chhote clip, low-res preview pehle.
- Urdu TTS offline me kamzor hai (espeak robotic) — Hindi/English behtar hain.
