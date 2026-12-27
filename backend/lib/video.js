'use strict';
/**
 * myai video builder — format presets + FFmpeg render + ComfyUI (Wan/LTX) hook.
 *
 * Formats: 9:16 Short/Reel, 16:9 YouTube, 1:1 post, 4:5 feed post.
 * Source: stock clip (stockvideo.js) YA image parallax (zoompan, pipeline jaisa).
 * Hindi captions drawtext se (Devanagari font pipeline.findFont se),
 * voice track optional input — na ho to silent ambient track (note result me).
 * Har render ka job record data/video-jobs.json me: status/retry/attempts.
 *
 * M4 16GB sachchai (fanless Air):
 * - FFmpeg 1080x1920 render theek hai, lambe render par machine garam/slow hogi.
 * - ComfyUI Wan/LTX: sirf 480p-class (480x854 / 854x480), Wan 1.3B ya LTX
 *   quantized, 49-81 frames (~3-5s). 720p ya 14B full model 16GB RAM me swap
 *   karega aur ghanton le sakta hai — isliye submitComfyVideo size/frames
 *   clamp karta hai aur note deta hai. Ek time par ek heavy kaam.
 * - AI video ko real footage mat bolo: description me AI disclosure rakho.
 */
const fs = require('fs');
const path = require('path');
const { execFile } = require('child_process');
const { promisify } = require('util');
const execFileP = promisify(execFile);
const { ROOT } = require('./store');
const { slugify } = require('./assets');
const { findFont } = require('./pipeline');

const JOBS_FILE = path.join(ROOT, 'data', 'video-jobs.json');
const WORKFLOW_FILE = path.join(ROOT, 'workflows', 'wan-image-to-video.json');
const COMFYUI_URL = process.env.COMFYUI_URL || 'http://127.0.0.1:8188';

const FORMATS = {
  '9:16': { width: 1080, height: 1920, label: 'Short / Reel (vertical)', defaultDurationSec: 30 },
  '16:9': { width: 1920, height: 1080, label: 'YouTube (landscape)', defaultDurationSec: 60 },
  '1:1': { width: 1080, height: 1080, label: 'Square post', defaultDurationSec: 15 },
  '4:5': { width: 1080, height: 1350, label: 'Feed post (portrait)', defaultDurationSec: 15 }
};
const DURATION_PRESETS = { teaser: 7, post: 15, short: 30, reel: 30, long: 60 };

function resolveFormat(format) {
  const f = FORMATS[format || '9:16'];
  if (!f) throw new Error(`Format "${format}" nahi hai — inme se chuno: ${Object.keys(FORMATS).join(', ')}`);
  return { name: format || '9:16', ...f };
}
function resolveDuration(durationSec, preset, format) {
  let d = Number(durationSec) || DURATION_PRESETS[preset] || format.defaultDurationSec;
  d = Math.round(Math.min(180, Math.max(3, d)) * 10) / 10;
  return d;
}

// ---------- job records ----------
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
  saveJobs(require('./limits').applyLimit(jobs, require('./limits').LIMITS.jobHistory()));
  return job;
}
function listJobs() { return loadJobs(); }
function getJob(id) { return loadJobs().find(j => j.id === id) || null; }
function newJob(type, params) {
  return upsertJob({
    id: Date.now().toString(36) + Math.random().toString(36).slice(2, 6),
    type, status: 'running', attempts: 1, params,
    output: null, error: null, notes: [],
    createdAt: new Date().toISOString(), updatedAt: new Date().toISOString()
  });
}

function abs(p) { return path.isAbsolute(p) ? p : path.join(ROOT, p); }
function rel(p) { return path.relative(ROOT, p); }

async function requireFfmpeg() {
  try { await execFileP('ffmpeg', ['-version']); }
  catch (_) {
    const err = new Error('FFmpeg nahi mila — Mac par: brew install ffmpeg');
    err.code = 'FFMPEG_MISSING'; err.status = 503;
    throw err;
  }
}

function captionChunks(text, duration) {
  const sentences = String(text).split(/(?<=[।!?])\s+/).filter(Boolean);
  const chunks = [];
  let buf = '';
  for (const s of sentences) {
    if ((buf + ' ' + s).trim().split(/\s+/).length > 9 && buf) { chunks.push(buf.trim()); buf = s; }
    else buf = (buf + ' ' + s).trim();
  }
  if (buf) chunks.push(buf.trim());
  const each = duration / Math.max(1, chunks.length);
  return chunks.map((t, i) => ({ text: t, start: i * each, end: (i + 1) * each }));
}

function normalizeCaptions(opts, duration) {
  if (Array.isArray(opts.captions) && opts.captions.length) {
    return opts.captions
      .filter(c => c && c.text)
      .map((c, i, arr) => ({
        text: String(c.text),
        start: Number(c.start) || (i * duration / arr.length),
        end: Number(c.end) || ((i + 1) * duration / arr.length)
      }));
  }
  const text = opts.captionText || opts.script || '';
  return text ? captionChunks(text, duration) : [];
}

/**
 * buildVideo({format, durationSec|durationPreset, clip|stockClip, image,
 *             voiceFile|audioFile, captions|captionText|script, title,
 *             outFile, fps})
 * clip = stock video file path; image = parallax ke liye photo path.
 * Dono me se ek zaroori. Return job record (output relative path ke saath).
 */
async function buildVideo(opts = {}) {
  const format = resolveFormat(opts.format);
  const duration = resolveDuration(opts.durationSec, opts.durationPreset, format);
  const fps = Math.min(60, Math.max(12, Number(opts.fps) || 30));
  const clipPath = opts.clip || opts.stockClip || null;
  const imagePath = opts.image || null;
  if (!clipPath && !imagePath) throw new Error('clip (stock video) ya image (parallax) — ek source zaroori hai');
  const srcPath = abs(clipPath || imagePath);
  if (!fs.existsSync(srcPath)) throw new Error('Source file nahi mili: ' + (clipPath || imagePath));
  const voicePath = opts.voiceFile || opts.audioFile || null;
  if (voicePath && !fs.existsSync(abs(voicePath))) throw new Error('Voice file nahi mili: ' + voicePath);
  await requireFfmpeg();

  const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
  const outFile = opts.outFile ? abs(opts.outFile)
    : path.join(ROOT, 'output', `${stamp}-${slugify(opts.title || 'video')}-${format.name.replace(':', 'x')}.mp4`);
  fs.mkdirSync(path.dirname(outFile), { recursive: true });
  const workDir = fs.mkdtempSync(path.join(path.dirname(outFile), '.myai-video-'));

  const params = {
    format: format.name, durationSec: duration, fps,
    clip: clipPath ? rel(abs(clipPath)) : null,
    image: imagePath ? rel(abs(imagePath)) : null,
    voiceFile: voicePath ? rel(abs(voicePath)) : null,
    captions: opts.captions || null, captionText: opts.captionText || opts.script || null,
    title: opts.title || '', outFile: rel(outFile)
  };
  const job = opts._jobId ? { ...getJob(opts._jobId), status: 'running', error: null } : newJob('ffmpeg', params);
  if (opts._jobId) { job.attempts = (job.attempts || 1); upsertJob(job); }

  try {
    const { width: W, height: H } = format;
    const filters = [];
    if (clipPath) {
      filters.push(`scale=${W}:${H}:force_original_aspect_ratio=increase`, `crop=${W}:${H}`, `fps=${fps}`, 'format=yuv420p');
    } else {
      // 2.5D parallax jaisa slow zoom — pehle 2x scale taaki zoompan shake na kare
      filters.push(
        `scale=${W * 2}:${H * 2}:force_original_aspect_ratio=increase`,
        `crop=${W * 2}:${H * 2}`,
        `zoompan=z='min(zoom+0.0008,1.25)':d=${Math.round(duration * fps)}:s=${W}x${H}:fps=${fps}`,
        'format=yuv420p');
    }
    const chunks = normalizeCaptions(opts, duration);
    const font = findFont();
    const notes = [];
    if (chunks.length && font) {
      const fontSize = Math.round(W * 0.05);
      chunks.forEach((c, i) => {
        const txtFile = path.join(workDir, `caption-${i}.txt`);
        fs.writeFileSync(txtFile, c.text.replace(/(.{28,}?)\s+/g, '$1\n'));
        filters.push(
          `drawtext=fontfile='${font}':textfile='${txtFile}':fontsize=${fontSize}:fontcolor=white:borderw=3:bordercolor=black:line_spacing=10:x=(w-text_w)/2:y=h*0.72:enable='between(t,${c.start.toFixed(2)},${c.end.toFixed(2)})'`);
      });
    } else if (chunks.length) {
      notes.push('Devanagari font nahi mila, captions skip hue. Mac par FONT_PATH env set karo (jaise /System/Library/Fonts/Supplemental/DevanagariMT.ttc).');
    }
    if (!voicePath) notes.push('Voice track nahi diya — silent ambient track laga hai. Voice baad me pipeline/voice se jod sakte ho.');

    const args = ['-y'];
    if (clipPath) args.push('-stream_loop', '-1', '-i', srcPath);
    else args.push('-loop', '1', '-i', srcPath);
    if (voicePath) args.push('-i', abs(voicePath));
    else args.push('-f', 'lavfi', '-i', 'anullsrc=r=48000:cl=stereo');
    args.push(
      '-vf', filters.join(','),
      '-map', '0:v', '-map', '1:a',
      '-t', String(duration),
      '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '20',
      '-c:a', 'aac', '-b:a', '160k', '-ar', '48000',
      '-movflags', '+faststart', outFile);
    await execFileP('ffmpeg', args, { maxBuffer: 1024 * 1024 * 32, timeout: 30 * 60 * 1000 });

    job.status = 'done'; job.output = rel(outFile); job.notes = notes; job.error = null;
    job.result = { format: format.name, width: W, height: H, durationSec: duration, captions: font ? chunks.length : 0, voice: voicePath ? 'provided' : 'silent-ambient' };
    return upsertJob(job);
  } catch (e) {
    job.status = 'failed'; job.error = String(e.message || e).slice(0, 1000);
    upsertJob(job);
    e.job = job;
    throw e;
  } finally {
    fs.rmSync(workDir, { recursive: true, force: true });
  }
}

/** Failed/done job dobara chalao (params job record se). */
async function retryJob(id) {
  const job = getJob(id);
  if (!job) throw new Error('Video job nahi mila: ' + id);
  if (job.type === 'comfyui') {
    return submitComfyVideo({ ...job.params, _jobId: job.id, _attempt: (job.attempts || 1) + 1 });
  }
  const retry = { ...job, attempts: (job.attempts || 1) + 1 };
  upsertJob(retry);
  return buildVideo({ ...job.params, _jobId: job.id });
}

// ---------- ComfyUI Wan/LTX hook ----------
const COMFY_SETUP = [
  'ComfyUI chal nahi raha (moving AI video ke liye optional hai, FFmpeg pipeline bina iske chalti hai):',
  '1. ComfyUI install karo: https://github.com/comfyanonymous/ComfyUI (Mac MPS support hai)',
  '2. Wan 1.3B / LTX quantized model models/ me rakho (16GB RAM: 480p hi rakho)',
  '3. Chalao: python main.py --listen 127.0.0.1 --port 8188',
  '4. workflows/wan-image-to-video.json ko apne ComfyUI ke API-format export se milao',
  '   (node/model naam setup par depend karte hain — file ke _meta me detail hai)',
  'M4 16GB limit: 480x854 tak, 49-81 frames. 720p/14B swap + garam hokar bahut slow hoga.'
];

async function comfyStatus() {
  try {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 3000);
    const res = await fetch(`${COMFYUI_URL}/system_stats`, { signal: ctrl.signal });
    clearTimeout(timer);
    if (!res.ok) throw new Error('HTTP ' + res.status);
    const data = await res.json().catch(() => ({}));
    return { reachable: true, url: COMFYUI_URL, system: data.system || null, workflowFile: rel(WORKFLOW_FILE) };
  } catch (e) {
    return { reachable: false, url: COMFYUI_URL, workflowFile: rel(WORKFLOW_FILE), error: String(e.message || e), setup: COMFY_SETUP };
  }
}

function fillTokens(node, values) {
  if (typeof node === 'string') {
    const exact = /^\{\{(\w+)\}\}$/.exec(node);
    if (exact && values[exact[1]] !== undefined) return values[exact[1]];
    return node.replace(/\{\{(\w+)\}\}/g, (m, k) => values[k] !== undefined ? String(values[k]) : m);
  }
  if (Array.isArray(node)) return node.map(n => fillTokens(n, values));
  if (node && typeof node === 'object') {
    const out = {};
    for (const [k, v] of Object.entries(node)) out[k] = fillTokens(v, values);
    return out;
  }
  return node;
}

/**
 * submitComfyVideo({image, prompt, negativePrompt, format, width, height,
 *                   frames, fps, seed, wait, pollMs, timeoutMs})
 * Image ComfyUI ke input folder me hona chahiye (ya wahan copy karo) —
 * LoadImage sirf filename leta hai. wait:true ho to history poll karke
 * output MP4 output/comfy/ me download karta hai.
 */
async function submitComfyVideo(opts = {}) {
  if (!opts.image) throw new Error('image zaroori hai (ComfyUI input folder ka filename ya path)');
  if (!opts.prompt) throw new Error('prompt zaroori hai (motion describe karo, jaise "slow camera push in, river flowing")');
  const format = resolveFormat(opts.format);
  // M4 480p clamp: lambi side max 854, frames max 81
  let width = Number(opts.width) || (format.width > format.height ? 854 : 480);
  let height = Number(opts.height) || (format.width > format.height ? 480 : 854);
  if (format.name === '1:1') { width = 640; height = 640; }
  const notes = [];
  const scaleDown = Math.max(width, height) > 854 ? 854 / Math.max(width, height) : 1;
  if (scaleDown < 1) {
    width = Math.round(width * scaleDown / 16) * 16;
    height = Math.round(height * scaleDown / 16) * 16;
    notes.push(`M4 16GB limit: size ${width}x${height} par clamp kiya (480p-class). Bada size swap/thermal se bahut slow hoga.`);
  }
  let frames = Math.round(Number(opts.frames) || 49);
  if (frames > 81) { frames = 81; notes.push('M4 16GB limit: frames 81 par clamp kiye (~5 second @16fps). Lamba chahiye to clips jodo.'); }
  frames = Math.max(9, frames);
  const fps = Math.min(30, Math.max(8, Number(opts.fps) || 16));
  const seed = Number(opts.seed) || Math.floor(Math.random() * 1e9);
  const imageName = path.basename(String(opts.image));

  const params = { image: opts.image, prompt: opts.prompt, negativePrompt: opts.negativePrompt || '', format: format.name, width, height, frames, fps, seed };
  const job = opts._jobId
    ? upsertJob({ ...getJob(opts._jobId), status: 'running', attempts: opts._attempt || 2, error: null })
    : newJob('comfyui', params);
  job.notes = notes;

  try {
    let workflowRaw;
    try { workflowRaw = JSON.parse(fs.readFileSync(WORKFLOW_FILE, 'utf8')); }
    catch (_) { throw new Error('Workflow file nahi mili/kharab hai: ' + rel(WORKFLOW_FILE)); }
    const promptGraph = fillTokens(workflowRaw.prompt || workflowRaw, {
      IMAGE: imageName, PROMPT: opts.prompt,
      NEGATIVE: opts.negativePrompt || 'blurry, distorted, watermark, text, cartoon',
      WIDTH: width, HEIGHT: height, FRAMES: frames, FPS: fps, SEED: seed
    });
    let res;
    try {
      res = await fetch(`${COMFYUI_URL}/prompt`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ prompt: promptGraph, client_id: 'myai' })
      });
    } catch (e) {
      const err = new Error(`ComfyUI se connect nahi hua (${COMFYUI_URL}): ${e.message}`);
      err.code = 'COMFYUI_NOT_RUNNING'; err.status = 503; err.setup = COMFY_SETUP;
      throw err;
    }
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      const err = new Error(
        `ComfyUI ne workflow reject kiya (HTTP ${res.status}): ${JSON.stringify(data).slice(0, 400)} ` +
        '— aksar wajah: model file naam ya node class tumhare setup se alag hai. ' +
        'ComfyUI me manually chala kar API-format export se workflows/wan-image-to-video.json badlo.');
      err.code = 'COMFYUI_WORKFLOW_REJECTED'; err.status = 502; err.setup = COMFY_SETUP;
      throw err;
    }
    job.comfyPromptId = data.prompt_id;
    job.status = opts.wait ? 'running' : 'submitted';
    upsertJob(job);
    if (!opts.wait) return job;

    const deadline = Date.now() + (Number(opts.timeoutMs) || 30 * 60 * 1000);
    const pollMs = Number(opts.pollMs) || 5000;
    while (Date.now() < deadline) {
      await new Promise(r => setTimeout(r, pollMs));
      const hRes = await fetch(`${COMFYUI_URL}/history/${data.prompt_id}`);
      if (!hRes.ok) continue;
      const history = await hRes.json().catch(() => ({}));
      const entry = history[data.prompt_id];
      if (!entry) continue;
      if (entry.status && entry.status.status_str === 'error') {
        throw new Error('ComfyUI generation error: ' + JSON.stringify(entry.status).slice(0, 400));
      }
      const outputs = entry.outputs || {};
      for (const nodeOut of Object.values(outputs)) {
        const files = [...(nodeOut.videos || []), ...(nodeOut.gifs || []), ...(nodeOut.images || [])]
          .filter(f => /\.(mp4|webm|mov)$/i.test(f.filename || ''));
        if (!files.length) continue;
        const f = files[0];
        const q = new URLSearchParams({ filename: f.filename, subfolder: f.subfolder || '', type: f.type || 'output' });
        const vRes = await fetch(`${COMFYUI_URL}/view?${q}`);
        if (!vRes.ok) throw new Error('ComfyUI output download fail HTTP ' + vRes.status);
        const outDir = path.join(ROOT, 'output', 'comfy');
        fs.mkdirSync(outDir, { recursive: true });
        const outFile = path.join(outDir, `${Date.now().toString(36)}-${path.basename(f.filename)}`);
        fs.writeFileSync(outFile, Buffer.from(await vRes.arrayBuffer()));
        job.status = 'done'; job.output = rel(outFile);
        job.result = { width, height, frames, fps, note: 'AI-generated video hai — description me AI disclosure rakho, real footage mat bolo.' };
        return upsertJob(job);
      }
      if (entry.status && entry.status.completed) {
        throw new Error('ComfyUI job pura hua par video output nahi mila — workflow ke SaveVideo node check karo');
      }
    }
    job.status = 'submitted';
    job.notes = [...notes, 'Timeout tak output nahi aaya; job ComfyUI queue me ho sakta hai. comfyPromptId se history check karo.'];
    return upsertJob(job);
  } catch (e) {
    job.status = 'failed'; job.error = String(e.message || e).slice(0, 1000);
    upsertJob(job);
    e.job = job;
    throw e;
  }
}

module.exports = {
  FORMATS, DURATION_PRESETS, JOBS_FILE, WORKFLOW_FILE, COMFYUI_URL, COMFY_SETUP,
  resolveFormat, resolveDuration, buildVideo, listJobs, getJob, retryJob,
  comfyStatus, submitComfyVideo
};
