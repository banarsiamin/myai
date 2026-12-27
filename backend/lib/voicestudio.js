'use strict';
/**
 * myai Voice Studio — ElevenLabs-jaisa offline voice studio, koi paid API nahi.
 * Parent (server/UI) isko integrate karega; ye module sirf engine/voice/clone logic hai.
 *
 * Engines:
 *   piper  — DEFAULT. Hindi (hi_IN), bahut tez/halka, licence-safe raasta
 *            (code MIT; har voice model ka apna licence card check karo).
 *   kokoro — Kokoro-82M, quality behtar, Apache-2.0. Hindi voices
 *            (hf_alpha / hm_omega) naye releases me aayi hain — VERIFY-ON-INSTALL:
 *            apne installed version me voice list check karke hi bharosa karo.
 *   xtts   — XTTS-v2, expressive + voice cloning, lekin model licence
 *            Coqui Public Model License = NON-COMMERCIAL. Monetised channel
 *            ke liye kabhi default nahi, sirf personal/experiment.
 *   f5tts  — F5-TTS optional, cloning; code MIT par pretrained weights
 *            CC-BY-NC (non-commercial) — licence caution. Base model EN/ZH,
 *            Hindi ke liye alag checkpoint chahiye hoga (verify karo).
 *   say    — macOS built-in fallback (Lekha Hindi voice add karni padti hai).
 *
 * Fallback chain: manga gaya engine -> piper -> say. Har fallback warning me
 * saaf likha aata hai, chupke se voice nahi badalti.
 *
 * Voice cloning sirf Amin ki APNI awaaz ke liye: consent:true + attestation
 * text dono zaroori, warna refuse. Doosron ki awaaz clone karna allowed nahi.
 *
 * Env: PIPER_BIN, PIPER_MODEL, SAY_VOICE, PYTHON_BIN (ya MYAI_PYTHON),
 *      FFMPEG_BIN, FFPROBE_BIN, KOKORO_MODEL, XTTS_MODEL, F5_MODEL,
 *      MYAI_VOICE_MODELS_DIR, MYAI_TTS_TIMEOUT_MS
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { spawn, execFile } = require('child_process');
const { promisify } = require('util');
const execFileP = promisify(execFile);
const { ROOT } = require('./store');
const { clamp } = require('./util');
const limits = require('./limits');

const MODELS_DIR = process.env.MYAI_VOICE_MODELS_DIR || path.join(ROOT, 'models');
const PROFILES_FILE = path.join(ROOT, 'data', 'voice-profiles.json');       // data/* gitignored hai
const PROFILES_DIR = path.join(ROOT, 'cache', 'voice-profiles');            // cache/* gitignored hai
const SCRIPTS_DIR = path.join(__dirname, '..', 'scripts');
const FFMPEG = process.env.FFMPEG_BIN || 'ffmpeg';
const FFPROBE = process.env.FFPROBE_BIN || 'ffprobe';
const piperLib = require('./piper');
const PYTHON = process.env.PYTHON_BIN || process.env.MYAI_PYTHON
  || (fs.existsSync(path.join(ROOT, '.venv/bin/python')) ? path.join(ROOT, '.venv/bin/python') : 'python3');

const DEFAULT_ENGINE = 'piper';
const FALLBACK_CHAIN = ['piper', 'say'];

/** Clone ke liye UI me yehi text checkbox ke saath dikhana hai; bina iske refuse. */
const REQUIRED_ATTESTATION =
  'Main attest karta hoon ki ye meri apni awaaz hai aur main iske clone aur use ki consent deta hoon.';

const SAMPLE_SENTENCES = {
  hi: 'नमस्ते, मैं आपकी ऑफ़लाइन आवाज़ हूँ। यह एक छोटा सा परीक्षण है, ताकि आप मेरी आवाज़ सुन सकें।',
  hinglish: 'Namaste doston, ye meri offline awaaz ka chhota sa test hai. Kaisi lagi aapko ye voice?',
  en: 'Hello, this is a short offline voice preview so you can hear how I sound.'
};

const KOKORO_VOICES = [
  { id: 'hf_alpha', language: 'hi', gender: 'female', verifyOnInstall: true,
    note: 'Hindi voice naye Kokoro releases me hai — installed version me verify karo (hf_alpha mile to hi chalegi).' },
  { id: 'hf_beta', language: 'hi', gender: 'female', verifyOnInstall: true,
    note: 'Hindi, verify-on-install.' },
  { id: 'hm_omega', language: 'hi', gender: 'male', verifyOnInstall: true,
    note: 'Hindi voice naye Kokoro releases me hai — installed version me verify karo.' },
  { id: 'hm_psi', language: 'hi', gender: 'male', verifyOnInstall: true,
    note: 'Hindi, verify-on-install.' },
  { id: 'af_heart', language: 'en', gender: 'female', note: 'American English, Kokoro ki sabse achhi grade wali voice.' },
  { id: 'af_bella', language: 'en', gender: 'female', note: 'American English.' },
  { id: 'am_michael', language: 'en', gender: 'male', note: 'American English.' },
  { id: 'bf_emma', language: 'en', gender: 'female', note: 'British English.' },
  { id: 'bm_george', language: 'en', gender: 'male', note: 'British English.' }
];

/* XTTS-v2 built-in speakers (subset; poori list model ke saath aati hai). */
const XTTS_SPEAKERS = [
  'Claribel Dervla', 'Daisy Studious', 'Gracie Wise', 'Tammie Ema', 'Alison Dietlinde',
  'Ana Florence', 'Annmarie Nele', 'Asya Anara', 'Brenda Stern', 'Gitta Nikolina',
  'Henriette Usha', 'Sofia Hellen', 'Tammy Grit', 'Tanja Adelina', 'Vjollca Johnnie',
  'Andrew Chipper', 'Badr Odhiambo', 'Dionisio Schuyler', 'Royston Min', 'Viktor Eka',
  'Abrahan Mack', 'Adde Michal', 'Baldur Sanjin', 'Craig Gutsy', 'Damien Black',
  'Gilberto Mathias', 'Ilkin Urbano', 'Kazuhiko Atallah', 'Ludvig Milivoj', 'Suad Qasim',
  'Torcull Diarmuid', 'Viktor Menelaos', 'Zacharie Aimilios', 'Nova Hogarth', 'Maja Ruoho',
  'Uta Obando', 'Lidiya Szekeres', 'Chandra MacFarland', 'Szofi Granger', 'Camilla Holmström',
  'Lilya Stainthorpe', 'Zofija Kendrick', 'Narelle Moon', 'Barbora MacLean', 'Alexandra Hisakawa',
  'Alma María', 'Rosemary Okafor', 'Ige Behringer', 'Filip Traverse', 'Damjan Chapman',
  'Wulf Carlevaro', 'Aaron Dreschner', 'Kumar Dahl', 'Eugenio Mataracı', 'Ferran Simen',
  'Xavier Hayasaka', 'Luis Moray', 'Marcos Rudaski'
];

const ENGINES = {
  piper: {
    id: 'piper', name: 'Piper (Hindi hi_IN)', default: true,
    licence: { name: 'Code MIT; voice model ka licence per-voice (MODEL_CARD / .onnx.json check karo)',
      commercialUse: 'yes-with-voice-check',
      note: 'Monetised channel ke liye sabse safe default, bas chuni hui voice ka card ek baar padh lo.' },
    monetisedChannelSafe: true,
    disk: '~100MB package + ~60MB per voice model', ram: '~0.2GB',
    speedNote: 'CPU par realtime se tez; M4 par ek Short ki voice seconds me.',
    languages: ['hi', 'hinglish', 'en'], hindiSupport: 'hi_IN voices (pratham aadi), Devanagari text best.',
    cloning: false, emotionSupport: 'nahi — speed/pitch post-process se feel badlo',
    setup: [
      'pip3 install piper-tts',
      'mkdir -p models && cd models',
      'curl -L -O https://huggingface.co/rhasspy/piper-voices/resolve/main/hi/hi_IN/pratham/medium/hi_IN-pratham-medium.onnx',
      'curl -L -O https://huggingface.co/rhasspy/piper-voices/resolve/main/hi/hi_IN/pratham/medium/hi_IN-pratham-medium.onnx.json',
      'export PIPER_MODEL=$PWD/models/hi_IN-pratham-medium.onnx   # ya .onnx models/ me rakho, studio khud dhundh lega'
    ]
  },
  kokoro: {
    id: 'kokoro', name: 'Kokoro-82M (quality)', default: false,
    licence: { name: 'Apache-2.0 (code + weights)',
      commercialUse: 'yes',
      note: 'Monetised use licence ke hisaab se theek hai; phir bhi release notes ek baar dekh lo.' },
    monetisedChannelSafe: true,
    disk: '~330MB weights + torch/espeak stack kul ~2–3GB', ram: '~1–2GB',
    speedNote: '82M model, M4 CPU/MPS par Piper se slow par quality behtar.',
    languages: ['hi', 'en'],
    hindiSupport: 'VERIFY-ON-INSTALL: Kokoro-82M ke naye releases me Hindi voices hf_alpha/hm_omega (lang_code "h") aayi hain; purane version me Hindi nahi milegi. Install ke baad preview se confirm karo.',
    cloning: false, emotionSupport: 'nahi — speed/pitch post-process',
    setup: [
      'brew install espeak-ng',
      'pip3 install kokoro soundfile',
      'python3 -c "from kokoro import KPipeline; p=KPipeline(lang_code=\'h\'); print(list(p.voices))"  # hf_alpha/hm_omega dikhe to Hindi ready',
      '# Pehli baar weights download honge (~330MB), phir offline. HF_HUB_OFFLINE=1 se network band rakho.'
    ]
  },
  xtts: {
    id: 'xtts', name: 'XTTS-v2 (expressive + cloning)', default: false,
    licence: { name: 'Model: Coqui Public Model License (CPML) — NON-COMMERCIAL; code MPL-2.0',
      commercialUse: 'no',
      note: '⚠️ Monetised channel (Ayat iqra khan) par XTTS output mat lagao. Sirf personal test/experiment. Isiliye ye kabhi default nahi hai.' },
    monetisedChannelSafe: false,
    disk: '~1.8–2GB model + torch stack kul ~4–6GB', ram: '~3–4GB (M4 16GB par doosre bade apps band rakho)',
    speedNote: 'Sabse slow; M4 par MPS/CPU — ek Short ki voice me minute lag sakte hain.',
    languages: ['hi', 'hinglish', 'en'], hindiSupport: 'Hindi supported (language "hi"); Hinglish Roman text Hindi mode me chalega par uchcharan bigad sakta hai.',
    cloning: true, emotionSupport: 'seedha emotion control nahi — sample ki tone hi clone hoti hai; style text note hokar ignore hota hai',
    setup: [
      'pip3 install coqui-tts   # maintained fork; purana package naam: TTS (import module dono ka "TTS" hai)',
      'export COQUI_TOS_AGREED=1   # CPML non-commercial shartein padhkar hi set karo',
      '# Pehli baar XTTS-v2 model (~1.8GB) download hoga, phir offline.',
      'python3 -c "import TTS; print(TTS.__version__)"'
    ]
  },
  f5tts: {
    id: 'f5tts', name: 'F5-TTS (optional cloning)', default: false,
    licence: { name: 'Code MIT; pretrained weights CC-BY-NC 4.0 — NON-COMMERCIAL',
      commercialUse: 'no',
      note: '⚠️ Licence caution: monetised channel ke liye mat use karo, sirf personal experiment.' },
    monetisedChannelSafe: false,
    disk: '~1.2GB checkpoint + torch stack kul ~4–5GB', ram: '~3–4GB',
    speedNote: 'XTTS jaisa slow; reference audio + uska exact text (refText) dono chahiye.',
    languages: ['en'],
    hindiSupport: 'Base F5-TTS EN/ZH hai; Hindi ke liye alag fine-tuned checkpoint lagega — F5_MODEL se do aur pehle verify karo.',
    cloning: true, emotionSupport: 'nahi — reference sample ki tone aati hai; style text ignore hota hai',
    setup: [
      'pip3 install f5-tts',
      'python3 -c "import f5_tts; print(\'f5_tts ok\')"',
      '# Pehli baar checkpoint download hoga, phir offline. Hindi chahiye to Hindi checkpoint ka path F5_MODEL me do.'
    ]
  },
  say: {
    id: 'say', name: 'macOS say (fallback)', default: false,
    licence: { name: 'macOS built-in (Apple terms)',
      commercialUse: 'caution',
      note: 'System voice hai; bade commercial redistribution se pehle Apple ke terms dekh lo. Roz ke Shorts ke liye Piper behtar raasta hai.' },
    monetisedChannelSafe: 'caution',
    disk: '0 (Hindi voice download ~100–300MB)', ram: 'negligible',
    speedNote: 'Instant, par awaaz robotic; sirf fallback.',
    languages: ['hi', 'hinglish', 'en'], hindiSupport: 'Lekha voice add karne par Hindi; warna default English voice Hindi text bigaad degi.',
    cloning: false, emotionSupport: 'nahi — rate (speed) aur pitch post-process',
    setup: [
      '# System Settings > Accessibility > Spoken Content > System Voice > Lekha (Hindi) add karo',
      'say -v "?" | grep -i hindi   # Lekha dikhna chahiye',
      'export SAY_VOICE=Lekha'
    ]
  }
};

/* ---------------- chhote helpers ---------------- */
function rel(p) { const r = path.relative(ROOT, p); return r.startsWith('..') ? p : r; }
function abs(p) { return path.isAbsolute(String(p)) ? String(p) : path.join(ROOT, String(p)); }
function slugify(s) {
  return String(s || 'voice').toLowerCase().normalize('NFKD').replace(/[^\w\s-]/g, '')
    .trim().replace(/[\s_]+/g, '-').slice(0, 40) || 'voice';
}
async function which(cmd) {
  try { const { stdout } = await execFileP('which', [cmd]); return stdout.trim() || null; }
  catch (_) { return null; }
}
async function ffprobeDuration(file) {
  try {
    const { stdout } = await execFileP(FFPROBE,
      ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', file], { timeout: 30000 });
    const d = parseFloat(stdout.trim()); return Number.isFinite(d) ? d : null;
  } catch (_) { return null; }
}
async function ffprobeSampleRate(file) {
  try {
    const { stdout } = await execFileP(FFPROBE,
      ['-v', 'error', '-select_streams', 'a:0', '-show_entries', 'stream=sample_rate', '-of', 'csv=p=0', file],
      { timeout: 30000 });
    const r = parseInt(stdout.trim(), 10); return Number.isFinite(r) && r > 0 ? r : null;
  } catch (_) { return null; }
}

/* Python module check: ek hi process, find_spec (heavy torch import nahi), 60s cache. */
let _pyCache = { at: 0, python: null, modules: null, bin: null };
async function pythonModules(force = false) {
  const now = Date.now();
  if (!force && _pyCache.modules && _pyCache.python === PYTHON && now - _pyCache.at < 60000) return _pyCache;
  const bin = await which(PYTHON) || (fs.existsSync(PYTHON) ? PYTHON : null);
  let modules = { kokoro: false, TTS: false, f5_tts: false, piper: false, piper_tts: false, faster_whisper: false, pypdf: false };
  if (bin) {
    const code = [
      'import importlib.util, json',
      'out = {}',
      'for m in ["kokoro", "TTS", "f5_tts", "piper", "piper_tts", "faster_whisper", "pypdf"]:',
      '    try: out[m] = importlib.util.find_spec(m) is not None',
      '    except Exception: out[m] = False',
      'print(json.dumps(out))'
    ].join('\n');
    try {
      const { stdout } = await execFileP(bin, ['-c', code], { timeout: 30000 });
      modules = { ...modules, ...JSON.parse(stdout.trim().split('\n').pop()) };
    } catch (_) { /* python hai par check fail — sab false hi sach hai */ }
  }
  _pyCache = { at: now, python: PYTHON, modules, bin };
  return _pyCache;
}
function clearDetectionCache() { _pyCache = { at: 0, python: null, modules: null, bin: null }; _sayCache = null; }

/* Piper models: models/*.onnx (+ PIPER_MODEL env wala, chahe kahin bhi ho). */
function piperModels() {
  const out = [];
  try {
    for (const f of fs.readdirSync(MODELS_DIR).sort()) {
      if (!f.toLowerCase().endsWith('.onnx')) continue;
      const full = path.join(MODELS_DIR, f);
      out.push(piperVoiceInfo(full));
    }
  } catch (_) { /* models/ nahi hai to khaali list hi jawab hai */ }
  const envModel = process.env.PIPER_MODEL;
  if (envModel && fs.existsSync(envModel) && !out.some(v => v.path === path.resolve(envModel))) {
    out.unshift(piperVoiceInfo(path.resolve(envModel)));
  }
  return out;
}
function piperVoiceInfo(full) {
  const base = path.basename(full, '.onnx');           // hi_IN-pratham-medium
  const parts = base.split('-');
  const lang = parts[0] || null;                        // hi_IN
  return {
    id: base, name: parts[1] || base, engine: 'piper', type: 'model',
    language: lang ? lang.split('_')[0] : null, locale: lang,
    quality: parts.slice(2).join('-') || null,
    path: full, file: rel(full),
    hasConfig: fs.existsSync(full + '.json'),
    isDefault: (() => { const f = piperLib.findModel(); return Boolean(f.model && f.model.path === full); })(),
    sizeMB: (() => { try { return Math.round(fs.statSync(full).size / 104857.6) / 10; } catch (_) { return null; } })(),
    note: fs.existsSync(full + '.json') ? null : '⚠️ .onnx.json config missing hai — Piper bina iske nahi chalega, dono files download karo.'
  };
}

let _sayCache = null;
async function sayVoices() {
  if (process.platform !== 'darwin') {
    return [{ id: process.env.SAY_VOICE || 'Lekha', name: process.env.SAY_VOICE || 'Lekha', engine: 'say',
      type: 'system', language: 'hi',
      note: 'macOS par hi milegi; Hindi ke liye Lekha voice System Settings se add karo.' }];
  }
  if (_sayCache) return _sayCache;
  try {
    const { stdout } = await execFileP('say', ['-v', '?'], { timeout: 30000 });
    const voices = stdout.split('\n').map(line => {
      const m = line.match(/^(.+?)\s{2,}([a-z]{2}_[A-Z]{2})\s/);
      if (!m) return null;
      return { id: m[1].trim(), name: m[1].trim(), engine: 'say', type: 'system',
        language: m[2].split('_')[0], locale: m[2] };
    }).filter(Boolean);
    _sayCache = voices.length ? voices : [{ id: 'Lekha', name: 'Lekha', engine: 'say', type: 'system', language: 'hi' }];
  } catch (_) {
    _sayCache = [{ id: process.env.SAY_VOICE || 'Lekha', name: process.env.SAY_VOICE || 'Lekha',
      engine: 'say', type: 'system', language: 'hi' }];
  }
  return _sayCache;
}

/* ---------------- engines / voices ---------------- */
async function listEngines(opts = {}) {
  const py = await pythonModules(Boolean(opts.force));
  const [piperBin, sayBin, ffmpegBin] = await Promise.all([
    piperLib.findPiperBin().then(r => r.bin),
    process.platform === 'darwin' ? which('say') : Promise.resolve(null),
    which(FFMPEG)
  ]);
  const models = piperModels();
  const detail = {
    piper: {
      installed: Boolean(piperBin), ready: Boolean(piperBin && models.length),
      detail: piperBin
        ? (models.length ? `${piperBin} + ${models.length} model(s) models/ me` : `${piperBin} hai par koi .onnx model nahi — setup se Hindi voice download karo`)
        : 'piper binary nahi mila (pip3 install piper-tts)',
      env: { PIPER_BIN: process.env.PIPER_BIN || null, PIPER_MODEL: process.env.PIPER_MODEL || null },
      voices: models.length
    },
    kokoro: {
      installed: Boolean(py.modules.kokoro), ready: Boolean(py.modules.kokoro),
      detail: py.modules.kokoro
        ? 'kokoro module mila; Hindi voice (hf_alpha/hm_omega) preview se verify karo — verify-on-install'
        : 'kokoro module nahi mila (pip3 install kokoro soundfile + brew install espeak-ng)',
      env: { KOKORO_MODEL: process.env.KOKORO_MODEL || null }
    },
    xtts: {
      installed: Boolean(py.modules.TTS), ready: Boolean(py.modules.TTS),
      detail: py.modules.TTS
        ? 'TTS module mila; pehli baar model download + CPML (non-commercial) shartein'
        : 'TTS module nahi mila (pip3 install coqui-tts)',
      env: { XTTS_MODEL: process.env.XTTS_MODEL || null, COQUI_TOS_AGREED: process.env.COQUI_TOS_AGREED || null }
    },
    f5tts: {
      installed: Boolean(py.modules.f5_tts), ready: Boolean(py.modules.f5_tts),
      detail: py.modules.f5_tts
        ? 'f5_tts module mila; reference audio + refText chahiye, weights CC-BY-NC'
        : 'f5_tts module nahi mila (pip3 install f5-tts)',
      env: { F5_MODEL: process.env.F5_MODEL || null }
    },
    say: {
      installed: Boolean(sayBin), ready: Boolean(sayBin),
      detail: sayBin ? `${sayBin} (Hindi ke liye Lekha voice add karo)`
        : (process.platform === 'darwin' ? 'say nahi mila — ajeeb hai, macOS me hota hai'
          : `say sirf macOS par hai; ye machine ${process.platform} hai, Mac par fallback chalega`),
      env: { SAY_VOICE: process.env.SAY_VOICE || null }
    }
  };
  return {
    engines: Object.values(ENGINES).map(e => ({ ...e, ...detail[e.id] })),
    defaultEngine: DEFAULT_ENGINE,
    fallbackChain: [...FALLBACK_CHAIN],
    platform: process.platform,
    python: { bin: py.bin, configured: PYTHON, modules: py.modules },
    ffmpeg: { bin: ffmpegBin, ready: Boolean(ffmpegBin),
      note: ffmpegBin ? 'pitch/speed post-process ke liye ready' : 'ffmpeg nahi mila — pitch change aur mp3 convert nahi hoga (brew install ffmpeg)' },
    modelsDir: rel(MODELS_DIR),
    checkedAt: new Date().toISOString(),
    note: 'Piper default hai (licence-safe, Hindi, tez). XTTS/F5 non-commercial hain — monetised channel par mat lagao.'
  };
}

async function listVoices(engine) {
  const clones = listCloneProfiles().map(p => ({
    id: p.id, name: p.name, engine: 'xtts/f5tts', type: 'clone', language: p.language,
    sampleFile: p.sampleFile, createdAt: p.createdAt,
    note: 'Amin ki apni awaaz ka clone profile (consent + attestation ke saath). XTTS/F5 se chalega.'
  }));
  const all = {
    piper: () => piperModels(),
    kokoro: () => KOKORO_VOICES.map(v => ({ ...v, name: v.id, engine: 'kokoro', type: 'preset' })),
    xtts: () => [
      ...XTTS_SPEAKERS.map(s => ({ id: s, name: s, engine: 'xtts', type: 'speaker', language: 'multi',
        note: 'Built-in speaker; Hindi text bhi bol sakta hai par accent English-jaisa rahega.' })),
      ...clones
    ],
    f5tts: () => clones.length ? clones
      : [{ id: null, name: '(koi clone profile nahi)', engine: 'f5tts', type: 'clone', language: null,
          note: 'F5 ko reference audio chahiye — pehle createCloneProfile se apni awaaz ka profile banao.' }],
    say: () => sayVoices()
  };
  if (engine) {
    const key = String(engine).toLowerCase();
    if (!all[key]) throw new Error(`Engine "${engine}" nahi hai. Options: ${Object.keys(all).join(', ')}`);
    return { engine: key, voices: await all[key]() };
  }
  const out = {};
  for (const k of Object.keys(all)) out[k] = await all[k]();
  return { voices: out };
}

/* ---------------- clone profiles (sirf apni awaaz) ---------------- */
function loadProfiles() {
  try {
    const data = JSON.parse(fs.readFileSync(PROFILES_FILE, 'utf8'));
    return Array.isArray(data) ? data : (data.profiles || []);
  } catch (_) { return []; }
}
function saveProfiles(profiles) {
  fs.mkdirSync(path.dirname(PROFILES_FILE), { recursive: true });
  const tmp = PROFILES_FILE + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify({ profiles }, null, 2));
  fs.renameSync(tmp, PROFILES_FILE);
}
function listCloneProfiles() { return loadProfiles(); }
function getCloneProfile(idOrName) {
  if (!idOrName) return null;
  const key = String(idOrName).toLowerCase();
  return loadProfiles().find(p => p.id.toLowerCase() === key || p.name.toLowerCase() === key) || null;
}
function attestationOk(text) {
  if (typeof text !== 'string') return false;
  const t = text.toLowerCase().replace(/[^\p{L}\p{N}\s]/gu, ' ').replace(/\s+/g, ' ');
  return t.includes('meri apni awaaz') && t.includes('consent') &&
    (t.includes('attest') || t.includes('meri apni'));
}

/**
 * Apni awaaz ka clone profile. consent === true AND attestation text dono
 * zaroori — bina inke refuse, koi exception nahi. Sample cache/voice-profiles/
 * me copy hota hai (gitignored), metadata data/voice-profiles.json me.
 */
async function createCloneProfile(opts = {}) {
  const { name, sampleFile, consent, ownVoiceAttestation } = opts;
  if (consent !== true || !attestationOk(ownVoiceAttestation)) {
    const err = new Error(
      'Clone profile refuse: consent:true aur attestation text dono zaroori hain. ' +
      `UI me ye text dikhakar tick karwao: "${REQUIRED_ATTESTATION}" ` +
      'Sirf Amin ki apni awaaz clone hogi — kisi aur ki awaaz kabhi nahi.');
    err.code = 'CLONE_CONSENT_REQUIRED';
    err.requiredAttestation = REQUIRED_ATTESTATION;
    throw err;
  }
  if (!name || !String(name).trim()) throw new Error('Profile ka name zaroori hai (jaise "Amin apni awaaz").');
  if (!sampleFile) throw new Error('sampleFile zaroori hai — apni awaaz ki 6–30 second ki saaf recording (wav/mp3/m4a).');
  const src = abs(sampleFile);
  if (!fs.existsSync(src)) throw new Error(`Sample file nahi mili: ${sampleFile}`);
  const ext = path.extname(src).toLowerCase();
  if (!['.wav', '.mp3', '.m4a', '.flac', '.ogg', '.aac'].includes(ext)) {
    throw new Error(`Sample format ${ext || '(none)'} support nahi hai — wav/mp3/m4a/flac/ogg do.`);
  }
  if (getCloneProfile(name)) throw new Error(`"${name}" naam ka profile pehle se hai — doosra naam do ya purana delete karo.`);
  const warnings = [];
  const dur = await ffprobeDuration(src);
  if (dur !== null && dur < 6) warnings.push(`Sample sirf ${dur.toFixed(1)}s hai — clone quality ke liye 6–30s saaf awaaz best hai.`);
  if (dur !== null && dur > 60) warnings.push(`Sample ${dur.toFixed(0)}s lamba hai — XTTS pehle ~30s hi use karega, chhota saaf hissa behtar hai.`);
  if (!opts.refText) warnings.push('refText nahi diya — F5-TTS ko sample ka exact text chahiye hoga; XTTS bina refText chalega.');

  const id = `${slugify(name)}-${crypto.randomBytes(3).toString('hex')}`;
  const dir = path.join(PROFILES_DIR, id);
  fs.mkdirSync(dir, { recursive: true });
  const dest = path.join(dir, `sample${ext}`);
  fs.copyFileSync(src, dest);
  const profile = {
    id, name: String(name).trim(), language: opts.language || 'hi',
    refText: opts.refText || null,
    sampleFile: rel(dest), sampleDurationSec: dur,
    consent: true, ownVoice: true, attestation: String(ownVoiceAttestation),
    createdAt: new Date().toISOString(),
    note: 'Sirf Amin ki apni awaaz. Sample cache/ me hai (gitignored), repo me kabhi commit mat karo.'
  };
  const profiles = loadProfiles(); profiles.push(profile); saveProfiles(profiles);
  return { profile, warnings };
}

function deleteCloneProfile(idOrName) {
  const profile = getCloneProfile(idOrName);
  if (!profile) throw new Error(`Clone profile "${idOrName}" nahi mila.`);
  saveProfiles(loadProfiles().filter(p => p.id !== profile.id));
  fs.rmSync(path.join(PROFILES_DIR, profile.id), { recursive: true, force: true });
  return { deleted: profile.id, name: profile.name };
}

/* ---------------- pitch post-process (ffmpeg) ---------------- */
/** Pure filter string — test ke liye export. Pitch semitones me, duration wahi rehti hai. */
function pitchFilter(sampleRate, semitones) {
  const ratio = Math.pow(2, semitones / 12);
  return `asetrate=${Math.round(sampleRate * ratio)},aresample=${sampleRate},atempo=${(1 / ratio).toFixed(6)}`;
}
async function applyPitch(inFile, outFile, semitones) {
  const st = clamp(semitones, -12, 12, 0);
  if (!st) { fs.copyFileSync(inFile, outFile); return { file: outFile, semitones: 0, note: 'pitch 0 — copy' }; }
  const sr = (await ffprobeSampleRate(inFile)) || 24000;
  fs.mkdirSync(path.dirname(path.resolve(outFile)), { recursive: true });
  await execFileP(FFMPEG, ['-y', '-i', inFile, '-filter:a', pitchFilter(sr, st), outFile],
    { timeout: 120000, maxBuffer: 8 * 1024 * 1024 });
  return { file: outFile, semitones: st, sampleRate: sr };
}

/* ---------------- synthesize ---------------- */
function runWithStdin(bin, args, stdinText, timeoutMs) {
  return new Promise((resolve, reject) => {
    const p = spawn(bin, args);
    let err = '';
    const timer = setTimeout(() => { p.kill('SIGKILL'); reject(new Error(`${bin} timeout (${timeoutMs}ms)`)); }, timeoutMs);
    p.stderr.on('data', d => { err += d; });
    p.on('error', e => { clearTimeout(timer); reject(e); });
    p.on('close', code => {
      clearTimeout(timer);
      if (code === 0) resolve();
      else reject(new Error(`${path.basename(bin)} exit ${code}: ${err.trim().slice(-500)}`));
    });
    p.stdin.end(stdinText);
  });
}
async function runPythonScript(script, args, timeoutMs) {
  const py = await pythonModules();
  if (!py.bin) throw new Error('python3 nahi mila — Mac par python3 install karo (brew install python).');
  let stdout;
  try {
    ({ stdout } = await execFileP(py.bin, [path.join(SCRIPTS_DIR, script), ...args],
      { timeout: timeoutMs, maxBuffer: 16 * 1024 * 1024, env: { ...process.env } }));
  } catch (e) {
    const last = String(e.stdout || '').trim().split('\n').pop();
    try {
      const parsed = JSON.parse(last);
      const err = new Error(parsed.error || e.message);
      err.install = parsed.install || null; throw err;
    } catch (inner) {
      if (inner.install !== undefined && inner.message !== e.message) throw inner;
      throw new Error(`${script} fail: ${String(e.stderr || e.message).trim().slice(-500)}`);
    }
  }
  const last = stdout.trim().split('\n').pop();
  try { return JSON.parse(last); } catch (_) { return { ok: true, raw: last }; }
}

function resolvePiperModel(voice) {
  const models = piperModels();
  if (voice) {
    const hit = models.find(m => m.id === voice || m.name === voice || m.path === abs(voice) || m.file === voice);
    if (hit) return hit;
    if (fs.existsSync(abs(voice))) return piperVoiceInfo(abs(voice));
    throw new Error(`Piper voice "${voice}" nahi mili. models/ me hai: ${models.map(m => m.id).join(', ') || '(koi nahi — setup se download karo)'}`);
  }
  return models.find(m => m.isDefault) || models.find(m => m.locale === 'hi_IN') || models[0] || null;
}

async function synthPiper({ text, voice, speed, outWav, timeoutMs, warnings }) {
  const bin = (await piperLib.findPiperBin()).bin;
  if (!bin) { const e = new Error('Piper install nahi hai'); e.install = ENGINES.piper.setup; throw e; }
  const model = resolvePiperModel(voice);
  if (!model) { const e = new Error('Piper hai par koi voice model (.onnx) models/ me nahi hai'); e.install = ENGINES.piper.setup; throw e; }
  if (!model.hasConfig) warnings.push(model.note);
  // Piper: length-scale ulta chalta hai — speed 1.25 matlab length-scale 0.8
  await runWithStdin(bin,
    ['-m', model.path, '--length-scale', String((1 / speed).toFixed(3)), '-f', outWav],
    text, timeoutMs);
  return { voiceUsed: model.id };
}

async function synthKokoro({ text, voice, speed, language, style, outWav, timeoutMs, warnings, tmpDir }) {
  const py = await pythonModules();
  if (!py.modules.kokoro) { const e = new Error('Kokoro install nahi hai'); e.install = ENGINES.kokoro.setup; throw e; }
  const langCode = language === 'en' ? 'a' : 'h';
  const voiceUsed = voice || (language === 'en' ? 'af_heart' : 'hf_alpha');
  if (language !== 'en') warnings.push('Kokoro Hindi voice (hf_alpha/hm_omega) verify-on-install hai — agar ye version purana hai to fallback chalega.');
  const textFile = path.join(tmpDir, 'text.txt'); fs.writeFileSync(textFile, text);
  const args = ['--text-file', textFile, '--out', outWav, '--voice', voiceUsed,
    '--lang-code', langCode, '--speed', String(speed)];
  if (process.env.KOKORO_MODEL) args.push('--model', process.env.KOKORO_MODEL);
  if (style) args.push('--style', style);
  const out = await runPythonScript('kokoro_tts.py', args, timeoutMs);
  (out.warnings || []).forEach(w => warnings.push(w));
  return { voiceUsed };
}

async function synthXttsOrF5(engine, { text, voice, speed, language, style, outWav, timeoutMs, warnings, tmpDir, refText }) {
  const py = await pythonModules();
  const mod = engine === 'xtts' ? 'TTS' : 'f5_tts';
  if (!py.modules[mod]) {
    const e = new Error(`${ENGINES[engine].name} install nahi hai`); e.install = ENGINES[engine].setup; throw e;
  }
  warnings.push(ENGINES[engine].licence.note);
  const profile = getCloneProfile(voice);
  const textFile = path.join(tmpDir, 'text.txt'); fs.writeFileSync(textFile, text);
  const args = ['--engine', engine, '--text-file', textFile, '--out', outWav,
    '--language', language === 'en' ? 'en' : 'hi', '--speed', String(speed)];
  let voiceUsed;
  if (profile) {
    args.push('--speaker-wav', abs(profile.sampleFile));
    const rt = refText || profile.refText;
    if (rt) args.push('--ref-text', rt);
    else if (engine === 'f5tts') throw new Error('F5-TTS ko clone profile ka refText (sample me bola gaya exact text) chahiye — profile banate waqt refText do.');
    voiceUsed = profile.id;
  } else if (engine === 'xtts') {
    voiceUsed = voice || 'Claribel Dervla';
    args.push('--speaker', voiceUsed);
  } else {
    throw new Error('F5-TTS ko clone profile (reference audio) chahiye — pehle createCloneProfile se apni awaaz ka profile banao, phir voice me uska naam/id do.');
  }
  const modelEnv = engine === 'xtts' ? process.env.XTTS_MODEL : process.env.F5_MODEL;
  if (modelEnv) args.push('--model', modelEnv);
  if (style) args.push('--style', style);
  const out = await runPythonScript('xtts_tts.py', args, timeoutMs);
  (out.warnings || []).forEach(w => warnings.push(w));
  return { voiceUsed };
}

async function synthSay({ text, voice, speed, language, outWav, timeoutMs, warnings, tmpDir }) {
  if (process.platform !== 'darwin') {
    const e = new Error(`macOS say is machine (${process.platform}) par nahi hai — Mac par chalega`);
    e.install = ENGINES.say.setup; throw e;
  }
  const bin = await which('say');
  if (!bin) { const e = new Error('say binary nahi mila'); e.install = ENGINES.say.setup; throw e; }
  const voiceUsed = voice || process.env.SAY_VOICE || (language === 'en' ? 'Samantha' : 'Lekha');
  const aiff = path.join(tmpDir, 'say.aiff');
  const rate = String(Math.round(175 * speed)); // say ka default ~175 wpm
  try { await execFileP(bin, ['-v', voiceUsed, '-r', rate, '-o', aiff, text], { timeout: timeoutMs }); }
  catch (_) {
    warnings.push(`say voice "${voiceUsed}" nahi mili, default system voice use hui — Hindi ke liye Lekha add karo.`);
    await execFileP(bin, ['-r', rate, '-o', aiff, text], { timeout: timeoutMs });
  }
  await execFileP(FFMPEG, ['-y', '-i', aiff, outWav], { timeout: 60000 });
  return { voiceUsed };
}

/**
 * synthesize({text, engine, voice, speed, pitch, emotion|style, language, outFile, fallback, refText})
 *  speed: 0.5–2 (1 normal) · pitch: semitones -12..12 (0 normal, ffmpeg post-process)
 *  language: 'hi' | 'hinglish' | 'en' · outFile: .wav/.mp3 (default output/voice-studio/)
 * Return {file, absFile, engine, requestedEngine, voice, language, speed, pitch,
 *         durationSec, licenceCaution, warnings[]}
 * Koi engine na chale to Error code TTS_NOT_INSTALLED, saath me .attempts + .install.
 */
async function synthesize(opts = {}) {
  const text = String(opts.text || '').trim();
  if (!text) throw new Error('text zaroori hai — bolne ke liye kuch likho.');
  const chunkLimit = limits.LIMITS.ttsCharsPerChunk();
  if (Number.isFinite(chunkLimit) && text.length > chunkLimit) {
    // Unlimited script: sentence chunks me voice banao, phir jod do. Koi hard cap nahi.
    const parts = [];
    let buf = '';
    for (const sentence of text.split(/(?<=[।.!?])\s+/).filter(Boolean)) {
      if ((buf + ' ' + sentence).trim().length > chunkLimit && buf) { parts.push(buf.trim()); buf = sentence; }
      else buf = (buf + ' ' + sentence).trim();
      while (buf.length > chunkLimit) { parts.push(buf.slice(0, chunkLimit)); buf = buf.slice(chunkLimit); }
    }
    if (buf.trim()) parts.push(buf.trim());
    const outAbs = opts.outFile ? abs(opts.outFile) : path.join(ROOT, 'output', 'voice-studio', `voice-${Date.now()}.wav`);
    fs.mkdirSync(path.dirname(outAbs), { recursive: true });
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'myai-tts-chunks-'));
    try {
      const files = []; let last = null;
      for (let i = 0; i < parts.length; i++) {
        last = await synthesize({ ...opts, text: parts[i], outFile: path.join(tmpDir, `part-${i}.wav`) });
        files.push(last.absFile);
      }
      const listFile = path.join(tmpDir, 'concat.txt');
      fs.writeFileSync(listFile, files.map(f => `file '${String(f).replace(/'/g, "'\\''")}'`).join('\n'));
      await execFileP(FFMPEG, ['-y', '-f', 'concat', '-safe', '0', '-i', listFile, outAbs], { timeout: 300000 });
      return { ...last, file: rel(outAbs), absFile: outAbs, chunks: parts.length,
        durationSec: await ffprobeDuration(outAbs),
        warnings: [...(last.warnings || []), `Lamba text ${parts.length} chunks me synthesize karke joda gaya — koi hard character limit nahi.`] };
    } finally { fs.rmSync(tmpDir, { recursive: true, force: true }); }
  }
  const language = ['hi', 'hinglish', 'en'].includes(opts.language) ? opts.language : 'hi';
  const speed = clamp(opts.speed, 0.5, 2, 1);
  const pitch = clamp(opts.pitch, -12, 12, 0);
  const style = opts.emotion || opts.style || null;
  const warnings = [];

  const profile = getCloneProfile(opts.voice);
  let requested = opts.engine ? String(opts.engine).toLowerCase() : null;
  if (requested && !ENGINES[requested]) {
    throw new Error(`Engine "${opts.engine}" nahi hai. Options: ${Object.keys(ENGINES).join(', ')}`);
  }
  if (profile && requested && !['xtts', 'f5tts'].includes(requested)) {
    const err = new Error(`Clone profile "${profile.name}" sirf xtts/f5tts se chalega, ${requested} cloning nahi karta. Engine xtts rakho (licence caution yaad rakho) ya preset voice chuno.`);
    err.code = 'CLONE_ENGINE_UNSUPPORTED'; throw err;
  }
  if (profile && !requested) { requested = 'xtts'; warnings.push('Clone profile mila — engine xtts chuna gaya (non-commercial licence caution).'); }
  requested = requested || DEFAULT_ENGINE;

  if (style && !['xtts', 'f5tts'].includes(requested)) {
    warnings.push(`Emotion/style "${style}" ${requested} support nahi karta — ignore hua. Feel ke liye speed/pitch badlo, ya XTTS sample ki tone use karo.`);
  }
  if (language === 'hinglish' && requested !== 'say') {
    warnings.push('Hinglish Roman text hai — Hindi engines Devanagari par best bolte hain; uchcharan ajeeb lage to script Devanagari me badlo.');
  }
  if (language === 'hi' && !/[ऀ-ॿ]/.test(text) && ['piper', 'kokoro'].includes(requested)) {
    warnings.push('Text me Devanagari nahi dikha — Hindi voice Roman text galat padh sakti hai.');
  }

  const outAbs = opts.outFile ? abs(opts.outFile)
    : path.join(ROOT, 'output', 'voice-studio', `voice-${Date.now()}.wav`);
  const outExt = path.extname(outAbs).toLowerCase() || '.wav';
  if (!['.wav', '.mp3'].includes(outExt)) throw new Error('outFile sirf .wav ya .mp3 ho sakta hai.');
  fs.mkdirSync(path.dirname(outAbs), { recursive: true });

  const chain = [requested];
  if (opts.fallback !== false) for (const e of FALLBACK_CHAIN) if (!chain.includes(e)) chain.push(e);
  const timeoutMs = Number(process.env.MYAI_TTS_TIMEOUT_MS) || 600000;
  const attempts = [];
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'myai-voicestudio-'));
  try {
    for (const engine of chain) {
      const rawWav = path.join(tmpDir, `raw-${engine}.wav`);
      const attemptWarnings = [];
      try {
        // Voice naam engine-specific hai (clone id / hf_alpha / model id) —
        // fallback engine ko uski default voice do, warna wo naam dhundhkar fail hoga.
        const ctx = { text, voice: engine === requested ? opts.voice : undefined, speed, language, style,
          outWav: rawWav, timeoutMs, warnings: attemptWarnings, tmpDir, refText: opts.refText };
        let res;
        if (engine === 'piper') res = await synthPiper(ctx);
        else if (engine === 'kokoro') res = await synthKokoro(ctx);
        else if (engine === 'xtts' || engine === 'f5tts') res = await synthXttsOrF5(engine, ctx);
        else res = await synthSay(ctx);
        if (!fs.existsSync(rawWav) || fs.statSync(rawWav).size === 0) {
          throw new Error(`${engine} ne khaali/no audio file banayi`);
        }
        // Pitch post-process (ffmpeg), phir final format
        let finalSrc = rawWav;
        if (pitch !== 0) {
          const pitched = path.join(tmpDir, 'pitched.wav');
          await applyPitch(rawWav, pitched, pitch);
          finalSrc = pitched;
        }
        if (outExt === '.mp3') {
          await execFileP(FFMPEG, ['-y', '-i', finalSrc, '-codec:a', 'libmp3lame', '-q:a', '2', outAbs],
            { timeout: 120000 });
        } else if (path.resolve(finalSrc) !== path.resolve(outAbs)) {
          fs.copyFileSync(finalSrc, outAbs);
        }
        warnings.push(...attemptWarnings);
        if (engine !== requested) {
          warnings.push(`⚠️ ${requested} nahi chala, fallback ${engine} use hua — awaaz alag hogi. Wajah: ${attempts.map(a => `${a.engine}: ${a.error}`).join(' | ')}`);
        }
        return {
          file: rel(outAbs), absFile: outAbs, engine, requestedEngine: requested,
          voice: res.voiceUsed || opts.voice || null, language, speed, pitch,
          emotion: style, durationSec: await ffprobeDuration(outAbs),
          licenceCaution: ENGINES[engine].monetisedChannelSafe !== true,
          licence: ENGINES[engine].licence, warnings
        };
      } catch (e) {
        attempts.push({ engine, error: String(e.message || e), install: e.install || ENGINES[engine].setup });
      }
    }
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
  const err = new Error(
    `Koi voice engine nahi chala (${chain.join(' -> ')}). ` +
    attempts.map(a => `${a.engine}: ${a.error}`).join(' | ') +
    ' — Mac par Piper setup karo (setup commands install field me hain), tab tak say fallback chalega.');
  err.code = 'TTS_NOT_INSTALLED';
  err.attempts = attempts;
  err.install = attempts[0] ? attempts[0].install : ENGINES.piper.setup;
  err.warnings = warnings;
  throw err;
}

/* ---------------- preview helper ---------------- */
function previewText(language = 'hi') {
  return SAMPLE_SENTENCES[language] || SAMPLE_SENTENCES.hi;
}
/** Chhota sample bana kar do — UI ke "▶ Preview" button ke liye. */
async function preview(opts = {}) {
  const language = ['hi', 'hinglish', 'en'].includes(opts.language) ? opts.language : 'hi';
  const outFile = opts.outFile || path.join('output', 'voice-studio',
    `preview-${opts.engine || DEFAULT_ENGINE}-${slugify(opts.voice || 'default')}-${language}.wav`);
  return synthesize({ ...opts, language, text: previewText(language), outFile });
}

module.exports = {
  ENGINES, DEFAULT_ENGINE, FALLBACK_CHAIN, SAMPLE_SENTENCES, REQUIRED_ATTESTATION,
  KOKORO_VOICES, XTTS_SPEAKERS,
  listEngines, listVoices, synthesize, preview, previewText,
  createCloneProfile, listCloneProfiles, getCloneProfile, deleteCloneProfile,
  applyPitch, pitchFilter, clearDetectionCache,
  PROFILES_FILE, PROFILES_DIR, MODELS_DIR
};
