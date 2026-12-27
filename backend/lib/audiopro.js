'use strict';
/**
 * myai audiopro — professional audio kaam, offline-first, ffmpeg par.
 * Zero npm dependencies (Node built-ins + ffmpeg/ffprobe).
 *
 * Kya hai:
 *  - ttsPlan(lang)        hi/en/ur ke liye engine options, sachchai ke saath
 *                         (Urdu offline TTS kamzor hai — jhoota vaada nahi)
 *  - audioEnhance(input)  noise kam + echo-tail gate + compressor + loudnorm
 *                         (two-pass EBU R128, Shorts/Reels ke liye -16 LUFS)
 *  - extractAudio(video)  video se saaf WAV/MP3 audio nikalo
 *  - transcribe(input)    faster-whisper ho to timestamps ke saath text,
 *                         na ho to saaf install hint (fake text kabhi nahi)
 *  - beatDetect(input)    energy-onset se BPM + beat times (andaaz, DAW nahi)
 *  - duckingMix({...})    voice aate hi music apne aap dheema (sidechain)
 *  - sfxPlan(scene)       scene ke hisaab se ambience/SFX/music ka plan
 *
 * Sachchai wali limits:
 *  - ffmpeg me asli "echo/reverb removal" (dereverberation) nahi hota.
 *    audioEnhance gate se echo ki poonchh (tails) kaat-ta hai aur noise
 *    kam karta hai — goonj wala kamra poori tarah studio nahi banega.
 *  - beatDetect simple energy method hai; complex gaane par BPM aadha/double
 *    ho sakta hai. Confidence score saath aata hai.
 *
 * Parent integration example:
 *   const ap = require('./lib/audiopro');
 *   const plan = await ap.ttsPlan('hi');
 *   const clean = await ap.audioEnhance('voice.wav');
 *   const mixed = await ap.duckingMix({ voiceFile: clean.outFile, musicFile: 'bgm.mp3' });
 */
const fs = require('fs');
const path = require('path');
const { spawn, execFile } = require('child_process');
const { promisify } = require('util');
const execFileP = promisify(execFile);
const { ROOT } = require('./store');
const piperLib = require('./piper');

const FFMPEG = process.env.FFMPEG_BIN || 'ffmpeg';
const FFPROBE = process.env.FFPROBE_BIN || 'ffprobe';
const round2 = n => Math.round(n * 100) / 100;

async function which(cmd) {
  try { const { stdout } = await execFileP('which', [cmd]); return stdout.trim() || null; }
  catch (_) { return null; }
}

async function requireFfmpeg() {
  if (!(await which(FFMPEG)) && !fs.existsSync(FFMPEG)) {
    throw new Error('ffmpeg nahi mila. Mac par: brew install ffmpeg. Bina iske audio kaam nahi hoga.');
  }
}

function defaultOut(input, subdir, suffix, ext) {
  const dir = path.join(ROOT, 'cache', subdir);
  fs.mkdirSync(dir, { recursive: true });
  const base = path.basename(String(input), path.extname(String(input)))
    .replace(/[^\w\-]+/g, '-').slice(0, 60) || 'audio';
  return path.join(dir, `${base}-${suffix}.${ext}`);
}

async function runFfmpeg(args, opts = {}) {
  await requireFfmpeg();
  try {
    const { stdout, stderr } = await execFileP(FFMPEG, args,
      { timeout: opts.timeoutMs || 600000, maxBuffer: 64 * 1024 * 1024 });
    return { stdout, stderr };
  } catch (e) {
    const tail = String(e.stderr || e.message || e).split('\n').slice(-8).join('\n');
    throw new Error(`ffmpeg fail hua:\n${tail}`);
  }
}

/** ffprobe se duration + audio stream ki jaankari. */
async function probeAudio(file) {
  if (!fs.existsSync(file)) throw new Error(`File nahi mili: ${file}`);
  try {
    const { stdout } = await execFileP(FFPROBE, ['-v', 'error', '-show_format',
      '-show_streams', '-of', 'json', file], { timeout: 30000 });
    const data = JSON.parse(stdout);
    const audio = (data.streams || []).find(s => s.codec_type === 'audio') || null;
    const video = (data.streams || []).find(s => s.codec_type === 'video') || null;
    return {
      file, durationSec: data.format && data.format.duration
        ? round2(parseFloat(data.format.duration)) : null,
      format: data.format ? data.format.format_name : null,
      hasAudio: Boolean(audio), hasVideo: Boolean(video),
      audio: audio ? { codec: audio.codec_name, sampleRate: Number(audio.sample_rate) || null,
        channels: audio.channels || null } : null,
    };
  } catch (e) {
    if (e.code === 'ENOENT') throw new Error('ffprobe nahi mila. Mac par: brew install ffmpeg (ffprobe saath aata hai).');
    throw new Error(`ffprobe fail: ${String(e.stderr || e.message).slice(-300)}`);
  }
}

// ---------------------------------------------------------------- TTS plan -
const TTS_ENGINES = {
  hi: [
    { engine: 'piper', voice: 'hi_IN-pratham-medium', quality: 'achhi, saaf Hindi',
      offline: true, licence: 'Piper MIT; voice model ka licence download page par check karo',
      install: 'pip3 install piper-tts + hi_IN voice .onnx (huggingface.co/rhasspy/piper-voices), PIPER_MODEL env set karo',
      note: 'Default choice. Bahut halka (~60MB), tez, monetised channel ke liye theek.' },
    { engine: 'kokoro', voice: 'hf_alpha / hm_omega (lang_code h)', quality: 'piper se natural',
      offline: true, licence: 'Apache-2.0 — monetised OK',
      install: 'brew install espeak-ng && pip3 install kokoro soundfile (weights ~330MB, phir offline)',
      note: 'Hindi voice naye Kokoro version me hai — install ke baad verify karo, purane me nahi milegi.' },
    { engine: 'macos-say', voice: 'Lekha (hi_IN)', quality: 'theek-thaak, robotic si',
      offline: true, licence: 'macOS built-in',
      install: 'System Settings > Accessibility > Spoken Content se Hindi voice add karo',
      note: 'Sirf Mac par. Bina install ke fallback.' },
    { engine: 'espeak-ng', voice: 'hi', quality: 'robotic, sirf emergency',
      offline: true, licence: 'GPL-3.0',
      install: 'brew install espeak-ng',
      note: 'Awaaz machine jaisi — video ke liye recommend nahi, sirf test/fallback.' },
    { engine: 'xtts', voice: 'cloned (apni awaaz)', quality: 'sabse natural + cloning',
      offline: true, licence: '⚠️ CPML NON-COMMERCIAL — monetised channel par mat lagao',
      install: 'pip3 install coqui-tts, COQUI_TOS_AGREED=1, model ~1.8GB',
      note: 'Sirf personal test ke liye. backend/scripts/xtts_tts.py ready hai.' },
  ],
  en: [
    { engine: 'kokoro', voice: 'af_heart / am_adam (lang_code a)', quality: 'bahut natural',
      offline: true, licence: 'Apache-2.0 — monetised OK',
      install: 'brew install espeak-ng && pip3 install kokoro soundfile',
      note: 'English ke liye best offline choice.' },
    { engine: 'piper', voice: 'en_US-lessac-medium', quality: 'achhi, saaf',
      offline: true, licence: 'Piper MIT; voice licence check karo',
      install: 'pip3 install piper-tts + en_US voice .onnx',
      note: 'Halka aur tez.' },
    { engine: 'macos-say', voice: 'Samantha / Daniel', quality: 'theek-thaak',
      offline: true, licence: 'macOS built-in', install: 'Kuch nahi — Mac me pehle se hai',
      note: 'Sirf Mac par fallback.' },
    { engine: 'espeak-ng', voice: 'en', quality: 'robotic',
      offline: true, licence: 'GPL-3.0', install: 'brew install espeak-ng',
      note: 'Sirf emergency fallback.' },
  ],
  ur: [
    { engine: 'espeak-ng', voice: 'ur', quality: 'robotic, samajh aati hai par machine jaisi',
      offline: true, licence: 'GPL-3.0', install: 'brew install espeak-ng',
      note: 'Offline Urdu ka yahi pakka option hai — quality ki ummeed kam rakho.' },
    { engine: 'macos-say', voice: 'Urdu voice (agar Mac me available ho)', quality: 'check karna padega',
      offline: true, licence: 'macOS built-in',
      install: 'Terminal: say -v "?" | grep -i ur — voice dikhe to System Settings se download karo',
      note: 'Har macOS version me Urdu voice nahi hoti. Pehle upar wala command chala kar confirm karo.' },
  ],
};

const TTS_WARNINGS = {
  hi: ['Script Devanagari me do — Roman Hinglish Piper/Kokoro galat padhega. Hinglish ho to pehle Devanagari me badlo.'],
  en: ['Numbers/symbols shabdon me likho (Rs.500 -> five hundred rupees) warna TTS atak sakta hai.'],
  ur: [
    'Sachchai: Piper aur Kokoro me Urdu voice nahi hai, XTTS me bhi Urdu nahi hai (aur woh non-commercial bhi hai).',
    'Offline Urdu TTS abhi kamzor hai. Behtar raaste: (1) apni awaaz record karo, (2) espeak-ng robotic chalao, (3) Hindi voice se Urdu script padhwana — lehja galat hoga, recommend nahi.',
    'Script Urdu (Nastaliq) me do; Roman Urdu espeak bhi sahi nahi padhega.',
  ],
};

/**
 * Language ke liye TTS engine plan — kaunsa engine is machine par sach me
 * available hai, kaunsa install karna padega, licence kya hai.
 * lang: 'hi' | 'en' | 'ur' ('hindi'/'english'/'urdu'/'hinglish' bhi chalega)
 */
async function ttsPlan(lang = 'hi') {
  const aliases = { hindi: 'hi', hinglish: 'hi', english: 'en', urdu: 'ur' };
  const code = aliases[String(lang).toLowerCase()] || String(lang).toLowerCase();
  if (!TTS_ENGINES[code]) {
    return { ok: false, lang: code, error: `Language "${lang}" ka plan nahi hai. hi / en / ur me se chuno.` };
  }
  const piperDetect = await piperLib.detect();
  const [espeak, say] = await Promise.all([
    which('espeak-ng'),
    process.platform === 'darwin' ? which('say') : Promise.resolve(null),
  ]);
  const piper = piperDetect.bin; const python3 = piperDetect.python;
  let kokoro = false;
  if (python3) {
    try {
      await execFileP(python3, ['-c', 'import kokoro'], { timeout: 15000 });
      kokoro = true;
    } catch (_) { kokoro = false; }
  }
  const piperModel = piperDetect.modelPath;
  const availability = {
    piper: piperDetect.ready,
    kokoro,
    'macos-say': Boolean(say),
    'espeak-ng': Boolean(espeak),
    xtts: fs.existsSync(path.join(ROOT, 'backend', 'scripts', 'xtts_tts.py')),
  };
  const options = TTS_ENGINES[code].map(o => ({
    ...o,
    availableHere: o.engine === 'xtts' ? null : availability[o.engine],
    ...(o.engine === 'piper' && piper && !availability.piper
      ? { missing: piperDetect.status } : {}),
    ...(o.engine === 'xtts'
      ? { missing: 'Script ready hai; coqui-tts install + model download ke bina nahi chalega. Non-commercial hai.' } : {}),
  }));
  const recommended = options.find(o => o.availableHere === true) || options[0];
  return {
    ok: true, lang: code,
    recommended: { engine: recommended.engine, voice: recommended.voice,
      availableHere: recommended.availableHere,
      ...(recommended.availableHere ? {} : { installFirst: recommended.install }) },
    options,
    warnings: TTS_WARNINGS[code],
    note: 'Ek baar engine+voice download ho jaye to TTS poora offline chalta hai. Online TTS (jaise edge-tts) jaan-boojh kar list me nahi hai — offline-first rule.',
  };
}

// ------------------------------------------------------------ enhance ------
/**
 * Voice saaf karo: highpass (ghoom-ghoom) -> afftdn noise reduction ->
 * gate (echo tails) -> compressor -> loudnorm two-pass (-16 LUFS default,
 * Shorts/Reels/YouTube ke liye sahi).
 * opts: { outFile, denoise: 'light'|'medium'|'strong'|'off',
 *         echoReduce: true, loudnessLUFS: -16, truePeak: -1.5 }
 */
async function audioEnhance(input, opts = {}) {
  if (!fs.existsSync(input)) throw new Error(`File nahi mili: ${input}`);
  const probe = await probeAudio(input);
  if (!probe.hasAudio) throw new Error(`Is file me audio stream hi nahi hai: ${input}`);
  const outFile = opts.outFile || defaultOut(input, 'audio-enhanced', 'enhanced', 'wav');
  fs.mkdirSync(path.dirname(outFile), { recursive: true });

  const denoise = opts.denoise || 'medium';
  const nr = { light: 6, medium: 12, strong: 20 }[denoise];
  const chain = ['highpass=f=80'];
  if (nr) chain.push(`afftdn=nr=${nr}:nf=-25`);
  if (opts.echoReduce !== false) {
    // Gate: bolne ke beech ki goonj/noise dabao. Halka rakha hai taaki
    // dheemi awaaz na kate. Asli dereverb ffmpeg me nahi hota — sachchai.
    chain.push('agate=threshold=0.02:ratio=2:attack=5:release=180');
  }
  chain.push('acompressor=threshold=-18dB:ratio=3:attack=5:release=200');
  const targetI = typeof opts.loudnessLUFS === 'number' ? opts.loudnessLUFS : -16;
  const targetTP = typeof opts.truePeak === 'number' ? opts.truePeak : -1.5;
  const loudnorm = `loudnorm=I=${targetI}:TP=${targetTP}:LRA=11`;

  // Pass 1: loudness naapo.
  let measured = null;
  try {
    const { stderr } = await runFfmpeg(['-hide_banner', '-i', input,
      '-af', `${chain.join(',')},${loudnorm}:print_format=json`, '-f', 'null', '-']);
    const match = stderr.match(/\{[^{}]*"input_i"[^{}]*\}/s);
    if (match) measured = JSON.parse(match[0]);
  } catch (_) { measured = null; /* pass 2 single-pass chalega */ }

  // Pass 2: measured values ke saath linear loudnorm (zyada saaf result).
  let loudFilter = loudnorm;
  if (measured && isFinite(parseFloat(measured.input_i))) {
    loudFilter = `${loudnorm}:measured_I=${measured.input_i}:measured_TP=${measured.input_tp}` +
      `:measured_LRA=${measured.input_lra}:measured_thresh=${measured.input_thresh}` +
      `:offset=${measured.target_offset}:linear=true`;
  }
  await runFfmpeg(['-y', '-hide_banner', '-i', input,
    '-af', `${chain.join(',')},${loudFilter}`, '-ar', '48000', outFile]);
  const outProbe = await probeAudio(outFile);
  return {
    ok: true, input, outFile, durationSec: outProbe.durationSec,
    applied: { denoise, echoReduce: opts.echoReduce !== false,
      loudnessLUFS: targetI, truePeak: targetTP, twoPass: Boolean(measured) },
    measuredInput: measured ? { integratedLUFS: parseFloat(measured.input_i),
      truePeak: parseFloat(measured.input_tp) } : null,
    note: 'Noise/echo-tail kam hua, volume -16 LUFS par set. Goonj wala kamra poora studio nahi banta — recording jagah naram (parde/bistar wala kamra) rakho.',
  };
}

// ------------------------------------------------------------- extract -----
/** Video se audio nikalo. opts: { outFile, format: 'wav'|'mp3', mono } */
async function extractAudio(video, opts = {}) {
  if (!fs.existsSync(video)) throw new Error(`File nahi mili: ${video}`);
  const probe = await probeAudio(video);
  if (!probe.hasAudio) {
    throw new Error(`Is video me audio track hi nahi hai: ${video}. Pehle voice/music jodo, phir extract hoga.`);
  }
  const format = opts.format === 'mp3' ? 'mp3' : 'wav';
  const outFile = opts.outFile || defaultOut(video, 'audio-extract', 'audio', format);
  fs.mkdirSync(path.dirname(outFile), { recursive: true });
  const codec = format === 'mp3' ? ['-c:a', 'libmp3lame', '-b:a', '192k'] : ['-c:a', 'pcm_s16le'];
  await runFfmpeg(['-y', '-hide_banner', '-i', video, '-vn',
    ...(opts.mono ? ['-ac', '1'] : []), '-ar', '48000', ...codec, outFile]);
  const outProbe = await probeAudio(outFile);
  return { ok: true, input: video, outFile, format,
    durationSec: outProbe.durationSec, sourceAudio: probe.audio };
}

// ----------------------------------------------------------- transcribe ----
/**
 * faster-whisper se text + timestamps. Installed na ho to {ok:false} aur
 * install hint — nakli transcript kabhi nahi.
 * opts: { language: 'hi'|'en'|'ur'|null(auto), model, wordTimestamps }
 */
async function transcribe(input, opts = {}) {
  if (!fs.existsSync(input)) throw new Error(`File nahi mili: ${input}`);
  const python3 = (await piperLib.findPython()).bin;
  let available = false;
  if (python3) {
    try {
      await execFileP(python3, ['-c', 'import faster_whisper'], { timeout: 15000 });
      available = true;
    } catch (_) { available = false; }
  }
  if (!available) {
    return { ok: false, input, engine: 'faster-whisper',
      error: 'faster-whisper installed nahi hai — transcript nahi ban sakta.',
      install: [
        'pip3 install faster-whisper',
        'Pehli baar "small" model (~500MB) download hoga, phir bina net chalega.',
        'Zyada accuracy: WHISPER_MODEL=medium (~1.5GB, slow). Urdu ke liye medium behtar rahega.',
      ],
      note: 'Tab tak captions haath se / script se banao — main jhoota transcript nahi dunga.' };
  }
  const model = opts.model || process.env.WHISPER_MODEL || 'small';
  const language = opts.language || null;
  const script = [
    'import sys, json',
    'from faster_whisper import WhisperModel',
    `m = WhisperModel(${JSON.stringify(model)}, device="auto", compute_type="auto")`,
    `segments, info = m.transcribe(sys.argv[1], language=${language ? JSON.stringify(language) : 'None'}, vad_filter=True, word_timestamps=${opts.wordTimestamps ? 'True' : 'False'})`,
    'out = []',
    'for s in segments:',
    '    seg = {"start": round(s.start, 2), "end": round(s.end, 2), "text": s.text.strip()}',
    '    if s.words: seg["words"] = [{"start": round(w.start,2), "end": round(w.end,2), "word": w.word} for w in s.words]',
    '    out.append(seg)',
    'print(json.dumps({"language": info.language, "languageProbability": round(info.language_probability,3), "segments": out}, ensure_ascii=False))',
  ].join('\n');
  try {
    const { stdout } = await execFileP(python3, ['-c', script, input],
      { timeout: opts.timeoutMs || 1800000, maxBuffer: 64 * 1024 * 1024 });
    const data = JSON.parse(stdout.trim().split('\n').pop());
    return { ok: true, input, engine: 'faster-whisper', model,
      language: data.language, languageProbability: data.languageProbability,
      text: data.segments.map(s => s.text).join(' ').trim(),
      segments: data.segments,
      note: 'Captions ke liye segments ke start/end use karo. Hindi/Urdu me naam-jagah ki spelling ek baar check kar lena.' };
  } catch (e) {
    return { ok: false, input, engine: 'faster-whisper', model,
      error: `Transcribe fail: ${String(e.stderr || e.message).slice(-400)}` };
  }
}

// ------------------------------------------------------------ beat detect --
/**
 * Energy-onset beat detection. PCM decode karke frame energy ke uchhaal
 * (onsets) se beat times + autocorrelation se BPM.
 * Return: { bpm, beats: [sec...], confidence: 0..1, method, note }
 */
async function beatDetect(input, opts = {}) {
  if (!fs.existsSync(input)) throw new Error(`File nahi mili: ${input}`);
  await requireFfmpeg();
  const sampleRate = 22050;
  const pcm = await new Promise((resolve, reject) => {
    const child = spawn(FFMPEG, ['-hide_banner', '-i', input, '-vn',
      '-ac', '1', '-ar', String(sampleRate), '-f', 's16le', '-']);
    const chunks = [];
    let err = '';
    child.stdout.on('data', c => chunks.push(c));
    child.stderr.on('data', c => { err += c; });
    child.on('error', reject);
    child.on('close', code => code === 0
      ? resolve(Buffer.concat(chunks))
      : reject(new Error(`ffmpeg decode fail: ${err.slice(-300)}`)));
  });
  const samples = Math.floor(pcm.length / 2);
  if (samples < sampleRate) throw new Error('Audio bahut chhota hai (1 sec se kam) — beat nahi nikal sakta.');
  const hop = 512, frame = 1024;
  const frames = Math.floor((samples - frame) / hop);
  const energy = new Float64Array(frames);
  for (let f = 0; f < frames; f++) {
    let sum = 0;
    const start = f * hop;
    for (let i = 0; i < frame; i += 2) { // har doosra sample — tez, kaafi sahi
      const v = pcm.readInt16LE((start + i) * 2) / 32768;
      sum += v * v;
    }
    energy[f] = Math.sqrt(sum / (frame / 2));
  }
  // Onset envelope: energy ka positive badhaav.
  const onset = new Float64Array(frames);
  for (let f = 1; f < frames; f++) onset[f] = Math.max(0, energy[f] - energy[f - 1]);
  const mean = onset.reduce((a, b) => a + b, 0) / frames;
  const std = Math.sqrt(onset.reduce((a, b) => a + (b - mean) ** 2, 0) / frames);
  const threshold = mean + (opts.sensitivity || 1.0) * std;
  const minGapFrames = Math.round(0.25 * sampleRate / hop); // 240 BPM se tez beat nahi
  const beats = [];
  let lastBeatFrame = -minGapFrames;
  for (let f = 1; f < frames - 1; f++) {
    if (onset[f] > threshold && onset[f] >= onset[f - 1] && onset[f] >= onset[f + 1]
        && f - lastBeatFrame >= minGapFrames) {
      beats.push(Math.round(f * hop / sampleRate * 1000) / 1000);
      lastBeatFrame = f;
    }
  }
  // BPM: onset envelope ka autocorrelation, 60-180 BPM range me.
  const secPerFrame = hop / sampleRate;
  const minLag = Math.round(60 / 180 / secPerFrame);
  const maxLag = Math.round(60 / 60 / secPerFrame);
  // Autocorrelation ke liye onset ko halka smooth karo — beat frame ke
  // beech me padti hai to bina smoothing score do lag me bant jata hai.
  const smooth = new Float64Array(frames);
  for (let f = 0; f < frames; f++) {
    smooth[f] = (onset[f - 1] || 0) * 0.25 + onset[f] * 0.5 + (onset[f + 1] || 0) * 0.25;
  }
  let bestLag = null, bestScore = -Infinity, zeroScore = 0;
  const scores = new Map();
  for (let f = 0; f < frames; f++) zeroScore += smooth[f] * smooth[f];
  for (let lag = minLag; lag <= maxLag && lag < frames; lag++) {
    let score = 0;
    for (let f = 0; f + lag < frames; f++) score += smooth[f] * smooth[f + lag];
    scores.set(lag, score);
    if (score > bestScore) { bestScore = score; bestLag = lag; }
  }
  // Octave correction: aadha tempo (60) aksar asli (120) se zyada score
  // le leta hai kyunki har doosri beat milti hai. Aadhe lag ka score
  // kareeb ho to wahi asli tempo hai.
  while (bestLag && Math.round(bestLag / 2) >= minLag) {
    const half = Math.round(bestLag / 2);
    const halfScore = Math.max(scores.get(half) || 0, scores.get(half - 1) || 0, scores.get(half + 1) || 0);
    if (halfScore >= 0.75 * bestScore) { bestLag = half; bestScore = halfScore; }
    else break;
  }
  let bpm = bestLag ? round2(60 / (bestLag * secPerFrame)) : null;
  // Beat intervals se refine karo (lag quantization se BPM 2-3 off rehta hai).
  if (bpm && beats.length >= 4) {
    const intervals = [];
    for (let i = 1; i < beats.length; i++) intervals.push(beats[i] - beats[i - 1]);
    intervals.sort((a, b) => a - b);
    const median = intervals[Math.floor(intervals.length / 2)];
    if (median > 0) {
      const refined = 60 / median;
      if (Math.abs(refined - bpm) / bpm < 0.15) bpm = round2(refined);
    }
  }
  const confidence = zeroScore > 0 && bestScore > 0
    ? round2(Math.min(1, bestScore / zeroScore)) : 0;
  return {
    ok: true, input, bpm, beats, beatCount: beats.length,
    durationSec: round2(samples / sampleRate), confidence,
    method: 'energy-onset + autocorrelation (ffmpeg PCM decode)',
    note: confidence < 0.3
      ? 'Confidence kam hai — gaana complex hai ya beat saaf nahi. BPM aadha/double ho sakta hai, kaan se confirm karo.'
      : 'Beat par cut/zoom lagane ke liye beats[] ke seconds use karo. Complex gaane par kaan se ek baar confirm kar lena.',
  };
}

// ------------------------------------------------------------- ducking -----
/**
 * Voice + background music, auto-ducking ke saath: voice bolte hi music
 * sidechain compressor se dheema, voice rukte hi wapas upar.
 * opts: { voiceFile, musicFile, outFile, musicVolume: 0.35, threshold,
 *         ratio, attackMs, releaseMs, loopMusic: true, loudnorm: false }
 */
async function duckingMix(opts = {}) {
  const { voiceFile, musicFile } = opts;
  if (!voiceFile || !fs.existsSync(voiceFile)) throw new Error(`Voice file nahi mili: ${voiceFile}`);
  if (!musicFile || !fs.existsSync(musicFile)) throw new Error(`Music file nahi mili: ${musicFile}`);
  const outFile = opts.outFile || defaultOut(voiceFile, 'audio-mixed', 'ducked', 'wav');
  fs.mkdirSync(path.dirname(outFile), { recursive: true });
  const musicVolume = typeof opts.musicVolume === 'number' ? opts.musicVolume : 0.35;
  const threshold = typeof opts.threshold === 'number' ? opts.threshold : 0.03;
  const ratio = typeof opts.ratio === 'number' ? opts.ratio : 8;
  const attack = typeof opts.attackMs === 'number' ? opts.attackMs : 20;
  const release = typeof opts.releaseMs === 'number' ? opts.releaseMs : 400;
  const filter = [
    '[0:a]aresample=48000,asplit=2[voice][sidechain]',
    `[1:a]aresample=48000,volume=${musicVolume}[music]`,
    `[music][sidechain]sidechaincompress=threshold=${threshold}:ratio=${ratio}:attack=${attack}:release=${release}:makeup=1[ducked]`,
    '[voice][ducked]amix=inputs=2:duration=first:dropout_transition=0[mixed]',
    opts.loudnorm
      ? '[mixed]loudnorm=I=-16:TP=-1.5:LRA=11,alimiter=limit=0.95[out]'
      : '[mixed]alimiter=limit=0.95[out]',
  ].join(';');
  await runFfmpeg(['-y', '-hide_banner', '-i', voiceFile,
    ...(opts.loopMusic === false ? [] : ['-stream_loop', '-1']),
    '-i', musicFile, '-filter_complex', filter, '-map', '[out]', '-ar', '48000', outFile]);
  const probe = await probeAudio(outFile);
  return { ok: true, voiceFile, musicFile, outFile, durationSec: probe.durationSec,
    applied: { musicVolume, threshold, ratio, attackMs: attack, releaseMs: release,
      loopMusic: opts.loopMusic !== false, loudnorm: Boolean(opts.loudnorm) },
    note: 'Voice ke time music apne aap dheema hoga. Music phir bhi tez lage to musicVolume 0.25 karo; voice dabti lage to ratio 12.' };
}

// --------------------------------------------------------------- SFX plan --
const SFX_SCENES = [
  { keys: ['temple', 'mandir', 'मंदिर', 'tekri', 'devi', 'mata'],
    ambience: ['halki hawa', 'door ki ghanti (kabhi-kabhi)', 'pakshiyon ki awaaz'],
    sfx: [{ name: 'mandir ghanti', when: 'shot shuru / naam aate hi', volumeDb: -18 },
          { name: 'shankh (sirf shuruaat me, ek baar)', when: 'title reveal', volumeDb: -20 }],
    musicMood: 'shaant bansuri/veena instrumental, dheema tempo',
    mixNotes: 'Devotional scene hai to music voice se 14-18dB neeche; ghanti voice ke upar mat bajao.' },
  { keys: ['market', 'bazaar', 'bazar', 'बाज़ार', 'shop', 'dukaan', 'mg road'],
    ambience: ['bheed ki halki awaaz', 'door ka horn', 'dukaan ki chahal-pahal'],
    sfx: [{ name: 'scooter pass-by', when: 'sadak wala shot', volumeDb: -22 },
          { name: 'cash/coin (sirf price bolte time)', when: 'daam batate hi', volumeDb: -24 }],
    musicMood: 'halka upbeat instrumental, bina lyrics',
    mixNotes: 'Ambience -26dB ke aas-paas rakho, voice saaf sunni chahiye.' },
  { keys: ['river', 'nadi', 'नदी', 'waterfall', 'jharna', 'झरना', 'dam', 'lake', 'jheel'],
    ambience: ['behte paani ki awaaz', 'pakshi', 'hawa'],
    sfx: [{ name: 'paani ki chhapak', when: 'close-up shot', volumeDb: -20 }],
    musicMood: 'shaant piano/flute, nature documentary style',
    mixNotes: 'Paani ki awaaz tez hoti hai — high frequencies thodi kam (lowpass) karke -24dB rakho.' },
  { keys: ['rain', 'baarish', 'बारिश', 'monsoon', 'badal'],
    ambience: ['baarish ki boondein', 'door ki garaj (halki)'],
    sfx: [{ name: 'bijli kadak', when: 'sirf ek dramatic pal', volumeDb: -16 }],
    musicMood: 'dheema emotional piano',
    mixNotes: 'Garaj voice ke beech me mat dalo, pause me rakho.' },
  { keys: ['station', 'railway', 'train', 'रेल', 'bus stand', 'bus'],
    ambience: ['station ki ghoshna (door se)', 'bheed', 'train ki halki awaaz'],
    sfx: [{ name: 'train horn (door ka)', when: 'train dikhte hi', volumeDb: -20 },
          { name: 'brake/rail ki awaaz', when: 'train rukte time', volumeDb: -22 }],
    musicMood: 'travel instrumental, medium tempo',
    mixNotes: 'Asli announcement record ki ho to naam/number sunai dene par mute kar do.' },
  { keys: ['school', 'college', 'विद्यालय', 'महाविद्यालय', 'campus', 'student'],
    ambience: ['bachchon/students ki halki awaaz', 'pakshi', 'hawa'],
    sfx: [{ name: 'school ghanti', when: 'building reveal', volumeDb: -20 },
          { name: 'page palatna', when: 'kitab/library shot', volumeDb: -26 }],
    musicMood: 'positive halka instrumental',
    mixNotes: 'Bachchon ki pehchan wali awaaz (naam) record ho to hata do.' },
  { keys: ['hospital', 'अस्पताल', 'clinic'],
    ambience: ['bahut halki indoor hawa', 'door ke kadam'],
    sfx: [{ name: 'monitor beep (bahut halki, sirf zaroorat ho to)', when: 'andar ka shot', volumeDb: -30 }],
    musicMood: 'shaant, ummeed wala piano — drama bilkul nahi',
    mixNotes: 'Sensitive jagah hai: SFX kam se kam, mareezon ki awaaz/naam kabhi nahi.' },
  { keys: ['court', 'कचहरी', 'office', 'collector', 'nagar nigam', 'tehsil', 'rto', 'police', 'thana'],
    ambience: ['halki indoor/sadak ki awaaz', 'kagaz/pankha'],
    sfx: [{ name: 'stamp ki thap', when: 'document/kaam batate time', volumeDb: -24 },
          { name: 'keyboard typing', when: 'computer wala shot', volumeDb: -28 }],
    musicMood: 'seedha-saada corporate instrumental, dheema',
    mixNotes: 'Information video hai — music sirf peeche, voice hero hai.' },
  { keys: ['forest', 'jungle', 'जंगल', 'wildlife', 'pahad', 'पहाड़', 'hill', 'fort', 'kila', 'किला', 'heritage', 'mahal'],
    ambience: ['hawa', 'pakshi', 'door ki prakriti'],
    sfx: [{ name: 'kadmon ki awaaz (mitti/patthar)', when: 'chalte hue shot', volumeDb: -24 },
          { name: 'hawaa ka jhonka', when: 'oonchai wala reveal', volumeDb: -22 }],
    musicMood: 'cinematic dheema strings/flute',
    mixNotes: 'Heritage par zyada SFX film jaisa lagega — kam rakho, asli mahaul sunne do.' },
  { keys: ['traffic', 'sadak', 'road', 'highway', 'chowk', 'chauraha'],
    ambience: ['gaadiyon ki awaaz', 'halka horn'],
    sfx: [{ name: 'vehicle pass-by', when: 'sadak cross shot', volumeDb: -22 }],
    musicMood: 'city vlog instrumental',
    mixNotes: 'Horn ki tez awaaz limiter se dabao, kaan ko chubhti hai.' },
  { keys: ['celebration', 'festival', 'tyohar', 'त्योहार', 'mela', 'मेला', 'shaadi', 'dhol'],
    ambience: ['bheed ki khushi', 'door ka dhol/music'],
    sfx: [{ name: 'dhol beat', when: 'entry/reveal', volumeDb: -18 },
          { name: 'taaliyan', when: 'khaas pal', volumeDb: -20 }],
    musicMood: 'festive instrumental — copyright wala gaana bilkul nahi',
    mixNotes: 'Mela/shaadi me baja copyrighted gaana record ho jaye to woh hissa mute/replace karo.' },
  { keys: ['suspense', 'mystery', 'rahasya', 'रहस्य', 'horror', 'bhoot', 'kahani', 'story'],
    ambience: ['raat ke keede', 'halki hawa', 'door ka kutta (kabhi-kabhi)'],
    sfx: [{ name: 'dheema drone/tension tone', when: 'rahasya khulne se pehle', volumeDb: -26 },
          { name: 'darwaza chadchadahat', when: 'andar jaate time', volumeDb: -22 },
          { name: 'dil ki dhadkan', when: 'climax se pehle, 2-3 sec', volumeDb: -24 }],
    musicMood: 'dark ambient drone, bahut dheema',
    mixNotes: 'Silence bhi ek SFX hai — climax se pehle 1 sec khamoshi sabse tez asar karti hai.' },
];

/**
 * Scene ke hisaab se SFX/ambience/music plan. Ye plan hai, file nahi —
 * awaazein copyright-safe library (audiolib) se lo ya khud record karo.
 */
function sfxPlan(scene = '') {
  const text = String(scene).toLowerCase();
  const match = SFX_SCENES.find(s => s.keys.some(k => text.includes(k.toLowerCase())));
  const base = match || {
    ambience: ['halki natural hawa/mahaul'],
    sfx: [{ name: 'whoosh transition', when: 'scene badalte time', volumeDb: -24 }],
    musicMood: 'halka instrumental, bina lyrics, dheema tempo',
    mixNotes: 'Scene pehchana nahi gaya — generic plan diya hai. Scene me jagah ka naam likho (mandir/bazaar/nadi/station...) to khaas plan milega.',
  };
  return {
    ok: true, scene, matched: Boolean(match),
    ambience: base.ambience, sfx: base.sfx,
    musicMood: base.musicMood, mixNotes: base.mixNotes,
    ducking: 'Music par duckingMix() lagao — voice aate hi music khud dheema hoga.',
    licenceWarning: 'SFX/music sirf copyright-safe source se lo (audiolib library, Pixabay, YouTube Audio Library) ya khud record karo. Film/gaane ka tukda bilkul nahi — channel par reused-content ki dikkat pehle aa chuki hai.',
  };
}

module.exports = {
  probeAudio, ttsPlan, audioEnhance, extractAudio, transcribe,
  beatDetect, duckingMix, mixDucking: duckingMix, sfxPlan,
};
