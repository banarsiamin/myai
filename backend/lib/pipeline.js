'use strict';
/**
 * Short/Reel pipeline: topic -> Hindi script -> voice -> image -> FFmpeg MP4.
 * Sab offline chal sakta hai: Ollama na ho to template script, Piper/say na ho to
 * silent audio track (note result me), licensed image na mile to original gradient visual.
 */
const fs = require('fs');
const path = require('path');
const { execFile } = require('child_process');
const { promisify } = require('util');
const execFileP = promisify(execFile);
const { ROOT } = require('./store');
const piperLib = require('./piper');
const ollama = require('./ollama');
const { getImage, slugify } = require('./assets');

function findFont() {
  const candidates = [
    process.env.FONT_PATH,
    '/System/Library/Fonts/Supplemental/DevanagariMT.ttc',
    '/System/Library/Fonts/Supplemental/Devanagari Sangam MN.ttc',
    '/usr/share/fonts/truetype/noto/NotoSansDevanagari-Bold.ttf',
    '/usr/share/fonts/truetype/noto/NotoSansDevanagari-Regular.ttf',
    '/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf'
  ].filter(Boolean);
  return candidates.find(p => fs.existsSync(p)) || null;
}

async function which(cmd) {
  try { const { stdout } = await execFileP('which', [cmd]); return stdout.trim() || null; }
  catch (_) { return null; }
}

function templateScript(topic) {
  return {
    title: `${topic} 😱 #shorts #hindi #viral`,
    script: `क्या आप जानते हैं ${topic} के बारे में ये बात? ज़्यादातर लोग इसे नज़रअंदाज़ कर देते हैं, लेकिन असली कहानी कुछ और है। ध्यान से देखिए, हर छोटी जानकारी काम की है। अगर आपको ये जानकारी अच्छी लगी तो कमेंट में बताइए, और अगला वीडियो किस विषय पर बनाऊं?`,
    description: `${topic} par ek chhoti si jaankari.\n\nAapko ye video kaisa laga? Comment me bataiye!\n\nNote: Original visual ke saath Hindi narration.`,
    tags: ['shorts', 'hindi', 'jaankari', slugify(topic)]
  };
}

async function makeScript(topic, model) {
  try {
    const prompt = `Topic: "${topic}". Ek YouTube Short ke liye sirf JSON do, koi extra text nahi: {"title":"Hindi title #shorts ke saath","script":"70-90 shabdon ki Hindi (Devanagari) voiceover script, pehli line me hook, aakhir me comment question","description":"2 line description + comment question","tags":["tag1","tag2","tag3","tag4","shorts"]}`;
    const raw = await ollama.chat(prompt, model);
    const match = raw.match(/\{[\s\S]*\}/);
    if (!match) throw new Error('Model ne JSON nahi diya');
    const parsed = JSON.parse(match[0]);
    if (!parsed.script || !parsed.title) throw new Error('JSON adhura hai');
    return { ...templateScript(topic), ...parsed, source: 'ollama' };
  } catch (e) {
    return { ...templateScript(topic), source: 'template-fallback', note: `Ollama script nahi mila (${e.message}). Template script use hua.` };
  }
}

async function makeVoice(script, outDir) {
  const wav = path.join(outDir, 'voice.wav');
  // 1) Piper (offline Hindi TTS) — auto-detect: .venv/bin/piper + models/*.onnx,
  //    .env placeholder ho tab bhi sahi voice chalegi
  const piper = await piperLib.detect();
  if (piper.ready) {
    await piperLib.synthesize(script, wav);
    return { file: wav, engine: 'piper', model: piper.model };
  }
  // 2) macOS `say` fallback (Hindi voice ho to behtar; warna default voice)
  if (process.platform === 'darwin') {
    const aiff = path.join(outDir, 'voice.aiff');
    const voice = process.env.SAY_VOICE || 'Lekha'; // macOS Hindi voice ka aam naam
    try { await execFileP('say', ['-v', voice, '-o', aiff, script]); }
    catch (_) { await execFileP('say', ['-o', aiff, script]); }
    await execFileP('ffmpeg', ['-y', '-i', aiff, wav]);
    return { file: wav, engine: 'macos-say', note: 'Piper nahi mila, macOS say use hua. Behtar Hindi voice ke liye Piper lagao (README dekho).' };
  }
  // 3) Silent track — video banega, voice baad me jod sakte ho
  const words = script.split(/\s+/).length;
  const dur = Math.max(2, Math.round(words / 2.2));
  await execFileP('ffmpeg', ['-y', '-f', 'lavfi', '-i', 'anullsrc=r=48000:cl=stereo', '-t', String(dur), wav]);
  return { file: wav, engine: 'silent', note: 'Piper/say nahi mila, silent audio laga hai. Mac par Piper ya say se asli voice banegi.' };
}

async function audioDuration(file) {
  try {
    const { stdout } = await execFileP('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', file]);
    return parseFloat(stdout.trim()) || 20;
  } catch (_) { return 20; }
}

function captionChunks(script, duration) {
  const sentences = script.split(/(?<=[।!?])\s+/).filter(Boolean);
  const chunks = [];
  let buf = '';
  for (const s of sentences) {
    if ((buf + ' ' + s).trim().split(/\s+/).length > 9 && buf) { chunks.push(buf.trim()); buf = s; }
    else buf = (buf + ' ' + s).trim();
  }
  if (buf) chunks.push(buf.trim());
  const each = duration / Math.max(1, chunks.length);
  return chunks.map((text, i) => ({ text, start: i * each, end: (i + 1) * each }));
}

async function makeVisual(topic, outDir, allowOnline) {
  const found = await getImage(topic, allowOnline);
  if (found) return found;
  // Original gradient visual — koi copyright risk nahi
  const file = path.join(outDir, 'visual.png');
  await execFileP('ffmpeg', ['-y', '-f', 'lavfi',
    '-i', 'gradients=s=1080x1920:c0=0x1a2a6c:c1=0xb21f1f:c2=0xfdbb2d:c3=0x134e5e:speed=0.01',
    '-frames:v', '1', file]);
  return { file, meta: { source: 'original-gradient', attribution: 'Original visual (generated locally), no third-party image.' }, fromCache: false };
}

async function renderVideo({ image, voice, script, outDir }) {
  const duration = Math.max(8, await audioDuration(voice.file));
  const font = findFont();
  const chunks = captionChunks(script, duration);
  const filters = [
    'scale=2160:3840:force_original_aspect_ratio=increase',
    'crop=2160:3840',
    `zoompan=z='min(zoom+0.0008,1.25)':d=${Math.round(duration * 30)}:s=1080x1920:fps=30`,
    'format=yuv420p'
  ];
  if (font) {
    chunks.forEach((c, i) => {
      const txtFile = path.join(outDir, `caption-${i}.txt`);
      // Lambi line ko wrap karo taaki frame se bahar na jaye
      const wrapped = c.text.replace(/(.{28,}?)\s+/g, '$1\n');
      fs.writeFileSync(txtFile, wrapped);
      filters.push(
        `drawtext=fontfile='${font}':textfile='${txtFile}':fontsize=54:fontcolor=white:borderw=3:bordercolor=black:line_spacing=10:x=(w-text_w)/2:y=h*0.72:enable='between(t,${c.start.toFixed(2)},${c.end.toFixed(2)})'`);
    });
  }
  const out = path.join(outDir, 'short.mp4');
  await execFileP('ffmpeg', ['-y', '-loop', '1', '-i', image, '-i', voice.file,
    '-vf', filters.join(','), '-t', String(duration),
    '-c:v', 'libx264', '-preset', 'medium', '-crf', '20',
    '-c:a', 'aac', '-b:a', '160k', '-shortest', '-movflags', '+faststart', out],
    { maxBuffer: 1024 * 1024 * 32 });
  return { file: out, duration, captions: chunks.length, fontUsed: !!font };
}

async function createShort({ topic, model, allowOnline = true }) {
  if (!topic || !String(topic).trim()) throw new Error('topic zaroori hai');
  topic = String(topic).trim();
  const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
  const outDir = path.join(ROOT, 'output', `${stamp}-${slugify(topic)}`);
  fs.mkdirSync(outDir, { recursive: true });
  const scriptData = await makeScript(topic, model);
  const voice = await makeVoice(scriptData.script, outDir);
  const visual = await makeVisual(topic, outDir, allowOnline);
  const video = await renderVideo({ image: visual.file, voice, script: scriptData.script, outDir });
  const attribution = visual.meta && visual.meta.attribution ? visual.meta.attribution : '';
  const metadata = [
    `TITLE:\n${scriptData.title}`, '',
    `DESCRIPTION:\n${scriptData.description}`,
    attribution ? `\nImage credit: ${attribution}` : '', '',
    `TAGS:\n${(scriptData.tags || []).join(', ')}`, '',
    `SCRIPT (Hindi):\n${scriptData.script}`, '',
    'SETTINGS:\nVisibility: Public (queue se schedule)\nAudience: Not made for kids\nAI disclosure: Yes, AI was used\nComments: ON'
  ].join('\n');
  fs.writeFileSync(path.join(outDir, 'metadata.txt'), metadata);
  fs.writeFileSync(path.join(outDir, 'script.txt'), scriptData.script);
  fs.writeFileSync(path.join(outDir, 'asset-license.json'), JSON.stringify(visual.meta || {}, null, 2));
  return {
    topic, outDir: path.relative(ROOT, outDir),
    video: path.relative(ROOT, video.file), durationSec: Math.round(video.duration * 10) / 10,
    title: scriptData.title, scriptSource: scriptData.source,
    voiceEngine: voice.engine, imageSource: visual.meta ? visual.meta.source : 'unknown',
    imageFromCache: !!visual.fromCache, attribution,
    notes: [scriptData.note, voice.note].filter(Boolean)
  };
}
module.exports = { createShort, templateScript, findFont, makeScript, makeVoice, audioDuration };
