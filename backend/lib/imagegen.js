'use strict';
/**
 * myai image generation — ComfyUI (localhost:8188) + SDXL Turbo, poora local.
 * Koi paid API nahi. ComfyUI band ho to 503-style object milta hai setup steps ke saath,
 * crash nahi. Optional fallback: scripts/diffusers_image.py (MPS) engine:'diffusers' se.
 * Images: assets/generated/ + saath me .json metadata (prompt, seed, source).
 *
 * Parent (server.js) ko wire karna hai:
 *   GET  /image/status    -> status()
 *   POST /image/generate  {topic?|prompt?, negative?, width?, height?, steps?, seed?,
 *                          checkpoint?, engine?:'comfyui'|'diffusers'} -> generateImage()
 *   (generateImage ok:false + status:503 de to wahi HTTP code se bhej do)
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { execFile } = require('child_process');
const { promisify } = require('util');
const execFileP = promisify(execFile);
const { ROOT } = require('./store');
const ollama = require('./ollama');
const { slugify } = require('./assets');

const COMFY_URL = (process.env.COMFYUI_URL || 'http://127.0.0.1:8188').replace(/\/$/, '');
const GENERATED_DIR = process.env.MYAI_GENERATED_DIR || path.join(ROOT, 'assets', 'generated');
const WORKFLOW_FILE = path.join(__dirname, '..', 'workflows', 'sdxl-turbo.json');
const DEFAULT_CHECKPOINT = process.env.COMFYUI_CHECKPOINT || 'sd_xl_turbo_1.0_fp16.safetensors';
const DEFAULT_NEGATIVE = 'cartoon, anime, fantasy, sci-fi, distorted faces, bad anatomy, warped architecture, ' +
  'duplicated objects, text, watermark, logo, captions, blurry, low resolution, oversaturated, unrealistic colors';

const SETUP_STEPS = [
  '1. ComfyUI install karo (ek baar online): github.com/comfyanonymous/ComfyUI — ya Mac app comfy.org se. M4 16GB par chalega.',
  `2. SDXL Turbo checkpoint download karke ComfyUI/models/checkpoints/ me rakho: ${DEFAULT_CHECKPOINT} (huggingface.co/stabilityai/sdxl-turbo).`,
  '3. ComfyUI chalao: python main.py --listen 127.0.0.1 --port 8188  (ya app kholo).',
  '4. Browser me http://127.0.0.1:8188 khulna chahiye. Uske baad sab offline hai — myai yahin se image banayega.',
  'Alternative (bina ComfyUI): POST /image/generate {"engine":"diffusers",...} — pehle: python3 -m pip install --user torch diffusers transformers accelerate safetensors'
];

const RECOMMENDED_CHECKPOINTS = [
  { name: 'sd_xl_turbo_1.0_fp16.safetensors', label: 'SDXL Turbo (recommended, myai workflow isi ke liye hai)',
    sizeGB: 6.9, ram: 'M4 16GB par 1024px, 1-4 steps — sabse tez achhi quality',
    licence: 'Stability AI Community Licence — shartein huggingface.co/stabilityai/sdxl-turbo par padh lo',
    url: 'https://huggingface.co/stabilityai/sdxl-turbo/resolve/main/sd_xl_turbo_1.0_fp16.safetensors' },
  { name: 'v1-5-pruned-emaonly.safetensors', label: 'SD 1.5 (halka option)',
    sizeGB: 4.3, ram: 'M4 16GB par halka, 512-768px best, quality SDXL se kam',
    licence: 'CreativeML Open RAIL-M — shartein model page par padh lo',
    url: 'https://huggingface.co/runwayml/stable-diffusion-v1-5/resolve/main/v1-5-pruned-emaonly.safetensors' },
];
function comfyDirs() {
  const dirs = [];
  if (process.env.COMFYUI_DIR) dirs.push(process.env.COMFYUI_DIR);
  dirs.push(path.join(os.homedir(), 'ComfyUI'));
  return [...new Set(dirs)];
}
function localCheckpoints() {
  for (const dir of comfyDirs()) {
    const ck = path.join(dir, 'models', 'checkpoints');
    try {
      const files = fs.readdirSync(ck).filter(f => /\.(safetensors|ckpt)$/i.test(f));
      return { dir, checkpointDir: ck, exists: true, checkpoints: files };
    } catch (_) { /* agla candidate */ }
  }
  const dir = comfyDirs()[0];
  return { dir, checkpointDir: path.join(dir, 'models', 'checkpoints'), exists: false, checkpoints: [] };
}
function checkpointSetup(local) {
  return [
    'Checkpoint nahi hai — image generation ke liye ek model download karna hoga (ek baar, phir offline).',
    'Recommended: SDXL Turbo ~6.9GB (M4 16GB theek). Halka: SD 1.5 ~4.3GB.',
    'Asaan: bash setup.sh — ComfyUI checkpoint download ka option dega (resume ke saath).',
    `Manual: mkdir -p "${local.checkpointDir}" && cd "${local.checkpointDir}" && curl -L -C - -O ${RECOMMENDED_CHECKPOINTS[0].url}`,
    'Download ke baad ComfyUI restart karo, phir Health tab me checkpoint dikhega.',
    'Licence: SDXL Turbo = Stability AI Community Licence, SD1.5 = CreativeML Open RAIL-M — model page par shartein padh lo.',
  ];
}

async function fetchWithTimeout(url, options = {}, timeoutMs = 5000, fetchImpl) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try { return await (fetchImpl || fetch)(url, { ...options, signal: ctrl.signal }); }
  finally { clearTimeout(timer); }
}

async function status(opts = {}) {
  const url = opts.comfyUrl || COMFY_URL;
  const local = localCheckpoints();
  let apiCheckpoints = null;
  try {
    const res = await fetchWithTimeout(`${url}/system_stats`, {}, opts.timeoutMs || 3000, opts.fetchImpl);
    if (!res.ok) throw new Error('HTTP ' + res.status);
    const stats = await res.json().catch(() => ({}));
    try {
      const oi = await fetchWithTimeout(`${url}/object_info/CheckpointLoaderSimple`, {}, opts.timeoutMs || 3000, opts.fetchImpl);
      if (oi.ok) { const j = await oi.json().catch(() => ({}));
        apiCheckpoints = (((j.CheckpointLoaderSimple || {}).input || {}).required || {}).ckpt_name?.[0] || null; }
    } catch (_) { /* API list na mile to local folder hi sach hai */ }
    const checkpoints = (apiCheckpoints && apiCheckpoints.length) ? apiCheckpoints : local.checkpoints;
    const has = checkpoints.length > 0;
    return { ok: has, reachable: true, url, engine: 'comfyui',
      checkpoint: has ? (checkpoints.includes(DEFAULT_CHECKPOINT) ? DEFAULT_CHECKPOINT : checkpoints[0]) : null,
      checkpoints, checkpointAvailable: has,
      checkpointDir: local.checkpointDir, comfyDir: local.dir,
      recommended: RECOMMENDED_CHECKPOINTS,
      system: stats.system || null, devices: (stats.devices || []).map(d => d.name || d.type),
      status: has ? `✅ ComfyUI ready — checkpoint: ${checkpoints.join(', ')}`
        : '⚠️ ComfyUI chal raha hai par checkpoint nahi hai — image nahi banegi, pehle model download karo (setup.sh)',
      note: has ? 'ComfyUI chal raha hai. Offline image banegi.' : 'Checkpoint nahi hai.',
      ...(has ? {} : { setup: checkpointSetup(local) }) };
  } catch (e) {
    const has = local.checkpoints.length > 0;
    return { ok: false, reachable: false, status: 503, url, engine: 'comfyui',
      checkpoint: has ? local.checkpoints[0] : null, checkpoints: local.checkpoints,
      checkpointAvailable: has, checkpointDir: local.checkpointDir, comfyDir: local.dir,
      recommended: RECOMMENDED_CHECKPOINTS,
      statusText: has ? '⚠️ ComfyUI band hai, par checkpoint maujood hai — ComfyUI chalao'
        : '❌ Checkpoint nahi hai aur ComfyUI bhi band hai — pehle setup.sh se checkpoint download karo',
      error: `ComfyUI ${url} par nahi mila (${e.message || e}). Image generation abhi band hai, baaki myai chal raha hai.`,
      setup: has ? SETUP_STEPS : checkpointSetup(local) };
  }
}

/* ---------------- workflow ---------------- */
// workflows/sdxl-turbo.json template load karke node class_type se patch karta hai;
// file na mile to built-in wahi structure. Return: ComfyUI API-format prompt object.
function buildWorkflow(opts = {}) {
  let wf;
  try { wf = JSON.parse(fs.readFileSync(WORKFLOW_FILE, 'utf8')); delete wf._comment; }
  catch (_) { wf = builtInWorkflow(); }
  const byClass = {};
  for (const node of Object.values(wf)) (byClass[node.class_type] = byClass[node.class_type] || []).push(node);
  const [pos, neg] = byClass.CLIPTextEncode || [];
  if (byClass.CheckpointLoaderSimple) byClass.CheckpointLoaderSimple[0].inputs.ckpt_name = opts.checkpoint || DEFAULT_CHECKPOINT;
  if (byClass.EmptyLatentImage) Object.assign(byClass.EmptyLatentImage[0].inputs,
    { width: clampSize(opts.width || 1024), height: clampSize(opts.height || 1024), batch_size: 1 });
  if (pos) pos.inputs.text = opts.prompt || pos.inputs.text;
  if (neg) neg.inputs.text = opts.negative != null ? opts.negative : DEFAULT_NEGATIVE;
  if (byClass.KSampler) Object.assign(byClass.KSampler[0].inputs, {
    seed: opts.seed != null ? opts.seed : Math.floor(Math.random() * 2 ** 31),
    steps: Math.max(1, Math.min(opts.steps || 4, 12)), // Turbo: 1-4 kaafi, zyada = time barbaad
    cfg: opts.cfg != null ? opts.cfg : 1.0,
  });
  if (byClass.SaveImage) byClass.SaveImage[0].inputs.filename_prefix = 'myai';
  return wf;
}
function clampSize(n) { return Math.max(256, Math.min(1536, Math.round(n / 8) * 8)); } // M4 16GB suraksha
function builtInWorkflow() {
  return {
    '4': { class_type: 'CheckpointLoaderSimple', inputs: { ckpt_name: DEFAULT_CHECKPOINT } },
    '5': { class_type: 'EmptyLatentImage', inputs: { width: 1024, height: 1024, batch_size: 1 } },
    '6': { class_type: 'CLIPTextEncode', inputs: { text: '', clip: ['4', 1] } },
    '7': { class_type: 'CLIPTextEncode', inputs: { text: DEFAULT_NEGATIVE, clip: ['4', 1] } },
    '3': { class_type: 'KSampler', inputs: { seed: 42, steps: 4, cfg: 1.0, sampler_name: 'euler', scheduler: 'normal', denoise: 1.0, model: ['4', 0], positive: ['6', 0], negative: ['7', 0], latent_image: ['5', 0] } },
    '8': { class_type: 'VAEDecode', inputs: { samples: ['3', 0], vae: ['4', 2] } },
    '9': { class_type: 'SaveImage', inputs: { filename_prefix: 'myai', images: ['8', 0] } },
  };
}

/* ---------------- prompt from topic ---------------- */
function templatePrompt(topic) {
  return `cinematic documentary photograph of ${topic}, realistic Indian small-city and heritage look, ` +
    'golden-hour soft daylight, warm earthy palette of sandstone, deep green, temple saffron and river blue, ' +
    'subtle film grain, smooth composition, accurate real architecture, no text, no watermark, no logo';
}
async function promptFromTopic(topic, opts = {}) {
  const fallback = { prompt: templatePrompt(topic), source: 'template-fallback' };
  try {
    const chatFn = opts.chatFn || ((msg, model) => ollama.chat(msg, model));
    const out = await chatFn(
      `Topic: "${topic}". Is par ek hi line ka English image-generation prompt likho (sirf prompt, koi explanation nahi). ` +
      'Style: cinematic documentary, realistic Indian small-city/heritage look, golden hour, sandstone/deep green/saffron/river-blue palette, film grain, no text/watermark/logo, no invented landmarks.',
      opts.model || ollama.DEFAULT_MODEL);
    const line = String(out || '').split('\n').map(s => s.trim()).filter(Boolean)
      .sort((a, b) => b.length - a.length)[0] || '';
    const clean = line.replace(/^["'`]|["'`]$/g, '').slice(0, 600);
    return clean.length >= 20 ? { prompt: clean, source: 'ollama' } : fallback;
  } catch (_) { return fallback; }
}

/* ---------------- generate ---------------- */
function saveGenerated(buf, meta, opts = {}) {
  const dir = opts.outDir || GENERATED_DIR;
  fs.mkdirSync(dir, { recursive: true });
  const base = `${slugify(meta.topic || meta.prompt || 'image')}-${Date.now()}`;
  const file = path.join(dir, base + '.png');
  fs.writeFileSync(file, buf);
  const full = { ...meta, file: path.relative(ROOT, file), createdAt: new Date().toISOString(),
    license: 'AI-generated original image (local SDXL Turbo) — koi copyrighted photo/clip nahi.' };
  fs.writeFileSync(path.join(dir, base + '.json'), JSON.stringify(full, null, 2));
  return { file, relativeFile: full.file, meta: full };
}

async function generateViaComfy(input, promptInfo, opts) {
  const url = opts.comfyUrl || COMFY_URL;
  const st = await status(opts);
  if (!st.reachable) return { ok: false, status: 503, error: st.error, setup: st.setup, prompt: promptInfo };
  if (!st.checkpointAvailable) return { ok: false, status: 503, prompt: promptInfo,
    error: 'Checkpoint nahi hai — ComfyUI chal raha hai par models/checkpoints/ khaali hai, image nahi ban sakti.',
    setup: st.setup || checkpointSetup(localCheckpoints()) };
  if (!input.checkpoint && st.checkpoint) input = { ...input, checkpoint: st.checkpoint };
  const seed = input.seed != null ? input.seed : Math.floor(Math.random() * 2 ** 31);
  const workflow = buildWorkflow({ ...input, prompt: promptInfo.prompt, seed });
  const clientId = crypto.randomUUID ? crypto.randomUUID() : 'myai-' + Date.now();

  const qRes = await fetchWithTimeout(`${url}/prompt`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ prompt: workflow, client_id: clientId })
  }, 30000, opts.fetchImpl);
  if (!qRes.ok) {
    const body = await qRes.text().catch(() => '');
    return { ok: false, status: 503, prompt: promptInfo,
      error: `ComfyUI ne workflow reject kiya (HTTP ${qRes.status}): ${body.slice(0, 300)}`,
      setup: [`Checkpoint "${input.checkpoint || DEFAULT_CHECKPOINT}" ComfyUI/models/checkpoints/ me hai? Naam exact match hona chahiye.`, ...SETUP_STEPS] };
  }
  const { prompt_id: promptId } = await qRes.json();
  const deadline = Date.now() + (opts.timeoutMs || 10 * 60 * 1000); // M4 par pehli baar model load slow
  const pollMs = opts.pollMs || 1500;
  let imageRef = null;
  while (Date.now() < deadline) {
    await new Promise(r => setTimeout(r, pollMs));
    const hRes = await fetchWithTimeout(`${url}/history/${promptId}`, {}, 10000, opts.fetchImpl);
    if (!hRes.ok) continue;
    const hist = await hRes.json().catch(() => ({}));
    const entry = hist[promptId];
    if (!entry) continue;
    if (entry.status && entry.status.status_str === 'error') {
      return { ok: false, status: 500, prompt: promptInfo, error: 'ComfyUI me generation error hua — ComfyUI console dekho (aksar checkpoint/memory issue hota hai).', setup: SETUP_STEPS };
    }
    for (const out of Object.values(entry.outputs || {})) {
      if (out.images && out.images.length) { imageRef = out.images[0]; break; }
    }
    if (imageRef) break;
  }
  if (!imageRef) return { ok: false, status: 504, prompt: promptInfo, promptId,
    error: 'ComfyUI image time par taiyaar nahi hui (queue lambi ya model load slow). ComfyUI window me progress dekho, phir dobara try karo.' };

  const qs = new URLSearchParams({ filename: imageRef.filename, subfolder: imageRef.subfolder || '', type: imageRef.type || 'output' });
  const vRes = await fetchWithTimeout(`${url}/view?${qs}`, {}, 60000, opts.fetchImpl);
  if (!vRes.ok) return { ok: false, status: 502, prompt: promptInfo, error: `ComfyUI se image download fail (HTTP ${vRes.status})` };
  const buf = Buffer.from(await vRes.arrayBuffer());
  const saved = saveGenerated(buf, { topic: input.topic || null, prompt: promptInfo.prompt, promptSource: promptInfo.source,
    negative: input.negative != null ? input.negative : DEFAULT_NEGATIVE, seed,
    width: clampSize(input.width || 1024), height: clampSize(input.height || 1024),
    steps: input.steps || 4, engine: 'comfyui', model: input.checkpoint || DEFAULT_CHECKPOINT, comfyFile: imageRef.filename }, opts);
  return { ok: true, ...saved, prompt: promptInfo, seed, engine: 'comfyui' };
}

async function generateViaDiffusers(input, promptInfo, opts) {
  const dir = opts.outDir || GENERATED_DIR;
  fs.mkdirSync(dir, { recursive: true });
  const base = `${slugify(input.topic || promptInfo.prompt)}-${Date.now()}`;
  const file = path.join(dir, base + '.png');
  const args = [path.join(__dirname, '..', 'scripts', 'diffusers_image.py'),
    '--prompt', promptInfo.prompt, '--out', file,
    '--width', String(clampSize(input.width || 1024)), '--height', String(clampSize(input.height || 1024)),
    '--steps', String(input.steps || 4)];
  if (input.seed != null) args.push('--seed', String(input.seed));
  if (input.negative) args.push('--negative', input.negative);
  let stdout;
  try {
    ({ stdout } = await execFileP(opts.python || process.env.PYTHON_BIN || 'python3', args,
      { timeout: opts.timeoutMs || 15 * 60 * 1000, maxBuffer: 16 * 1024 * 1024, env: { ...process.env, HF_HUB_OFFLINE: process.env.HF_HUB_OFFLINE || '' } }));
  } catch (e) { stdout = e.stdout || ''; if (!stdout) return { ok: false, status: 503, prompt: promptInfo, error: 'diffusers script nahi chala: ' + (e.message || e), setup: SETUP_STEPS }; }
  let out; try { out = JSON.parse(stdout.trim().split('\n').pop()); } catch (_) { out = null; }
  if (!out || !out.ok) return { ok: false, status: 503, prompt: promptInfo, error: (out && out.error) || 'diffusers se image nahi bani', setup: [(out && out.install) || SETUP_STEPS[4]] };
  const meta = { topic: input.topic || null, prompt: promptInfo.prompt, promptSource: promptInfo.source,
    seed: input.seed != null ? input.seed : null, width: out.width, height: out.height, steps: out.steps,
    engine: 'diffusers', model: out.model, device: out.device, file: path.relative(ROOT, file),
    createdAt: new Date().toISOString(), license: 'AI-generated original image (local SDXL Turbo) — koi copyrighted photo/clip nahi.' };
  fs.writeFileSync(path.join(dir, base + '.json'), JSON.stringify(meta, null, 2));
  return { ok: true, file, relativeFile: meta.file, meta, prompt: promptInfo, engine: 'diffusers' };
}

/**
 * generateImage({topic|prompt, negative?, width?, height?, steps?, seed?, checkpoint?, engine?}, opts)
 * -> {ok:true, file, relativeFile, meta, prompt:{prompt,source}, engine}
 * -> {ok:false, status:503|504, error, setup:[...], prompt}  (throw nahi karta)
 */
async function generateImage(input = {}, opts = {}) {
  if (!input.topic && !input.prompt) return { ok: false, status: 400, error: 'topic ya prompt zaroori hai' };
  const promptInfo = input.prompt
    ? { prompt: String(input.prompt), source: 'user' }
    : await promptFromTopic(input.topic, opts);
  try {
    return input.engine === 'diffusers'
      ? await generateViaDiffusers(input, promptInfo, opts)
      : await generateViaComfy(input, promptInfo, opts);
  } catch (e) {
    return { ok: false, status: 503, prompt: promptInfo, error: String(e.message || e), setup: SETUP_STEPS };
  }
}

module.exports = { COMFY_URL, GENERATED_DIR, DEFAULT_CHECKPOINT, DEFAULT_NEGATIVE, SETUP_STEPS, RECOMMENDED_CHECKPOINTS,
  status, buildWorkflow, templatePrompt, promptFromTopic, generateImage, saveGenerated, localCheckpoints, checkpointSetup };
