'use strict';
/**
 * studiopro.js — Studio Pro tools (FFmpeg + Node built-ins only, offline).
 *
 * Exports:
 *   storyboard(script, opts)        scenes/shots/camera/B-roll/SFX/music mood
 *   beatDetect(audioFile, opts)     energy-onset beats + BPM + silences
 *   beatSyncPlan(beats, durations)  clip cuts snapped to beats
 *   longToShorts(input, opts)       scene/silence/energy analysis -> best
 *                                   30-60s moments -> 9:16 clips, optional
 *                                   Hindi caption burn, batch (array input)
 *   imageEdit(input, op, opts)      upscale / restoration / variations /
 *                                   batchResize / bgRemove (rembg if present,
 *                                   else honest error) / productBackground /
 *                                   logoBanner / resize
 *   socialSizes()                   IG/FB/YT size catalog
 *   generatePoster(opts)            motivational/festival/business/product
 *   generateCarousel(opts)          multi-slide poster set
 *   saveBrandKit / loadBrandKit / listBrandKits / brandKit{save,load,list}
 *
 * Rules:
 * - Originals kabhi overwrite nahi hote: har output output/studiopro/ ke
 *   andar unique naam se banta hai (opts.outputDir se badal sakte ho).
 * - Har result me metadata label: sourceType 'real' (user ki asli file se
 *   bana edit) ya 'generated' (poster/plan jaisi nayi cheez), saath me
 *   disclosure line aur sidecar .json. Generated ko real footage/photo
 *   kabhi mat bolo.
 * - Koi paid API / npm dependency nahi. Sirf ffmpeg/ffprobe chahiye.
 *   bgRemove ke liye rembg optional hai; na ho to saaf error milta hai.
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { execFile, spawn } = require('child_process');
const { promisify } = require('util');
const execFileP = promisify(execFile);

const ROOT = path.join(__dirname, '..', '..');
const OUTPUT_ROOT = path.join(ROOT, 'output', 'studiopro');
const BRANDKIT_DIR = path.join(ROOT, 'data', 'brand-kits');
const FFMPEG = process.env.FFMPEG_PATH || 'ffmpeg';
const FFPROBE = process.env.FFPROBE_PATH || 'ffprobe';

/* ---------------- helpers ---------------- */
const clamp = (n, a, b) => Math.min(b, Math.max(a, n));
const round2 = (n) => Math.round(n * 100) / 100;
function slugify(v, fb) {
  const s = String(v || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40);
  return s || fb || 'studio';
}
function stamp() {
  return new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19) +
    '-' + crypto.randomBytes(3).toString('hex');
}
function ensureDir(d) { fs.mkdirSync(d, { recursive: true }); return d; }
function outDir(opts, sub) {
  const base = (opts && opts.outputDir) ? path.resolve(opts.outputDir) : OUTPUT_ROOT;
  return ensureDir(sub ? path.join(base, sub) : base);
}
/** Unique output path; original se takraana namumkin. */
function uniqueOut(opts, sub, baseName, ext) {
  const dir = outDir(opts, sub);
  let p = path.join(dir, `${slugify(baseName)}-${stamp()}${ext}`);
  while (fs.existsSync(p)) p = path.join(dir, `${slugify(baseName)}-${stamp()}${ext}`);
  return p;
}
function assertInput(file) {
  if (!file || typeof file !== 'string') throw new Error('Input file path chahiye (string).');
  const abs = path.resolve(file);
  if (!fs.existsSync(abs)) throw new Error(`Input file nahi mili: ${abs}`);
  return abs;
}
function assertNotOriginal(inputAbs, outputAbs) {
  if (path.resolve(outputAbs) === path.resolve(inputAbs)) {
    throw new Error('Original file overwrite karna allowed nahi hai — output/ me naya naam do.');
  }
}
function rel(p) { const r = path.relative(ROOT, p); return r.startsWith('..') ? p : r; }

function metaLabel(sourceType, note) {
  return {
    sourceType, // 'real' | 'generated'
    label: sourceType === 'real' ? 'Real source se bana edit' : 'Generated (AI/template) — real photo/footage nahi',
    disclosure: sourceType === 'real'
      ? 'Ye clip/image user ki asli file se edit hua hai; original surakshit hai.'
      : 'Ye generated/template output hai; ise real photo ya real footage kehkar publish mat karo.',
    note: note || null,
    tool: 'myai studiopro (ffmpeg, offline)',
    createdAt: new Date().toISOString(),
  };
}
function writeSidecar(outputFile, data) {
  const side = outputFile + '.json';
  fs.writeFileSync(side, JSON.stringify(data, null, 2));
  return side;
}

async function run(bin, args, opts) {
  try {
    const { stdout, stderr } = await execFileP(bin, args, {
      maxBuffer: 64 * 1024 * 1024, timeout: (opts && opts.timeoutMs) || 0,
    });
    return { stdout: stdout || '', stderr: stderr || '' };
  } catch (e) {
    const tail = String(e.stderr || e.message || '').split('\n').slice(-8).join('\n');
    throw new Error(`${path.basename(bin)} fail: ${tail}`);
  }
}
const ffmpeg = (args, opts) => run(FFMPEG, ['-hide_banner', '-nostdin', '-y', ...args], opts);

async function probe(file) {
  const { stdout } = await run(FFPROBE, ['-v', 'error', '-show_streams', '-show_format', '-of', 'json', file]);
  const j = JSON.parse(stdout);
  const v = (j.streams || []).find((s) => s.codec_type === 'video');
  const a = (j.streams || []).find((s) => s.codec_type === 'audio');
  return {
    durationSec: Number((j.format && j.format.duration) || (v && v.duration) || 0) || 0,
    width: v ? v.width : null, height: v ? v.height : null,
    hasVideo: !!v, hasAudio: !!a,
    videoCodec: v ? v.codec_name : null, audioCodec: a ? a.codec_name : null,
  };
}

/** Devanagari-capable font dhundho (Mac + Linux); na mile to null. */
let _fontCache;
function findFont() {
  if (_fontCache !== undefined) return _fontCache;
  const candidates = [
    process.env.MYAI_FONT,
    '/usr/share/fonts/truetype/noto/NotoSansDevanagari-Bold.ttf',
    '/usr/share/fonts/truetype/noto/NotoSansDevanagari-Regular.ttf',
    '/Library/Fonts/NotoSansDevanagari-Bold.ttf',
    '/Library/Fonts/NotoSansDevanagari-Regular.ttf',
    path.join(process.env.HOME || '', 'Library/Fonts/NotoSansDevanagari-Regular.ttf'),
    '/System/Library/Fonts/Supplemental/DevanagariMT.ttc',
    '/System/Library/Fonts/Supplemental/Arial Unicode.ttf',
    '/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf',
  ].filter(Boolean);
  _fontCache = candidates.find((c) => { try { return fs.existsSync(c); } catch (_) { return false; } }) || null;
  return _fontCache;
}
function escFilterPath(p) {
  return String(p).replace(/\\/g, '\\\\').replace(/:/g, '\\:').replace(/'/g, "\\'");
}
/**
 * drawtext filter textfile ke saath (Hindi/quote escaping ki dikkat khatam).
 * Caller ko tmpFiles me path milega saaf karne ke liye.
 */
let _latinFontCache;
function findLatinFont() {
  if (_latinFontCache !== undefined) return _latinFontCache;
  const candidates = [
    '/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf',
    '/usr/share/fonts/truetype/liberation/LiberationSans-Bold.ttf',
    '/System/Library/Fonts/Supplemental/Arial Bold.ttf',
    '/Library/Fonts/Arial Bold.ttf',
  ];
  _latinFontCache = candidates.find((c) => fs.existsSync(c)) || null;
  return _latinFontCache;
}
function estTextWidth(text, fontSize) {
  let w = 0;
  for (const ch of String(text)) {
    const code = ch.codePointAt(0);
    if (ch === ' ') w += 0.3;
    else if (code >= 0x0900 && code <= 0x097f) {
      if (!/[ऀ-ःऺ-ॏ॑-ॗॢॣ]/.test(ch)) w += 0.68; // combining marks ~0 width
    } else if (/[A-Z]/.test(ch)) w += 0.68;
    else if (/[a-z]/.test(ch)) w += 0.52;
    else if (/[0-9]/.test(ch)) w += 0.56;
    else if (ch === '@') w += 0.92;
    else w += 0.34;
  }
  return w * fontSize;
}
function drawTextFilter(text, o, tmpFiles) {
  o = o || {};
  const fontSize = Math.round(o.fontSize || 48);
  const single = (txt, font, x) => {
    const dir = ensureDir(path.join(OUTPUT_ROOT, '.tmp'));
    const tf = path.join(dir, `txt-${stamp()}.txt`);
    fs.writeFileSync(tf, String(txt), 'utf8');
    tmpFiles.push(tf);
    const parts = [
      `textfile='${escFilterPath(tf)}'`,
      'expansion=none',
      `fontsize=${fontSize}`,
      `fontcolor=${o.fontColor || 'white'}`,
      `x=${x != null ? x : (o.x || '(w-text_w)/2')}`,
      `y=${o.y || 'h-text_h-60'}`,
      `line_spacing=${Math.round(fontSize * 0.25)}`,
    ];
    if (font) parts.unshift(`fontfile='${escFilterPath(font)}'`);
    if (o.box !== false) parts.push('box=1', `boxcolor=${o.boxColor || 'black@0.55'}`, `boxborderw=${o.boxBorder || 18}`);
    if (o.enable) parts.push(`enable='${o.enable}'`);
    return 'drawtext=' + parts.join(':');
  };
  const str = String(text);
  const hindiFont = o.fontFile || findFont();
  const latinFont = findLatinFont();
  // Devanagari font me Latin akshar nahi hote (tofu boxes) aur Latin font me
  // Devanagari nahi — mixed text ko runs me baant kar alag font se kheenchho.
  // Iske liye caller opts.centerWidth (canvas width) ya numeric opts.x de.
  const hasHindi = /[ऀ-ॿ]/.test(str);
  const hasLatin = /[A-Za-z@]/.test(str);
  const startX = o.centerWidth ? null : (Number.isFinite(Number(o.x)) && o.x != null ? Number(o.x) : null);
  if (hasHindi && hasLatin && latinFont && hindiFont && hindiFont !== latinFont &&
      !str.includes('\n') && (o.centerWidth || startX != null)) {
    const runs = str.match(/[ऀ-ॿ0-9\s।.,!?'"()\-]+|[^ऀ-ॿ]+/g) || [str];
    const widths = runs.map((r) => estTextWidth(r, fontSize));
    const totalW = widths.reduce((a, b) => a + b, 0);
    let x = o.centerWidth ? Math.max(0, (o.centerWidth - totalW) / 2) : startX;
    return runs.map((run, i) => {
      const f = /[ऀ-ॿ]/.test(run) ? hindiFont : latinFont;
      const filter = single(run, f, Math.round(x));
      x += widths[i];
      return filter;
    }).join(',');
  }
  return single(str, hindiFont, null);
}
function cleanup(files) { (files || []).forEach((f) => { try { fs.unlinkSync(f); } catch (_) {} }); }
function wrapText(text, maxChars) {
  const words = String(text || '').split(/\s+/).filter(Boolean);
  const lines = []; let cur = '';
  for (const w of words) {
    if ((cur + ' ' + w).trim().length > maxChars && cur) { lines.push(cur); cur = w; }
    else cur = (cur + ' ' + w).trim();
  }
  if (cur) lines.push(cur);
  return lines.length ? lines : [''];
}
function hexToFfmpeg(hex, fb) {
  const m = String(hex || '').match(/^#?([0-9a-f]{6})$/i);
  return m ? '0x' + m[1] : (fb || '0x111827');
}
function validHex(hex, fb) {
  return /^#[0-9a-f]{6}$/i.test(String(hex || '')) ? String(hex) : fb;
}

/* ---------------- storyboard ---------------- */
const MOOD_RULES = [
  { mood: 'devotional-shant', bpm: '60-75', genre: 'tanpura + bansuri / soft veena', re: /mandir|temple|bhajan|aarti|devi|mata|shiv|krishna|ram|puja|देवी|मंदिर|भजन|आरती|माता/i },
  { mood: 'energetic-motivation', bpm: '120-135', genre: 'uplifting piano + drums', re: /mehnat|sapna|jeet|haar|motivat|success|kamyab|सफल|मेहनत|सपना|जीत/i },
  { mood: 'emotional-sad', bpm: '65-80', genre: 'soft piano + strings', re: /dukh|rona|bichhad|yaad|akela|दुख|रोना|याद|अकेला/i },
  { mood: 'festive-celebration', bpm: '110-130', genre: 'dholak + shehnai / festive folk', re: /diwali|holi|tyohar|festival|shadi|utsav|दिवाली|होली|त्योहार|उत्सव/i },
  { mood: 'suspense-thriller', bpm: '90-110', genre: 'dark drone + pulse', re: /rahasya|dar|khatra|mystery|thriller|रहस्य|डर|खतरा/i },
  { mood: 'business-corporate', bpm: '100-115', genre: 'clean corporate piano', re: /business|offer|sale|shop|dukan|price|व्यापार|दुकान|ऑफर/i },
  { mood: 'nature-calm', bpm: '70-85', genre: 'acoustic guitar + ambience', re: /nadi|pahad|jungle|baarish|nature|नदी|पहाड़|बारिश|प्रकृति/i },
];
const BROLL_RULES = [
  { re: /mandir|temple|देवी|मंदिर/i, items: ['mandir shikhhar wide shot', 'diya/aarti close-up', 'ghanti bajti hui', 'bhakton ki bheed (door se)'] },
  { re: /nadi|river|नदी/i, items: ['nadi kinara sunrise', 'paani ki lehren close-up', 'naav/ghaat wide'] },
  { re: /bazaar|market|dukan|बाज़ार|दुकान/i, items: ['bazaar ki gali tracking shot', 'dukan board close-up', 'grahak-bheed wide'] },
  { re: /school|college|स्कूल|कॉलेज/i, items: ['campus gate wide', 'classroom/students (permission se)', 'notice board close-up'] },
  { re: /khet|kisaan|खेत|किसान/i, items: ['khet wide golden hour', 'fasal close-up', 'kisaan haath mitti'] },
  { re: /sheher|city|शहर/i, items: ['city skyline/chowk wide', 'traffic timelapse', 'purani gali walk-through'] },
  { re: /khana|food|खाना/i, items: ['dish top-down close-up', 'bhaap uthti hui', 'masale flat-lay'] },
];
const SFX_RULES = [
  { re: /ghanti|bell|घंटी/i, sfx: 'mandir ghanti' },
  { re: /baarish|rain|बारिश/i, sfx: 'baarish ambience' },
  { re: /bheed|crowd|भीड़/i, sfx: 'bazaar/bheed ambience' },
  { re: /gaadi|train|rail|गाड़ी|रेल/i, sfx: 'train/gaadi guzarne ki awaaz' },
  { re: /hawa|wind|हवा/i, sfx: 'hawa + patte sarsarahat' },
  { re: /tali|clap|jeet|जीत/i, sfx: 'taaliyan / cheer' },
];
function moodFor(text) {
  const hit = MOOD_RULES.find((r) => r.re.test(text));
  return hit ? { mood: hit.mood, bpm: hit.bpm, genre: hit.genre }
    : { mood: 'warm-documentary', bpm: '85-100', genre: 'soft piano + light strings' };
}
function shotFor(sentence, i) {
  const s = sentence.toLowerCase();
  let type = ['wide establishing', 'medium', 'close-up', 'detail insert'][i % 4];
  if (/close|chehra|aankh|haath|चेहरा|आँख/.test(s)) type = 'close-up';
  if (/poora|sheher|mandir|pahad|wide|शहर|मंदिर|पहाड़/.test(s)) type = 'wide establishing';
  if (/chal|daud|bhaag|yatra|चल|दौड़|यात्रा/.test(s)) type = 'tracking / follow';
  const camera = /upar|aasmaan|shikhhar|ऊपर|आसमान/.test(s) ? 'slow tilt-up / crane-up'
    : /chal|yatra|gali|चल|गली/.test(s) ? 'slow dolly-forward (gimbal)'
    : ['slow push-in', 'static tripod', 'slow pan left-to-right', 'gentle 2.5D parallax'][i % 4];
  const broll = (BROLL_RULES.find((r) => r.re.test(sentence)) || {}).items ||
    ['jagah ka wide shot', 'aas-paas ki detail close-up', 'logon ki natural activity (door se)'];
  const sfx = (SFX_RULES.find((r) => r.re.test(sentence)) || {}).sfx || 'natural ambience (halki)';
  const words = sentence.split(/\s+/).filter(Boolean).length;
  return {
    shot: i + 1, type, camera,
    visual: sentence.trim(),
    visualPrompt: `Cinematic documentary, realistic Indian small-city look, golden-hour light, ${type}, ${camera}: ${sentence.trim()} — no text/watermark, no invented landmark`,
    bRoll: broll, sfx,
    durationSec: round2(clamp(words / 2.2, 2.5, 12)), // ~130 shabd/min Hindi narration
    transition: i === 0 ? 'fade-in' : 'cut (beat par)',
  };
}
/**
 * Script (string ya {title,text|lines|scenes}) -> storyboard plan.
 * Ye PLAN hai, footage nahi — metadata me generated label rehta hai.
 */
function storyboard(script, opts) {
  opts = opts || {};
  let title = opts.title || 'Untitled';
  let blocks = [];
  if (typeof script === 'string') blocks = script.split(/\n\s*\n/);
  else if (script && Array.isArray(script.scenes)) {
    title = script.title || title;
    blocks = script.scenes.map((s) => (typeof s === 'string' ? s : [s.heading, s.text || s.narration].filter(Boolean).join('\n')));
  } else if (script && (script.text || script.lines)) {
    title = script.title || title;
    blocks = String(script.text || (script.lines || []).join('\n')).split(/\n\s*\n/);
  } else throw new Error('storyboard: script string ya {title,text|lines|scenes} do.');
  blocks = blocks.map((b) => b.trim()).filter(Boolean);
  if (!blocks.length) throw new Error('storyboard: script khaali hai.');

  const scenes = blocks.map((block, si) => {
    const lines = block.split('\n').map((l) => l.trim()).filter(Boolean);
    let heading = `Scene ${si + 1}`;
    if (lines.length > 1 && lines[0].length <= 60 && !/[।.!?]$/.test(lines[0])) heading = lines.shift();
    const sentences = lines.join(' ').split(/(?<=[।.!?])\s+/).map((s) => s.trim()).filter(Boolean);
    const shots = (sentences.length ? sentences : [block]).map(shotFor);
    const music = moodFor(block);
    return {
      scene: si + 1, heading,
      narration: lines.join(' '),
      durationSec: round2(shots.reduce((a, s) => a + s.durationSec, 0)),
      musicMood: music.mood, shots,
    };
  });
  const whole = blocks.join(' ');
  return {
    title,
    totalDurationSec: round2(scenes.reduce((a, s) => a + s.durationSec, 0)),
    sceneCount: scenes.length,
    shotCount: scenes.reduce((a, s) => a + s.shots.length, 0),
    music: moodFor(whole),
    scenes,
    metadata: metaLabel('generated', 'Storyboard plan hai — shots abhi shoot/generate karne hain.'),
  };
}

/* ---------------- beat detection ---------------- */
/** ffmpeg se mono PCM stream karke per-window RMS energy (python-free). */
function energyWindows(file, opts) {
  opts = opts || {};
  const sr = 22050, win = 1024; // ~46ms window
  return new Promise((resolve, reject) => {
    const p = spawn(FFMPEG, ['-hide_banner', '-nostdin', '-v', 'error', '-i', file,
      '-map', '0:a:0', '-ac', '1', '-ar', String(sr), '-f', 's16le', '-']);
    let leftover = Buffer.alloc(0); const rms = []; let err = '';
    p.stderr.on('data', (d) => { err += d; });
    p.on('error', reject);
    p.on('close', (code) => {
      if (code !== 0 && !rms.length) return reject(new Error(`ffmpeg audio decode fail: ${err.split('\n').slice(-4).join(' ')}`));
      resolve({ rms, windowSec: win / sr, sampleRate: sr });
    });
    p.stdout.on('data', (chunk) => {
      const buf = Buffer.concat([leftover, chunk]);
      const usable = Math.floor(buf.length / (win * 2)) * win * 2;
      for (let off = 0; off < usable; off += win * 2) {
        let sum = 0;
        for (let i = 0; i < win; i++) { const v = buf.readInt16LE(off + i * 2) / 32768; sum += v * v; }
        rms.push(Math.sqrt(sum / win));
      }
      leftover = buf.slice(usable);
    });
  });
}
async function silenceSegments(file, opts) {
  opts = opts || {};
  const noise = opts.silenceNoiseDb != null ? opts.silenceNoiseDb : -35;
  const dur = opts.silenceMinSec || 0.4;
  try {
    const { stderr } = await ffmpeg(['-i', file, '-map', '0:a:0',
      '-af', `silencedetect=noise=${noise}dB:d=${dur}`, '-f', 'null', '-']);
    const segs = []; let start = null;
    for (const line of stderr.split('\n')) {
      let m = line.match(/silence_start:\s*([\d.]+)/);
      if (m) start = Number(m[1]);
      m = line.match(/silence_end:\s*([\d.]+)\s*\|\s*silence_duration:\s*([\d.]+)/);
      if (m && start != null) { segs.push({ start: round2(start), end: round2(Number(m[1])), durationSec: round2(Number(m[2])) }); start = null; }
    }
    if (start != null) segs.push({ start: round2(start), end: null, durationSec: null });
    return segs;
  } catch (_) { return []; }
}
function median(a) { if (!a.length) return 0; const s = [...a].sort((x, y) => x - y); return s[Math.floor(s.length / 2)]; }

/**
 * Beat/onset detection: energy-flux peak picking + silencedetect.
 * Music ke liye theek estimate hai, studio-grade beat tracker nahi.
 */
async function beatDetect(audioFile, opts) {
  opts = opts || {};
  const file = assertInput(audioFile);
  const info = await probe(file);
  if (!info.hasAudio) throw new Error('Is file me audio stream nahi hai — beat detection nahi ho sakta.');
  const [{ rms, windowSec }, silences] = await Promise.all([
    energyWindows(file, opts), silenceSegments(file, opts),
  ]);
  if (rms.length < 8) throw new Error('Audio bahut chhota hai beat detection ke liye.');
  const flux = rms.map((v, i) => (i ? Math.max(0, v - rms[i - 1]) : 0));
  // Percentile threshold: sparse clicks par median khud onset jitna ho jata
  // hai, isliye p95 ka hissa lo. sensitivity zyada = zyada beats.
  const sortedFlux = [...flux].sort((a, b) => a - b);
  const p95 = sortedFlux[Math.floor(sortedFlux.length * 0.95)] || 0;
  const threshold = Math.max(p95 * 0.35 / (opts.sensitivity || 1), 0.012);
  const minGapWin = Math.max(1, Math.round((opts.minBeatGapSec || 0.25) / windowSec));
  const beats = []; let lastIdx = -minGapWin;
  for (let i = 2; i < flux.length - 2; i++) {
    if (flux[i] > threshold && flux[i] >= flux[i - 1] && flux[i] >= flux[i + 1] && i - lastIdx >= minGapWin) {
      beats.push({ time: round2(i * windowSec), strength: round2(clamp(flux[i] / (threshold * 3), 0.1, 1)) });
      lastIdx = i;
    }
  }
  let bpm = null;
  if (beats.length > 3) {
    const gaps = beats.slice(1).map((b, i) => b.time - beats[i].time).filter((g) => g > 0.2 && g < 2);
    if (gaps.length) {
      bpm = 60 / median(gaps);
      while (bpm < 60) bpm *= 2;
      while (bpm > 180) bpm /= 2;
      bpm = Math.round(bpm);
    }
  }
  const perSec = [];
  const winPerSec = Math.round(1 / windowSec);
  for (let s = 0; s * winPerSec < rms.length; s++) {
    const slice = rms.slice(s * winPerSec, (s + 1) * winPerSec);
    perSec.push(round2(slice.reduce((a, b) => a + b, 0) / slice.length));
  }
  return {
    file, durationSec: round2(info.durationSec),
    bpm, beatCount: beats.length, beats, silences,
    energyPerSec: perSec,
    method: 'ffmpeg PCM energy-flux onset + silencedetect (estimate, python-free)',
    metadata: metaLabel('real', 'Beat analysis asli audio par hua; timings estimate hain.'),
  };
}

/** Clips ko beats par snap karke cut plan banao. */
function beatSyncPlan(beats, durations, opts) {
  opts = opts || {};
  const times = (beats || []).map((b) => (typeof b === 'number' ? b : b.time))
    .filter((t) => Number.isFinite(t)).sort((a, b) => a - b);
  const durs = (durations || []).map(Number).filter((d) => d > 0);
  if (!durs.length) throw new Error('beatSyncPlan: durations (seconds) ki list do.');
  const snap = (t) => {
    if (!times.length) return round2(t);
    let best = times[0];
    for (const b of times) if (Math.abs(b - t) < Math.abs(best - t)) best = b;
    return round2(best);
  };
  let cursor = times.length ? times[0] : 0;
  const cuts = durs.map((d, i) => {
    const start = i === 0 ? round2(cursor) : snap(cursor);
    let end = snap(start + d);
    if (end <= start) end = round2(start + d);
    cursor = end;
    return {
      clip: i + 1, start, end, durationSec: round2(end - start),
      originalDurationSec: d,
      trimSec: round2(end - start - d), // negative = clip chhota katega
      onBeat: times.includes(start) && times.includes(end),
    };
  });
  return {
    cuts, totalDurationSec: round2(cursor - cuts[0].start),
    beatCount: times.length,
    note: times.length ? 'Har cut nearest beat par snap hua.' : 'Beats nahi mile — sequential plan bana.',
    metadata: metaLabel('generated', 'Cut plan hai; render editor se hoga.'),
  };
}

/* ---------------- long video -> shorts ---------------- */
async function sceneCuts(file, opts) {
  const th = (opts && opts.sceneThreshold) || 0.35;
  try {
    const { stderr } = await ffmpeg(['-i', file, '-an',
      '-vf', `scale=320:-2,select='gt(scene,${th})',metadata=print`, '-f', 'null', '-']);
    const times = [];
    for (const m of stderr.matchAll(/pts_time:([\d.]+)/g)) times.push(round2(Number(m[1])));
    return [...new Set(times)].sort((a, b) => a - b);
  } catch (_) { return []; }
}

/**
 * Lambe video se best 30-60s moments chun kar 9:16 Shorts render karo.
 * Scoring: audio energy + scene-cut density + speech (non-silence) ratio.
 * opts: count, minSec, maxSec, targetSec, width, height, burnCaption,
 *       captionText (poore clip par), captions:[{start,end,text}] (original
 *       timeline), analyzeOnly, outputDir. Input array = batch.
 */
async function longToShorts(input, opts) {
  opts = opts || {};
  if (Array.isArray(input)) {
    const results = [];
    for (const f of input) {
      try { results.push({ input: f, ok: true, ...(await longToShorts(f, opts)) }); }
      catch (e) { results.push({ input: f, ok: false, error: e.message }); }
    }
    return { batch: true, results, metadata: metaLabel('real', 'Batch: har clip apni asli source se bana.') };
  }
  const file = assertInput(input);
  const info = await probe(file);
  if (!info.hasVideo) throw new Error('longToShorts: input me video stream nahi hai.');
  const total = info.durationSec;
  if (!total) throw new Error('longToShorts: video duration pata nahi chala.');
  const minSec = clamp(opts.minSec || 30, 5, 120);
  const maxSec = clamp(opts.maxSec || 60, minSec, 180);
  const target = clamp(opts.targetSec || Math.min(45, maxSec), minSec, maxSec);
  const count = clamp(Math.round(opts.count || 3), 1, 20);
  const clipLen = Math.min(target, total);

  const [cuts, silences, energy] = await Promise.all([
    sceneCuts(file, opts),
    info.hasAudio ? silenceSegments(file, opts) : Promise.resolve([]),
    info.hasAudio ? energyWindows(file, opts).catch(() => null) : Promise.resolve(null),
  ]);
  const perSec = [];
  if (energy) {
    const wps = Math.round(1 / energy.windowSec);
    for (let s = 0; s * wps < energy.rms.length; s++) {
      const sl = energy.rms.slice(s * wps, (s + 1) * wps);
      perSec.push(sl.reduce((a, b) => a + b, 0) / sl.length);
    }
  }
  const maxE = Math.max(...perSec, 0.0001);
  const silenceAt = (t) => silences.some((s) => t >= s.start && (s.end == null || t <= s.end));

  const starts = new Set([0]);
  cuts.forEach((c) => starts.add(c));
  silences.forEach((s) => { if (s.end != null) starts.add(s.end); });
  const step = total > 600 ? 10 : 5;
  for (let t = 0; t + Math.min(minSec, total) <= total; t += step) starts.add(t);
  // Har start par 3 lambaiyan (min/target/max) — taaki count clips
  // bina overlap ke fit ho sakein (sirf target lambai greedy ko phansa deti hai).
  const lengths = [...new Set([Math.min(minSec, total), clipLen, Math.min(maxSec, total)])];
  const candidates = [];
  for (const start of starts) {
    for (const len of lengths) {
      if (start < 0 || start + len > total + 0.01) continue;
      const end = Math.min(total, start + len);
      const secs = [];
      for (let t = Math.floor(start); t < end; t++) secs.push(t);
      const energyScore = perSec.length
        ? secs.reduce((a, t) => a + (perSec[t] || 0) / maxE, 0) / Math.max(1, secs.length) : 0.3;
      const cutCount = cuts.filter((c) => c > start && c < end).length;
      const sceneScore = clamp(cutCount / Math.max(2, clipLen / 8), 0, 1);
      const speechRatio = secs.length
        ? secs.filter((t) => !silenceAt(t + 0.5)).length / secs.length : 0.5;
      const lengthPenalty = Math.abs(len - clipLen) / Math.max(1, clipLen) * 0.05;
      const score = round2(0.5 * energyScore + 0.25 * sceneScore + 0.25 * speechRatio - lengthPenalty);
      candidates.push({
        start: round2(start), end: round2(end), durationSec: round2(end - start), score,
        reasons: [
          `energy ${round2(energyScore)}`, `scene-cuts ${cutCount}`,
          `speech ${Math.round(speechRatio * 100)}%`,
        ],
      });
    }
  }
  // Weighted interval scheduling (DP): count tak non-overlapping clips,
  // kul score sabse zyada. Greedy ek best clip chun kar baaki phansa deta tha.
  candidates.sort((a, b) => a.end - b.end || a.start - b.start);
  const prevIdx = candidates.map((c, i) => {
    let lo = 0, hi = i - 1, ans = -1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      if (candidates[mid].end <= c.start + 0.01) { ans = mid; lo = mid + 1; } else hi = mid - 1;
    }
    return ans;
  });
  const K = Math.min(count, candidates.length);
  const dp = Array.from({ length: candidates.length + 1 }, () => new Array(K + 1).fill(0));
  for (let i = 1; i <= candidates.length; i++) {
    for (let k = 1; k <= K; k++) {
      const take = candidates[i - 1].score + dp[prevIdx[i - 1] + 1][k - 1];
      dp[i][k] = Math.max(dp[i - 1][k], take);
    }
  }
  let bestK = 0;
  for (let k = 1; k <= K; k++) if (dp[candidates.length][k] > dp[candidates.length][bestK]) bestK = k;
  // Agar count clips fit hote hain to utne hi lo, chahe score thoda kam ho.
  if (K === count && dp[candidates.length][K] > 0) bestK = K;
  const moments = [];
  for (let i = candidates.length, k = bestK; i > 0 && k > 0;) {
    const take = candidates[i - 1].score + dp[prevIdx[i - 1] + 1][k - 1];
    if (take >= dp[i - 1][k] && take === dp[i][k]) {
      moments.push(candidates[i - 1]);
      i = prevIdx[i - 1] + 1; k--;
    } else i--;
  }
  moments.sort((a, b) => a.start - b.start);
  if (!moments.length) moments.push({ start: 0, end: round2(total), durationSec: round2(total), score: 0, reasons: ['poora video hi chhota hai'] });

  const analysis = {
    input: file, durationSec: round2(total), sceneCuts: cuts, silences, moments,
    metadata: metaLabel('real', 'Analysis asli video par: scene/silence/energy.'),
  };
  if (opts.analyzeOnly) return { ...analysis, clips: [] };

  const W = clamp(Math.round(opts.width || 1080), 240, 2160);
  const H = clamp(Math.round(opts.height || 1920), 240, 3840);
  const base = path.basename(file, path.extname(file));
  const clips = [];
  for (let i = 0; i < moments.length; i++) {
    const m = moments[i];
    const out = uniqueOut(opts, 'shorts', `${base}-short${i + 1}-${Math.round(m.start)}s`, '.mp4');
    assertNotOriginal(file, out);
    const tmp = [];
    let vf = `scale=${W}:${H}:force_original_aspect_ratio=increase,crop=${W}:${H},setsar=1,fps=30,format=yuv420p`;
    if (opts.burnCaption !== false && (opts.captionText || (opts.captions || []).length)) {
      const fs2 = Math.round(W * 0.052);
      if (opts.captionText) {
        const wrapped = wrapText(opts.captionText, Math.max(10, Math.floor(W / (fs2 * 0.55)))).join('\n');
        vf += ',' + drawTextFilter(wrapped, { fontSize: fs2, y: 'h-text_h-140', centerWidth: W }, tmp);
      }
      for (const cap of opts.captions || []) {
        const s = Math.max(0, cap.start - m.start), e = Math.min(m.durationSec, cap.end - m.start);
        if (e <= s || !cap.text) continue;
        const wrapped = wrapText(cap.text, Math.max(10, Math.floor(W / (fs2 * 0.55)))).join('\n');
        vf += ',' + drawTextFilter(wrapped,
          { fontSize: fs2, y: 'h-text_h-140', centerWidth: W, enable: `between(t,${round2(s)},${round2(e)})` }, tmp);
      }
    }
    const args = ['-ss', String(m.start), '-t', String(m.durationSec), '-i', file];
    if (!info.hasAudio) args.push('-f', 'lavfi', '-t', String(m.durationSec), '-i', 'anullsrc=channel_layout=stereo:sample_rate=44100');
    args.push('-vf', vf,
      '-map', '0:v:0', '-map', info.hasAudio ? '0:a:0' : '1:a:0',
      '-c:v', 'libx264', '-preset', opts.preset || 'veryfast', '-crf', String(opts.crf || 20),
      '-c:a', 'aac', '-b:a', '128k', '-shortest', '-movflags', '+faststart',
      '-metadata', `title=${base} short ${i + 1} (${m.start}s-${m.end}s)`,
      '-metadata', 'comment=Generated edit from real source video by myai studiopro; original unchanged',
      out);
    try { await ffmpeg(args); } finally { cleanup(tmp); }
    const clipMeta = {
      file: out, relativeFile: rel(out), start: m.start, end: m.end,
      durationSec: m.durationSec, width: W, height: H, score: m.score, reasons: m.reasons,
      captionBurned: !!(opts.burnCaption !== false && (opts.captionText || (opts.captions || []).length)),
      metadata: metaLabel('real', `Asli video ke ${m.start}s-${m.end}s hisse ka 9:16 edit.`),
    };
    clipMeta.sidecar = writeSidecar(out, clipMeta);
    clips.push(clipMeta);
  }
  return { ...analysis, clips };
}

/* ---------------- image editing ---------------- */
function checkRembg() {
  const { execFileSync } = require('child_process');
  for (const cmd of [['rembg', ['--help']], ['python3', ['-m', 'rembg', '--help']]]) {
    try { execFileSync(cmd[0], cmd[1], { stdio: 'ignore', timeout: 15000 }); return cmd[0] === 'rembg' ? ['rembg'] : ['python3', '-m', 'rembg']; }
    catch (_) { /* aage badho */ }
  }
  return null;
}
async function renderImage(args, out) {
  await ffmpeg([...args, '-frames:v', '1', out]);
  const info = await probe(out);
  return { file: out, relativeFile: rel(out), width: info.width, height: info.height };
}

/**
 * imageEdit(input, op, opts) — input ek file ya array (batch).
 * ops: upscale{factor} restoration variations{count} batchResize{sizes}
 *      bgRemove{allowChromaFallback,chromaColor} productBackground{
 *      background:'#hex'|imagePath, width,height, padding}
 *      logoBanner{logo,text,subtext,brand} resize{width,height}
 * Sachchai: upscale/restoration ffmpeg filters hain, AI super-resolution
 * nahi; bgRemove bina rembg ke nahi hota (honest error).
 */
async function imageEdit(input, op, opts) {
  opts = opts || {};
  const known = ['upscale', 'restoration', 'variations', 'batchResize', 'bgRemove', 'productBackground', 'logoBanner', 'resize'];
  if (!known.includes(op)) throw new Error(`imageEdit op "${op}" nahi hai — inme se chuno: ${known.join(', ')}`);
  if (Array.isArray(input) && op !== 'batchResize') {
    const results = [];
    for (const f of input) {
      try { results.push({ input: f, ok: true, ...(await imageEdit(f, op, opts)) }); }
      catch (e) { results.push({ input: f, ok: false, error: e.message }); }
    }
    return { batch: true, op, results, metadata: metaLabel('real', 'Batch image edit, originals surakshit.') };
  }
  const files = (Array.isArray(input) ? input : [input]).map(assertInput);
  const outputs = [];
  const finish = (note) => {
    const result = { op, input: files, outputs, metadata: metaLabel('real', note) };
    outputs.forEach((o) => { o.sidecar = writeSidecar(o.file, { op, source: files, ...o, metadata: result.metadata }); });
    return result;
  };

  if (op === 'batchResize') {
    const sizes = (opts.sizes && opts.sizes.length ? opts.sizes
      : socialSizes().filter((s) => ['ig-post', 'ig-portrait', 'ig-reel', 'yt-thumbnail'].includes(s.id)))
      .map((s) => (typeof s === 'string'
        ? socialSizes().find((x) => x.id === s) || (() => { throw new Error(`Size "${s}" nahi hai — socialSizes() dekho.`); })()
        : s));
    for (const file of files) {
      for (const s of sizes) {
        const out = uniqueOut(opts, 'images', `${path.basename(file, path.extname(file))}-${s.id || s.width + 'x' + s.height}`, '.jpg');
        assertNotOriginal(file, out);
        outputs.push(await renderImage(['-i', file, '-vf',
          `scale=${s.width}:${s.height}:force_original_aspect_ratio=increase,crop=${s.width}:${s.height}`], out));
      }
    }
    return finish('Har size ke liye center-crop resize; original surakshit.');
  }

  const file = files[0];
  const info = await probe(file);
  if (!info.width) throw new Error('Input image nahi lagti (dimensions nahi mile).');
  const base = path.basename(file, path.extname(file));

  if (op === 'upscale') {
    const factor = clamp(Number(opts.factor) || 2, 1.1, 4);
    const w = Math.min(4096, Math.round(info.width * factor / 2) * 2);
    const h = Math.min(4096, Math.round(info.height * factor / 2) * 2);
    const out = uniqueOut(opts, 'images', `${base}-upscale${factor}x`, '.png');
    assertNotOriginal(file, out);
    outputs.push(await renderImage(['-i', file, '-vf',
      `scale=${w}:${h}:flags=lanczos,unsharp=5:5:0.6:5:5:0.0`], out));
    return finish(`ffmpeg lanczos ${factor}x + sharpen — AI super-resolution nahi, detail invent nahi hota.`);
  }
  if (op === 'restoration') {
    const out = uniqueOut(opts, 'images', `${base}-restored`, '.png');
    assertNotOriginal(file, out);
    outputs.push(await renderImage(['-i', file, '-vf',
      'hqdn3d=3:3:6:6,eq=contrast=1.06:brightness=0.015:saturation=1.08,unsharp=5:5:0.8:5:5:0.0'], out));
    return finish('Denoise + halka contrast/saturation + sharpen (ffmpeg). Fati/kharab photo ka AI repair nahi hai.');
  }
  if (op === 'resize') {
    const w = clamp(Math.round(opts.width || 1080), 16, 4096);
    const h = clamp(Math.round(opts.height || Math.round(w * info.height / info.width)), 16, 4096);
    const out = uniqueOut(opts, 'images', `${base}-${w}x${h}`, '.jpg');
    assertNotOriginal(file, out);
    outputs.push(await renderImage(['-i', file, '-vf',
      `scale=${w}:${h}:force_original_aspect_ratio=increase,crop=${w}:${h}`], out));
    return finish('Center-crop resize; original surakshit.');
  }
  if (op === 'variations') {
    const count = clamp(Math.round(opts.count || 4), 1, 8);
    const looks = [
      ['warm', 'eq=saturation=1.25:contrast=1.05,colorbalance=rs=0.08:bs=-0.08'],
      ['cool', 'eq=saturation=1.1:contrast=1.04,colorbalance=rs=-0.08:bs=0.1'],
      ['vivid', 'eq=saturation=1.45:contrast=1.1:brightness=0.02'],
      ['soft', 'eq=saturation=0.85:contrast=0.95:brightness=0.04,gblur=sigma=0.6'],
      ['mono', 'hue=s=0,eq=contrast=1.12'],
      ['golden', 'eq=saturation=1.2:gamma_r=1.08:gamma_b=0.92'],
      ['deep', 'eq=contrast=1.18:brightness=-0.03:saturation=1.15'],
      ['fresh', 'hue=h=8:s=1.15,eq=brightness=0.03'],
    ];
    for (let i = 0; i < count; i++) {
      const [name, vf] = looks[i % looks.length];
      const out = uniqueOut(opts, 'images', `${base}-var-${name}`, '.jpg');
      assertNotOriginal(file, out);
      const o = await renderImage(['-i', file, '-vf', vf], out);
      o.variation = name;
      outputs.push(o);
    }
    return finish('Colour-look variations (filter based) — nayi AI image nahi, asli photo ke looks hain.');
  }
  if (op === 'bgRemove') {
    const out = uniqueOut(opts, 'images', `${base}-nobg`, '.png');
    assertNotOriginal(file, out);
    const rembg = checkRembg();
    if (rembg) {
      await run(rembg[0], [...rembg.slice(1), 'i', file, out], { timeoutMs: 300000 });
      const oi = await probe(out);
      outputs.push({ file: out, relativeFile: rel(out), width: oi.width, height: oi.height, engine: 'rembg' });
      return finish('rembg se background remove hua (transparent PNG).');
    }
    if (opts.allowChromaFallback) {
      const color = hexToFfmpeg(opts.chromaColor || '#00ff00');
      outputs.push(await renderImage(['-i', file, '-vf',
        `format=rgba,colorkey=${color}:0.30:0.10`], out));
      outputs[0].engine = 'ffmpeg-colorkey-fallback';
      return finish('rembg nahi hai — sirf ek-rang (chroma) background kata hai. Asli photo ke liye rembg lagao: pip install rembg');
    }
    throw new Error('bgRemove nahi ho sakta: rembg installed nahi hai. Lagao: pip install "rembg[cpu]" (offline model pehli baar download hoga). Ya ek-rang background ho to opts.allowChromaFallback=true + chromaColor do.');
  }
  if (op === 'productBackground') {
    const W = clamp(Math.round(opts.width || 1080), 240, 4096);
    const H = clamp(Math.round(opts.height || 1080), 240, 4096);
    const pad = clamp(Number(opts.padding != null ? opts.padding : 0.12), 0, 0.4);
    const fgW = Math.round(W * (1 - pad * 2)), fgH = Math.round(H * (1 - pad * 2));
    const out = uniqueOut(opts, 'images', `${base}-product`, '.png');
    assertNotOriginal(file, out);
    const bg = opts.background || '#f3f4f6';
    let args;
    if (typeof bg === 'string' && fs.existsSync(bg)) {
      args = ['-i', path.resolve(bg), '-i', file, '-filter_complex',
        `[0:v]scale=${W}:${H}:force_original_aspect_ratio=increase,crop=${W}:${H},gblur=sigma=18,eq=brightness=-0.04[bg];` +
        `[1:v]scale=${fgW}:${fgH}:force_original_aspect_ratio=decrease[fg];[bg][fg]overlay=(W-w)/2:(H-h)/2`];
    } else {
      const c = hexToFfmpeg(bg, '0xf3f4f6');
      args = ['-f', 'lavfi', '-i', `gradients=s=${W}x${H}:c0=${c}:c1=0xffffff:x0=0:y0=0:x1=${W}:y1=${H}:d=1:r=1`,
        '-i', file, '-filter_complex',
        `[1:v]scale=${fgW}:${fgH}:force_original_aspect_ratio=decrease[fg];[0:v][fg]overlay=(W-w)/2:(H-h)/2`];
    }
    outputs.push(await renderImage(args, out));
    return finish('Product photo naye background par rakhi gayi; product asli hai, background generated hai — listing me sach batao.');
  }
  if (op === 'logoBanner') {
    const brand = opts.brandKit ? loadBrandKit(opts.brandKit) : (opts.brand || {});
    const bannerH = clamp(Math.round(opts.bannerHeight || Math.max(70, info.height * 0.14)), 40, 600);
    const out = uniqueOut(opts, 'images', `${base}-banner`, '.png');
    assertNotOriginal(file, out);
    const tmp = [];
    const text = opts.text || brand.name || '';
    const sub = opts.subtext || brand.tagline || brand.handle || '';
    const bgColor = hexToFfmpeg(brand.primaryColor || opts.bannerColor || '#111827');
    let filter = `[0:v]pad=${info.width}:${info.height + bannerH}:0:0:color=${bgColor}[padded]`;
    let last = 'padded';
    const inputs = ['-i', file];
    const logo = opts.logo || brand.logo;
    if (logo && fs.existsSync(logo)) {
      inputs.push('-i', path.resolve(logo));
      filter += `;[1:v]scale=-1:${bannerH - 24}[logo];[${last}][logo]overlay=24:${info.height + 12}[withlogo]`;
      last = 'withlogo';
    }
    const textX = logo && fs.existsSync(logo) ? String(bannerH + 30) : '36';
    if (text) {
      const fs1 = Math.round(bannerH * 0.36);
      filter += `;[${last}]` + drawTextFilter(text,
        { fontSize: fs1, fontColor: 'white', box: false, x: textX, y: `${info.height + Math.round(bannerH * (sub ? 0.14 : 0.3))}` }, tmp) + '[t1]';
      last = 't1';
    }
    if (sub) {
      filter += `;[${last}]` + drawTextFilter(sub,
        { fontSize: Math.round(bannerH * 0.24), fontColor: 'white@0.85', box: false, x: textX, y: `${info.height + Math.round(bannerH * 0.58)}` }, tmp) + '[t2]';
      last = 't2';
    }
    try {
      outputs.push(await renderImage([...inputs, '-filter_complex', filter, '-map', `[${last}]`], out));
    } finally { cleanup(tmp); }
    return finish('Neeche brand banner (logo/text) juda; asli photo upar waisi ki waisi hai.');
  }
  throw new Error(`imageEdit op "${op}" implement nahi hua.`);
}

/* ---------------- social sizes + poster/carousel ---------------- */
function socialSizes() {
  return [
    { id: 'ig-post', platform: 'Instagram', label: 'Post (square)', width: 1080, height: 1080 },
    { id: 'ig-portrait', platform: 'Instagram', label: 'Post (portrait 4:5)', width: 1080, height: 1350 },
    { id: 'ig-reel', platform: 'Instagram', label: 'Reel / Story (9:16)', width: 1080, height: 1920 },
    { id: 'ig-landscape', platform: 'Instagram', label: 'Post (landscape)', width: 1080, height: 566 },
    { id: 'fb-post', platform: 'Facebook', label: 'Post / link image', width: 1200, height: 630 },
    { id: 'fb-square', platform: 'Facebook', label: 'Post (square)', width: 1080, height: 1080 },
    { id: 'fb-cover', platform: 'Facebook', label: 'Page cover', width: 1640, height: 924 },
    { id: 'fb-reel', platform: 'Facebook', label: 'Reel (9:16)', width: 1080, height: 1920 },
    { id: 'yt-thumbnail', platform: 'YouTube', label: 'Thumbnail (16:9)', width: 1280, height: 720 },
    { id: 'yt-shorts', platform: 'YouTube', label: 'Shorts (9:16)', width: 1080, height: 1920 },
    { id: 'yt-banner', platform: 'YouTube', label: 'Channel banner', width: 2560, height: 1440 },
    { id: 'yt-community', platform: 'YouTube', label: 'Community post', width: 1080, height: 1080 },
  ];
}
const POSTER_TEMPLATES = {
  motivational: { title: 'मेहनत कभी बेकार नहीं जाती', subtitle: 'आज का छोटा कदम, कल की बड़ी जीत', c0: '#7c2d12', c1: '#ea580c', accent: '#fde68a' },
  festival: { title: 'त्योहार की हार्दिक शुभकामनाएँ', subtitle: 'आपके परिवार में सुख-समृद्धि आए', c0: '#831843', c1: '#db2777', accent: '#fde68a' },
  business: { title: 'आज ही ऑर्डर करें', subtitle: 'बेहतरीन क्वालिटी, सही दाम', c0: '#0f172a', c1: '#2563eb', accent: '#93c5fd' },
  product: { title: 'नया प्रोडक्ट आ गया है', subtitle: 'सीमित समय के लिए विशेष ऑफ़र', c0: '#052e16', c1: '#16a34a', accent: '#bbf7d0' },
};
function escXml(s) {
  return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;')
    .replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}
function posterSvg(o) {
  const titleLines = wrapText(o.title, o.titleChars);
  const subLines = o.subtitle ? wrapText(o.subtitle, o.subChars) : [];
  const titleY = o.height * 0.38, lh = o.titleSize * 1.3;
  const tspans = (lines, x, y, size, fill, weight) => lines.map((l, i) =>
    `<text x="${x}" y="${Math.round(y + i * size * 1.3)}" font-size="${size}" fill="${fill}" font-weight="${weight}" text-anchor="middle" font-family="'Noto Sans Devanagari',sans-serif">${escXml(l)}</text>`).join('\n  ');
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${o.width}" height="${o.height}" viewBox="0 0 ${o.width} ${o.height}">
  <defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1">
    <stop offset="0" stop-color="${o.c0}"/><stop offset="1" stop-color="${o.c1}"/>
  </linearGradient></defs>
  <rect width="${o.width}" height="${o.height}" fill="url(#g)"/>
  <rect x="${o.width * 0.06}" y="${o.height * 0.06}" width="${o.width * 0.88}" height="${o.height * 0.88}" fill="none" stroke="${o.accent}" stroke-opacity="0.55" stroke-width="3"/>
  ${tspans(titleLines, o.width / 2, titleY, o.titleSize, '#ffffff', '700')}
  ${subLines.length ? tspans(subLines, o.width / 2, titleY + titleLines.length * lh + o.subSize, o.subSize, o.accent, '400') : ''}
  ${o.footer ? tspans([o.footer], o.width / 2, o.height * 0.9, Math.round(o.subSize * 0.8), '#ffffff', '400') : ''}
  <!-- Generated poster (myai studiopro) — real photo nahi -->
</svg>\n`;
}
/**
 * Poster: SVG source + ffmpeg drawtext se PNG render.
 * opts: template, title, subtitle, footer, size (socialSizes id) ya
 *       width/height, backgroundImage, brandKit/brand, colors{c0,c1,accent}
 */
async function generatePoster(opts) {
  opts = opts || {};
  const tpl = POSTER_TEMPLATES[opts.template || 'motivational'];
  if (!tpl) throw new Error(`Poster template "${opts.template}" nahi hai — inme se chuno: ${Object.keys(POSTER_TEMPLATES).join(', ')}`);
  const brand = opts.brandKit ? loadBrandKit(opts.brandKit) : (opts.brand || {});
  const size = opts.size
    ? socialSizes().find((s) => s.id === opts.size) || (() => { throw new Error(`Size "${opts.size}" nahi hai — socialSizes() dekho.`); })()
    : null;
  const W = clamp(Math.round(opts.width || (size && size.width) || 1080), 240, 4096);
  const H = clamp(Math.round(opts.height || (size && size.height) || 1080), 240, 4096);
  const title = opts.title || tpl.title;
  const subtitle = opts.subtitle != null ? opts.subtitle : tpl.subtitle;
  const footer = opts.footer || [brand.name, brand.handle].filter(Boolean).join('  ');
  const colors = opts.colors || {};
  const c0 = validHex(colors.c0 || brand.primaryColor, tpl.c0);
  const c1 = validHex(colors.c1 || brand.secondaryColor, tpl.c1);
  const accent = validHex(colors.accent || brand.accentColor, tpl.accent);
  const titleSize = Math.round(clamp(W * 0.085, 36, 150));
  const subSize = Math.round(titleSize * 0.48);
  const titleChars = Math.max(8, Math.floor(W / (titleSize * 0.58)));
  const subChars = Math.max(12, Math.floor(W / (subSize * 0.55)));

  const name = opts.name || `${opts.template || 'motivational'}-poster`;
  const png = uniqueOut(opts, 'posters', name, '.png');
  const svgPath = png.replace(/\.png$/, '.svg');
  fs.writeFileSync(svgPath, posterSvg({
    width: W, height: H, title, subtitle, footer, c0, c1, accent,
    titleSize, subSize, titleChars, subChars,
  }));

  const tmp = [];
  // Har line alag drawtext — multiline block me chhoti line left chipak jati hai.
  const titleLinesArr = wrapText(title, titleChars);
  const filters = titleLinesArr.map((line, i) => drawTextFilter(line,
    { fontSize: titleSize, box: false, centerWidth: W, y: `${Math.round(H * 0.34 + i * titleSize * 1.3)}` }, tmp));
  if (subtitle) {
    const subY = H * 0.34 + titleLinesArr.length * titleSize * 1.3 + subSize * 0.6;
    wrapText(subtitle, subChars).forEach((line, i) => filters.push(drawTextFilter(line,
      { fontSize: subSize, fontColor: accent.replace('#', '0x'), box: false, centerWidth: W,
        y: `${Math.round(subY + i * subSize * 1.35)}` }, tmp)));
  }
  if (footer) {
    filters.push(drawTextFilter(footer,
      { fontSize: Math.round(subSize * 0.85), fontColor: 'white@0.9', box: false, centerWidth: W, y: `${Math.round(H * 0.88)}` }, tmp));
  }
  const vf = filters.join(',');
  let args;
  if (opts.backgroundImage) {
    const bg = assertInput(opts.backgroundImage);
    args = ['-i', bg, '-vf',
      `scale=${W}:${H}:force_original_aspect_ratio=increase,crop=${W}:${H},eq=brightness=-0.18:saturation=1.05,` + vf];
  } else {
    args = ['-f', 'lavfi', '-i',
      `gradients=s=${W}x${H}:c0=${hexToFfmpeg(c0)}:c1=${hexToFfmpeg(c1)}:x0=0:y0=0:x1=${W}:y1=${H}:d=1:r=1`,
      '-vf', vf];
  }
  let rendered;
  try { rendered = await renderImage(args, png); } finally { cleanup(tmp); }
  const result = {
    template: opts.template || 'motivational', size: size ? size.id : `${W}x${H}`,
    width: W, height: H, title, subtitle, footer: footer || null,
    file: rendered.file, relativeFile: rendered.relativeFile, svg: svgPath, relativeSvg: rel(svgPath),
    metadata: metaLabel('generated', opts.backgroundImage
      ? 'Poster generated hai; background photo asli hai, text/design generated.'
      : 'Poora poster generated/template hai — real photo nahi.'),
  };
  result.sidecar = writeSidecar(png, result);
  return result;
}
/** Carousel: slides:[{title,subtitle}] ya text ko auto-split karke. */
async function generateCarousel(opts) {
  opts = opts || {};
  let slides = opts.slides;
  if (!slides || !slides.length) {
    const text = String(opts.text || '');
    if (!text.trim()) throw new Error('generateCarousel: slides[] ya text do.');
    const parts = text.split(/\n\s*\n|(?<=[।.!?])\s+/).map((s) => s.trim()).filter(Boolean);
    const per = clamp(Math.round(opts.slidesCount || Math.min(6, parts.length)), 1, 10);
    slides = [];
    for (let i = 0; i < per; i++) {
      const chunk = parts.slice(Math.floor(i * parts.length / per), Math.floor((i + 1) * parts.length / per));
      slides.push({ title: chunk[0] || '', subtitle: chunk.slice(1).join(' ') });
    }
  }
  const total = slides.length;
  const outSlides = [];
  for (let i = 0; i < total; i++) {
    const s = slides[i];
    outSlides.push(await generatePoster({
      ...opts, slides: undefined, text: undefined,
      title: s.title, subtitle: s.subtitle || '',
      footer: s.footer || `${opts.footer || ''}  ${i + 1}/${total}`.trim(),
      name: `${opts.name || 'carousel'}-slide${i + 1}`,
    }));
  }
  return {
    slideCount: total, slides: outSlides,
    metadata: metaLabel('generated', 'Carousel slides generated/template hain — real photo nahi.'),
  };
}

/* ---------------- brand kit ---------------- */
function brandKitPath(name, opts) {
  const dir = (opts && opts.dir) ? path.resolve(opts.dir) : BRANDKIT_DIR;
  return path.join(dir, slugify(name, 'brand') + '.json');
}
/** Brand kit save karo. Bina overwrite:true ke purani file nahi badlegi. */
function saveBrandKit(name, kit, opts) {
  opts = opts || {};
  if (!name) throw new Error('saveBrandKit: naam do.');
  kit = kit || {};
  const clean = {
    name: kit.name || name,
    handle: kit.handle || null,
    tagline: kit.tagline || null,
    primaryColor: validHex(kit.primaryColor, '#111827'),
    secondaryColor: validHex(kit.secondaryColor, '#2563eb'),
    accentColor: validHex(kit.accentColor, '#f59e0b'),
    font: kit.font || null,
    logo: kit.logo ? path.resolve(kit.logo) : null,
    watermark: kit.watermark || null,
    updatedAt: new Date().toISOString(),
  };
  if (clean.logo && !fs.existsSync(clean.logo)) throw new Error(`Logo file nahi mili: ${clean.logo}`);
  const file = brandKitPath(name, opts);
  ensureDir(path.dirname(file));
  if (fs.existsSync(file) && !opts.overwrite) {
    throw new Error(`Brand kit "${name}" pehle se hai (${rel(file)}). Badalna ho to overwrite:true do.`);
  }
  const tmp = file + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(clean, null, 2));
  fs.renameSync(tmp, file);
  return { file, relativeFile: rel(file), kit: clean, metadata: metaLabel('generated', 'Brand kit settings file.') };
}
function loadBrandKit(nameOrPath, opts) {
  if (nameOrPath && typeof nameOrPath === 'object') return nameOrPath; // ready kit object
  const direct = nameOrPath && path.resolve(String(nameOrPath));
  const file = direct && fs.existsSync(direct) && direct.endsWith('.json')
    ? direct : brandKitPath(nameOrPath, opts);
  if (!fs.existsSync(file)) throw new Error(`Brand kit nahi mila: ${nameOrPath} (${rel(file)})`);
  return JSON.parse(fs.readFileSync(file, 'utf8'));
}
function listBrandKits(opts) {
  const dir = (opts && opts.dir) ? path.resolve(opts.dir) : BRANDKIT_DIR;
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir).filter((f) => f.endsWith('.json'))
    .map((f) => ({ name: f.replace(/\.json$/, ''), file: path.join(dir, f) }));
}
const brandKit = { save: saveBrandKit, load: loadBrandKit, list: listBrandKits };

module.exports = {
  storyboard,
  beatDetect,
  beatSyncPlan,
  longToShorts,
  imageEdit,
  socialSizes,
  generatePoster,
  generateCarousel,
  poster: generatePoster,
  carousel: generateCarousel,
  saveBrandKit,
  loadBrandKit,
  listBrandKits,
  brandKit,
  POSTER_TEMPLATES,
  OUTPUT_ROOT,
};
