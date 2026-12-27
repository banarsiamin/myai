'use strict';
/**
 * myai modelmanager — local model management, RAM-aware selection,
 * cache safai, offline detection, external SSD setting, sequential queue.
 *
 * Zero npm dependencies (Node built-ins only). Koi paid API nahi.
 * Ollama (http://127.0.0.1:11434, OLLAMA_URL env se badal sakte ho) na chal
 * raha ho to har function saaf {ok:false / reachable:false, setup} deta hai —
 * crash nahi karta, jhooti success bhi nahi deta.
 *
 * M4 16GB ka ek hi rule (MODELS.md): ek time par ek heavy kaam.
 * SequentialJobQueue isi liye hai — chat/code/image/render ek-ek karke.
 *
 * Approval rule: pullModel / removeModel / cache clean bina
 * approved=true ke kuch nahi karte (download/delete = Amin ki marzi).
 *
 * Parent integration example:
 *   const mm = require('./lib/modelmanager');
 *   const list = await mm.listModels();          // installed + catalog
 *   const pick = await mm.ramAwareSelect('coding');
 *   const res  = mm.systemResources();
 *   await mm.pullModel('qwen3:8b', true, { onLog: l => console.log(l) });
 *   await mm.jobQueue.add('render', () => renderShort(...));
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const dns = require('dns');
const net = require('net');
const { spawn, execFile } = require('child_process');
const { promisify } = require('util');
const execFileP = promisify(execFile);
const { ROOT } = require('./store');

const OLLAMA_URL = (process.env.OLLAMA_URL || 'http://127.0.0.1:11434').replace(/\/$/, '');
const SETTINGS_FILE = path.join(ROOT, 'data', 'settings.json');
const GB = 1024 ** 3;
const round2 = n => Math.round(n * 100) / 100;
const toGB = bytes => round2((bytes || 0) / GB);

// ------------------------------------------------------------- catalog -----
// Size/RAM andaaz hai (quantization par nirbhar) — MODELS.md se liya gaya.
// ramGB = chalte time ki memory. 16GB Mac par macOS+browser ke baad
// ~11-12GB se zyada ka model aaram se nahi chalta.
const CATALOG = [
  { name: 'qwen3:8b', type: 'ollama', tasks: ['chat', 'script', 'hindi', 'reasoning'],
    sizeGB: 5.2, ramGB: 6, note: 'Main model. Hindi/Hinglish achha, M4 16GB par sahi size.' },
  { name: 'qwen2.5-coder:7b', type: 'ollama', tasks: ['coding', 'code'],
    sizeGB: 4.7, ramGB: 5.5, note: 'Code chat/edit/generate/agent ke liye.' },
  { name: 'nomic-embed-text', type: 'ollama', tasks: ['embedding', 'rag', 'search'],
    sizeGB: 0.27, ramGB: 0.5, note: 'Halka hai, doosre model ke saath chal sakta hai.' },
  { name: 'qwen2.5-coder:3b', type: 'ollama', tasks: ['coding', 'code'],
    sizeGB: 1.9, ramGB: 2.8, note: 'Halka coding fallback — RAM kam ho ya doosra kaam chal raha ho tab.' },
  { name: 'qwen3:4b', type: 'ollama', tasks: ['chat', 'script', 'hindi'],
    sizeGB: 2.5, ramGB: 3.5, note: 'Halka fallback — tez, quality 8b se kam.' },
  { name: 'llama3.2:3b', type: 'ollama', tasks: ['chat'],
    sizeGB: 2.0, ramGB: 3, note: 'Bahut halka, Hindi kamzor. Sirf tez chhote kaam.' },
  { name: 'deepseek-r1:8b', type: 'ollama', tasks: ['reasoning', 'chat'],
    sizeGB: 5.2, ramGB: 6, note: 'Soch-samajh wale sawal, Hindi qwen3 se kam.' },
  { name: 'qwen2.5vl:7b', type: 'ollama', tasks: ['vision', 'image-understand'],
    sizeGB: 6.0, ramGB: 7, note: 'Photo samajhne ke liye. Us time chat model unload rakho.' },
  { name: 'gemma3:12b', type: 'ollama', tasks: ['chat', 'vision'],
    sizeGB: 8.1, ramGB: 9.5, note: 'Chalega par slow; baaki sab band karo. 8b class hi behtar.' },
  { name: 'qwen3:14b', type: 'ollama', tasks: ['chat', 'script', 'hindi'],
    sizeGB: 9.3, ramGB: 10.5, note: '16GB par borderline/slow — recommend nahi.' },
  { name: 'qwen3:32b', type: 'ollama', tasks: ['chat'],
    sizeGB: 20, ramGB: 22, note: 'MAT pull karo — 16GB se zyada, swap hoga, Mac atak jayega.' },
  // Ollama ke bahar wale (sirf jaankari ke liye, pull yahan se nahi hota):
  { name: 'faster-whisper:small', type: 'stt', tasks: ['stt', 'transcribe'],
    sizeGB: 0.5, ramGB: 1.5, note: 'pip3 install faster-whisper. Hindi theek samajhta hai.' },
  { name: 'faster-whisper:medium', type: 'stt', tasks: ['stt', 'transcribe'],
    sizeGB: 1.5, ramGB: 3, note: 'Zyada sahi, slow. WHISPER_MODEL=medium.' },
  { name: 'piper:hi_IN-pratham-medium', type: 'tts', tasks: ['tts', 'voice'],
    sizeGB: 0.06, ramGB: 0.2, note: 'Hindi TTS, bahut halka/tez. pip3 install piper-tts + voice .onnx.' },
  { name: 'kokoro-82m', type: 'tts', tasks: ['tts', 'voice'],
    sizeGB: 0.33, ramGB: 1, note: 'Apache-2.0, monetised OK. Hindi voice naye version me — verify-on-install.' },
  { name: 'sdxl-turbo', type: 'image', tasks: ['image'],
    sizeGB: 6.9, ramGB: 9, note: 'ComfyUI. Image banate time Ollama model unload rakho.' },
  { name: 'flux.1-schnell-gguf', type: 'image', tasks: ['image'],
    sizeGB: 10, ramGB: 11, note: 'Behtar quality, minute+ per image, baaki sab band.' },
];

// Task -> pasandeeda model order (pehle = sabse behtar fit is machine par).
const TASK_PREFERENCES = {
  chat: ['qwen3:8b', 'qwen3:4b', 'llama3.2:3b'],
  script: ['qwen3:8b', 'qwen3:4b'],
  hindi: ['qwen3:8b', 'qwen3:4b'],
  reasoning: ['qwen3:8b', 'deepseek-r1:8b', 'qwen3:4b'],
  coding: ['qwen2.5-coder:7b', 'qwen3:8b', 'qwen2.5-coder:3b'],
  code: ['qwen2.5-coder:7b', 'qwen3:8b', 'qwen2.5-coder:3b'],
  embedding: ['nomic-embed-text'],
  rag: ['nomic-embed-text'],
  search: ['nomic-embed-text'],
  vision: ['qwen2.5vl:7b', 'gemma3:12b'],
  'image-understand': ['qwen2.5vl:7b'],
  image: ['sdxl-turbo', 'flux.1-schnell-gguf'],
  stt: ['faster-whisper:small', 'faster-whisper:medium'],
  transcribe: ['faster-whisper:small', 'faster-whisper:medium'],
  tts: ['piper:hi_IN-pratham-medium', 'kokoro-82m'],
  voice: ['piper:hi_IN-pratham-medium', 'kokoro-82m'],
};

const OLLAMA_SETUP = 'Ollama chal nahi raha. Mac par: brew install ollama (ya ollama.com se app), ' +
  'phir `ollama serve` aur `ollama pull qwen3:8b`. Ek baar download ke baad sab offline chalega.';

// --------------------------------------------------------------- helpers ---
async function fetchJson(url, options = {}, timeoutMs = 5000) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(url, { ...options, signal: ctrl.signal });
    const text = await res.text();
    let json = null;
    try { json = JSON.parse(text); } catch (_) { /* plain text */ }
    if (!res.ok) throw new Error(`HTTP ${res.status}: ${text.slice(0, 300)}`);
    return json;
  } finally { clearTimeout(timer); }
}

function validModelName(name) {
  // Shell kabhi use nahi hota (spawn args), phir bhi naam saaf rakho.
  return typeof name === 'string' && /^[a-zA-Z0-9][a-zA-Z0-9._\-/:]*$/.test(name) && !name.includes('..');
}

function diskOf(dir) {
  try {
    const s = fs.statfsSync(dir);
    const total = s.blocks * s.bsize;
    const free = s.bavail * s.bsize;
    return { path: dir, totalGB: toGB(total), freeGB: toGB(free), usedGB: toGB(total - free) };
  } catch (_) { return null; }
}

function dirSize(dir) {
  let bytes = 0, files = 0;
  const stack = [dir];
  while (stack.length) {
    const cur = stack.pop();
    let entries;
    try { entries = fs.readdirSync(cur, { withFileTypes: true }); } catch (_) { continue; }
    for (const e of entries) {
      const p = path.join(cur, e.name);
      if (e.isSymbolicLink()) continue; // symlink follow nahi — bahar ki file na ginein, na delete karein
      if (e.isDirectory()) stack.push(p);
      else if (e.isFile()) {
        try { bytes += fs.statSync(p).size; files += 1; } catch (_) { /* race: file gayi */ }
      }
    }
  }
  return { bytes, sizeGB: toGB(bytes), files };
}

// ------------------------------------------------------------ resources ----
function systemResources() {
  const cpus = os.cpus() || [];
  const totalRAM = os.totalmem();
  const freeRAM = os.freemem();
  const ssd = getExternalSsd();
  return {
    platform: process.platform, arch: process.arch,
    hostname: os.hostname(),
    cpu: { model: cpus[0] ? cpus[0].model.trim() : null, cores: cpus.length },
    ram: { totalGB: toGB(totalRAM), freeGB: toGB(freeRAM), usedGB: toGB(totalRAM - freeRAM),
      // macOS par freemem kam dikhta hai (cache) — isliye usable ka andaaz:
      usableForModelGB: round2(Math.max(0, toGB(totalRAM) - 4)),
      note: 'usableForModelGB = total - 4GB (macOS+browser ke liye). Free RAM cache ki wajah se kam dikh sakti hai.' },
    loadAvg: os.loadavg().map(n => round2(n)),
    uptimeHours: round2(os.uptime() / 3600),
    disk: diskOf(ROOT),
    externalSsd: ssd.externalSsd
      ? { path: ssd.externalSsd, exists: ssd.exists, disk: ssd.exists ? diskOf(ssd.externalSsd) : null }
      : null,
    node: process.version,
  };
}

// --------------------------------------------------------------- models ----
async function listModels() {
  let installed = [], reachable = false, error = null;
  try {
    const data = await fetchJson(`${OLLAMA_URL}/api/tags`, {}, 3000);
    reachable = true;
    installed = (data.models || []).map(m => ({
      name: m.name, sizeGB: toGB(m.size), modifiedAt: m.modified_at || null,
      digest: m.digest || null,
      details: m.details ? { family: m.details.family, parameterSize: m.details.parameter_size,
        quantization: m.details.quantization_level } : null,
    }));
  } catch (e) { error = String(e.message || e); }
  const installedNames = new Set(installed.map(m => m.name));
  const catalog = CATALOG.map(c => ({
    ...c,
    // Ollama naam me :latest lag sakta hai — dono roop check karo.
    installed: reachable ? (installedNames.has(c.name) || installedNames.has(`${c.name}:latest`)) : null,
    fitsThisMachine: c.ramGB <= systemResources().ram.usableForModelGB,
  }));
  return {
    ok: reachable, ollamaReachable: reachable, url: OLLAMA_URL,
    installed, catalog,
    totalInstalledGB: round2(installed.reduce((s, m) => s + m.sizeGB, 0)),
    ...(reachable ? {} : { error, setup: OLLAMA_SETUP,
      note: 'Catalog phir bhi diya hai taaki offline planning ho sake; installed status pata nahi.' }),
  };
}

/** Abhi RAM me loaded model (ollama ps jaisa). */
async function loadedModels() {
  try {
    const data = await fetchJson(`${OLLAMA_URL}/api/ps`, {}, 3000);
    return { ok: true, loaded: (data.models || []).map(m => ({
      name: m.name, sizeGB: toGB(m.size), sizeVramGB: toGB(m.size_vram),
      expiresAt: m.expires_at || null })) };
  } catch (e) {
    return { ok: false, loaded: [], error: String(e.message || e), setup: OLLAMA_SETUP };
  }
}

/**
 * Task ke liye RAM-fit model chuno. Installed model ko preference milti hai
 * (download ka wait nahi), lekin RAM se bada model kabhi select nahi hota.
 * opts: { availableGB } — default total RAM - 4GB reserve.
 */
async function ramAwareSelect(task, opts = {}) {
  const key = String(task || 'chat').toLowerCase();
  const prefs = TASK_PREFERENCES[key];
  if (!prefs) {
    return { ok: false, task: key, error: `Unknown task "${key}".`,
      knownTasks: Object.keys(TASK_PREFERENCES) };
  }
  const res = systemResources();
  const availableGB = typeof opts.availableGB === 'number' ? opts.availableGB : res.ram.usableForModelGB;
  const list = await listModels();
  const candidates = prefs
    .map(name => list.catalog.find(c => c.name === name))
    .filter(Boolean)
    .map(c => ({ ...c, fitsRam: c.ramGB <= availableGB }));
  const fitting = candidates.filter(c => c.fitsRam);
  const selected = fitting.find(c => c.installed === true) || fitting[0] || null;
  return {
    ok: Boolean(selected), task: key, availableGB,
    totalRamGB: res.ram.totalGB, ollamaReachable: list.ollamaReachable,
    selected: selected ? { name: selected.name, type: selected.type, sizeGB: selected.sizeGB,
      ramGB: selected.ramGB, installed: selected.installed, note: selected.note } : null,
    alternatives: candidates.filter(c => !selected || c.name !== selected.name)
      .map(c => ({ name: c.name, ramGB: c.ramGB, fitsRam: c.fitsRam, installed: c.installed })),
    reason: !selected
      ? `Koi model ${availableGB}GB me fit nahi hota — chhota model lo ya RAM khaali karo.`
      : selected.installed === true
        ? `${selected.name} installed hai aur ${availableGB}GB usable RAM me fit hai (${selected.ramGB}GB lagega).`
        : selected.installed === false
          ? `${selected.name} RAM me fit hai par installed nahi — approval ke baad pullModel("${selected.name}", true).`
          : `${selected.name} RAM me fit hai; Ollama band hai isliye installed status pata nahi.`,
    sequentialNote: 'Ek time par ek heavy model — doosra chalana ho to pehle unloadModel() karo.',
  };
}

/** Tiny prompt par speed naapo. Model load time alag se report hota hai. */
async function benchmark(model, opts = {}) {
  if (!validModelName(model)) return { ok: false, model, error: 'Model naam sahi nahi hai.' };
  const prompt = opts.prompt || 'Say OK.';
  const started = Date.now();
  try {
    const data = await fetchJson(`${OLLAMA_URL}/api/generate`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ model, prompt, stream: false,
        options: { num_predict: opts.numPredict || 16, temperature: 0 } }),
    }, opts.timeoutMs || 180000);
    const wallMs = Date.now() - started;
    const evalCount = data.eval_count || 0;
    const evalSec = (data.eval_duration || 0) / 1e9;
    return {
      ok: true, model, wallMs,
      loadMs: Math.round((data.load_duration || 0) / 1e6),
      promptTokens: data.prompt_eval_count || null,
      outputTokens: evalCount || null,
      tokensPerSec: evalCount && evalSec ? round2(evalCount / evalSec) : null,
      responsePreview: String(data.response || '').slice(0, 120),
      note: 'Pehli baar loadMs zyada hoga; asli speed tokensPerSec hai. Fanless Air garam ho to speed giregi.',
    };
  } catch (e) {
    return { ok: false, model, wallMs: Date.now() - started,
      error: String(e.message || e), setup: OLLAMA_SETUP,
      hint: 'Model installed na ho to pehle pullModel(name, true) approval ke saath.' };
  }
}

/**
 * Model download. approved=true zaroori (bada download = Amin ki marzi).
 * `ollama pull` adhoora download resume karta hai — dobara chalane par
 * pehle se aaye hisse phir se download nahi hote.
 * opts: { onLog(line), timeoutMs }
 */
function pullModel(name, approved, opts = {}) {
  if (!validModelName(name)) {
    return Promise.resolve({ ok: false, name, error: 'Model naam sahi nahi hai.' });
  }
  if (approved !== true) {
    const cat = CATALOG.find(c => c.name === name);
    return Promise.resolve({ ok: false, name, needsApproval: true,
      sizeGB: cat ? cat.sizeGB : null,
      message: `"${name}"${cat ? ` (~${cat.sizeGB}GB)` : ''} download ke liye approval chahiye. ` +
        'Approved ho to pullModel(name, true) chalao. Adhoora download resume ho jata hai.' });
  }
  return new Promise(resolve => {
    const log = [];
    let child;
    try { child = spawn('ollama', ['pull', name], { shell: false }); }
    catch (e) { return resolve({ ok: false, name, error: String(e.message || e), setup: OLLAMA_SETUP }); }
    const timer = opts.timeoutMs
      ? setTimeout(() => { child.kill('SIGTERM'); }, opts.timeoutMs) : null;
    const onData = buf => {
      for (const line of String(buf).split(/\r?\n/)) {
        const clean = line.trim();
        if (!clean) continue;
        log.push(clean);
        if (log.length > 200) log.shift();
        if (typeof opts.onLog === 'function') { try { opts.onLog(clean); } catch (_) {} }
      }
    };
    child.stdout.on('data', onData);
    child.stderr.on('data', onData);
    child.on('error', e => {
      if (timer) clearTimeout(timer);
      resolve({ ok: false, name, log,
        error: e.code === 'ENOENT' ? 'ollama command nahi mila (installed nahi hai).' : String(e.message || e),
        setup: OLLAMA_SETUP });
    });
    child.on('close', code => {
      if (timer) clearTimeout(timer);
      resolve({ ok: code === 0, name, exitCode: code, log: log.slice(-30),
        ...(code === 0 ? { message: `${name} ready hai — ab offline chalega.` }
          : { error: `ollama pull exit ${code}. Net check karke dobara chalao, download resume hoga.` }) });
    });
  });
}

/** Model delete. approved=true zaroori. */
async function removeModel(name, approved) {
  if (!validModelName(name)) return { ok: false, name, error: 'Model naam sahi nahi hai.' };
  if (approved !== true) {
    return { ok: false, name, needsApproval: true,
      message: `"${name}" delete karne ke liye approval chahiye — removeModel(name, true).` };
  }
  try {
    await fetchJson(`${OLLAMA_URL}/api/delete`, {
      method: 'DELETE', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ model: name }),
    }, 30000);
    return { ok: true, name, message: `${name} delete ho gaya, disk khaali.` };
  } catch (e) {
    return { ok: false, name, error: String(e.message || e), setup: OLLAMA_SETUP };
  }
}

/** Model RAM se hatao (keep_alive: 0) — image/render se pehle kaam ka. */
async function unloadModel(name) {
  if (!validModelName(name)) return { ok: false, name, error: 'Model naam sahi nahi hai.' };
  try {
    await fetchJson(`${OLLAMA_URL}/api/generate`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ model: name, prompt: '', keep_alive: 0, stream: false }),
    }, 30000);
    return { ok: true, name, message: `${name} RAM se hataya gaya (disk par ab bhi hai).` };
  } catch (e) {
    return { ok: false, name, error: String(e.message || e), setup: OLLAMA_SETUP };
  }
}

// ---------------------------------------------------------------- cache ----
const CACHE_TARGETS = {
  cache: path.join(ROOT, 'cache'),
  output: path.join(ROOT, 'output'),
  models: path.join(ROOT, 'models'),
  assets: path.join(ROOT, 'assets', 'generated'),
};

/**
 * Cache/output/models ke size batao. Clean sirf cache/ ke andar ka hota hai
 * (output = Amin ke video, woh yahan se delete nahi honge) aur sirf
 * approved=true par. Symlink follow nahi hota.
 * cacheManager() | cacheManager({ clean: true, approved: true })
 */
function cacheManager(opts = {}) {
  const areas = {};
  for (const [key, dir] of Object.entries(CACHE_TARGETS)) {
    areas[key] = fs.existsSync(dir)
      ? { path: dir, ...dirSize(dir) }
      : { path: dir, bytes: 0, sizeGB: 0, files: 0, missing: true };
  }
  // Ollama ke model kahan hain (sirf size report; delete removeModel se).
  const ollamaDir = process.env.OLLAMA_MODELS || path.join(os.homedir(), '.ollama', 'models');
  areas.ollamaModels = fs.existsSync(ollamaDir)
    ? { path: ollamaDir, ...dirSize(ollamaDir), note: 'Delete ke liye removeModel(name, true) use karo.' }
    : { path: ollamaDir, bytes: 0, sizeGB: 0, files: 0, missing: true };

  const result = { ok: true, areas,
    totalGB: round2(Object.values(areas).reduce((s, a) => s + a.sizeGB, 0)) };

  if (!opts.clean) return result;
  if (opts.approved !== true) {
    return { ...result, cleaned: false, needsApproval: true,
      message: `cache/ saaf karne se ~${areas.cache.sizeGB}GB khaali hoga. ` +
        'Approval ho to cacheManager({clean:true, approved:true}). output/ kabhi yahan se delete nahi hota.' };
  }
  const cacheDir = CACHE_TARGETS.cache;
  let freedBytes = 0, removed = 0;
  const skipped = [];
  if (fs.existsSync(cacheDir)) {
    for (const entry of fs.readdirSync(cacheDir, { withFileTypes: true })) {
      const p = path.join(cacheDir, entry.name);
      // Safety: sirf cache/ ke seedhe andar ki cheezein, symlink kabhi nahi.
      if (path.dirname(p) !== cacheDir || entry.isSymbolicLink()) { skipped.push(entry.name); continue; }
      try {
        freedBytes += entry.isDirectory() ? dirSize(p).bytes : fs.statSync(p).size;
        fs.rmSync(p, { recursive: true, force: true });
        removed += 1;
      } catch (e) { skipped.push(`${entry.name}: ${e.message}`); }
    }
  }
  return { ...result, cleaned: true, removedEntries: removed,
    freedGB: toGB(freedBytes), skipped,
    message: `cache/ saaf — ${toGB(freedBytes)}GB khaali. Library/cache dobara ban jayega jab zaroorat hogi.` };
}

// -------------------------------------------------------------- offline ----
/**
 * Internet hai ya nahi — DNS + TCP probe se, timeout ke saath.
 * Localhost Ollama alag se check hota hai (offline me bhi chalna chahiye).
 */
async function offlineDetect(opts = {}) {
  const timeoutMs = opts.timeoutMs || 2500;
  const started = Date.now();
  const dnsOk = await new Promise(resolve => {
    const t = setTimeout(() => resolve(false), timeoutMs);
    dns.lookup(opts.probeHost || 'one.one.one.one', err => { clearTimeout(t); resolve(!err); });
  });
  const tcpOk = dnsOk ? await new Promise(resolve => {
    const sock = net.connect({ host: '1.1.1.1', port: 53 });
    const done = v => { sock.destroy(); resolve(v); };
    sock.setTimeout(timeoutMs, () => done(false));
    sock.once('connect', () => done(true));
    sock.once('error', () => done(false));
  }) : false;
  let ollamaReachable = false;
  try { await fetchJson(`${OLLAMA_URL}/api/tags`, {}, 2000); ollamaReachable = true; } catch (_) {}
  const online = dnsOk && tcpOk;
  return {
    online, offline: !online,
    method: 'dns.lookup + tcp 1.1.1.1:53',
    dnsOk, tcpOk, ollamaReachable, ollamaUrl: OLLAMA_URL,
    checkedInMs: Date.now() - started,
    note: online
      ? 'Internet hai — download/sync ka kaam abhi kar lo, phir offline chalega.'
      : ollamaReachable
        ? 'Internet nahi hai, par Ollama local chal raha hai — chat/code/script offline chalega.'
        : 'Internet bhi nahi, Ollama bhi band hai. `ollama serve` chalao, model pehle se download ho to sab offline chalega.',
  };
}

// ------------------------------------------------------------- settings ----
function readSettings() {
  try { return JSON.parse(fs.readFileSync(SETTINGS_FILE, 'utf8')) || {}; }
  catch (_) { return {}; }
}

function writeSettings(settings) {
  fs.mkdirSync(path.dirname(SETTINGS_FILE), { recursive: true });
  const tmp = `${SETTINGS_FILE}.tmp-${process.pid}`;
  fs.writeFileSync(tmp, JSON.stringify(settings, null, 2) + '\n');
  fs.renameSync(tmp, SETTINGS_FILE); // atomic — adhoori file kabhi nahi
}

function getSettings() { return readSettings(); }

function getExternalSsd() {
  const value = readSettings().externalSsd || null;
  let exists = false, isDirectory = false;
  if (value) {
    try { const s = fs.statSync(value); exists = true; isDirectory = s.isDirectory(); } catch (_) {}
  }
  return { externalSsd: value, exists, isDirectory,
    disk: exists && isDirectory ? diskOf(value) : null,
    settingsFile: SETTINGS_FILE };
}

/**
 * External SSD ka path data/settings.json me save karo (null = hata do).
 * Sachchai: sirf setting save karne se model SSD par nahi jaate — Ollama ko
 * OLLAMA_MODELS=<ssd>/ollama-models env ke saath chalana padega, aur purane
 * model haath se copy karne honge. Ye function woh hint deta hai, jhoota
 * "moved" nahi bolta.
 */
function setExternalSsd(ssdPath, opts = {}) {
  const settings = readSettings();
  if (ssdPath === null || ssdPath === '') {
    delete settings.externalSsd;
    writeSettings(settings);
    return { ok: true, externalSsd: null, message: 'External SSD setting hata di.' };
  }
  if (typeof ssdPath !== 'string' || !path.isAbsolute(ssdPath)) {
    return { ok: false, error: 'External SSD ka absolute path do, jaise /Volumes/MySSD/myai (Mac) — ya null hataane ke liye.' };
  }
  const clean = path.normalize(ssdPath);
  let stat = null;
  try { stat = fs.statSync(clean); } catch (_) {}
  if (!stat && !opts.allowMissing) {
    return { ok: false, externalSsd: clean,
      error: `Path maujood nahi hai: ${clean}. SSD lagakar path check karo, ya allowMissing:true se phir bhi save karo.` };
  }
  if (stat && !stat.isDirectory()) {
    return { ok: false, externalSsd: clean, error: 'Ye path folder nahi hai.' };
  }
  settings.externalSsd = clean;
  writeSettings(settings);
  return { ok: true, ...getExternalSsd(),
    message: 'Setting save ho gayi.',
    nextSteps: [
      `Model SSD par rakhne ke liye Ollama is env ke saath chalao: OLLAMA_MODELS=${path.join(clean, 'ollama-models')} ollama serve`,
      'Purane model ~/.ollama/models se wahan copy karne honge (ye function copy nahi karta).',
      'SSD nikla ho to model nahi milenge — getExternalSsd().exists check kar lena.',
    ] };
}

// ------------------------------------------------------- sequential queue --
/**
 * Ek-ek karke kaam — 16GB RAM ka rule code me. Job fail ho to queue
 * rukti nahi, agla job chalta hai. add() ka promise usi job ka
 * result/error deta hai.
 */
class SequentialJobQueue {
  constructor(opts = {}) {
    this.name = opts.name || 'myai-sequential';
    this.onEvent = typeof opts.onEvent === 'function' ? opts.onEvent : null;
    this.pending = [];
    this.running = null;
    this.paused = false;
    this.history = [];
    this.seq = 0;
  }

  emit(type, job) {
    if (this.onEvent) { try { this.onEvent({ type, queue: this.name, job: job && job.label }); } catch (_) {} }
  }

  add(label, fn) {
    if (typeof fn !== 'function') return Promise.reject(new Error('job function chahiye'));
    return new Promise((resolve, reject) => {
      const job = { id: ++this.seq, label: String(label || `job-${this.seq}`),
        fn, resolve, reject, queuedAt: new Date().toISOString() };
      this.pending.push(job);
      this.emit('queued', job);
      this.pump();
    });
  }

  async pump() {
    if (this.running || this.paused) return;
    const job = this.pending.shift();
    if (!job) return;
    this.running = job;
    const started = Date.now();
    this.emit('started', job);
    try {
      const result = await job.fn();
      this.history.push({ id: job.id, label: job.label, ok: true, ms: Date.now() - started });
      this.emit('done', job);
      job.resolve(result);
    } catch (e) {
      this.history.push({ id: job.id, label: job.label, ok: false, ms: Date.now() - started,
        error: String(e && e.message || e) });
      this.emit('failed', job);
      job.reject(e);
    } finally {
      if (this.history.length > 50) this.history.splice(0, this.history.length - 50);
      this.running = null;
      this.pump();
    }
  }

  pause() { this.paused = true; return this.status(); }
  resume() { this.paused = false; this.pump(); return this.status(); }

  /** Sirf pending job hatao; chal raha job nahi rukta. */
  clearPending(reason = 'queue clear ki gayi') {
    const dropped = this.pending.splice(0);
    for (const job of dropped) job.reject(new Error(reason));
    return { dropped: dropped.length };
  }

  status() {
    return { name: this.name, paused: this.paused,
      running: this.running ? this.running.label : null,
      pending: this.pending.map(j => j.label),
      pendingCount: this.pending.length,
      history: this.history.slice(-10) };
  }
}

const jobQueue = new SequentialJobQueue({ name: 'myai-heavy-jobs' });

module.exports = {
  OLLAMA_URL, SETTINGS_FILE, CATALOG, TASK_PREFERENCES, OLLAMA_SETUP,
  listModels, loadedModels, systemResources, ramAwareSelect, benchmark,
  pullModel, removeModel, unloadModel, cacheManager, offlineDetect,
  getSettings, getExternalSsd, setExternalSsd,
  SequentialJobQueue, jobQueue,
};
