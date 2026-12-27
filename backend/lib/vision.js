'use strict';
/**
 * vision.js — Gemini-jaisi multimodal vision, lekin OFFLINE (Ollama vision models).
 *
 * Amin ke MacBook Air M4 16GB ke liye:
 *  - Default model: gemma3:4b (already installed hai, halka, describe/Hindi achha).
 *  - Optional better OCR/document: qwen2.5vl:7b (sahi Ollama tag yahi hai).
 *    CAUTION 16GB RAM: ek time par sirf EK heavy model chalao — qwen2.5vl:7b
 *    chalte time qwen3:8b / coder model / ComfyUI band rakho, warna swap/slow hoga.
 *  - Koi paid API nahi, koi key nahi chahiye. Sab local, photo Mac se bahar nahi jaati.
 *
 * Optional online Gemini (default OFF):
 *  - Sirf tab call hoga jab GEMINI_API_KEY env set ho AND caller
 *    opts.useOnlineGemini === true bheje. Dono me se ek bhi missing = kabhi call nahi.
 *  - Result me engine saaf likha aata hai: 'ollama-offline' ya 'gemini-online',
 *    taaki UI user ko bata sake ki photo online gayi ya nahi.
 *
 * Parent integration ke liye main functions:
 *  status()                                  -> ollama + installed vision models + setup
 *  analyzeImage({imageFile|imageBase64, prompt, model, mode, language})
 *  analyzeVideoFrames({videoFile, frames, prompt, model})
 *  extractFrames({videoFile, frames})        -> sirf frame extraction (test/pipeline)
 *  screenshotError({image, codeContext})     -> error screenshot wrapper
 *
 * Modes: describe | ocr | question | error-explain | thumbnail-review |
 *        image-to-prompt | document
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFile } = require('child_process');
const { promisify } = require('util');
const ollama = require('./ollama');

const execFileP = promisify(execFile);
const OLLAMA_URL = ollama.OLLAMA_URL;
const DEFAULT_VISION_MODEL = process.env.OLLAMA_VISION_MODEL || 'gemma3:4b';
const GEMINI_MODEL = process.env.GEMINI_MODEL || 'gemini-2.5-flash';
const MAX_IMAGE_BYTES = Math.max(1, Number(process.env.VISION_MAX_IMAGE_MB) || 10) * 1024 * 1024;
const RESIZE_ABOVE_BYTES = 3.5 * 1024 * 1024; // isse badi image ffmpeg se chhoti karke bhejo
const MAX_DIMENSION = Number(process.env.VISION_MAX_DIMENSION) || 1568;
const TIMEOUT_MS = Number(process.env.VISION_TIMEOUT_MS) || 300000; // pehli baar model load slow hota hai

const RAM_CAUTION =
  'MacBook Air M4 16GB caution: ek time par sirf ek heavy model chalao. ' +
  'qwen2.5vl:7b (~6GB) chalte time qwen3:8b/coder/ComfyUI band rakho. ' +
  'gemma3:4b (~3.3GB) roz ke kaam ke liye halka aur tez hai.';

/** Known vision models — detection + setup/RAM notes ke liye catalog. */
const VISION_MODEL_CATALOG = [
  {
    family: 'gemma3', tag: 'gemma3:4b', approxSize: '~3.3GB',
    note: 'Amin ke paas already hai. Describe, Hindi/Hinglish, thumbnail review ke liye best default. OCR theek-thaak.',
    // gemma3:1b text-only hai, vision nahi — use detect mat karo.
    match: (name) => /^gemma3(?::(?!1b\b)[\w.-]+)?$/.test(name),
  },
  {
    family: 'qwen2.5vl', tag: 'qwen2.5vl:7b', approxSize: '~6GB',
    note: 'OCR, document, table, chhota text padhne me sabse achha. Heavy hai — 16GB par akela chalao.',
    match: (name) => /^qwen2\.5vl(?::[\w.-]+)?$/.test(name),
  },
  {
    family: 'qwen2-vl', tag: 'qwen2-vl:7b', approxSize: '~6GB',
    note: 'Purana Qwen VL. qwen2.5vl:7b better hai.',
    match: (name) => /^qwen2-vl(?::[\w.-]+)?$/.test(name),
  },
  {
    family: 'llava', tag: 'llava:7b', approxSize: '~4.7GB',
    note: 'Purana classic vision model. English describe theek, Hindi/OCR kamzor.',
    match: (name) => /^(llava|bakllava)(?::[\w.-]+)?$/.test(name),
  },
  {
    family: 'minicpm-v', tag: 'minicpm-v:8b', approxSize: '~5.5GB',
    note: 'OCR achha, lekin Hindi gemma3/qwen se kamzor.',
    match: (name) => /^minicpm-v(?::[\w.-]+)?$/.test(name),
  },
  {
    family: 'llama3.2-vision', tag: 'llama3.2-vision:11b', approxSize: '~7.9GB',
    note: 'Bahut heavy, 16GB par slow/swap karega. Recommend nahi.',
    match: (name) => /^llama3\.2-vision(?::[\w.-]+)?$/.test(name),
  },
  {
    family: 'moondream', tag: 'moondream:latest', approxSize: '~1.7GB',
    note: 'Sabse halka, lekin quality/Hindi kamzor. Sirf emergency fallback.',
    match: (name) => /^moondream(?::[\w.-]+)?$/.test(name),
  },
];

function pullCommandFor(model) {
  return `ollama pull ${model || DEFAULT_VISION_MODEL}`;
}

function makeError(message, code, statusCode, extra) {
  const err = new Error(message);
  err.code = code;
  err.statusCode = statusCode || 500;
  if (extra) Object.assign(err, extra);
  return err;
}

/**
 * /api/tags ke models (ya sirf naam ki list) me se vision models pehchano.
 * Input: ['gemma3:4b', ...] ya [{name, size, details:{parameter_size, quantization_level}}]
 */
function detectVisionModels(models) {
  const list = Array.isArray(models) ? models : [];
  const found = [];
  for (const item of list) {
    const name = typeof item === 'string' ? item : item && item.name;
    if (!name) continue;
    const cat = VISION_MODEL_CATALOG.find((c) => c.match(name));
    if (!cat) continue;
    found.push({
      name,
      family: cat.family,
      recommendedTag: cat.tag,
      approxSize: cat.approxSize,
      note: cat.note,
      sizeBytes: typeof item === 'object' && item ? item.size || null : null,
      parameterSize: (item && item.details && item.details.parameter_size) || null,
      quantization: (item && item.details && item.details.quantization_level) || null,
    });
  }
  return found;
}

/** Installed list se best model chuno: env/default pehle, phir halka gemma3, phir qwen. */
function pickRecommendedModel(installedVision) {
  const names = installedVision.map((m) => m.name);
  if (names.includes(DEFAULT_VISION_MODEL)) return DEFAULT_VISION_MODEL;
  const preference = ['gemma3', 'qwen2.5vl', 'minicpm-v', 'llava', 'qwen2-vl', 'moondream', 'llama3.2-vision'];
  for (const family of preference) {
    const hit = installedVision.find((m) => m.family === family);
    if (hit) return hit.name;
  }
  return DEFAULT_VISION_MODEL; // kuch installed nahi — yahi pull karne ko bolo
}

async function fetchWithTimeout(url, options, timeoutMs) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    return await fetch(url, { ...options, signal: ctrl.signal });
  } finally {
    clearTimeout(timer);
  }
}

async function ffmpegAvailable() {
  try {
    await execFileP('ffmpeg', ['-version'], { timeout: 5000 });
    return true;
  } catch (_) {
    return false;
  }
}

/**
 * Vision status — kabhi throw nahi karta, UI health panel ke liye safe hai.
 * Ollama band ho tab bhi setup commands ke saath graceful jawab milta hai.
 */
async function status() {
  const base = {
    engine: 'ollama-offline',
    ollamaUrl: OLLAMA_URL,
    defaultModel: DEFAULT_VISION_MODEL,
    ramNotes: RAM_CAUTION,
    modes: Object.keys(MODES),
    geminiOnline: {
      available: Boolean(process.env.GEMINI_API_KEY),
      enabledByDefault: false,
      model: GEMINI_MODEL,
      note: 'Online Gemini sirf tab chalega jab GEMINI_API_KEY set ho AUR caller useOnlineGemini:true bheje. Default hamesha offline Ollama hai.',
    },
    setup: {
      pullCommands: [pullCommandFor('gemma3:4b'), pullCommandFor('qwen2.5vl:7b')],
      steps: [
        'Ollama install: brew install ollama (ya ollama.com se app), phir `ollama serve`',
        `${pullCommandFor('gemma3:4b')}   # default, halka (~3.3GB), Amin ke paas already hai`,
        `${pullCommandFor('qwen2.5vl:7b')}  # optional, best OCR/document (~6GB, 16GB par akela chalao)`,
        'Uske baad sab offline chalega, koi API key nahi chahiye.',
      ],
    },
  };
  base.ffmpegAvailable = await ffmpegAvailable();
  if (!base.ffmpegAvailable) {
    base.setup.steps.push('Video frames/resize ke liye FFmpeg chahiye: brew install ffmpeg');
  }
  try {
    const res = await fetchWithTimeout(`${OLLAMA_URL}/api/tags`, {}, 3000);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = await res.json();
    const all = data.models || [];
    const installedVisionModels = detectVisionModels(all);
    const recommendedModel = pickRecommendedModel(installedVisionModels);
    return {
      ...base,
      ok: installedVisionModels.length > 0,
      reachable: true,
      installedVisionModels,
      allModels: all.map((m) => m.name),
      recommendedModel,
      ready: installedVisionModels.length > 0,
      hint: installedVisionModels.length
        ? `Vision ready hai. Default model: ${recommendedModel}. OCR/document ke liye qwen2.5vl:7b try karo (agar installed ho).`
        : `Ollama chal raha hai lekin koi vision model installed nahi. Chalao: ${pullCommandFor('gemma3:4b')}`,
    };
  } catch (e) {
    return {
      ...base,
      ok: false,
      reachable: false,
      installedVisionModels: [],
      allModels: [],
      recommendedModel: DEFAULT_VISION_MODEL,
      ready: false,
      error: String((e && e.message) || e),
      hint: `Ollama chal nahi raha (${OLLAMA_URL}). Mac par: brew install ollama, phir \`ollama serve\` aur \`${pullCommandFor('gemma3:4b')}\`.`,
    };
  }
}

/* ---------------- Image load + validation ---------------- */

const FORMAT_BY_MAGIC = [
  { format: 'png', mime: 'image/png', test: (b) => b.length > 8 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47 },
  { format: 'jpg', mime: 'image/jpeg', test: (b) => b.length > 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff },
  {
    format: 'webp', mime: 'image/webp',
    test: (b) => b.length > 12 && b.toString('ascii', 0, 4) === 'RIFF' && b.toString('ascii', 8, 12) === 'WEBP',
  },
];

function sniffFormat(buf) {
  const hit = FORMAT_BY_MAGIC.find((f) => f.test(buf));
  return hit ? { format: hit.format, mime: hit.mime } : null;
}

/** Buffer validate karo: size limit + sirf png/jpg/webp (magic bytes se, extension par bharosa nahi). */
function validateImageBuffer(buf) {
  if (!buf || !buf.length) {
    throw makeError('Image khaali hai. Ek png/jpg/webp photo bhejo.', 'IMAGE_EMPTY', 400);
  }
  if (buf.length > MAX_IMAGE_BYTES) {
    throw makeError(
      `Image bahut badi hai (${(buf.length / 1048576).toFixed(1)}MB, limit ${MAX_IMAGE_BYTES / 1048576}MB). ` +
      'Photo ko chhota/compress karke bhejo, ya VISION_MAX_IMAGE_MB badhao.',
      'IMAGE_TOO_LARGE', 413);
  }
  const sniffed = sniffFormat(buf);
  if (!sniffed) {
    throw makeError(
      'Ye format support nahi hai. Sirf PNG, JPG ya WebP image bhejo ' +
      '(GIF/HEIC/BMP ko pehle JPG/PNG me convert karo).',
      'IMAGE_FORMAT_UNSUPPORTED', 400);
  }
  return sniffed;
}

function decodeBase64Image(input) {
  let s = String(input || '').trim();
  const dataUrl = s.match(/^data:image\/[\w.+-]+;base64,(.*)$/s);
  if (dataUrl) s = dataUrl[1];
  s = s.replace(/\s+/g, '');
  if (!s || !/^[A-Za-z0-9+/]+={0,2}$/.test(s) || s.length % 4 === 1) {
    throw makeError('imageBase64 sahi base64 nahi lag raha. Photo dobara bhejo.', 'IMAGE_BASE64_INVALID', 400);
  }
  return Buffer.from(s, 'base64');
}

/** Badi image ko ffmpeg se max-dimension tak chhota karo. Fail ho to original hi use hoga. */
async function maybeResize(buf, format, opts) {
  const wantResize = opts.autoResize !== false && buf.length > RESIZE_ABOVE_BYTES;
  if (!wantResize) return { buf, format, mime: sniffFormat(buf).mime, resized: false };
  const maxDim = Number(opts.maxDimension) || MAX_DIMENSION;
  const tmpDir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'myai-vision-'));
  const inFile = path.join(tmpDir, `in.${format}`);
  const outFile = path.join(tmpDir, 'out.jpg');
  try {
    await fs.promises.writeFile(inFile, buf);
    await execFileP('ffmpeg', [
      '-y', '-i', inFile,
      '-vf', `scale='min(${maxDim},iw)':-2`,
      '-q:v', '3', outFile,
    ], { timeout: 60000 });
    const out = await fs.promises.readFile(outFile);
    if (out.length && out.length < buf.length) {
      return { buf: out, format: 'jpg', mime: 'image/jpeg', resized: true };
    }
    return { buf, format, mime: sniffFormat(buf).mime, resized: false };
  } catch (_) {
    // ffmpeg nahi hai ya fail hua — original image se kaam chalao, error mat do.
    return { buf, format, mime: sniffFormat(buf).mime, resized: false };
  } finally {
    fs.promises.rm(tmpDir, { recursive: true, force: true }).catch(() => {});
  }
}

/**
 * opts se image buffer nikalo. Accept karta hai:
 *  imageFile / file / path (disk path), imageBase64 / base64, ya image
 *  (image agar existing file path hai to file, warna base64/data-URL samjha jayega).
 */
async function loadImage(opts) {
  const filePath = opts.imageFile || opts.file || opts.path ||
    (opts.image && typeof opts.image === 'string' && fs.existsSync(opts.image) ? opts.image : null);
  let buf;
  let source;
  if (filePath) {
    try {
      buf = await fs.promises.readFile(filePath);
    } catch (e) {
      throw makeError(`Image file padh nahi paya: ${filePath} (${e.code || e.message})`, 'IMAGE_FILE_NOT_FOUND', 400);
    }
    source = filePath;
  } else {
    const b64 = opts.imageBase64 || opts.base64 || opts.image;
    if (!b64) {
      throw makeError('Image nahi mili. imageFile (path) ya imageBase64 bhejo.', 'IMAGE_MISSING', 400);
    }
    buf = decodeBase64Image(b64);
    source = 'base64';
  }
  const { format } = validateImageBuffer(buf);
  const originalBytes = buf.length;
  const resized = await maybeResize(buf, format, opts);
  return {
    base64: resized.buf.toString('base64'),
    format: resized.format,
    mime: resized.mime,
    bytes: resized.buf.length,
    originalBytes,
    resized: resized.resized,
    source,
  };
}

/* ---------------- Mode prompt templates ---------------- */

function languageInstruction(opts) {
  const lang = String(opts.language || opts.replyLanguage || (opts.hindi === false ? 'english' : 'hinglish')).toLowerCase();
  if (lang === 'english' || lang === 'en') return 'Reply in simple, clear English.';
  if (lang === 'hindi' || lang === 'hi') return 'Jawab Hindi me do (Devanagari script), saaf aur asaan shabdon me.';
  return 'Jawab Hindi/Hinglish me do (Roman script), saaf aur kaam ka. Technical shabd English me chalenge.';
}

const MODES = {
  describe: {
    label: 'Photo describe karo',
    temperature: 0.4,
    build: (prompt) => [
      'Is photo ko detail me describe karo: kya-kya dikh raha hai, log/jagah/cheezein, rang, roshni, mahaul.',
      'Photo me koi text/board dikhe to woh bhi padh kar batao.',
      'Jo saaf nahi dikh raha, uska andaza mat lagao — "saaf nahi dikh raha" bol do.',
      prompt ? `User ka khaas sawaal: ${prompt}` : '',
    ].filter(Boolean).join('\n'),
  },
  ocr: {
    label: 'Photo se text nikalo (OCR)',
    temperature: 0.1,
    build: (prompt) => [
      'Is image me jo bhi text hai, use bilkul waise hi likho jaise dikh raha hai — line by line, order same rakho.',
      'Hindi (Devanagari) aur English dono text padho. Table ho to table ki tarah rows me likho.',
      'Jo shabd saaf na padhe, wahan [unclear] likho, khud se shabd mat banao.',
      'Sirf text do, extra explanation nahi.',
      prompt ? `Khaas dhyaan do: ${prompt}` : '',
    ].filter(Boolean).join('\n'),
  },
  question: {
    label: 'Photo par sawaal ka jawab',
    temperature: 0.4,
    build: (prompt) => prompt || 'Is photo me kya hai? Detail me batao.',
  },
  'error-explain': {
    label: 'Error screenshot samjhao',
    temperature: 0.2,
    build: (prompt) => [
      'Ye ek error/code ka screenshot hai. Ise padho aur samjhao:',
      '1) Error exactly kya hai (error message jaisa dikhe waisa quote karo)',
      '2) Wajah kya ho sakti hai',
      '3) Fix ke steps, order me — code badalna ho to sahi code snippet do',
      'Screenshot me jo code dikh raha hai, use dhyaan se padho. Jo na dikhe, invent mat karo.',
      prompt ? `User ka context: ${prompt}` : '',
    ].filter(Boolean).join('\n'),
  },
  'thumbnail-review': {
    label: 'YouTube thumbnail review',
    temperature: 0.5,
    build: (prompt) => [
      'Tum ek YouTube thumbnail expert ho. Is thumbnail ko review karo, jaise ek viewer mobile par chhoti screen me dekhega:',
      '1) Score: 10 me se kitne, ek line wajah ke saath',
      '2) Text: padha ja raha hai kya? Kitne shabd hain, size/contrast theek hai?',
      '3) Chehra/expression aur main subject: turant nazar jaati hai kya?',
      '4) Rang aur clutter: background saaf hai ya bheed hai?',
      '5) Curiosity: click karne ka mann karega kya, kyun?',
      '6) Top 3 fix, priority order me — exact batao kya badlo',
      '7) Is thumbnail ke saath 2 behtar title sujhav (Hindi/Hinglish, chhote aur hook wale)',
      prompt ? `Video ka topic/context: ${prompt}` : '',
    ].filter(Boolean).join('\n'),
  },
  'image-to-prompt': {
    label: 'Photo se AI image prompt banao',
    temperature: 0.5,
    build: (prompt) => [
      'Is image ko dekh kar ek AI image generation prompt banao (ComfyUI/SDXL/Flux ke liye), taaki aisi hi image dobara ban sake.',
      'Format exactly aisa rakho:',
      'PROMPT: <English me ek detail prompt — subject, jagah, kapde/cheezein, style, lighting, camera angle, rang, mahaul>',
      'NEGATIVE PROMPT: <English me — blurry, distorted, watermark, text, low quality jaisi cheezein jo nahi chahiye>',
      'SETTINGS HINT: <aspect ratio aur style ki ek line>',
      'Prompt English me hi rakho (image models English best samajhte hain). Upar-neeche ki chhoti note Hinglish me chalegi.',
      prompt ? `User chahta hai: ${prompt}` : '',
    ].filter(Boolean).join('\n'),
  },
  document: {
    label: 'Document/photo samjhao',
    temperature: 0.2,
    build: (prompt) => [
      'Ye ek document ki photo/scan hai. Ise padho aur batao:',
      '1) Document kya hai aur kis kaam ka hai (1-2 line)',
      '2) Main points bullet me',
      '3) Important details: naam, tareekh, rakam, number — jo dikhe wahi, andaza nahi',
      '4) Table ho to uski main rows saaf likho',
      '5) Agar kuch action lena hai (payment, reply, deadline) to woh alag se batao',
      'Jo text saaf na padhe, wahan [unclear] likho.',
      prompt ? `User ka khaas sawaal: ${prompt}` : '',
    ].filter(Boolean).join('\n'),
  },
};

function buildModePrompt(mode, prompt, opts = {}) {
  const def = MODES[mode];
  if (!def) {
    throw makeError(
      `Mode "${mode}" nahi hai. Available modes: ${Object.keys(MODES).join(', ')}`,
      'MODE_INVALID', 400);
  }
  return `${def.build(prompt ? String(prompt).trim() : '')}\n\n${languageInstruction(opts)}`;
}

/* ---------------- Engines: Ollama offline / Gemini online (opt-in) ---------------- */

async function ollamaVisionChat({ model, promptText, imagesBase64, temperature, timeoutMs }) {
  let res;
  try {
    res = await fetchWithTimeout(`${OLLAMA_URL}/api/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model,
        stream: false,
        messages: [
          {
            role: 'system',
            content: 'Tum Amin ke offline vision assistant ho. Photo dhyaan se dekho, sirf jo dikhe wahi bolo, invent mat karo.',
          },
          { role: 'user', content: promptText, images: imagesBase64 },
        ],
        options: { temperature: temperature != null ? temperature : 0.4, num_predict: 1200 },
      }),
    }, timeoutMs || TIMEOUT_MS);
  } catch (e) {
    if (e && e.name === 'AbortError') {
      throw makeError(
        `Vision model ne ${Math.round((timeoutMs || TIMEOUT_MS) / 1000)}s me jawab nahi diya. ` +
        'Pehli baar model load slow hota hai — dobara try karo, ya halka gemma3:4b use karo.',
        'VISION_TIMEOUT', 504);
    }
    throw makeError(
      `Ollama se connect nahi ho paya (${OLLAMA_URL}). Mac par \`ollama serve\` chalao, phir \`${pullCommandFor(model)}\`.`,
      'OLLAMA_UNREACHABLE', 503, { pullCommand: pullCommandFor(model) });
  }
  const text = await res.text();
  let data = null;
  try { data = JSON.parse(text); } catch (_) { /* plain text error */ }
  if (!res.ok) {
    const msg = (data && data.error) || text.slice(0, 300);
    if (res.status === 404 || /not found/i.test(msg)) {
      throw makeError(
        `Vision model "${model}" installed nahi hai. Chalao: ${pullCommandFor(model)}`,
        'MODEL_MISSING', 404, { pullCommand: pullCommandFor(model), model });
    }
    throw makeError(`Ollama vision error (HTTP ${res.status}): ${msg}`, 'OLLAMA_ERROR', 502);
  }
  const reply = data && data.message && data.message.content ? data.message.content.trim() : '';
  if (!reply) {
    throw makeError('Vision model ne khaali jawab diya. Dobara try karo ya dusra model chuno.', 'VISION_EMPTY_REPLY', 502);
  }
  return reply;
}

/**
 * Online Gemini — SIRF explicit opt-in par. Caller ne yahan tak pahunchne se
 * pehle hi check kar liya hota hai: GEMINI_API_KEY set hai AUR useOnlineGemini===true.
 * Key header me jaati hai (URL me nahi), kabhi log/result me nahi aati.
 */
async function geminiVisionChat({ promptText, images, model, timeoutMs }) {
  const apiKey = process.env.GEMINI_API_KEY;
  const useModel = model && !/gemma|qwen|llava|minicpm/i.test(model) ? model : GEMINI_MODEL;
  let res;
  try {
    res = await fetchWithTimeout(
      `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(useModel)}:generateContent`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-goog-api-key': apiKey },
        body: JSON.stringify({
          contents: [{
            parts: [
              { text: promptText },
              ...images.map((img) => ({ inline_data: { mime_type: img.mime, data: img.base64 } })),
            ],
          }],
        }),
      },
      timeoutMs || 120000);
  } catch (e) {
    throw makeError(`Online Gemini se connect nahi ho paya: ${String((e && e.message) || e)}`, 'GEMINI_UNREACHABLE', 502);
  }
  const text = await res.text();
  let data = null;
  try { data = JSON.parse(text); } catch (_) { /* ignore */ }
  if (!res.ok) {
    const msg = (data && data.error && data.error.message) || text.slice(0, 300);
    throw makeError(`Online Gemini error (HTTP ${res.status}): ${msg}`, 'GEMINI_ERROR', 502);
  }
  const parts = data && data.candidates && data.candidates[0] &&
    data.candidates[0].content && data.candidates[0].content.parts;
  const reply = Array.isArray(parts) ? parts.map((p) => p.text || '').join('').trim() : '';
  if (!reply) throw makeError('Online Gemini ne khaali jawab diya.', 'GEMINI_EMPTY_REPLY', 502);
  return { reply, model: useModel };
}

/** Model final karo: user ka diya model validate, warna installed me se best. */
async function resolveModel(requestedModel) {
  const st = await status();
  if (!st.reachable) {
    throw makeError(
      `Ollama chal nahi raha (${OLLAMA_URL}). Mac par \`ollama serve\` chalao, phir \`${pullCommandFor(requestedModel)}\`.`,
      'OLLAMA_UNREACHABLE', 503, { pullCommand: pullCommandFor(requestedModel) });
  }
  if (requestedModel) {
    const installed = st.allModels.includes(requestedModel) ||
      st.allModels.some((n) => n === `${requestedModel}:latest`);
    if (!installed) {
      throw makeError(
        `Vision model "${requestedModel}" installed nahi hai. Chalao: ${pullCommandFor(requestedModel)}` +
        (st.installedVisionModels.length
          ? ` Ya installed model use karo: ${st.installedVisionModels.map((m) => m.name).join(', ')}`
          : ''),
        'MODEL_MISSING', 404, { pullCommand: pullCommandFor(requestedModel), model: requestedModel });
    }
    return requestedModel;
  }
  if (!st.installedVisionModels.length) {
    throw makeError(
      `Koi vision model installed nahi hai. Chalao: ${pullCommandFor(DEFAULT_VISION_MODEL)}`,
      'MODEL_MISSING', 404, { pullCommand: pullCommandFor(DEFAULT_VISION_MODEL), model: DEFAULT_VISION_MODEL });
  }
  return st.recommendedModel;
}

/* ---------------- Main: analyzeImage ---------------- */

/**
 * Ek image analyze karo.
 * opts: { imageFile|imageBase64|image, prompt, question, model, mode,
 *         language: 'hinglish'|'hindi'|'english', useOnlineGemini (default false),
 *         autoResize, maxDimension, timeoutMs }
 * Return: { ok, engine: 'ollama-offline'|'gemini-online', model, mode,
 *           text, reply (dono same, UI compat), promptUsed, image:{...}, durationMs }
 */
async function analyzeImage(opts = {}) {
  const started = Date.now();
  const prompt = opts.prompt || opts.question || '';
  const mode = opts.mode || (prompt ? 'question' : 'describe');
  const promptText = buildModePrompt(mode, prompt, opts);
  const image = await loadImage(opts);
  const temperature = MODES[mode].temperature;

  // Online Gemini: double gate — env key AUR explicit opt-in. Warna kabhi call nahi.
  if (opts.useOnlineGemini === true) {
    if (!process.env.GEMINI_API_KEY) {
      throw makeError(
        'Online Gemini manga gaya lekin GEMINI_API_KEY set nahi hai, isliye online call nahi ki. ' +
        'Offline chalane ke liye useOnlineGemini hata do (gemma3:4b local chalega). ' +
        'Online chahiye to backend env me GEMINI_API_KEY set karo.',
        'GEMINI_KEY_MISSING', 400);
    }
    const { reply, model } = await geminiVisionChat({
      promptText, images: [image], model: opts.model, timeoutMs: opts.timeoutMs,
    });
    return {
      ok: true, engine: 'gemini-online', model, mode,
      text: reply, reply, promptUsed: promptText,
      image: { format: image.format, bytes: image.bytes, originalBytes: image.originalBytes, resized: image.resized },
      durationMs: Date.now() - started,
      warning: 'Ye jawab ONLINE Gemini se aaya hai — photo Google ko gayi. Default offline ke liye useOnlineGemini band rakho.',
    };
  }

  const model = opts.skipModelCheck ? (opts.model || DEFAULT_VISION_MODEL) : await resolveModel(opts.model);
  const reply = await ollamaVisionChat({
    model, promptText, imagesBase64: [image.base64], temperature, timeoutMs: opts.timeoutMs,
  });
  return {
    ok: true, engine: 'ollama-offline', model, mode,
    text: reply, reply, promptUsed: promptText,
    image: { format: image.format, bytes: image.bytes, originalBytes: image.originalBytes, resized: image.resized },
    durationMs: Date.now() - started,
  };
}

/** Error screenshot wrapper — codeContext ke saath error-explain mode. */
async function screenshotError(opts = {}) {
  const context = [
    opts.codeContext ? `Code context:\n${String(opts.codeContext).slice(0, 6000)}` : '',
    opts.prompt || opts.question || '',
  ].filter(Boolean).join('\n\n');
  return analyzeImage({ ...opts, mode: 'error-explain', prompt: context });
}

/* ---------------- Video frames ---------------- */

async function probeDurationSec(videoFile) {
  try {
    const { stdout } = await execFileP('ffprobe', [
      '-v', 'error', '-show_entries', 'format=duration',
      '-of', 'default=noprint_wrappers=1:nokey=1', videoFile,
    ], { timeout: 30000 });
    const sec = parseFloat(String(stdout).trim());
    return Number.isFinite(sec) && sec > 0 ? sec : null;
  } catch (_) {
    return null;
  }
}

/**
 * Video se evenly-spaced frames nikalo (ffmpeg). Exported hai taaki parent/test
 * bina model ke bhi frame extraction check kar sake.
 * opts: { videoFile|file, frames=4 (1-12), outDir, width=768 }
 * Return: { videoFile, durationSec, outDir, frames: [{index, timeSec, file}] }
 * Note: outDir na do to temp folder banta hai — caller ko khud saaf karna hai
 * (analyzeVideoFrames apne temp frames khud saaf kar deta hai).
 */
async function extractFrames(opts = {}) {
  if (typeof opts === 'string') opts = { videoFile: opts };
  const videoFile = opts.videoFile || opts.file || opts.path;
  if (!videoFile) throw makeError('videoFile nahi mila.', 'VIDEO_MISSING', 400);
  if (!fs.existsSync(videoFile)) {
    throw makeError(`Video file nahi mili: ${videoFile}`, 'VIDEO_NOT_FOUND', 400);
  }
  if (!(await ffmpegAvailable())) {
    throw makeError('FFmpeg nahi mila — Mac par: brew install ffmpeg', 'FFMPEG_MISSING', 503);
  }
  const count = Math.min(12, Math.max(1, Math.round(Number(opts.frames) || 4)));
  const width = Math.min(1280, Math.max(320, Number(opts.width) || 768));
  const outDir = opts.outDir || await fs.promises.mkdtemp(path.join(os.tmpdir(), 'myai-vision-frames-'));
  await fs.promises.mkdir(outDir, { recursive: true });
  const durationSec = await probeDurationSec(videoFile);

  const frames = [];
  for (let i = 0; i < count; i++) {
    // Pehle/aakhri frame ke black hone se bachne ke liye beech ke points lo.
    const timeSec = durationSec ? (durationSec * (i + 0.5)) / count : i * 2;
    const file = path.join(outDir, `frame-${String(i + 1).padStart(2, '0')}.jpg`);
    try {
      await execFileP('ffmpeg', [
        '-y', '-ss', timeSec.toFixed(2), '-i', videoFile,
        '-frames:v', '1', '-vf', `scale='min(${width},iw)':-2`,
        '-q:v', '3', file,
      ], { timeout: 60000 });
    } catch (e) {
      throw makeError(
        `Frame ${i + 1} nikal nahi paya (${timeSec.toFixed(1)}s par). Video file sahi hai kya? ${String(e.message || e).slice(0, 200)}`,
        'FRAME_EXTRACT_FAILED', 500);
    }
    if (!fs.existsSync(file) || fs.statSync(file).size === 0) {
      throw makeError(`Frame ${i + 1} khaali aaya — video chhota/corrupt ho sakta hai.`, 'FRAME_EXTRACT_FAILED', 500);
    }
    frames.push({ index: i + 1, timeSec: Math.round(timeSec * 10) / 10, file });
  }
  return { videoFile, durationSec, outDir, frames };
}

/** Frames ko ek grid (contact sheet) image me jodo — ek hi model call ke liye. */
async function makeContactSheet(frames, outDir) {
  const n = frames.length;
  const cols = n <= 2 ? n : n <= 4 ? 2 : 3;
  const rows = Math.ceil(n / cols);
  const outFile = path.join(outDir, 'contact-sheet.jpg');
  if (n === 1) return frames[0].file;
  // Har frame same height par scale karke xstack grid banao.
  const inputs = frames.flatMap((f) => ['-i', f.file]);
  const scales = frames.map((_, i) => `[${i}:v]scale=512:288:force_original_aspect_ratio=decrease,pad=512:288:(ow-iw)/2:(oh-ih)/2[v${i}]`).join(';');
  const layout = frames.map((_, i) => `${(i % cols) * 512}_${Math.floor(i / cols) * 288}`).join('|');
  const filter = `${scales};${frames.map((_, i) => `[v${i}]`).join('')}xstack=inputs=${n}:layout=${layout}[out]`;
  await execFileP('ffmpeg', [
    '-y', ...inputs, '-filter_complex', filter, '-map', '[out]',
    '-frames:v', '1', '-q:v', '3', outFile,
  ], { timeout: 60000 });
  if (!fs.existsSync(outFile) || fs.statSync(outFile).size === 0) {
    throw new Error('contact sheet khaali aayi');
  }
  return { file: outFile, cols, rows };
}

/**
 * Video ke frames analyze karo — live video pipeline ke liye scene-match summary.
 * Default: contact sheet (grid) bana kar EK model call. contactSheet:false par
 * saare frames ek hi call me images[] ki tarah jaate hain.
 * opts: { videoFile, frames=4, prompt, model, language, useOnlineGemini,
 *         contactSheet=true, keepFrames=false, outDir, timeoutMs }
 */
async function analyzeVideoFrames(opts = {}) {
  const started = Date.now();
  const extracted = await extractFrames(opts);
  const { frames, outDir, durationSec } = extracted;
  const keep = Boolean(opts.keepFrames || opts.outDir);
  try {
    const timeList = frames.map((f) => `Frame ${f.index}: ${f.timeSec}s`).join(', ');
    const promptText = [
      `Ye ek video ke ${frames.length} frames hain, time order me (${timeList}).`,
      'Grid/contact-sheet ho to left-se-right, upar-se-neeche padho.',
      'Scene-match summary do:',
      '1) Har frame me kya dikh raha hai (frame number + time ke saath, ek-ek line)',
      '2) Poori video ka main subject/action aur mahaul',
      '3) Scenes match karte hain kya — jagah/roshni/subject me continuity hai ya koi frame alag/ajeeb lag raha hai?',
      '4) Thumbnail ke liye sabse best frame kaun sa hai aur kyun?',
      '5) Is video ke liye ek Hindi/Hinglish title + ek hook line sujhav',
      'Aakhir me ek JSON block do, exactly is shape me:',
      '{"scenes":[{"frame":1,"timeSec":0,"description":"..."}],"mainSubject":"...","mood":"...","continuity":"match|mixed|mismatch","bestThumbnailFrame":1,"suggestedTitle":"..."}',
      opts.prompt ? `User ka khaas sawaal: ${opts.prompt}` : '',
      '',
      languageInstruction(opts),
    ].filter(Boolean).join('\n');

    let images;
    let contactSheetFile = null;
    if (opts.contactSheet !== false) {
      try {
        const sheet = await makeContactSheet(frames, outDir);
        contactSheetFile = typeof sheet === 'string' ? sheet : sheet.file;
        images = [await loadImage({ imageFile: contactSheetFile, autoResize: false })];
      } catch (_) {
        images = null; // sheet fail — neeche multi-image fallback chalega
      }
    }
    if (!images) {
      images = [];
      for (const f of frames) images.push(await loadImage({ imageFile: f.file, autoResize: false }));
    }

    let result;
    if (opts.useOnlineGemini === true) {
      if (!process.env.GEMINI_API_KEY) {
        throw makeError(
          'Online Gemini manga gaya lekin GEMINI_API_KEY set nahi hai, isliye online call nahi ki. ' +
          'Offline ke liye useOnlineGemini hata do.',
          'GEMINI_KEY_MISSING', 400);
      }
      const { reply, model } = await geminiVisionChat({
        promptText, images, model: opts.model, timeoutMs: opts.timeoutMs,
      });
      result = { engine: 'gemini-online', model, text: reply, reply };
    } else {
      const model = opts.skipModelCheck ? (opts.model || DEFAULT_VISION_MODEL) : await resolveModel(opts.model);
      const reply = await ollamaVisionChat({
        model, promptText, imagesBase64: images.map((i) => i.base64),
        temperature: 0.4, timeoutMs: opts.timeoutMs,
      });
      result = { engine: 'ollama-offline', model, text: reply, reply };
    }

    return {
      ok: true,
      ...result,
      mode: 'video-frames',
      videoFile: extracted.videoFile,
      durationSec,
      frames: frames.map((f) => ({ index: f.index, timeSec: f.timeSec, file: keep ? f.file : null })),
      framesKept: keep,
      contactSheet: keep ? contactSheetFile : null,
      imageCountSent: images.length,
      promptUsed: promptText,
      durationMs: Date.now() - started,
    };
  } catch (e) {
    e.frames = frames.map((f) => ({ index: f.index, timeSec: f.timeSec }));
    throw e;
  } finally {
    if (!keep) fs.promises.rm(outDir, { recursive: true, force: true }).catch(() => {});
  }
}

module.exports = {
  status,
  analyzeImage,
  analyzeVideoFrames,
  extractFrames,
  screenshotError,
  // Helpers parent/test ke liye:
  detectVisionModels,
  buildModePrompt,
  pullCommandFor,
  MODES,
  VISION_MODEL_CATALOG,
  DEFAULT_VISION_MODEL,
  RAM_CAUTION,
};
