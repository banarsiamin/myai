'use strict';
/**
 * myai live video — script-wise ORIGINAL MOVING live-like video (2D/slideshow nahi).
 *
 * Flow: script -> planScenes() (Ollama, warna template fallback) -> har scene ke
 * liye alag MOVING clip -> FFmpeg ek hi filter-graph me: trim/loop + vertical
 * crop + fps normalize + speed (slowmo setpts) -> xfade transitions (fail ho to
 * concat fallback) -> Hindi captions (scene timing sync) -> voice + music
 * ducking (sidechaincompress, fail ho to volume+amix) -> MP4 + metadata
 * JSON/TXT (per-scene source/licence/attribution + disclosure + title/tags).
 *
 * Modes:
 *   mixed    (default) stock moving clip primary; stock na mile to AI (ComfyUI
 *            Wan), wo bhi na ho to parallax — parallax HAMESHA last fallback
 *            aur metadata/notes me saaf label hota hai.
 *   stock    sirf stock moving clips (Pexels/Pixabay, stockvideo.js); kisi
 *            scene ka clip bilkul na mile to labelled parallax fallback.
 *   ai       har scene ComfyUI Wan image-to-video (video.js submitComfyVideo);
 *            per-scene timeout/fail par stock, phir parallax fallback.
 *   parallax photo par slow zoom/pan (2.5D) — ye live footage NAHI hai,
 *            disclosure me waisa hi likha jata hai.
 *
 * Sachchai / limits (M4 16GB):
 * - Stock clip "live-like" hai par woh jagah ki asli footage nahi hoti —
 *   kisi khaas jagah (jaise Dewas Tekri) ka daava stock clip se mat karo.
 *   Asli jagah ke liye apni clip sceneClips se do, ya AI/parallax ko
 *   illustration bolkar disclosure rakho.
 * - Wan clip ~3-5s (480p, 49-81 frames) banta hai; lamba scene render me
 *   loop hoga (loop dikh sakta hai) — AI mode me scene 3-5s rakho.
 * - Speed ramp (slow-in/fast-out) abhi note-only hai; constant speed /
 *   slowmo 0.5 setpts se sach me lagta hai.
 * - loudnorm single-pass hai (two-pass measured nahi).
 * - Captions scene-level sync hain, word-level karaoke nahi.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFile } = require('child_process');
const { promisify } = require('util');
const execFileP = promisify(execFile);
const { ROOT } = require('./store');
const limits = require('./limits');
const { slugify, getImage } = require('./assets');
const { findFont } = require('./pipeline');
const ollama = require('./ollama');
const stockvideo = require('./stockvideo');
const { resolveFormat, submitComfyVideo, COMFYUI_URL } = require('./video');

const JOBS_FILE = path.join(ROOT, 'data', 'live-jobs.json');
const MODES = ['mixed', 'stock', 'ai', 'parallax'];
const GRADE_FILTERS = {
  none: '',
  dewas: 'eq=contrast=1.06:saturation=1.14:brightness=0.015,colorbalance=rs=0.06:gs=0.02:bs=-0.05,vignette=PI/5,noise=alls=5:allf=t',
  cinematic: 'eq=contrast=1.12:saturation=0.92:brightness=-0.01,colorbalance=rs=0.03:bs=0.04,vignette=PI/4.5,noise=alls=4:allf=t',
  vivid: 'eq=contrast=1.08:saturation=1.28:brightness=0.01,unsharp=5:5:0.6',
  soft: 'eq=contrast=0.96:saturation=1.02:brightness=0.025,gblur=sigma=0.35',
  vintage: 'eq=contrast=0.94:saturation=0.78:brightness=0.02,colorbalance=rs=0.09:gs=0.03:bs=-0.08,vignette=PI/4,noise=alls=9:allf=t',
  bw: 'hue=s=0,eq=contrast=1.14:brightness=0.01,vignette=PI/5,noise=alls=5:allf=t'
};
const CAPTION_ANIMATIONS = ['fade', 'slide', 'pop', 'none'];
const CAMERA_MOVES = [
  'slow push in', 'slow pan right', 'slow pan left', 'aerial drone glide',
  'tracking shot', 'slow tilt up', 'static tripod with natural motion',
  'slow pull back', 'handheld documentary walk'
];

// Amin ka fixed negative prompt (Dewas master style) — har AI prompt ke saath.
const FIXED_NEGATIVE_PROMPT =
  'cartoon, anime, fantasy, sci-fi, distorted face, distorted anatomy, ' +
  'broken architecture, warped architecture, duplicated objects, flicker, ' +
  'morphing, text, watermark, logo, captions, shaky camera, fast camera, ' +
  'low resolution, blur, overexposure, oversaturation, unrealistic colors, ' +
  'random modern objects, wrong temple design, wrong geography, invented buildings';
const DEWAS_STYLE =
  'cinematic documentary, realistic Indian small-city heritage look, ' +
  'golden-hour soft daylight, warm earthy palette (sandstone, deep green, ' +
  'temple saffron, river blue), subtle film grain, accurate real geography ' +
  'and architecture, smooth slow camera movement, photorealistic live footage look';
const GENERIC_STYLE =
  'cinematic documentary, photorealistic live footage look, natural daylight, ' +
  'smooth slow camera movement, subtle film grain';

function isDewasTopic(topic, script) {
  return /dewas|देवास|chamunda|चामुंडा|चामुण्डा|tekri|टेकरी|shipra|क्षिप्रा|kala\s*bhairav|काल\s*भैरव/i
    .test(`${topic || ''} ${script || ''}`);
}
function styleFor(topic, script) { return isDewasTopic(topic, script) ? DEWAS_STYLE : GENERIC_STYLE; }

// ---------- job records (video.js pattern, apni file) ----------
function loadJobs() {
  try {
    const data = JSON.parse(fs.readFileSync(JOBS_FILE, 'utf8'));
    return Array.isArray(data.jobs) ? data.jobs : [];
  } catch (_) { return []; }
}
function saveJobs(jobs) {
  fs.mkdirSync(path.dirname(JOBS_FILE), { recursive: true });
  const tmp = JOBS_FILE + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify({ jobs }, null, 2));
  fs.renameSync(tmp, JOBS_FILE);
}
function upsertJob(job) {
  const jobs = loadJobs();
  const i = jobs.findIndex(j => j.id === job.id);
  job.updatedAt = new Date().toISOString();
  if (i >= 0) jobs[i] = job; else jobs.unshift(job);
  saveJobs(limits.applyLimit(jobs, limits.LIMITS.jobHistory()));
  return job;
}
function listLiveJobs() { return loadJobs(); }
function getLiveJob(id) { return loadJobs().find(j => j.id === id) || null; }
function newJob(params) {
  return upsertJob({
    id: Date.now().toString(36) + Math.random().toString(36).slice(2, 6),
    type: 'live-video', status: 'running', attempts: 1, params,
    output: null, error: null, notes: [],
    createdAt: new Date().toISOString(), updatedAt: new Date().toISOString()
  });
}

function abs(p) { return path.isAbsolute(p) ? p : path.join(ROOT, p); }
function rel(p) { return path.relative(ROOT, p); }
const round1 = n => Math.round(n * 10) / 10;
const clamp = (n, lo, hi) => Math.min(hi, Math.max(lo, n));

async function requireFfmpeg() {
  try { await execFileP('ffmpeg', ['-version']); }
  catch (_) {
    const err = new Error('FFmpeg nahi mila — Mac par: brew install ffmpeg');
    err.code = 'FFMPEG_MISSING'; err.status = 503;
    throw err;
  }
}
async function probeDuration(file) {
  try {
    const { stdout } = await execFileP('ffprobe',
      ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', file]);
    return parseFloat(stdout.trim()) || null;
  } catch (_) { return null; }
}
async function probeVideo(file) {
  try {
    const { stdout } = await execFileP('ffprobe', ['-v', 'error', '-select_streams', 'v:0',
      '-show_entries', 'stream=width,height,r_frame_rate,codec_name', '-show_entries', 'format=duration',
      '-of', 'json', file]);
    const data = JSON.parse(stdout);
    const s = (data.streams || [])[0] || {};
    const [num, den] = String(s.r_frame_rate || '0/1').split('/').map(Number);
    return {
      width: s.width || null, height: s.height || null, codec: s.codec_name || null,
      fps: den ? round1(num / den) : null,
      durationSec: data.format ? round1(parseFloat(data.format.duration)) : null
    };
  } catch (_) { return null; }
}

// ---------- scene planning ----------
/** Hindi/Hinglish shabd -> English stock-search keywords (template fallback). */
const KEYWORD_MAP = [
  [/मंदिर|mandir|temple/i, 'hindu temple india'],
  [/पहाड़ी|टेकरी|pahadi|tekri|hill/i, 'temple hill india'],
  [/नदी|river|shipra|क्षिप्रा/i, 'river india sunrise'],
  [/सूर्योदय|सुबह|sunrise|subah/i, 'sunrise golden hour'],
  [/शाम|sunset|shaam/i, 'sunset golden hour'],
  [/बाज़ार|बाजार|market|bazaar|दुकान/i, 'indian market street'],
  [/सड़क|road|गली|street/i, 'indian street traffic'],
  [/रेल|train|station|स्टेशन/i, 'indian railway station train'],
  [/स्कूल|school|कॉलेज|college/i, 'school students india'],
  [/अस्पताल|hospital/i, 'hospital india'],
  [/खेत|farm|किसान/i, 'indian farm field'],
  [/जंगल|forest|पेड़/i, 'forest trees nature'],
  [/झरना|waterfall/i, 'waterfall nature'],
  [/किला|fort|महल|palace|heritage/i, 'historic fort india'],
  [/शहर|city|नगर/i, 'indian city aerial'],
  [/गाँव|गांव|village/i, 'indian village'],
  [/बारिश|rain|मानसून/i, 'rain monsoon india'],
  [/लोग|people|भीड़|crowd/i, 'people india street'],
  [/खाना|food|चाय|chai/i, 'indian street food'],
  [/पैसा|money|bank|बैंक/i, 'indian rupees money'],
  [/फोन|phone|mobile|मोबाइल/i, 'smartphone hand'],
  [/गाड़ी|car|बस|bus/i, 'indian road traffic'],
  [/पुल|bridge/i, 'bridge river india'],
  [/झील|lake|तालाब/i, 'lake reflection sunrise'],
  [/पहाड़|mountain/i, 'mountain landscape'],
  [/समुद्र|sea|beach/i, 'sea beach waves'],
  [/आसमान|sky|बादल|cloud/i, 'clouds sky timelapse']
];
function extractKeywords(text, topic) {
  const hits = [];
  for (const [re, kw] of KEYWORD_MAP) if (re.test(text || '')) hits.push(kw);
  // Latin shabd (topic/narration me English ho to) bhi rakho
  const latin = String(`${topic || ''} ${text || ''}`).toLowerCase()
    .replace(/[^a-z\s]/g, ' ').split(/\s+/)
    .filter(w => w.length > 3 && !['dewas', 'hindi', 'video', 'shorts', 'about', 'with', 'from', 'this', 'that'].includes(w));
  const base = hits.length ? hits.slice(0, 2).join(' ') : [...new Set(latin)].slice(0, 4).join(' ');
  const dewas = isDewasTopic(topic, text) ? ' india small city' : '';
  return (base || 'india city documentary') + dewas;
}
function splitSentences(script) {
  return String(script || '').replace(/\s+/g, ' ').trim()
    .split(/(?<=[।.!?])\s+/).map(s => s.trim()).filter(Boolean);
}
function estimateDuration(script) {
  const words = String(script || '').split(/\s+/).filter(Boolean).length;
  return Math.max(7, Math.round(words / 2.2)); // unlimited duration; ~2.2 shabd/second Hindi narration
}
/** Durations ko total par normalize karo (proportional, min 1.5s/scene). */
function normalizeDurations(scenes, totalSec) {
  const total = Math.max(3, Number(totalSec) || scenes.reduce((a, s) => a + (s.durationSec || 4), 0));
  const weights = scenes.map(s => Math.max(1, Number(s.durationSec) ||
    Math.max(2, String(s.narration || '').split(/\s+/).length / 2.2)));
  const sum = weights.reduce((a, b) => a + b, 0);
  scenes.forEach((s, i) => { s.durationSec = Math.max(1.5, round1(total * weights[i] / sum)); });
  // Rounding ka farak last scene me adjust
  const drift = round1(total - scenes.reduce((a, s) => a + s.durationSec, 0));
  if (scenes.length) scenes[scenes.length - 1].durationSec =
    Math.max(1.5, round1(scenes[scenes.length - 1].durationSec + drift));
  return scenes;
}
function sanitizeScene(raw, i, topic, script) {
  const narration = String(raw.narration || raw.text || raw.caption || '').trim();
  let keywords = raw.visualKeywords || raw.keywords || raw.searchQuery || '';
  if (Array.isArray(keywords)) keywords = keywords.join(' ');
  keywords = String(keywords).replace(/[ऀ-ॿ]+/g, ' ').replace(/\s+/g, ' ').trim();
  if (!keywords) keywords = extractKeywords(narration, topic);
  const cameraMove = CAMERA_MOVES.includes(raw.cameraMove) ? raw.cameraMove : CAMERA_MOVES[i % CAMERA_MOVES.length];
  const style = styleFor(topic, script);
  const aiPrompt = String(raw.aiPrompt || raw.prompt || '').trim() ||
    `${keywords}, ${cameraMove}, ${style}, one continuous shot, natural real motion, no text`;
  return {
    index: i,
    narration,
    visualKeywords: keywords,
    cameraMove,
    durationSec: Number(raw.durationSec) || null,
    aiPrompt: aiPrompt.includes('cinematic') ? aiPrompt : `${aiPrompt}, ${style}`,
    negativePrompt: String(raw.negativePrompt || '').trim() || FIXED_NEGATIVE_PROMPT,
    // Caller ke diye hue overrides preserve karo (clip/image/speed wagera)
    ...(raw.clipPath ? { clipPath: raw.clipPath } : {}),
    ...(raw.clip ? { clip: raw.clip } : {}),
    ...(raw.image ? { image: raw.image } : {}),
    ...(raw.speed ? { speed: Number(raw.speed) } : {}),
    ...(raw.slowmo ? { slowmo: true } : {}),
    ...(raw.clipStart ? { clipStart: Number(raw.clipStart) } : {})
  };
}
function templateScenes({ topic, script, durationSec }) {
  const sentences = splitSentences(script);
  const total = Number(durationSec) || estimateDuration(script);
  // ~4s/scene target, unlimited scenes; chhote sentences merge karo
  const target = Math.max(2, Math.round(total / 4));
  let chunks = sentences.length ? [...sentences] : [String(topic || 'Video')];
  while (chunks.length > target) {
    // Sabse chhota chunk padosi me merge karo
    let mi = 0;
    chunks.forEach((c, i) => { if (c.length < chunks[mi].length) mi = i; });
    const j = mi === chunks.length - 1 ? mi - 1 : mi;
    chunks.splice(j, 2, `${chunks[j]} ${chunks[j + 1]}`);
  }
  const scenes = chunks.map((narration, i) => sanitizeScene({ narration }, i, topic, script));
  return normalizeDurations(scenes, total);
}

/**
 * planScenes({topic, script, durationSec, format, model, useOllama})
 * -> scenes array [{index, narration, visualKeywords, cameraMove,
 *    durationSec, aiPrompt, negativePrompt}] (array par .source/.notes bhi).
 * Ollama JSON de to wahi, warna template fallback (sentence split + keywords).
 */
async function planScenes(opts = {}) {
  const topic = String(opts.topic || '').trim();
  const script = String(opts.script || '').trim();
  if (!script && !topic) throw new Error('planScenes ko topic ya script chahiye');
  const durationSec = Number(opts.durationSec) || estimateDuration(script || topic);
  const notes = [];
  let scenes = null;
  let source = 'template-fallback';

  if (opts.useOllama !== false && script) {
    try {
      const style = styleFor(topic, script);
      const prompt =
        `Topic: "${topic}". Format: ${opts.format || '9:16'}. Total duration: ${durationSec} seconds.\n` +
        `Neeche Hindi script hai. Ise moving live-like video ke scenes me todo. ` +
        `Sirf JSON array do, koi extra text nahi. Har scene: ` +
        `{"narration":"script ka wahi hissa (Hindi)","visualKeywords":"English stock video search keywords, 3-6 shabd","cameraMove":"inme se ek: ${CAMERA_MOVES.join(' | ')}","durationSec":number,"aiPrompt":"English, moving shot describe karo: subject + natural motion + camera move + ${style}","negativePrompt":"${FIXED_NEGATIVE_PROMPT}"}\n` +
        `Rules: har scene 3-6 second, narration script se bahar mat banao, visualKeywords hamesha English, ` +
        `koi text/watermark/logo scene me nahi, ek scene = ek continuous shot.\nScript:\n${script}`;
      const timeoutMs = Number(opts.ollamaTimeoutMs) || 60000;
      const raw = await Promise.race([
        ollama.chat(prompt, opts.model),
        new Promise((_, reject) => setTimeout(
          () => reject(new Error(`Ollama ${Math.round(timeoutMs / 1000)}s me jawab nahi diya`)), timeoutMs))
      ]);
      const match = String(raw).match(/\[[\s\S]*\]/);
      if (!match) throw new Error('Model ne JSON array nahi diya');
      const parsed = JSON.parse(match[0]);
      if (!Array.isArray(parsed) || !parsed.length) throw new Error('Scene array khaali hai');
      scenes = limits.applyLimit(parsed, limits.LIMITS.scenes()).map((s, i) => sanitizeScene(s, i, topic, script));
      if (!scenes.some(s => s.narration)) throw new Error('Scenes me narration nahi hai');
      scenes = normalizeDurations(scenes, durationSec);
      source = 'ollama';
    } catch (e) {
      notes.push(`Ollama scene plan nahi mila (${e.message}). Template fallback use hua — sentences todkar keywords nikale.`);
      scenes = null;
    }
  }
  if (!scenes) scenes = templateScenes({ topic, script: script || topic, durationSec });
  scenes.source = source;
  scenes.notes = notes;
  scenes.topic = topic;
  scenes.durationSec = round1(scenes.reduce((a, s) => a + s.durationSec, 0));
  return scenes;
}

// ---------- per-scene clip acquisition ----------
function orientationFor(formatName) {
  return formatName === '16:9' ? 'landscape' : formatName === '1:1' ? 'square' : 'portrait';
}

/** Stock moving clip, usedIds se repeat avoid karke. */
async function acquireStock(scene, { allowOnline, orientation, source, usedIds, notes }) {
  const query = scene.visualKeywords;
  // Primary: stockvideo.getStockVideo (online search+download, warna cache)
  const first = await stockvideo.getStockVideo({ query, source, orientation, allowOnline });
  const firstId = first.meta && first.meta.id;
  if (!firstId || !usedIds.has(firstId)) {
    if (first.note) notes.push(`Scene ${scene.index + 1}: ${first.note}`);
    return { file: first.file, meta: first.meta || {}, fromCache: !!first.fromCache };
  }
  // Repeat mila — dusra clip dhoondo (search results / cache list se unused)
  notes.push(`Scene ${scene.index + 1}: stock repeat mila (${firstId}), dusra clip dhoond raha hoon.`);
  if (allowOnline) {
    try {
      const results = await stockvideo.searchStockVideos({ query, source, perPage: 10, orientation });
      const alt = results.find(r => !usedIds.has(r.id));
      if (alt) {
        const dl = await stockvideo.downloadStockVideo(alt);
        return { file: dl.file, meta: dl.meta || {}, fromCache: !!dl.fromCache };
      }
    } catch (e) { notes.push(`Scene ${scene.index + 1}: alternate stock search fail (${e.message}).`); }
  }
  const cachedAlt = stockvideo.listCachedStockVideos(query)
    .find(c => c.id && !usedIds.has(c.id));
  if (cachedAlt) return { file: cachedAlt.absFile, meta: cachedAlt, fromCache: true };
  notes.push(`Scene ${scene.index + 1}: dusra clip nahi mila, repeat clip hi use hoga.`);
  return { file: first.file, meta: first.meta || {}, fromCache: !!first.fromCache, repeated: true };
}

/** ComfyUI input folder me image upload (LoadImage sirf filename leta hai). */
async function uploadToComfy(file) {
  const buf = fs.readFileSync(file);
  const form = new FormData();
  form.append('image', new Blob([buf]), path.basename(file));
  form.append('overwrite', 'true');
  const res = await fetch(`${COMFYUI_URL}/upload/image`, { method: 'POST', body: form });
  if (!res.ok) throw new Error('ComfyUI upload HTTP ' + res.status);
  const data = await res.json().catch(() => ({}));
  return data.name || path.basename(file);
}

async function makeGradientImage(file, W, H) {
  await execFileP('ffmpeg', ['-y', '-f', 'lavfi',
    '-i', `gradients=s=${W}x${H}:c0=0x1a2a6c:c1=0xb21f1f:c2=0xfdbb2d:c3=0x134e5e:speed=0.01`,
    '-frames:v', '1', file]);
  return file;
}

/** Scene ke liye image (parallax/AI-start): di gayi > licensed stock image > gradient. */
async function acquireImage(scene, { topic, allowOnline, workDir, W, H, notes }) {
  if (scene.image && fs.existsSync(abs(scene.image))) {
    return { file: abs(scene.image), meta: { source: 'own-image', attribution: 'Apni di gayi image.' } };
  }
  const found = await getImage(scene.visualKeywords || topic, allowOnline).catch(() => null);
  if (found && found.file && fs.existsSync(found.file)) {
    return { file: found.file, meta: found.meta || { source: 'licensed-image' } };
  }
  const file = path.join(workDir, `gradient-${scene.index}.png`);
  await makeGradientImage(file, W, H);
  notes.push(`Scene ${scene.index + 1}: licensed image nahi mili, original gradient placeholder use hua — ye asli jagah ki tasveer NAHI hai.`);
  return { file, meta: { source: 'generated-gradient', attribution: 'Original gradient visual (generated locally), no third-party image.' }, placeholder: true };
}

/** AI moving clip: ComfyUI Wan, wait+timeout ke saath. Fail = throw (caller fallback karega). */
async function acquireAi(scene, ctx) {
  const img = await acquireImage(scene, ctx);
  let imageName = path.basename(img.file);
  try { imageName = await uploadToComfy(img.file); }
  catch (e) {
    ctx.notes.push(`Scene ${scene.index + 1}: ComfyUI image upload fail (${e.message}) — filename bhej raha hoon, image ComfyUI input folder me honi chahiye.`);
  }
  const frames = clamp(Math.round(scene.durationSec * 16), 9, 81);
  if (scene.durationSec > 5.2) {
    ctx.notes.push(`Scene ${scene.index + 1}: AI clip max ~5s (81 frames) banta hai, ${scene.durationSec}s scene me loop hoga. Chhote scenes rakho.`);
  }
  const job = await submitComfyVideo({
    image: imageName, prompt: scene.aiPrompt, negativePrompt: scene.negativePrompt,
    format: ctx.formatName, frames, fps: 16, wait: true,
    timeoutMs: ctx.comfyTimeoutMs
  });
  if (!job.output || !fs.existsSync(abs(job.output))) {
    const err = new Error(
      `ComfyUI output timeout tak nahi aaya (status: ${job.status}` +
      `${job.comfyPromptId ? ', promptId: ' + job.comfyPromptId : ''})`);
    err.code = 'COMFYUI_TIMEOUT';
    throw err;
  }
  return {
    file: abs(job.output),
    meta: {
      source: 'ai-comfyui-wan', license: 'AI-generated (original)',
      attribution: 'AI-generated moving visual (ComfyUI Wan, local). Real footage nahi hai.',
      startImage: img.meta, comfyPromptId: job.comfyPromptId || null
    }
  };
}

/**
 * Ek scene ka source resolve karo. Return {kind:'video'|'image', file, sourceType,
 * meta, repeated?}. Order mode par depend karta hai; parallax hamesha last.
 */
async function acquireSceneSource(scene, ctx) {
  const { mode, notes } = ctx;
  // 0) Caller ka diya clip (sceneClips override / scene.clipPath) — sabse upar
  const override = ctx.sceneClips[scene.index] || scene.clipPath || scene.clip || null;
  if (override) {
    const o = typeof override === 'string' ? { file: override } : override;
    const file = abs(o.file || o.path || '');
    if (!fs.existsSync(file)) throw new Error(`Scene ${scene.index + 1} ka diya clip nahi mila: ${o.file || o.path}`);
    return {
      kind: 'video', file, sourceType: o.sourceType || 'own-clip',
      meta: {
        source: o.source || 'own-clip',
        license: o.license || o.licence || 'Apna clip (caller ne diya)',
        attribution: o.attribution || 'Own clip provided by caller.',
        author: o.author || '', sourceUrl: o.sourceUrl || o.pageUrl || ''
      }
    };
  }
  if (mode === 'parallax') {
    const img = await acquireImage(scene, ctx);
    return { kind: 'image', file: img.file, sourceType: 'parallax', meta: img.meta, placeholder: img.placeholder };
  }
  const order = mode === 'ai' ? ['ai', 'stock'] : mode === 'stock' ? ['stock'] : ['stock', 'ai'];
  const errors = [];
  for (const step of order) {
    try {
      if (step === 'stock') {
        const got = await acquireStock(scene, ctx);
        if (got.meta && got.meta.id) ctx.usedIds.add(got.meta.id);
        return { kind: 'video', file: got.file, sourceType: 'stock', meta: got.meta, repeated: got.repeated };
      }
      const got = await acquireAi(scene, ctx);
      return { kind: 'video', file: got.file, sourceType: 'ai', meta: got.meta };
    } catch (e) {
      errors.push(`${step}: ${e.message}`);
      if (e.setup) ctx.setupHints.push(...e.setup);
    }
  }
  // Last fallback: labelled parallax (slideshow jaisa — chhupaya nahi jayega)
  notes.push(`Scene ${scene.index + 1}: moving clip nahi mila (${errors.join(' | ')}). ` +
    'LAST FALLBACK parallax (photo zoom) laga hai — ye live footage nahi hai.');
  const img = await acquireImage(scene, ctx);
  return { kind: 'image', file: img.file, sourceType: 'parallax-fallback', meta: img.meta, placeholder: img.placeholder };
}

// ---------- metadata / suggestions ----------
function buildSuggestions({ topic, title, scenes, sources, formatName }) {
  const credits = sources.map((s, i) =>
    `Scene ${i + 1} (${s.sourceType}): ${s.meta.attribution || s.meta.source || 'unknown'}` +
    `${s.meta.license ? ` [${s.meta.license}]` : ''}${s.meta.sourceUrl ? ` ${s.meta.sourceUrl}` : ''}`);
  const hasAi = sources.some(s => s.sourceType === 'ai');
  const hasParallax = sources.some(s => s.sourceType.startsWith('parallax'));
  const hasStock = sources.some(s => s.sourceType === 'stock');
  const disclosureParts = [];
  if (hasAi) disclosureParts.push('Kuch visuals AI-generated hain (original moving visuals) — ye real footage nahi hai.');
  if (hasStock) disclosureParts.push('Kuch clips licensed stock footage hain (credit neeche hai) — ye us jagah ki asli footage hone ka daava nahi hai.');
  if (hasParallax) disclosureParts.push('Kuch scenes photo-parallax (2.5D zoom) hain, live footage nahi.');
  if (!disclosureParts.length) disclosureParts.push('Original visuals ke saath Hindi narration.');
  const disclosure = disclosureParts.join(' ');
  const suggestedTitle = title || `${topic || 'Video'} | Hindi me jaankari${formatName === '9:16' ? ' #shorts' : ''}`;
  const tags = [...new Set(['hindi', 'jaankari', slugify(topic || 'video'),
    ...(isDewasTopic(topic, '') ? ['dewas', 'dewas jila', 'madhya pradesh'] : []),
    ...(formatName === '9:16' ? ['shorts', 'reels'] : ['youtube'])])].filter(Boolean);
  const description = [
    `${topic || suggestedTitle} par Hindi me jaankari.`,
    '',
    scenes.map(s => s.narration).filter(Boolean).join(' '),
    '',
    `Note: ${disclosure}`,
    '',
    'Credits:', ...credits,
    '',
    'Aapko ye video kaisa laga? Comment me bataiye!'
  ].join('\n');
  return { title: suggestedTitle, description, tags, disclosure, credits };
}

// ---------- main builder ----------
/**
 * buildLiveVideo({topic, script, format='9:16', mode='mixed', voiceFile,
 *   musicFile, musicVolume, title, allowOnline=true, scenes, sceneClips,
 *   durationSec, fps=30, transitionSec=0.5, transition='fade', captions=true,
 *   speed, slowmo, loudnorm=false, ducking=true, stockSource='auto',
 *   comfyTimeoutMs, model, useOllama, outFile, resolutionScale=1, crf, preset})
 * sceneClips: per-scene apne local moving clips (offline/test ke liye) —
 *   array of path ya {file, source, license, attribution}.
 * Return job record: output (relative MP4), metadataJson/Txt, result.scenes
 * (per-scene source/licence), suggestions, notes.
 */
async function buildLiveVideo(opts = {}) {
  const mode = opts.mode || 'mixed';
  if (!MODES.includes(mode)) throw new Error(`Mode "${mode}" nahi hai — inme se chuno: ${MODES.join(', ')}`);
  const format = resolveFormat(opts.format || '9:16');
  const scale = clamp(Number(opts.resolutionScale) || 1, 0.25, 1);
  const W = Math.round(format.width * scale / 2) * 2;
  const H = Math.round(format.height * scale / 2) * 2;
  const fps = clamp(Number(opts.fps) || 30, 12, 60);
  const topic = String(opts.topic || '').trim();
  const script = String(opts.script || '').trim();
  const allowOnline = opts.allowOnline !== false;
  const voicePath = opts.voiceFile || opts.audioFile || null;
  const musicPath = opts.musicFile || null;
  const sfxPath = opts.sfxFile || null;
  const ambientPath = opts.ambientFile || null;
  const grade = String(opts.grade || opts.effect || (isDewasTopic(topic, script) ? 'dewas' : 'cinematic')).toLowerCase();
  if (!Object.prototype.hasOwnProperty.call(GRADE_FILTERS, grade)) throw new Error(`Grade "${grade}" nahi hai — options: ${Object.keys(GRADE_FILTERS).join(', ')}`);
  const captionAnimation = String(opts.captionAnimation || 'fade').toLowerCase();
  if (!CAPTION_ANIMATIONS.includes(captionAnimation)) throw new Error(`Caption animation "${captionAnimation}" nahi hai — options: ${CAPTION_ANIMATIONS.join(', ')}`);
  const progress = typeof opts.onProgress === 'function' ? opts.onProgress : () => {};
  if (voicePath && !fs.existsSync(abs(voicePath))) throw new Error('Voice file nahi mili: ' + voicePath);
  if (musicPath && !fs.existsSync(abs(musicPath))) throw new Error('Music file nahi mili: ' + musicPath);
  if (sfxPath && !fs.existsSync(abs(sfxPath))) throw new Error('SFX file nahi mili: ' + sfxPath);
  if (ambientPath && !fs.existsSync(abs(ambientPath))) throw new Error('Ambient file nahi mili: ' + ambientPath);
  if (!script && !opts.scenes && !topic) throw new Error('topic, script ya scenes — kuch to do');
  await requireFfmpeg();
  limits.assertDiskSpace('live video render');
  progress({ stage: 'plan', percent: 5, message: 'Script scenes me tod raha hoon' });

  const notes = [];
  const setupHints = [];
  // Duration: explicit > voice ki lambai > script estimate
  let durationSec = Number(opts.durationSec) || null;
  if (!durationSec && voicePath && !opts.scenes) {
    const vd = await probeDuration(abs(voicePath));
    if (vd) { durationSec = round1(vd); notes.push(`Duration voice file se li: ${durationSec}s.`); }
  }
  if (!durationSec) durationSec = estimateDuration(script || topic);

  // Scenes: diye hue ya plan kiye hue
  let scenes;
  if (Array.isArray(opts.scenes) && opts.scenes.length) {
    scenes = opts.scenes.map((s, i) => sanitizeScene(
      typeof s === 'string' ? { narration: s } : s, i, topic, script));
    scenes = normalizeDurations(scenes,
      opts.durationSec ? durationSec : scenes.reduce((a, s) => a + (s.durationSec || 4), 0));
    notes.push('Scenes caller ne diye, wahi use hue.');
  } else {
    scenes = await planScenes({
      topic, script: script || topic, durationSec, format: format.name,
      model: opts.model, useOllama: opts.useOllama, ollamaTimeoutMs: opts.ollamaTimeoutMs
    });
    notes.push(`Scene plan source: ${scenes.source} (${scenes.length} scenes).`, ...(scenes.notes || []));
  }
  progress({ stage: 'scenes', percent: 12, message: `${scenes.length} scenes ready`, sceneCount: scenes.length });
  if (opts.speedRamp) {
    notes.push('Speed ramp note: ramp (slow-in/fast-out) abhi implemented nahi hai — constant speed/slowmo setpts se lagta hai. Ramp chahiye to scene ko chhote tukdon me alag speed do.');
  }

  const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
  const outFile = opts.outFile ? abs(opts.outFile)
    : path.join(ROOT, 'output', `${stamp}-${slugify(opts.title || topic || 'live-video')}-live-${format.name.replace(':', 'x')}`, 'video.mp4');
  const outDir = path.dirname(outFile);
  fs.mkdirSync(outDir, { recursive: true });
  const workDir = fs.mkdtempSync(path.join(os.tmpdir(), 'myai-live-'));

  const job = newJob({
    topic, script: script || null, format: format.name, mode,
    durationSec, fps, title: opts.title || '',
    voiceFile: voicePath ? rel(abs(voicePath)) : null,
    musicFile: musicPath ? rel(abs(musicPath)) : null,
    musicVolume: opts.musicVolume != null ? Number(opts.musicVolume) : null,
    sfxFile: sfxPath ? rel(abs(sfxPath)) : null, ambientFile: ambientPath ? rel(abs(ambientPath)) : null,
    grade, captionAnimation, transition: opts.transition || 'fade',
    allowOnline, outFile: rel(outFile),
    sceneCount: scenes.length
  });

  try {
    // Har scene ka moving clip (ya labelled fallback) lao
    const ctx = {
      mode, topic, allowOnline, workDir, W, H, formatName: format.name,
      orientation: orientationFor(format.name),
      source: opts.stockSource || 'auto',
      sceneClips: Array.isArray(opts.sceneClips) ? opts.sceneClips : [],
      usedIds: new Set(), notes, setupHints,
      comfyTimeoutMs: Number(opts.comfyTimeoutMs) || 20 * 60 * 1000
    };
    const sources = [];
    const sourceCacheFile = path.join(outDir, 'scene-sources.json');
    let sourceCache = {};
    if (opts.resume !== false) {
      try { sourceCache = JSON.parse(fs.readFileSync(sourceCacheFile, 'utf8')).sources || {}; } catch (_) { sourceCache = {}; }
    }
    for (const scene of scenes) {
      progress({ stage: 'assets', percent: 15 + Math.round(35 * scene.index / Math.max(1, scenes.length)),
        message: `Scene ${scene.index + 1}/${scenes.length} ka moving clip la raha hoon`, sceneIndex: scene.index });
      const cached = sourceCache[scene.index];
      const force = opts.retrySceneIndex != null && Number(opts.retrySceneIndex) === scene.index;
      if (!force && cached && cached.file && fs.existsSync(abs(cached.file))) {
        sources.push({ ...cached, file: abs(cached.file), resumed: true });
        notes.push(`Scene ${scene.index + 1}: resume cache se source reuse hua (${cached.sourceType}).`);
      } else {
        const got = await acquireSceneSource(scene, ctx);
        sources.push(got);
        sourceCache[scene.index] = { ...got, file: rel(got.file) };
        fs.writeFileSync(sourceCacheFile, JSON.stringify({ updatedAt: new Date().toISOString(), sources: sourceCache }, null, 2));
      }
      progress({ stage: 'assets', percent: 15 + Math.round(35 * (scene.index + 1) / Math.max(1, scenes.length)),
        message: `Scene ${scene.index + 1} ready (${sources[scene.index].sourceType})`, sceneIndex: scene.index });
    }
    if (sources.some(s => s.sourceType.startsWith('parallax'))) {
      notes.push('Kuch scenes parallax hain (photo zoom) — pura video live footage nahi hai, disclosure metadata me hai.');
    }

    // Timeline: xfade overlap ghata kar
    const minScene = Math.min(...scenes.map(s => s.durationSec));
    let transitionSec = scenes.length > 1 ? clamp(Number(opts.transitionSec != null ? opts.transitionSec : 0.5), 0, Math.max(0, minScene / 2 - 0.05)) : 0;
    transitionSec = round1(transitionSec * 10) / 10;
    const starts = [];
    let cursor = 0;
    scenes.forEach((s, i) => {
      starts.push(round1(cursor));
      cursor += s.durationSec - (i < scenes.length - 1 ? transitionSec : 0);
    });
    const totalSec = round1(cursor);
    if (voicePath) {
      const vd = await probeDuration(abs(voicePath));
      if (vd && vd > totalSec + 0.6) notes.push(`Voice (${round1(vd)}s) video (${totalSec}s) se lambi hai — aakhir se trim hogi. durationSec badha kar dobara banao to pura sunega.`);
      if (vd && vd < totalSec - 1) notes.push(`Voice (${round1(vd)}s) video (${totalSec}s) se chhoti hai — aakhir me khaamoshi/music rahega.`);
    }

    // Caption text files (drawtext textfile — Hindi escape ki dikkat nahi)
    const font = opts.captions === false ? null : findFont();
    if (opts.captions !== false && !font) {
      notes.push('Devanagari font nahi mila, captions skip hue. Mac par FONT_PATH env set karo (jaise /System/Library/Fonts/Supplemental/DevanagariMT.ttc).');
    }
    const captionFiles = scenes.map((s, i) => {
      if (!font || !s.narration) return null;
      const f = path.join(workDir, `caption-${i}.txt`);
      const wrapAt = Math.max(14, Math.round(W / 42));
      fs.writeFileSync(f, s.narration.replace(new RegExp(`(.{${wrapAt},}?)\\s+`, 'g'), '$1\n'));
      return f;
    });

    // Ek render attempt: joinMode xfade|concat, duckMode sidechain|simple|none
    async function render(joinMode, duckMode) {
      const args = ['-y'];
      sources.forEach(src => {
        if (src.kind === 'video') args.push('-stream_loop', '-1', '-i', src.file);
        else args.push('-loop', '1', '-framerate', String(fps), '-i', src.file);
      });
      let nextIdx = sources.length;
      const voiceIdx = voicePath ? nextIdx++ : -1;
      if (voicePath) args.push('-i', abs(voicePath));
      const musicIdx = musicPath ? nextIdx++ : -1;
      if (musicPath) args.push('-stream_loop', '-1', '-i', abs(musicPath));
      const sfxIdx = sfxPath ? nextIdx++ : -1;
      if (sfxPath) args.push('-stream_loop', '-1', '-i', abs(sfxPath));
      const ambientIdx = ambientPath ? nextIdx++ : -1;
      if (ambientPath) args.push('-stream_loop', '-1', '-i', abs(ambientPath));
      const silentIdx = (!voicePath && !musicPath && !sfxPath && !ambientPath) ? nextIdx++ : -1;
      if (silentIdx >= 0) args.push('-f', 'lavfi', '-i', 'anullsrc=r=48000:cl=stereo');

      const fc = [];
      scenes.forEach((scene, i) => {
        const src = sources[i];
        const speed = clamp(Number(scene.speed || opts.speed || (scene.slowmo || opts.slowmo ? 0.5 : 1)), 0.25, 4);
        const start = Math.max(0, Number(scene.clipStart) || 0);
        if (src.kind === 'video') {
          // Source se utna hi lo jitna speed ke baad scene duration bane, loop input se repeat hoga
          const need = scene.durationSec * speed;
          fc.push(`[${i}:v]trim=start=${start}:duration=${need.toFixed(2)},setpts=(PTS-STARTPTS)/${speed},` +
            `scale=${W}:${H}:force_original_aspect_ratio=increase,crop=${W}:${H},fps=${fps},setsar=1,` +
            `trim=duration=${scene.durationSec},setpts=PTS-STARTPTS,settb=AVTB,format=yuv420p[v${i}]`);
        } else {
          // Parallax: 2x scale par slow zoom (cameraMove ke hisaab se in/out)
          const frames = Math.round(scene.durationSec * fps);
          const zoomOut = /pull back|zoom out/i.test(scene.cameraMove);
          const z = zoomOut ? `if(eq(on,0),1.25,max(zoom-0.0012,1.0))` : `min(zoom+0.0012,1.25)`;
          fc.push(`[${i}:v]scale=${W * 2}:${H * 2}:force_original_aspect_ratio=increase,crop=${W * 2}:${H * 2},` +
            `zoompan=z='${z}':x='iw/2-(iw/zoom/2)':y='ih/2-(ih/zoom/2)':d=${frames}:s=${W}x${H}:fps=${fps},` +
            `setsar=1,trim=duration=${scene.durationSec},setpts=PTS-STARTPTS,settb=AVTB,format=yuv420p[v${i}]`);
        }
      });
      // Join: xfade chain ya concat
      let videoLabel;
      if (scenes.length === 1) {
        videoLabel = 'v0';
      } else if (joinMode === 'xfade' && transitionSec > 0) {
        let prev = 'v0';
        let offset = 0;
        for (let i = 1; i < scenes.length; i++) {
          offset += scenes[i - 1].durationSec - transitionSec;
          const out = i === scenes.length - 1 ? 'vjoin' : `vx${i}`;
          fc.push(`[${prev}][v${i}]xfade=transition=${opts.transition || 'fade'}:duration=${transitionSec}:offset=${offset.toFixed(2)}[${out}]`);
          prev = out;
        }
        videoLabel = 'vjoin';
      } else {
        fc.push(`${scenes.map((_, i) => `[v${i}]`).join('')}concat=n=${scenes.length}:v=1:a=0[vjoin]`);
        videoLabel = 'vjoin';
      }
      if (GRADE_FILTERS[grade]) {
        fc.push(`[${videoLabel}]${GRADE_FILTERS[grade]}[vgrade]`);
        videoLabel = 'vgrade';
      }
      // Captions scene timing par
      let captionCount = 0;
      if (font) {
        const fontSize = Math.round(W * 0.048);
        const chain = [];
        scenes.forEach((scene, i) => {
          if (!captionFiles[i]) return;
          captionCount++;
          const end = i < scenes.length - 1 ? starts[i + 1] : totalSec;
          const st = starts[i];
          const alpha = captionAnimation === 'fade'
            ? `:alpha='if(lt(t,${(st + 0.3).toFixed(2)}),(t-${st.toFixed(2)})/0.3,if(gt(t,${(end - 0.25).toFixed(2)}),max(0,(${end.toFixed(2)}-t)/0.25),1))'`
            : captionAnimation === 'pop'
              ? `:alpha='if(lt(t,${(st + 0.18).toFixed(2)}),(t-${st.toFixed(2)})/0.18,1)'`
              : '';
          const yExpr = captionAnimation === 'slide'
            ? `h*0.74+if(lt(t,${(st + 0.35).toFixed(2)}),(1-(t-${st.toFixed(2)})/0.35)*42,0)`
            : 'h*0.74';
          chain.push(`drawtext=fontfile='${font}':textfile='${captionFiles[i]}':fontsize=${fontSize}` +
            `:fontcolor=white:borderw=3:bordercolor=black@0.85:box=1:boxcolor=black@0.35:boxborderw=12${alpha}` +
            `:line_spacing=10:x=(w-text_w)/2:y='${yExpr}':enable='between(t,${starts[i].toFixed(2)},${end.toFixed(2)})'`);
        });
        if (chain.length) {
          fc.push(`[${videoLabel}]${chain.join(',')}[vout]`);
          videoLabel = 'vout';
        }
      }
      // Audio: voice + music ducking / simple mix / silent
      const musicVolume = opts.musicVolume != null ? clamp(Number(opts.musicVolume), 0, 1)
        : (voicePath ? 0.18 : 0.5);
      const fadeOutStart = Math.max(0, totalSec - 0.8).toFixed(2);
      const loud = opts.loudnorm ? ',loudnorm=I=-14:TP=-1.5:LRA=11' : '';
      if (voicePath && musicPath && duckMode === 'sidechain') {
        fc.push(`[${voiceIdx}:a]aresample=48000,aformat=channel_layouts=stereo,apad,atrim=0:${totalSec},asetpts=PTS-STARTPTS,asplit=2[vkey][vmix]`);
        fc.push(`[${musicIdx}:a]aresample=48000,aformat=channel_layouts=stereo,atrim=0:${totalSec},asetpts=PTS-STARTPTS,` +
          `volume=${musicVolume},afade=t=in:st=0:d=0.8,afade=t=out:st=${fadeOutStart}:d=0.8[mus]`);
        fc.push(`[mus][vkey]sidechaincompress=threshold=0.02:ratio=8:attack=20:release=300:makeup=1[ducked]`);
        fc.push(`[vmix][ducked]amix=inputs=2:duration=first:normalize=0[amain]`);
      } else if (voicePath && musicPath) {
        fc.push(`[${voiceIdx}:a]aresample=48000,aformat=channel_layouts=stereo,apad,atrim=0:${totalSec},asetpts=PTS-STARTPTS[vmix]`);
        fc.push(`[${musicIdx}:a]aresample=48000,aformat=channel_layouts=stereo,atrim=0:${totalSec},asetpts=PTS-STARTPTS,` +
          `volume=${musicVolume},afade=t=in:st=0:d=0.8,afade=t=out:st=${fadeOutStart}:d=0.8[mus]`);
        fc.push(`[vmix][mus]amix=inputs=2:duration=first:normalize=0[amain]`);
      } else if (voicePath) {
        fc.push(`[${voiceIdx}:a]aresample=48000,aformat=channel_layouts=stereo,apad,atrim=0:${totalSec},asetpts=PTS-STARTPTS[amain]`);
      } else if (musicPath) {
        fc.push(`[${musicIdx}:a]aresample=48000,aformat=channel_layouts=stereo,atrim=0:${totalSec},asetpts=PTS-STARTPTS,` +
          `volume=${musicVolume},afade=t=in:st=0:d=0.8,afade=t=out:st=${fadeOutStart}:d=0.8[amain]`);
      } else {
        fc.push(`[${silentIdx}:a]atrim=0:${totalSec},asetpts=PTS-STARTPTS[amain]`);
      }
      const extras = [];
      if (sfxPath) {
        const v = clamp(Number(opts.sfxVolume != null ? opts.sfxVolume : 0.22), 0, 1);
        fc.push(`[${sfxIdx}:a]aresample=48000,aformat=channel_layouts=stereo,atrim=0:${totalSec},asetpts=PTS-STARTPTS,volume=${v},afade=t=in:st=0:d=0.25,afade=t=out:st=${fadeOutStart}:d=0.8[sfxmix]`);
        extras.push('sfxmix');
      }
      if (ambientPath) {
        const v = clamp(Number(opts.ambientVolume != null ? opts.ambientVolume : 0.12), 0, 1);
        fc.push(`[${ambientIdx}:a]aresample=48000,aformat=channel_layouts=stereo,atrim=0:${totalSec},asetpts=PTS-STARTPTS,volume=${v},afade=t=in:st=0:d=1,afade=t=out:st=${fadeOutStart}:d=0.8[ambmix]`);
        extras.push('ambmix');
      }
      if (!voicePath && !musicPath && extras.length) {
        // amain silent hai; extras hi asli sound hain
        fc.push(`[amain]volume=0[asilent]`);
        fc.push(`[asilent]${extras.map(x => `[${x}]`).join('')}amix=inputs=${extras.length + 1}:duration=first:normalize=0${loud}[aout]`);
      } else if (extras.length) {
        fc.push(`[amain]${extras.map(x => `[${x}]`).join('')}amix=inputs=${extras.length + 1}:duration=first:normalize=0${loud}[aout]`);
      } else {
        fc.push(`[amain]${loud ? loud.slice(1) : 'anull'}[aout]`);
      }
      args.push('-filter_complex', fc.join(';'),
        '-map', `[${videoLabel}]`, '-map', '[aout]',
        '-t', String(totalSec),
        '-c:v', 'libx264', '-preset', opts.preset || 'veryfast',
        '-crf', String(clamp(Number(opts.crf) || 20, 14, 32)),
        '-r', String(fps),
        '-c:a', 'aac', '-b:a', '160k', '-ar', '48000',
        '-movflags', '+faststart', outFile);
      await execFileP('ffmpeg', args, { maxBuffer: 1024 * 1024 * 32, timeout: 30 * 60 * 1000 });
      return { captionCount };
    }

    // Attempts: xfade+sidechain -> xfade+simple -> concat+sidechain -> concat+simple
    const duckModes = (voicePath && musicPath && opts.ducking !== false) ? ['sidechain', 'simple'] : ['simple'];
    const joinModes = (scenes.length > 1 && transitionSec > 0) ? ['xfade', 'concat'] : ['concat'];
    let rendered = null;
    let lastErr = null;
    let usedJoin = null;
    let usedDuck = null;
    outer:
    for (const joinMode of joinModes) {
      for (const duckMode of duckModes) {
        try {
          rendered = await render(joinMode, duckMode);
          usedJoin = joinMode; usedDuck = duckMode;
          break outer;
        } catch (e) {
          lastErr = e;
          notes.push(`Render attempt fail (${joinMode}+${duckMode}): ${String(e.stderr || e.message).slice(-300)}`);
        }
      }
    }
    if (!rendered) throw lastErr || new Error('Render fail hua');
    progress({ stage: 'render', percent: 88, message: 'Video render ho gaya, thumbnail/metadata bana raha hoon' });
    if (usedJoin === 'concat' && joinModes.includes('xfade')) {
      notes.push('xfade transition fail hua, concat (hard cut) fallback use hua.');
    }
    if (usedDuck === 'simple' && duckModes.includes('sidechain')) {
      notes.push('Sidechain ducking fail hua, volume+amix fallback use hua (music constant volume par hai).');
    }
    if (!voicePath) notes.push('Voice track nahi diya — ' + (musicPath ? 'sirf music hai.' : 'silent track laga hai.'));
    if (musicPath) notes.push(`Music volume ${opts.musicVolume != null ? opts.musicVolume : (voicePath ? 0.18 : 0.5)}${usedDuck === 'sidechain' ? ', voice par sidechain ducking ON' : ''}, fade in/out laga hai.`);
    if (opts.loudnorm) notes.push('loudnorm single-pass laga hai (I=-14 LUFS target).');
    if (sfxPath) notes.push('SFX track mix hua (copyright-safe library/generated source report me hai).');
    if (ambientPath) notes.push('Ambient sound track mix hua.');
    notes.push(`Grade/effect: ${grade}; caption animation: ${captionAnimation}; camera motion har scene plan se.`);
    notes.push('Clip ki apni audio use nahi hui — voice/music/SFX/ambient alag se mix hue hain.');

    // Metadata JSON + TXT
    const suggestions = buildSuggestions({ topic, title: opts.title, scenes, sources, formatName: format.name });
    const probe = await probeVideo(outFile);
    let thumbnailFile = null;
    if (opts.thumbnail !== false) {
      thumbnailFile = path.join(outDir, `thumbnail-${format.name.replace(':', 'x')}.jpg`);
      try {
        const titleFile = path.join(workDir, 'thumbnail-title.txt');
        fs.writeFileSync(titleFile, String(opts.title || topic || 'myai Video').replace(/\s+/g, ' '));
        const thumbFont = findFont();
        const vf = thumbFont
          ? `scale=1280:720:force_original_aspect_ratio=increase,crop=1280:720,eq=contrast=1.08:saturation=1.15,drawtext=fontfile='${thumbFont}':textfile='${titleFile}':fontsize=58:fontcolor=white:borderw=4:bordercolor=black@0.9:box=1:boxcolor=black@0.38:boxborderw=16:x=(w-text_w)/2:y=h*0.72`
          : 'scale=1280:720:force_original_aspect_ratio=increase,crop=1280:720,eq=contrast=1.08:saturation=1.15';
        await execFileP('ffmpeg', ['-y', '-ss', String(Math.min(1, Math.max(0, totalSec / 3))), '-i', outFile,
          '-frames:v', '1', '-vf', vf, '-q:v', '2', thumbnailFile]);
        if (!fs.existsSync(thumbnailFile)) thumbnailFile = null;
      } catch (e) { notes.push(`Thumbnail nahi bana (${e.message}) — video phir bhi ready hai.`); thumbnailFile = null; }
    }
    const sceneMeta = scenes.map((s, i) => ({
      index: i, narration: s.narration, visualKeywords: s.visualKeywords,
      cameraMove: s.cameraMove, durationSec: s.durationSec,
      startSec: starts[i], endSec: i < scenes.length - 1 ? starts[i + 1] : totalSec,
      aiPrompt: s.aiPrompt, negativePrompt: s.negativePrompt,
      sourceType: sources[i].sourceType,
      source: sources[i].meta.source || sources[i].sourceType,
      file: rel(sources[i].file),
      license: sources[i].meta.license || '',
      attribution: sources[i].meta.attribution || '',
      author: sources[i].meta.author || '',
      sourceUrl: sources[i].meta.sourceUrl || '',
      repeated: !!sources[i].repeated
    }));
    const metadata = {
      topic, title: suggestions.title, format: format.name, mode,
      width: W, height: H, fps, durationSec: totalSec,
      transition: usedJoin === 'xfade' ? `${opts.transition || 'fade'} ${transitionSec}s` : 'hard cut (concat)',
      audio: { voice: voicePath ? rel(abs(voicePath)) : null, music: musicPath ? rel(abs(musicPath)) : null,
        sfx: sfxPath ? rel(abs(sfxPath)) : null, ambient: ambientPath ? rel(abs(ambientPath)) : null, ducking: usedDuck },
      grade, captionAnimation, thumbnail: thumbnailFile ? rel(thumbnailFile) : null,
      captions: rendered.captionCount,
      disclosure: suggestions.disclosure,
      description: suggestions.description, tags: suggestions.tags,
      credits: suggestions.credits, scenes: sceneMeta, notes,
      probe, createdAt: new Date().toISOString()
    };
    const metadataJson = path.join(outDir, 'metadata.json');
    const metadataTxt = path.join(outDir, 'metadata.txt');
    fs.writeFileSync(metadataJson, JSON.stringify(metadata, null, 2));
    fs.writeFileSync(metadataTxt, [
      `TITLE:\n${suggestions.title}`, '',
      `DESCRIPTION:\n${suggestions.description}`, '',
      `TAGS:\n${suggestions.tags.join(', ')}`, '',
      `DISCLOSURE:\n${suggestions.disclosure}`, '',
      'SCENES (source/licence):',
      ...sceneMeta.map(s =>
        `${s.index + 1}. [${s.startSec}s-${s.endSec}s] ${s.sourceType} | ${s.visualKeywords} | ${s.cameraMove}\n` +
        `   Narration: ${s.narration}\n   Licence: ${s.license || '-'}\n   Credit: ${s.attribution || '-'}`),
      '',
      'NOTES:', ...notes.map(n => `- ${n}`),
      '',
      'SETTINGS:\nAudience: Not made for kids\nAI disclosure: Yes (agar AI/parallax scene hai)\nComments: ON'
    ].join('\n'));

    job.status = 'done';
    job.output = rel(outFile);
    job.metadataJson = rel(metadataJson);
    job.metadataTxt = rel(metadataTxt);
    job.thumbnail = thumbnailFile ? rel(thumbnailFile) : null;
    job.notes = notes;
    if (setupHints.length) job.setup = [...new Set(setupHints)];
    job.scenes = sceneMeta;
    job.suggestions = { title: suggestions.title, description: suggestions.description, tags: suggestions.tags };
    job.disclosure = suggestions.disclosure;
    job.result = {
      format: format.name, mode, width: W, height: H, fps,
      durationSec: totalSec, sceneCount: scenes.length,
      transition: metadata.transition, captions: rendered.captionCount,
      voice: voicePath ? 'provided' : 'none',
      music: musicPath ? 'provided' : 'none', sfx: sfxPath ? 'provided' : 'none',
      ambient: ambientPath ? 'provided' : 'none', ducking: usedDuck,
      grade, captionAnimation, thumbnail: thumbnailFile ? rel(thumbnailFile) : null,
      sourceTypes: sceneMeta.map(s => s.sourceType), probe
    };
    progress({ stage: 'done', percent: 100, message: 'Video ready hai' });
    return upsertJob(job);
  } catch (e) {
    job.status = 'failed';
    job.error = String(e.message || e).slice(0, 1000);
    job.notes = notes;
    if (setupHints.length) job.setup = [...new Set(setupHints)];
    upsertJob(job);
    e.job = job;
    throw e;
  } finally {
    if (!opts.keepWorkDir) fs.rmSync(workDir, { recursive: true, force: true });
  }
}

module.exports = {
  MODES, CAMERA_MOVES, GRADE_FILTERS, CAPTION_ANIMATIONS, JOBS_FILE,
  FIXED_NEGATIVE_PROMPT, DEWAS_STYLE, GENERIC_STYLE,
  isDewasTopic, planScenes, buildLiveVideo, listLiveJobs, getLiveJob
};
