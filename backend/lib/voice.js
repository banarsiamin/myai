'use strict';
/**
 * myai voice — offline-first STT/TTS.
 * STT: faster-whisper (Python, primary) ya whisper.cpp (WHISPER_CPP_BIN + WHISPER_MODEL).
 * TTS: Piper Hindi (PIPER_MODEL) ya macOS `say` fallback.
 * Koi paid API nahi. Model ek baar download, phir offline.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFile } = require('child_process');
const { promisify } = require('util');
const execFileP = promisify(execFile);
const { ROOT } = require('./store');
const piperLib = require('./piper');

const INSTALL_HINTS = {
  stt: [
    'Offline voice sunne ke liye (ek baar internet, phir offline):',
    '  pip3 install faster-whisper',
    '  Pehli baar "small" model (~500MB) download hoga, phir bina net chalega.',
    '  M4 16GB par small model aaram se chalta hai; zyada accuracy chahiye to WHISPER_MODEL=medium (~1.5GB, slow).',
    'Alternative: brew install whisper-cpp, phir model download karke WHISPER_CPP_BIN aur WHISPER_MODEL env set karo.'
  ],
  tts: [
    'Behtar Hindi voice ke liye Piper (offline):',
    '  pip3 install piper-tts',
    '  Hindi voice model download karo: https://huggingface.co/rhasspy/piper-voices (hi_IN folder, .onnx + .onnx.json)',
    '  Voice .onnx + .onnx.json models/ me rakho — myai khud dhoondh lega (.env placeholder ho tab bhi).',
    '  Test: curl -X POST http://127.0.0.1:3877/voice/test',
    'Tab tak macOS par `say` fallback chalega (Hindi voice System Settings > Accessibility > Spoken Content se add karo).'
  ]
};

async function which(cmd) {
  try { const { stdout } = await execFileP('which', [cmd]); return stdout.trim() || null; }
  catch (_) { return null; }
}

async function voiceStatus() {
  const [say, whisperCpp, piper] = await Promise.all([
    process.platform === 'darwin' ? which('say') : null,
    process.env.WHISPER_CPP_BIN ? Promise.resolve(process.env.WHISPER_CPP_BIN) : which('whisper-cli'),
    piperLib.detect(),
  ]);
  const fasterWhisper = Boolean(piper.modules && piper.modules.faster_whisper);
  return {
    python: piper.python, pythonSource: piper.pythonSource, modules: piper.modules,
    stt: { fasterWhisper, whisperCpp: whisperCpp || null,
      model: process.env.WHISPER_MODEL || 'small',
      ready: fasterWhisper || Boolean(whisperCpp), ok: fasterWhisper || Boolean(whisperCpp),
      status: fasterWhisper ? '✅ Whisper OK (' + piper.python + ')' : '❌ faster-whisper nahi mila',
      install: fasterWhisper || whisperCpp ? null : INSTALL_HINTS.stt },
    pdf: { installed: Boolean(piper.modules && piper.modules.pypdf),
      ok: Boolean(piper.modules && piper.modules.pypdf),
      status: piper.modules && piper.modules.pypdf ? '✅ PDF OK (pypdf)' : '❌ pypdf nahi mila' },
    piper,
    tts: { piper: piper.bin, piperModel: piper.modelPath, piperModelName: piper.model,
      piperReady: piper.ready, sayFallback: Boolean(say),
      ready: Boolean(piper.ready || say), status: piper.status,
      install: piper.ready ? null : INSTALL_HINTS.tts },
    note: 'Voice offline chalegi jab upar wale model ek baar download ho jayein. Browser SpeechRecognition sirf online fallback hai.'
  };
}

/** audioBuffer: Buffer (webm/wav/m4a jo browser bheje). Return {text, language} */
async function transcribe(audioBuffer, mime = 'audio/webm') {
  const ext = mime.includes('wav') ? 'wav' : mime.includes('mp4') || mime.includes('m4a') ? 'm4a' : 'webm';
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'myai-voice-'));
  const inFile = path.join(tmpDir, `in.${ext}`);
  fs.writeFileSync(inFile, audioBuffer);
  try {
    const status = await voiceStatus();
    if (status.stt.fasterWhisper) {
      const model = process.env.WHISPER_MODEL || 'small';
      const script = [
        'import sys, json',
        'from faster_whisper import WhisperModel',
        `m = WhisperModel(${JSON.stringify(model)}, device="auto", compute_type="auto")`,
        'segments, info = m.transcribe(sys.argv[1], language=None, vad_filter=True)',
        'print(json.dumps({"text": " ".join(s.text.strip() for s in segments).strip(), "language": info.language}))'
      ].join('\n');
      const { stdout } = await execFileP(status.python || 'python3', ['-c', script, inFile],
        { timeout: 300000, maxBuffer: 10 * 1024 * 1024 });
      return JSON.parse(stdout.trim().split('\n').pop());
    }
    if (status.stt.whisperCpp) {
      // whisper.cpp ko 16kHz wav chahiye — ffmpeg se convert
      const wav = path.join(tmpDir, 'in.wav');
      await execFileP('ffmpeg', ['-y', '-i', inFile, '-ar', '16000', '-ac', '1', wav], { timeout: 60000 });
      const modelPath = process.env.WHISPER_MODEL_PATH || path.join(ROOT, 'models', 'ggml-small.bin');
      const { stdout } = await execFileP(status.stt.whisperCpp,
        ['-m', modelPath, '-f', wav, '-l', 'auto', '-nt'], { timeout: 300000, maxBuffer: 10 * 1024 * 1024 });
      return { text: stdout.trim(), language: 'auto' };
    }
    const err = new Error('Offline STT install nahi hai');
    err.code = 'STT_NOT_INSTALLED'; err.install = INSTALL_HINTS.stt;
    throw err;
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

/** Return {audio: Buffer, mime, engine} ya {spokenOnMac:true} jab say se seedha bol diya */
async function speak(text) {
  const clean = String(text || '').slice(0, 1200);
  if (!clean) throw new Error('text zaroori hai');
  const status = await voiceStatus();
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'myai-tts-'));
  try {
    if (status.tts.piperReady) {
      const out = path.join(tmpDir, 'out.wav');
      await piperLib.synthesize(clean, out);
      return { audio: fs.readFileSync(out), mime: 'audio/wav', engine: 'piper' };
    }
    if (status.tts.sayFallback) {
      const out = path.join(tmpDir, 'out.aiff');
      const voice = process.env.SAY_VOICE || 'Lekha'; // Hindi voice, na ho to default
      try { await execFileP('say', ['-v', voice, '-o', out, clean], { timeout: 120000 }); }
      catch (_) { await execFileP('say', ['-o', out, clean], { timeout: 120000 }); }
      // Browser ke liye wav me badlo
      const wav = path.join(tmpDir, 'out.wav');
      await execFileP('ffmpeg', ['-y', '-i', out, wav], { timeout: 60000 });
      return { audio: fs.readFileSync(wav), mime: 'audio/wav', engine: 'macos-say' };
    }
    const err = new Error('Offline TTS install nahi hai');
    err.code = 'TTS_NOT_INSTALLED'; err.install = INSTALL_HINTS.tts;
    throw err;
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

module.exports = { voiceStatus, transcribe, speak, INSTALL_HINTS };
