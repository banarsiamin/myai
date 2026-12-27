'use strict';
/**
 * myai Piper auto-detect — .env galat/placeholder ho tab bhi sahi voice chalegi.
 *
 * Amin ke Mac ki asal haalat (2026-12-24):
 *   models/hi_IN-pratham-medium.onnx (61MB) + .json maujood
 *   .venv/bin/piper chalta hai, faster_whisper / piper_tts / pypdf OK
 *   .env me PIPER_MODEL=/path/to/... placeholder tha — use ignore karte hain.
 *
 * Order: valid env -> .venv/bin -> venv/bin -> PATH.
 * Model order: valid env -> models/hi_IN-pratham-medium.onnx -> models/*.onnx.
 */
const fs = require('fs');
const path = require('path');
const { spawn, execFile } = require('child_process');
const { promisify } = require('util');
const execFileP = promisify(execFile);
const { ROOT } = require('./store');

const MODELS_DIR = process.env.MYAI_VOICE_MODELS_DIR
  ? resolvePath(process.env.MYAI_VOICE_MODELS_DIR) : path.join(ROOT, 'models');

function isPlaceholder(v) {
  return !v || /\/path\/to\/|path\/to\/|hi_IN-\.\.\.|XXXX|placeholder/i.test(String(v));
}
function resolvePath(v) {
  const s = String(v || '').trim().replace(/^["']|["']$/g, '');
  if (!s) return null;
  const expanded = s.startsWith('~/') ? path.join(require('os').homedir(), s.slice(2)) : s;
  return path.isAbsolute(expanded) ? expanded : path.join(ROOT, expanded);
}
async function which(cmd) {
  try { const { stdout } = await execFileP('which', [cmd]); return stdout.trim() || null; }
  catch (_) { return null; }
}
function executable(p) {
  try { fs.accessSync(p, fs.constants.X_OK); return fs.statSync(p).isFile(); } catch (_) { return false; }
}

/** Python: env -> .venv -> venv -> python3 (Amin ke packages .venv me hain). */
async function findPython() {
  const env = process.env.PYTHON_BIN || process.env.MYAI_PYTHON;
  if (env && !isPlaceholder(env)) {
    const p = resolvePath(env);
    if (p && executable(p)) return { bin: p, source: 'env' };
    const w = await which(env); if (w) return { bin: w, source: 'env-path' };
  }
  for (const rel of ['.venv/bin/python', 'venv/bin/python', '.venv/Scripts/python.exe']) {
    const p = path.join(ROOT, rel);
    if (executable(p)) return { bin: p, source: rel.split('/')[0] };
  }
  const w = await which('python3') || await which('python');
  return w ? { bin: w, source: 'path' } : { bin: null, source: null };
}

let _modCache = { at: 0, bin: null, modules: null };
async function pythonModules(force = false) {
  const py = await findPython();
  if (!py.bin) return { ...py, modules: { faster_whisper: false, piper_tts: false, piper: false, pypdf: false, kokoro: false, TTS: false, f5_tts: false } };
  if (!force && _modCache.modules && _modCache.bin === py.bin && Date.now() - _modCache.at < 60000) {
    return { ...py, modules: _modCache.modules };
  }
  let modules = { faster_whisper: false, piper_tts: false, piper: false, pypdf: false, kokoro: false, TTS: false, f5_tts: false };
  const code = [
    'import importlib.util, json',
    'out={}',
    'for m in ["faster_whisper","piper_tts","piper","pypdf","kokoro","TTS","f5_tts"]:',
    '    try: out[m]=importlib.util.find_spec(m) is not None',
    '    except Exception: out[m]=False',
    'print(json.dumps(out))'
  ].join('\n');
  try {
    const { stdout } = await execFileP(py.bin, ['-c', code], { timeout: 30000 });
    modules = { ...modules, ...JSON.parse(stdout.trim().split('\n').pop()) };
  } catch (_) { /* false hi sach hai */ }
  _modCache = { at: Date.now(), bin: py.bin, modules };
  return { ...py, modules };
}

async function findPiperBin() {
  const env = process.env.PIPER_BIN;
  if (env && !isPlaceholder(env)) {
    const p = resolvePath(env);
    if (p && executable(p)) return { bin: p, source: 'env' };
    // PIPER_BIN=piper jaisa naam: PATH me dhoondho, par .venv ko pehle mauka do
    if (!env.includes('/')) {
      const venv = path.join(ROOT, '.venv/bin/piper');
      if (executable(venv)) return { bin: venv, source: '.venv (env naam tha, venv pehle)' };
      const w = await which(env); if (w) return { bin: w, source: 'env-path' };
    }
  }
  for (const rel of ['.venv/bin/piper', 'venv/bin/piper']) {
    const p = path.join(ROOT, rel);
    if (executable(p)) return { bin: p, source: rel.split('/')[0] };
  }
  const w = await which('piper');
  return w ? { bin: w, source: 'path' } : { bin: null, source: null };
}

function modelInfo(full) {
  const base = path.basename(full, '.onnx');
  let sizeMB = null;
  try { sizeMB = Math.round(fs.statSync(full).size / 104857.6) / 10; } catch (_) {}
  return { id: base, name: base, path: full,
    file: path.relative(ROOT, full).startsWith('..') ? full : path.relative(ROOT, full),
    sizeMB, hasConfig: fs.existsSync(full + '.json') };
}
function listModels() {
  const out = [];
  try {
    for (const f of fs.readdirSync(MODELS_DIR).sort()) {
      if (f.toLowerCase().endsWith('.onnx')) out.push(modelInfo(path.join(MODELS_DIR, f)));
    }
  } catch (_) {}
  return out;
}
function findModel() {
  const env = process.env.PIPER_MODEL;
  const envPlaceholder = isPlaceholder(env);
  if (env && !envPlaceholder) {
    const p = resolvePath(env);
    if (p && fs.existsSync(p)) return { model: modelInfo(p), source: 'env', envPlaceholder: false };
  }
  const models = listModels();
  const pref = models.find(m => m.id === 'hi_IN-pratham-medium')
    || models.find(m => m.id.startsWith('hi_IN')) || models[0] || null;
  return { model: pref, source: pref ? 'models/ auto-detect' : null, envPlaceholder,
    envValue: env || null, envIgnored: Boolean(env && (envPlaceholder || !fs.existsSync(resolvePath(env) || ''))) };
}

async function detect(force = false) {
  const [bin, py] = await Promise.all([findPiperBin(), pythonModules(force)]);
  const found = findModel();
  const ready = Boolean(bin.bin && found.model && found.model.hasConfig);
  return {
    ready, ok: ready,
    bin: bin.bin, binSource: bin.source,
    model: found.model ? found.model.id : null,
    modelName: found.model ? found.model.id : null,
    modelPath: found.model ? found.model.path : null,
    modelFile: found.model ? found.model.file : null,
    modelSizeMB: found.model ? found.model.sizeMB : null,
    hasConfig: found.model ? found.model.hasConfig : false,
    modelSource: found.source,
    models: listModels(),
    env: { PIPER_BIN: process.env.PIPER_BIN || null, PIPER_MODEL: process.env.PIPER_MODEL || null,
      placeholderIgnored: found.envIgnored,
      note: found.envIgnored ? '.env ka PIPER_MODEL placeholder/galat tha — ignore karke models/ se sahi voice li gayi. setup.sh chalane se .env bhi theek ho jayega.' : null },
    python: py.bin, pythonSource: py.source, modules: py.modules,
    whisper: { installed: Boolean(py.modules.faster_whisper), ok: Boolean(py.modules.faster_whisper),
      model: process.env.WHISPER_MODEL || 'small', python: py.bin },
    pdf: { installed: Boolean(py.modules.pypdf), ok: Boolean(py.modules.pypdf), python: py.bin },
    status: ready ? `✅ Piper ready — ${found.model.id} (${found.model.sizeMB}MB), bin: ${bin.bin}`
      : (!bin.bin ? '❌ Piper binary nahi mila — .venv/bin/piper ya pip install piper-tts'
        : !found.model ? '❌ Piper hai par models/*.onnx voice nahi hai — setup.sh se Hindi voice download karo'
        : '⚠️ Voice .onnx hai par .onnx.json config missing hai — dono files chahiye'),
  };
}

/** Text -> wav. Piper CLI (Amin ke version ke hisaab se): -m MODEL -f OUT, text stdin se. */
async function synthesize(text, outWav, opts = {}) {
  const d = await detect();
  if (!d.bin) { const e = new Error('Piper binary nahi mila'); e.code = 'PIPER_NOT_INSTALLED';
    e.install = ['cd myai && .venv/bin/pip install piper-tts', 'ya: pip3 install piper-tts']; throw e; }
  if (!d.modelPath) { const e = new Error('Piper voice model models/*.onnx me nahi mila'); e.code = 'PIPER_MODEL_MISSING';
    e.install = ['bash setup.sh  # Hindi voice download ka option dega',
      'ya manually hi_IN-pratham-medium.onnx + .onnx.json models/ me rakho']; throw e; }
  const speed = Math.min(2, Math.max(0.5, Number(opts.speed) || 1));
  fs.mkdirSync(path.dirname(outWav), { recursive: true });
  await new Promise((resolve, reject) => {
    const p = spawn(d.bin, ['-m', d.modelPath, '-f', outWav,
      '--length-scale', String((1 / speed).toFixed(3))]);
    let err = '';
    p.stderr.on('data', c => { err += c; });
    p.on('error', reject);
    p.on('close', c => c === 0 && fs.existsSync(outWav) ? resolve()
      : reject(new Error('Piper fail (exit ' + c + '): ' + err.slice(-400))));
    p.stdin.end(String(text || ''));
  });
  return { file: outWav, engine: 'piper', model: d.model, bin: d.bin,
    sizeBytes: fs.statSync(outWav).size };
}

/** Voice test: output/voice-test/ me wav banata hai taaki 📁 Output tab me dikhe/play ho. */
async function testVoice(text) {
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const out = path.join(ROOT, 'output', 'voice-test', `piper-test-${stamp}.wav`);
  const r = await synthesize(text || 'नमस्ते अमीन, मैं आपकी ऑफ़लाइन हिंदी आवाज़ हूँ। पाइपर सही चल रहा है।', out);
  return { ok: true, ...r, file: path.relative(ROOT, out), absFile: out,
    outputLink: '/#output', note: '📁 Output tab me ye voice file play/download kar sakte ho.' };
}

module.exports = { detect, synthesize, testVoice, findPython, pythonModules, findPiperBin, findModel, listModels, isPlaceholder, MODELS_DIR };
