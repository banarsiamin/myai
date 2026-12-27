'use strict';
/**
 * myai Video Editor studio — FFmpeg based, offline, koi paid API nahi.
 * Timeline project JSON -> normalize clips -> transitions -> text/subtitles
 * -> audio mix (voice/music ducking/SFX) -> export presets.
 * Premiere/CapCut jaisa GPU timeline scrubbing nahi hai; render-based editor hai
 * jo script/NL instruction se bhi chalta hai. Limits VIDEO-EDITOR.md me hain.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFile } = require('child_process');
const { promisify } = require('util');
const execFileP = promisify(execFile);
const { ROOT } = require('./store');
const { clamp, slugify } = require('./util');
const ollama = require('./ollama');

const EDITOR_DIR = path.join(ROOT, 'data', 'editor');
const ASSET_DIR = path.join(EDITOR_DIR, 'assets');
const PROJECTS_FILE = path.join(EDITOR_DIR, 'projects.json');
const OUT_DIR = path.join(ROOT, 'output', 'editor');

const FORMATS = {
  '9:16': { width: 1080, height: 1920, label: 'Short / Reel (9:16)' },
  '16:9': { width: 1920, height: 1080, label: 'YouTube (16:9)' },
  '1:1': { width: 1080, height: 1080, label: 'Post (1:1)' },
  '4:5': { width: 1080, height: 1350, label: 'Post (4:5)' }
};
const EXPORT_PRESETS = {
  'youtube-1080p': { label: 'YouTube 1080p', format: '16:9', codec: 'libx264', crf: 19, audioKbps: 192, maxrate: '12M' },
  'shorts-reel': { label: 'Shorts / Reel 1080x1920', format: '9:16', codec: 'libx264', crf: 20, audioKbps: 160, maxrate: '10M' },
  'instagram-post': { label: 'Instagram Post 4:5', format: '4:5', codec: 'libx264', crf: 21, audioKbps: 128, maxrate: '8M' },
  'whatsapp-small': { label: 'WhatsApp chhota (720p)', format: '9:16', width: 720, height: 1280, codec: 'libx264', crf: 28, audioKbps: 96, maxrate: '2M' },
  'h265-hq': { label: 'H.265 high quality (chhoti file)', format: '16:9', codec: 'libx265', crf: 24, audioKbps: 160, maxrate: '8M' },
  'proxy': { label: 'Preview proxy (fast, low-res)', format: '9:16', width: 360, height: 640, codec: 'libx264', crf: 30, audioKbps: 64, maxrate: '800k' }
};
const TRANSITIONS = ['none', 'fade', 'fadeblack', 'fadewhite', 'dissolve', 'wipeleft', 'wiperight', 'wipeup', 'wipedown',
  'slideleft', 'slideright', 'slideup', 'slidedown', 'circleopen', 'circleclose', 'radial', 'smoothleft', 'smoothright'];
const FILTER_PRESETS = {
  none: '',
  // Dewas master style: warm earthy, sandstone/saffron, halka grain+vignette render post me
  dewas: 'eq=brightness=0.02:contrast=1.08:saturation=1.18,colorbalance=rs=0.08:gs=0.02:bs=-0.10:rm=0.05:bm=-0.05',
  cinematic: 'eq=contrast=1.12:saturation=0.92,colorbalance=rs=-0.04:bs=0.06:rh=0.04:bh=-0.03,curves=all=\'0/0.03 0.5/0.5 1/0.97\'',
  vintage: 'eq=contrast=0.95:saturation=0.75:brightness=0.03,colorbalance=rs=0.10:gs=0.03:bs=-0.12',
  bw: 'hue=s=0,eq=contrast=1.10',
  vivid: 'eq=saturation=1.45:contrast=1.08',
  soft: 'eq=brightness=0.04:contrast=0.94:saturation=1.05,gblur=sigma=0.6'
};
const TEXT_STYLES = {
  hook: { fontsize: 64, fontcolor: 'white', borderw: 3, box: 1, boxcolor: 'black@0.45', y: 'h*0.12' },
  caption: { fontsize: 44, fontcolor: 'white', borderw: 2, box: 1, boxcolor: 'black@0.55', y: 'h*0.82' },
  title: { fontsize: 72, fontcolor: '#FFD54F', borderw: 3, box: 0, y: 'h*0.08' },
  lowerthird: { fontsize: 40, fontcolor: 'white', borderw: 0, box: 1, boxcolor: '#7C2D12@0.85', y: 'h*0.86' },
  minimal: { fontsize: 36, fontcolor: 'white', borderw: 2, box: 0, y: 'h*0.90' }
};

function uid() { return Date.now().toString(36) + Math.random().toString(36).slice(2, 7); }
const slug = (s) => slugify(s, 'video');
function ensureDirs() { for (const d of [EDITOR_DIR, ASSET_DIR, OUT_DIR]) fs.mkdirSync(d, { recursive: true }); }

async function run(cmd, args, opts = {}) {
  try {
    return await execFileP(cmd, args, { timeout: opts.timeout || 1800000, maxBuffer: 32 * 1024 * 1024 });
  } catch (e) {
    const tail = String(e.stderr || e.message || e).split('\n').filter(Boolean).slice(-6).join('\n');
    const err = new Error(`${cmd} fail: ${tail}`);
    err.code = 'FFMPEG_FAIL'; err.status = 500;
    throw err;
  }
}
async function probe(file) {
  const { stdout } = await run('ffprobe', ['-v', 'error', '-show_format', '-show_streams', '-of', 'json', file], { timeout: 60000 });
  const j = JSON.parse(stdout);
  const v = (j.streams || []).find(s => s.codec_type === 'video');
  const a = (j.streams || []).find(s => s.codec_type === 'audio');
  return {
    file, duration: Number(j.format && j.format.duration) || 0,
    sizeBytes: Number(j.format && j.format.size) || 0,
    width: v ? v.width : null, height: v ? v.height : null,
    fps: v && v.r_frame_rate ? Math.round(eval(v.r_frame_rate) * 100) / 100 : null,
    videoCodec: v ? v.codec_name : null, audioCodec: a ? a.codec_name : null,
    hasAudio: Boolean(a), hasVideo: Boolean(v)
  };
}
let _filters = null;
async function ffmpegFilters() {
  if (_filters) return _filters;
  try { const { stdout } = await execFileP('ffmpeg', ['-hide_banner', '-filters'], { timeout: 30000 }); _filters = stdout; }
  catch (_) { _filters = ''; }
  return _filters;
}
async function status() {
  let version = null;
  try { version = (await execFileP('ffmpeg', ['-version'], { timeout: 15000 })).stdout.split('\n')[0]; } catch (_) {}
  const f = await ffmpegFilters();
  return {
    ok: Boolean(version), ffmpeg: version,
    features: {
      xfade: / xfade /.test(f), drawtext: / drawtext /.test(f), chromakey: / chromakey /.test(f),
      vidstab: / vidstabdetect /.test(f), deshake: / deshake /.test(f),
      afftdn: / afftdn /.test(f), loudnorm: / loudnorm /.test(f),
      subtitles: / subtitles /.test(f), silencedetect: / silencedetect /.test(f), scdet: / scdet /.test(f)
    },
    formats: FORMATS, exportPresets: EXPORT_PRESETS, transitions: TRANSITIONS,
    filterPresets: Object.keys(FILTER_PRESETS), textStyles: Object.keys(TEXT_STYLES),
    note: version ? 'Video Editor ready hai. Render FFmpeg se hota hai, sab offline.'
      : 'FFmpeg nahi mila — Mac par: brew install ffmpeg'
  };
}

/* ---------------- assets / import ---------------- */
const MEDIA_EXT = new Set(['.mp4', '.mov', '.mkv', '.webm', '.avi', '.m4v', '.jpg', '.jpeg', '.png', '.webp', '.gif',
  '.mp3', '.wav', '.m4a', '.aac', '.ogg', '.flac', '.cube', '.srt', '.vtt']);
function resolveMedia(p) {
  if (!p) throw new Error('file path zaroori hai');
  const abs = path.isAbsolute(p) ? p : path.join(ROOT, p);
  if (!fs.existsSync(abs)) { const e = new Error('File nahi mili: ' + p); e.status = 404; throw e; }
  if (!MEDIA_EXT.has(path.extname(abs).toLowerCase())) throw new Error('Ye media file nahi lagti: ' + path.basename(abs));
  return abs;
}
async function importAsset({ filePath, base64, name } = {}) {
  ensureDirs();
  let dest;
  if (base64) {
    const safe = slug(path.parse(name || 'clip').name) + (path.extname(name || '') || '.mp4');
    dest = path.join(ASSET_DIR, uid() + '-' + safe);
    fs.writeFileSync(dest, Buffer.from(String(base64).replace(/^data:[^,]+,/, ''), 'base64'));
  } else {
    const src = resolveMedia(filePath);
    dest = path.join(ASSET_DIR, uid() + '-' + path.basename(src));
    fs.copyFileSync(src, dest);
  }
  const info = await probe(dest).catch(() => ({ duration: 0, hasVideo: true, hasAudio: false }));
  const type = /\.(jpg|jpeg|png|webp|gif)$/i.test(dest) ? 'image'
    : /\.(mp3|wav|m4a|aac|ogg|flac)$/i.test(dest) ? 'audio' : 'video';
  return { id: uid(), src: dest, name: path.basename(dest), type, ...info };
}
function listAssets() {
  ensureDirs();
  return fs.readdirSync(ASSET_DIR).map(f => {
    const p = path.join(ASSET_DIR, f);
    return { src: p, name: f, sizeBytes: fs.statSync(p).size };
  }).sort((a, b) => a.name < b.name ? 1 : -1);
}

/* ---------------- projects / timeline ---------------- */
function loadProjects() {
  try { return JSON.parse(fs.readFileSync(PROJECTS_FILE, 'utf8')); } catch (_) { return []; }
}
function saveProjects(list) {
  ensureDirs();
  const tmp = PROJECTS_FILE + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(list, null, 2)); fs.renameSync(tmp, PROJECTS_FILE);
}
function normalizeProject(p = {}) {
  const format = FORMATS[p.format] ? p.format : '9:16';
  return {
    id: p.id || uid(), name: p.name || 'Mera Video', format,
    width: p.width || FORMATS[format].width, height: p.height || FORMATS[format].height,
    fps: clamp(p.fps, 12, 60, 30), fillMode: p.fillMode === 'crop' ? 'crop' : 'blur',
    clips: (p.clips || []).map(normalizeClip),
    texts: p.texts || [], subtitles: p.subtitles || [], burnSubtitles: p.burnSubtitles !== false,
    overlay: p.overlay || null,
    audio: Object.assign({ muteOriginal: false, originalVolume: 1, music: null, voice: null, sfx: [],
      noiseReduce: false, normalize: true }, p.audio || {}),
    createdAt: p.createdAt || new Date().toISOString(), updatedAt: new Date().toISOString()
  };
}
function normalizeClip(c = {}) {
  return {
    id: c.id || uid(), src: c.src, type: c.type || (/\.(jpg|jpeg|png|webp|gif)$/i.test(c.src || '') ? 'image' : 'video'),
    trimStart: clamp(c.trimStart, 0, 86400, 0),
    trimEnd: c.trimEnd == null ? null : clamp(c.trimEnd, 0, 86400, null),
    duration: c.duration == null ? null : Math.max(0.2, Number(c.duration) || 0.2), // image ke liye, unlimited
    speed: clamp(c.speed, 0.1, 8, 1), reverse: Boolean(c.reverse),
    transition: { type: TRANSITIONS.includes(c.transition && c.transition.type) ? c.transition.type : 'none',
      duration: clamp(c.transition && c.transition.duration, 0.1, 3, 0.5) },
    effects: Object.assign({ brightness: 0, contrast: 1, saturation: 1, filter: 'none', lut: null,
      rotate: 0, flipH: false, flipV: false, zoom: 1, panX: 0, panY: 0, kenBurns: false,
      stabilize: false, denoise: false, sharpen: false, vignette: false, grain: false,
      chromaKey: null }, c.effects || {}),
    text: c.text || null, volume: clamp(c.volume, 0, 3, 1)
  };
}
function saveProject(p) {
  const proj = normalizeProject(p);
  const list = loadProjects();
  const i = list.findIndex(x => x.id === proj.id);
  if (i >= 0) list[i] = proj; else list.push(proj);
  saveProjects(list);
  return proj;
}
function getProject(id) {
  const p = loadProjects().find(x => x.id === id);
  if (!p) { const e = new Error('Project nahi mila: ' + id); e.status = 404; throw e; }
  return p;
}
function deleteProject(id) {
  const list = loadProjects().filter(x => x.id !== id);
  saveProjects(list); return { deleted: id, remaining: list.length };
}
/** Timeline operations: add/move/duplicate/delete/split/trim/update — pure, project return karta hai. */
function timelineOp(project, op = {}) {
  const p = normalizeProject(project);
  const idx = p.clips.findIndex(c => c.id === op.clipId);
  switch (op.type) {
    case 'add': p.clips.splice(op.atIndex == null ? p.clips.length : op.atIndex, 0, normalizeClip(op.clip)); break;
    case 'delete': if (idx < 0) throw new Error('clip nahi mila'); p.clips.splice(idx, 1); break;
    case 'duplicate': if (idx < 0) throw new Error('clip nahi mila');
      p.clips.splice(idx + 1, 0, normalizeClip({ ...p.clips[idx], id: uid() })); break;
    case 'move': {
      if (idx < 0) throw new Error('clip nahi mila');
      const [c] = p.clips.splice(idx, 1);
      p.clips.splice(clamp(op.toIndex, 0, p.clips.length, p.clips.length), 0, c); break;
    }
    case 'split': {
      if (idx < 0) throw new Error('clip nahi mila');
      const c = p.clips[idx]; const at = clamp(op.atSecond, 0.1, 86400, null);
      if (at == null) throw new Error('split ke liye atSecond do (clip ke andar ka second)');
      const a = normalizeClip({ ...c, trimEnd: c.trimStart + at });
      const b = normalizeClip({ ...c, id: uid(), trimStart: c.trimStart + at, transition: { type: 'none', duration: 0.5 } });
      p.clips.splice(idx, 1, a, b); break;
    }
    case 'trim': if (idx < 0) throw new Error('clip nahi mila');
      if (op.trimStart != null) p.clips[idx].trimStart = clamp(op.trimStart, 0, 86400, 0);
      if (op.trimEnd !== undefined) p.clips[idx].trimEnd = op.trimEnd == null ? null : clamp(op.trimEnd, 0, 86400, null);
      break;
    case 'update': if (idx < 0) throw new Error('clip nahi mila');
      p.clips[idx] = normalizeClip({ ...p.clips[idx], ...(op.patch || {}), id: p.clips[idx].id }); break;
    default: throw new Error('Unknown timeline op: ' + op.type + ' (add/delete/duplicate/move/split/trim/update)');
  }
  return p;
}
async function clipDuration(clip) {
  if (clip.type === 'image') return clip.duration || 4;
  const info = await probe(resolveMedia(clip.src));
  const end = clip.trimEnd == null ? info.duration : Math.min(clip.trimEnd, info.duration);
  return Math.max(0.2, (end - clip.trimStart) / clip.speed);
}
async function projectDuration(project) {
  const p = normalizeProject(project);
  let total = 0;
  for (let i = 0; i < p.clips.length; i++) {
    total += await clipDuration(p.clips[i]);
    if (i > 0 && p.clips[i].transition.type !== 'none') total -= p.clips[i].transition.duration;
  }
  return Math.round(total * 100) / 100;
}

/* ---------------- render engine ---------------- */
function escText(t) {
  return String(t || '').replace(/\\/g, '\\\\').replace(/:/g, '\\:').replace(/'/g, "\\'")
    .replace(/%/g, '\\%').replace(/\n/g, ' ');
}
function findFont() {
  const candidates = [
    process.env.MYAI_FONT,
    '/System/Library/Fonts/Supplemental/DevanagariMT.ttc',
    '/Library/Fonts/NotoSansDevanagari-Regular.ttf',
    path.join(os.homedir(), 'Library/Fonts/NotoSansDevanagari-Regular.ttf'),
    '/usr/share/fonts/truetype/noto/NotoSansDevanagari-Regular.ttf',
    '/usr/share/fonts/truetype/noto/NotoSansDevanagari-Bold.ttf',
    '/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf'
  ].filter(Boolean);
  return candidates.find(f => fs.existsSync(f)) || null;
}
function drawtextFilter(textObj, W, H, offsetStart) {
  const st = TEXT_STYLES[textObj.style] || TEXT_STYLES.caption;
  const font = findFont();
  const size = Math.round((textObj.fontsize || st.fontsize) * (W / 1080));
  const start = (textObj.start || 0) + (offsetStart || 0);
  const end = textObj.end == null ? start + (textObj.duration || 3) : textObj.end + (offsetStart || 0);
  const anim = textObj.animation || 'fade';
  let alpha = '1', x = '(w-text_w)/2', y = st.y.replace('h', 'h');
  if (textObj.y) y = String(textObj.y);
  if (anim === 'fade') alpha = `if(lt(t\\,${start + 0.4})\\,(t-${start})/0.4\\,if(gt(t\\,${end - 0.4})\\,(${end}-t)/0.4\\,1))`;
  if (anim === 'slide') y = `${y}+if(lt(t\\,${start + 0.5})\\,(1-(t-${start})/0.5)*60\\,0)`;
  const shown = anim === 'typewriter'
    ? String(textObj.text || '') // typewriter ke liye neeche per-char enable use hota hai
    : String(textObj.text || '');
  const parts = [
    `text='${escText(shown)}'`, font ? `fontfile='${font}'` : null,
    `fontsize=${size}`, `fontcolor=${textObj.fontcolor || st.fontcolor}`,
    st.borderw ? `borderw=${st.borderw}:bordercolor=black@0.7` : null,
    (textObj.box == null ? st.box : textObj.box) ? `box=1:boxcolor=${textObj.boxcolor || st.boxcolor}:boxborderw=14` : null,
    `x=${x}`, `y=${y}`, `alpha='${alpha}'`,
    `enable='between(t\\,${start}\\,${end})'`
  ].filter(Boolean);
  if (anim === 'typewriter') {
    // Har 0.06s me ek akshar: text ko prefix ke hisaab se kai drawtext me tod do (max 40)
    const chars = [...shown]; const step = Math.max(1, Math.ceil(chars.length / 40));
    const outs = [];
    for (let i = step; i <= chars.length; i += step) {
      const t0 = start + (i / chars.length) * Math.min(2, end - start);
      outs.push(parts.map(p => p.startsWith('text=') ? `text='${escText(chars.slice(0, i).join(''))}'`
        : p.startsWith('enable=') ? `enable='between(t\\,${t0.toFixed(2)}\\,${end})'` : p)
        .filter(p => !p.startsWith('alpha=')).join(':'));
    }
    return outs.map(o => 'drawtext=' + o);
  }
  return ['drawtext=' + parts.join(':')];
}

function clipVideoFilters(clip, W, H, fillMode, fps) {
  const e = clip.effects || {};
  const vf = [];
  if (e.rotate === 90) vf.push('transpose=1');
  else if (e.rotate === 270 || e.rotate === -90) vf.push('transpose=2');
  else if (e.rotate === 180) vf.push('hflip,vflip');
  if (e.flipH) vf.push('hflip');
  if (e.flipV) vf.push('vflip');
  if (clip.reverse) vf.push('reverse');
  // Frame fit: crop-fill ya blur-background fill
  const zoom = clamp(e.zoom, 1, 4, 1);
  if (clip.type === 'image' && e.kenBurns) {
    const dur = clip.duration || 4;
    vf.push(`scale=${W * 2}:${H * 2}:force_original_aspect_ratio=increase,crop=${W * 2}:${H * 2}`);
    vf.push(`zoompan=z='min(1+0.0015*on\\,1.25)':x='iw/2-(iw/zoom/2)+${clamp(e.panX, -200, 200, 0)}':y='ih/2-(ih/zoom/2)+${clamp(e.panY, -200, 200, 0)}':d=${Math.round(dur * fps)}:s=${W}x${H}:fps=${fps}`);
  } else if (fillMode === 'crop') {
    vf.push(`scale=${Math.round(W * zoom)}:${Math.round(H * zoom)}:force_original_aspect_ratio=increase`,
      `crop=${W}:${H}:(iw-${W})/2+${clamp(e.panX, -500, 500, 0)}:(ih-${H})/2+${clamp(e.panY, -500, 500, 0)}`);
  } else {
    // blur background: ek hi stream se split chahiye — caller filter_complex use karega
    vf.push('__BLURFILL__');
  }
  if (e.stabilize) vf.push('deshake');
  if (e.denoise) vf.push('hqdn3d=4:3:6:4');
  if (FILTER_PRESETS[e.filter]) vf.push(FILTER_PRESETS[e.filter]);
  if (e.brightness || e.contrast !== 1 || e.saturation !== 1) {
    vf.push(`eq=brightness=${clamp(e.brightness, -1, 1, 0)}:contrast=${clamp(e.contrast, 0, 3, 1)}:saturation=${clamp(e.saturation, 0, 3, 1)}`);
  }
  if (e.lut) vf.push(`lut3d='${resolveMedia(e.lut).replace(/'/g, "\\'")}'`);
  if (e.sharpen) vf.push('unsharp=5:5:1.0:5:5:0.0');
  if (e.vignette) vf.push('vignette=PI/4.5');
  if (e.grain) vf.push('noise=alls=8:allf=t+u');
  vf.push(`fps=${fps}`, 'setsar=1', 'format=yuv420p');
  return vf;
}
function atempoChain(speed) {
  const parts = []; let s = speed;
  while (s > 2) { parts.push('atempo=2'); s /= 2; }
  while (s < 0.5) { parts.push('atempo=0.5'); s /= 0.5; }
  parts.push('atempo=' + s.toFixed(4));
  return parts;
}

async function renderClipSegment(clip, proj, W, H, tmpDir, index) {
  const src = resolveMedia(clip.src);
  const dur = await clipDuration(clip);
  const out = path.join(tmpDir, `seg${index}.mp4`);
  const e = clip.effects || {};
  const vf = clipVideoFilters(clip, W, H, proj.fillMode, proj.fps);
  const blurFill = vf.includes('__BLURFILL__');
  const plainVf = vf.filter(f => f !== '__BLURFILL__');
  const args = ['-y'];
  if (clip.type === 'image') args.push('-loop', '1', '-t', String(dur), '-i', src);
  else {
    if (clip.trimStart) args.push('-ss', String(clip.trimStart));
    args.push('-i', src);
    const rawDur = dur * clip.speed;
    args.push('-t', String(rawDur));
  }
  const info = clip.type === 'image' ? { hasAudio: false } : await probe(src);
  if (!info.hasAudio) args.push('-f', 'lavfi', '-t', String(dur), '-i', 'anullsrc=channel_layout=stereo:sample_rate=48000');
  const audioIdx = info.hasAudio ? 0 : 1;

  let filterComplex = null;
  const speedVf = clip.speed !== 1 ? [`setpts=${(1 / clip.speed).toFixed(4)}*PTS`] : [];
  if (e.chromaKey) {
    const ck = e.chromaKey;
    const bg = ck.backgroundColor || '0x111827';
    args.push('-f', 'lavfi', '-t', String(dur), '-i', `color=c=${bg}:s=${W}x${H}:r=${proj.fps}`);
    const bgIdx = info.hasAudio ? 1 : 2;
    const pre = plainVf.filter(f => !f.startsWith('scale=') && !f.startsWith('crop='));
    filterComplex = `[0:v]scale=${W}:${H}:force_original_aspect_ratio=decrease,pad=${W}:${H}:(ow-iw)/2:(oh-ih)/2,` +
      `chromakey=${ck.color || '0x00FF00'}:${clamp(ck.similarity, 0.01, 1, 0.18)}:${clamp(ck.blend, 0, 1, 0.08)}[fg];` +
      `[${bgIdx}:v][fg]overlay=0:0,${[...pre, ...speedVf].join(',')}[vout]`;
  } else if (blurFill) {
    filterComplex = `[0:v]split=2[bg][fg];` +
      `[bg]scale=${W}:${H}:force_original_aspect_ratio=increase,crop=${W}:${H},gblur=sigma=28,eq=brightness=-0.06[bgb];` +
      `[fg]scale=${W}:${H}:force_original_aspect_ratio=decrease[fgs];` +
      `[bgb][fgs]overlay=(W-w)/2:(H-h)/2,${[...plainVf, ...speedVf].join(',')}[vout]`;
  }
  const af = [];
  if (clip.reverse && info.hasAudio) af.push('areverse');
  if (clip.speed !== 1) af.push(...atempoChain(clip.speed));
  af.push(`volume=${clip.volume}`, 'aresample=48000', 'aformat=sample_fmts=fltp:channel_layouts=stereo');
  if (filterComplex) {
    args.push('-filter_complex', filterComplex + `;[${audioIdx}:a]${af.join(',')}[aout]`,
      '-map', '[vout]', '-map', '[aout]');
  } else {
    args.push('-vf', [...plainVf, ...speedVf].join(','), '-af', af.join(','),
      '-map', '0:v', '-map', `${audioIdx}:a`);
  }
  args.push('-t', String(dur), '-r', String(proj.fps),
    '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '18',
    '-c:a', 'aac', '-b:a', '160k', '-video_track_timescale', '90000', out);
  // vidstab two-pass jab manga ho aur available ho
  if (e.stabilize === 'vidstab') {
    const filters = await ffmpegFilters();
    if (/ vidstabdetect /.test(filters) && clip.type === 'video') {
      const trf = path.join(tmpDir, `stab${index}.trf`);
      await run('ffmpeg', ['-y', '-ss', String(clip.trimStart), '-i', src, '-t', String(dur * clip.speed),
        '-vf', `vidstabdetect=shakiness=6:accuracy=12:result='${trf}'`, '-f', 'null', '-']);
      const idx = args.indexOf('-vf');
      if (idx >= 0) args[idx + 1] = `vidstabtransform=input='${trf}':smoothing=18,unsharp=5:5:0.8,` + args[idx + 1].replace('deshake,', '');
      else if (filterComplex) { /* blur-fill ke saath deshake fallback chalega */ }
    }
  }
  await run('ffmpeg', args);
  return { file: out, duration: dur };
}

function srtTime(sec) {
  const ms = Math.round(sec * 1000);
  const h = String(Math.floor(ms / 3600000)).padStart(2, '0');
  const m = String(Math.floor(ms % 3600000 / 60000)).padStart(2, '0');
  const s = String(Math.floor(ms % 60000 / 1000)).padStart(2, '0');
  return `${h}:${m}:${s},${String(ms % 1000).padStart(3, '0')}`;
}
function subtitlesToSrt(subs) {
  return (subs || []).map((c, i) =>
    `${i + 1}\n${srtTime(c.start || 0)} --> ${srtTime(c.end == null ? (c.start || 0) + 2.5 : c.end)}\n${c.text}\n`).join('\n');
}
function subtitlesToVtt(subs) {
  return 'WEBVTT\n\n' + (subs || []).map(c =>
    `${srtTime(c.start || 0).replace(',', '.')} --> ${srtTime(c.end == null ? (c.start || 0) + 2.5 : c.end).replace(',', '.')}\n${c.text}\n`).join('\n');
}

async function joinSegments(segments, proj, tmpDir) {
  if (segments.length === 1) return { file: segments[0].file, duration: segments[0].duration };
  const hasTrans = proj.clips.some((c, i) => i > 0 && c.transition.type !== 'none');
  const out = path.join(tmpDir, 'joined.mp4');
  if (!hasTrans) {
    const list = path.join(tmpDir, 'concat.txt');
    fs.writeFileSync(list, segments.map(s => `file '${s.file.replace(/'/g, "'\\''")}'`).join('\n'));
    await run('ffmpeg', ['-y', '-f', 'concat', '-safe', '0', '-i', list, '-c', 'copy', out]);
    return { file: out, duration: segments.reduce((a, s) => a + s.duration, 0) };
  }
  const args = ['-y'];
  segments.forEach(s => args.push('-i', s.file));
  let vLabel = '0:v', aLabel = '0:a', offset = segments[0].duration, total = segments[0].duration;
  const fc = [];
  for (let i = 1; i < segments.length; i++) {
    const tr = proj.clips[i].transition;
    const td = tr.type === 'none' ? 0.04 : Math.min(tr.duration, segments[i - 1].duration / 2, segments[i].duration / 2);
    const type = tr.type === 'none' ? 'fade' : tr.type;
    offset = total - td;
    fc.push(`[${vLabel}][${i}:v]xfade=transition=${type}:duration=${td.toFixed(3)}:offset=${offset.toFixed(3)}[vx${i}]`);
    fc.push(`[${aLabel}][${i}:a]acrossfade=d=${td.toFixed(3)}[ax${i}]`);
    vLabel = `vx${i}`; aLabel = `ax${i}`;
    total = offset + segments[i].duration;
  }
  args.push('-filter_complex', fc.join(';'), '-map', `[${vLabel}]`, '-map', `[${aLabel}]`,
    '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '18', '-c:a', 'aac', '-b:a', '160k', out);
  await run('ffmpeg', args);
  return { file: out, duration: total };
}

async function renderProject(project, opts = {}) {
  ensureDirs();
  const proj = normalizeProject(project);
  if (!proj.clips.length) throw new Error('Timeline khaali hai — pehle clip/photo jodo');
  const preset = EXPORT_PRESETS[opts.preset] || null;
  const W = opts.width || (preset && preset.width) || proj.width;
  const H = opts.height || (preset && preset.height) || proj.height;
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'myai-editor-'));
  const started = Date.now();
  try {
    const segments = [];
    for (let i = 0; i < proj.clips.length; i++) {
      segments.push(await renderClipSegment(proj.clips[i], proj, W, H, tmpDir, i));
    }
    const joined = await joinSegments(segments, proj, tmpDir);
    const total = joined.duration;

    // ---- post: overlay logo, texts, subtitles burn-in ----
    const inputs = ['-y', '-i', joined.file];
    let inputIdx = 1;
    const fc = [];
    let vLabel = '0:v';
    if (proj.overlay && proj.overlay.src) {
      inputs.push('-i', resolveMedia(proj.overlay.src));
      const ow = Math.round(W * clamp(proj.overlay.scale, 0.03, 0.8, 0.16));
      const pos = { 'top-left': '24:24', 'top-right': 'W-w-24:24', 'bottom-left': '24:H-h-24',
        'bottom-right': 'W-w-24:H-h-24', center: '(W-w)/2:(H-h)/2' }[proj.overlay.position] || 'W-w-24:24';
      fc.push(`[${inputIdx}:v]scale=${ow}:-1,format=rgba,colorchannelmixer=aa=${clamp(proj.overlay.opacity, 0, 1, 0.9)}[logo]`);
      fc.push(`[${vLabel}][logo]overlay=${pos}[vlogo]`);
      vLabel = 'vlogo'; inputIdx++;
    }
    const textFilters = [];
    let clipOffset = 0;
    for (let i = 0; i < proj.clips.length; i++) {
      if (proj.clips[i].text && proj.clips[i].text.text) {
        textFilters.push(...drawtextFilter({ duration: segments[i].duration, ...proj.clips[i].text }, W, H, clipOffset));
      }
      clipOffset += segments[i].duration - (i + 1 < proj.clips.length && proj.clips[i + 1].transition.type !== 'none'
        ? proj.clips[i + 1].transition.duration : 0);
    }
    for (const t of proj.texts || []) if (t.text) textFilters.push(...drawtextFilter(t, W, H, 0));
    if (textFilters.length) { fc.push(`[${vLabel}]${textFilters.join(',')}[vtext]`); vLabel = 'vtext'; }
    if (proj.burnSubtitles && proj.subtitles && proj.subtitles.length) {
      const srt = path.join(tmpDir, 'subs.srt');
      fs.writeFileSync(srt, subtitlesToSrt(proj.subtitles));
      const font = findFont();
      const style = `FontSize=${Math.round(20 * W / 1080)},PrimaryColour=&HFFFFFF,OutlineColour=&H80000000,BorderStyle=3,BackColour=&H99000000,Alignment=2,MarginV=${Math.round(H * 0.06)}`;
      fc.push(`[${vLabel}]subtitles='${srt.replace(/'/g, "\\'")}':force_style='${style}'${font ? `:fontsdir='${path.dirname(font)}'` : ''}[vsub]`);
      vLabel = 'vsub';
    }

    // ---- audio: original + music (ducking) + voiceover + SFX ----
    const au = proj.audio || {};
    const audioParts = [];
    if (!au.muteOriginal) audioParts.push({ label: 'orig', filter: `[0:a]volume=${clamp(au.originalVolume, 0, 3, 1)}[orig]` });
    let musicLabel = null, voiceLabel = null;
    const addAudioInput = (src, loop) => {
      if (loop) inputs.push('-stream_loop', '-1');
      inputs.push('-i', resolveMedia(src));
      return inputIdx++;
    };
    if (au.music && (au.music.src || au.music.trackId)) {
      let src = au.music.src;
      if (!src && au.music.trackId) {
        const audiolib = require('./audiolib');
        const t = audiolib.getTrack(au.music.trackId);
        if (!t) throw new Error('Music track library me nahi mila: ' + au.music.trackId);
        src = t.absFile || t.file;
      }
      const mi = addAudioInput(src, true);
      const fadeIn = clamp(au.music.fadeIn, 0, 10, 0.5), fadeOut = clamp(au.music.fadeOut, 0, 10, 1.5);
      fc.push(`[${mi}:a]atrim=0:${total.toFixed(3)},asetpts=PTS-STARTPTS,volume=${clamp(au.music.volume, 0, 3, 0.35)},` +
        `afade=t=in:st=0:d=${fadeIn},afade=t=out:st=${Math.max(0, total - fadeOut).toFixed(3)}:d=${fadeOut}[musicraw]`);
      musicLabel = 'musicraw';
    }
    if (au.voice && au.voice.src) {
      const vi = addAudioInput(au.voice.src, false);
      const delayMs = Math.round(Math.max(0, Number(au.voice.startAt) || 0) * 1000);
      fc.push(`[${vi}:a]aresample=48000,volume=${clamp(au.voice.volume, 0, 3, 1)},adelay=${delayMs}|${delayMs}[voice]`);
      voiceLabel = 'voice';
    }
    if (musicLabel && voiceLabel && au.music.duck !== false) {
      fc.push('[musicraw][voice]sidechaincompress=threshold=0.03:ratio=8:attack=20:release=400[music]');
      musicLabel = 'music';
    }
    if (musicLabel) audioParts.push({ label: musicLabel });
    if (voiceLabel) audioParts.push({ label: voiceLabel });
    (au.sfx || []).forEach((s, i) => {
      if (!s.src) return;
      const si = addAudioInput(s.src, false);
      const delayMs = Math.round(clamp(s.at, 0, 86400, 0) * 1000);
      fc.push(`[${si}:a]aresample=48000,volume=${clamp(s.volume, 0, 3, 0.8)},adelay=${delayMs}|${delayMs}[sfx${i}]`);
      audioParts.push({ label: `sfx${i}` });
    });
    audioParts.filter(p => p.filter).forEach(p => fc.push(p.filter));
    let aLabel;
    if (!audioParts.length) {
      inputs.push('-f', 'lavfi', '-t', String(total), '-i', 'anullsrc=channel_layout=stereo:sample_rate=48000');
      aLabel = `${inputIdx}:a`; inputIdx++;
    } else if (audioParts.length === 1) {
      aLabel = audioParts[0].label;
    } else {
      fc.push(`${audioParts.map(p => `[${p.label}]`).join('')}amix=inputs=${audioParts.length}:duration=first:dropout_transition=0:normalize=0[amixed]`);
      aLabel = 'amixed';
    }
    if (vLabel === '0:v') { fc.push('[0:v]null[vout]'); vLabel = 'vout'; }
    const postAudio = [];
    if (au.noiseReduce) postAudio.push('afftdn=nf=-25');
    // loudnorm akela silent audio par NaN deta hai — alimiter uske baad zaroori hai
    if (au.normalize !== false) postAudio.push('loudnorm=I=-14:TP=-1.5:LRA=11', 'alimiter=limit=0.95');
    postAudio.push('aresample=48000');
    fc.push(`[${aLabel}]${postAudio.join(',')}[aout]`);

    const outName = `${slug(proj.name)}-${opts.preset || proj.format.replace(':', 'x')}-${Date.now().toString(36)}.mp4`;
    const outFile = path.join(OUT_DIR, outName);
    const codec = opts.codec || (preset && preset.codec) || 'libx264';
    const crf = clamp(opts.crf, 10, 40, (preset && preset.crf) || 20);
    const args = [...inputs, '-filter_complex', fc.join(';'),
      '-map', `[${vLabel}]`, '-map', '[aout]', '-t', total.toFixed(3),
      '-c:v', codec, '-preset', opts.x264Preset || 'medium', '-crf', String(crf),
      '-pix_fmt', 'yuv420p', '-r', String(proj.fps),
      '-c:a', 'aac', '-b:a', `${(preset && preset.audioKbps) || 160}k`,
      '-movflags', '+faststart', outFile];
    if (preset && preset.maxrate) args.splice(args.length - 1, 0, '-maxrate', preset.maxrate, '-bufsize', preset.maxrate);
    if (codec === 'libx265') args.splice(args.length - 1, 0, '-tag:v', 'hvc1');
    await run('ffmpeg', args);
    const info = await probe(outFile);
    const result = { ok: true, file: outFile, preset: opts.preset || null, width: W, height: H,
      duration: info.duration, sizeBytes: info.sizeBytes, renderSeconds: Math.round((Date.now() - started) / 100) / 10,
      projectId: proj.id, name: proj.name };
    if (proj.subtitles && proj.subtitles.length) {
      const srtFile = outFile.replace(/\.mp4$/, '.srt');
      const vttFile = outFile.replace(/\.mp4$/, '.vtt');
      fs.writeFileSync(srtFile, subtitlesToSrt(proj.subtitles));
      fs.writeFileSync(vttFile, subtitlesToVtt(proj.subtitles));
      result.subtitles = { srt: srtFile, vtt: vttFile };
    }
    return result;
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}
async function previewProject(project) {
  return renderProject(project, { preset: 'proxy', x264Preset: 'ultrafast' });
}
async function batchExport(project, presets) {
  const list = (presets && presets.length ? presets : ['youtube-1080p', 'shorts-reel', 'instagram-post', 'whatsapp-small'])
    .filter(p => EXPORT_PRESETS[p]);
  const results = [];
  for (const p of list) {
    const proj = normalizeProject(project);
    proj.format = EXPORT_PRESETS[p].format;
    proj.width = EXPORT_PRESETS[p].width || FORMATS[proj.format].width;
    proj.height = EXPORT_PRESETS[p].height || FORMATS[proj.format].height;
    results.push(await renderProject(proj, { preset: p }));
  }
  return { ok: true, exports: results };
}

/* ---------------- AI assist ---------------- */
async function sceneDetect(file, threshold = 0.4) {
  const src = resolveMedia(file);
  let stderr = '';
  try {
    const r = await execFileP('ffmpeg', ['-i', src, '-vf',
      `select='gt(scene,${clamp(threshold, 0.05, 0.95, 0.4)})',metadata=print`, '-an', '-f', 'null', '-'],
      { timeout: 600000, maxBuffer: 32 * 1024 * 1024 });
    stderr = r.stderr || '';
  } catch (e) { stderr = e.stderr || ''; }
  const times = [0];
  for (const m of stderr.matchAll(/pts_time:([0-9.]+)/g)) times.push(Number(m[1]));
  const info = await probe(src);
  const scenes = [];
  const uniq = [...new Set(times.map(t => Math.round(t * 100) / 100))].sort((a, b) => a - b);
  for (let i = 0; i < uniq.length; i++) {
    const start = uniq[i], end = i + 1 < uniq.length ? uniq[i + 1] : info.duration;
    if (end - start >= 0.5) scenes.push({ start, end, duration: Math.round((end - start) * 100) / 100 });
  }
  return { file: src, duration: info.duration, scenes: scenes.length ? scenes : [{ start: 0, end: info.duration, duration: info.duration }] };
}
async function silenceDetect(file, noiseDb = -35, minSilence = 0.6) {
  const src = resolveMedia(file);
  let stderr = '';
  try {
    const r = await execFileP('ffmpeg', ['-i', src, '-af',
      `silencedetect=noise=${clamp(noiseDb, -60, -10, -35)}dB:d=${clamp(minSilence, 0.1, 5, 0.6)}`, '-f', 'null', '-'],
      { timeout: 600000, maxBuffer: 32 * 1024 * 1024 });
    stderr = r.stderr || '';
  } catch (e) { stderr = e.stderr || ''; }
  const silences = []; let cur = null;
  for (const line of stderr.split('\n')) {
    const s = /silence_start: ([0-9.]+)/.exec(line); const e = /silence_end: ([0-9.]+)/.exec(line);
    if (s) cur = Number(s[1]);
    if (e && cur != null) { silences.push({ start: cur, end: Number(e[1]) }); cur = null; }
  }
  const info = await probe(src);
  if (cur != null) silences.push({ start: cur, end: info.duration });
  const keep = []; let pos = 0;
  for (const s of silences) {
    if (s.start - pos > 0.25) keep.push({ start: pos, end: s.start });
    pos = Math.max(pos, s.end);
  }
  if (info.duration - pos > 0.25) keep.push({ start: pos, end: info.duration });
  return { file: src, duration: info.duration, silences, keepSegments: keep,
    savedSeconds: Math.round((info.duration - keep.reduce((a, k) => a + k.end - k.start, 0)) * 100) / 100 };
}
async function removeSilence(file, opts = {}) {
  const det = await silenceDetect(file, opts.noiseDb, opts.minSilence);
  if (!det.keepSegments.length) throw new Error('Bolne wala hissa nahi mila — noiseDb kam karke try karo');
  const proj = normalizeProject({ name: opts.name || 'Silence removed', format: opts.format || '9:16',
    clips: det.keepSegments.map(k => ({ src: det.file, trimStart: k.start, trimEnd: k.end })) });
  const out = await renderProject(proj, { preset: opts.preset || 'shorts-reel' });
  return { ...out, detection: det };
}
async function autoShort(file, opts = {}) {
  const maxDur = Math.max(10, Number(opts.maxDuration) || 55);
  const det = await sceneDetect(file, opts.threshold);
  // Hook moments: sabse lambe scenes pehle, phir original order me lagao
  const ranked = [...det.scenes].sort((a, b) => b.duration - a.duration);
  const picked = []; let total = 0;
  for (const s of ranked) {
    const take = Math.min(s.duration, maxDur - total);
    if (take < 1.5) break;
    picked.push({ start: s.start, end: s.start + take });
    total += take;
    if (total >= maxDur) break;
  }
  picked.sort((a, b) => a.start - b.start);
  const proj = normalizeProject({ name: opts.name || 'Auto Short', format: '9:16', fillMode: opts.fillMode || 'blur',
    clips: picked.map((s, i) => ({ src: det.file, trimStart: s.start, trimEnd: s.end,
      transition: i ? { type: 'fade', duration: 0.35 } : { type: 'none' },
      effects: { filter: opts.filter || 'dewas', vignette: true } })),
    texts: opts.hookText ? [{ text: opts.hookText, style: 'hook', start: 0, duration: 3.5, animation: 'slide' }] : [] });
  const out = await renderProject(proj, { preset: 'shorts-reel' });
  return { ...out, scenes: det.scenes, picked, project: proj };
}
async function autoCaptions(file, opts = {}) {
  const src = resolveMedia(file);
  ensureDirs();
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'myai-caps-'));
  try {
    const wav = path.join(tmpDir, 'audio.wav');
    await run('ffmpeg', ['-y', '-i', src, '-vn', '-ar', '16000', '-ac', '1', wav], { timeout: 300000 });
    let segments = null, language = opts.language || 'hi';
    try {
      const script = [
        'import sys, json',
        'from faster_whisper import WhisperModel',
        `m = WhisperModel(${JSON.stringify(process.env.WHISPER_MODEL || 'small')}, device="auto", compute_type="auto")`,
        `segments, info = m.transcribe(sys.argv[1], language=${opts.language ? JSON.stringify(opts.language) : 'None'}, vad_filter=True, word_timestamps=False)`,
        'print(json.dumps({"language": info.language, "segments": [{"start": round(s.start,2), "end": round(s.end,2), "text": s.text.strip()} for s in segments if s.text.strip()]}))'
      ].join('\n');
      const { stdout } = await execFileP('python3', ['-c', script, wav], { timeout: 900000, maxBuffer: 16 * 1024 * 1024 });
      const parsed = JSON.parse(stdout.trim().split('\n').pop());
      segments = parsed.segments; language = parsed.language || language;
    } catch (e) {
      if (!/faster_whisper|ModuleNotFound|No module/.test(String(e.stderr || e.message))) throw e;
      const voice = require('./voice');
      try {
        const t = await voice.transcribe(fs.readFileSync(wav), 'audio/wav');
        const info = await probe(src);
        segments = [{ start: 0, end: info.duration, text: t.text }];
        language = t.language || language;
      } catch (e2) {
        const err = new Error('Auto captions ke liye Whisper install karo: pip3 install faster-whisper (ek baar model download, phir offline)');
        err.code = 'WHISPER_NOT_INSTALLED'; err.status = 503;
        err.setup = ['pip3 install faster-whisper', 'Pehli baar small model (~500MB) download hoga, phir bina net chalega.'];
        throw err;
      }
    }
    const outBase = path.join(OUT_DIR, slug(path.parse(src).name) + '-captions-' + Date.now().toString(36));
    fs.writeFileSync(outBase + '.srt', subtitlesToSrt(segments));
    fs.writeFileSync(outBase + '.vtt', subtitlesToVtt(segments));
    return { ok: true, language, subtitles: segments, srt: outBase + '.srt', vtt: outBase + '.vtt',
      note: 'Timing edit karke project.subtitles me daalo, burn-in render me ho jayega.' };
  } finally { fs.rmSync(tmpDir, { recursive: true, force: true }); }
}
async function thumbnail(file, opts = {}) {
  const src = resolveMedia(file);
  ensureDirs();
  const info = await probe(src);
  const at = opts.atSecond == null ? Math.min(info.duration * 0.35, Math.max(0, info.duration - 0.5)) : clamp(opts.atSecond, 0, info.duration, 0);
  const W = opts.width || 1280, H = opts.height || 720;
  const out = path.join(OUT_DIR, slug(opts.title || path.parse(src).name) + '-thumbnail-' + Date.now().toString(36) + '.jpg');
  const vf = [`scale=${W}:${H}:force_original_aspect_ratio=increase`, `crop=${W}:${H}`,
    FILTER_PRESETS[opts.filter || 'dewas'], 'eq=saturation=1.25:contrast=1.08'].filter(Boolean);
  if (opts.title) vf.push(...drawtextFilter({ text: opts.title, style: 'title', start: 0, duration: 9999, animation: 'none' }, W, H, 0));
  await run('ffmpeg', ['-y', '-ss', String(at), '-i', src, '-frames:v', '1', '-vf', vf.join(','), '-q:v', '3', out]);
  return { ok: true, file: out, atSecond: at, width: W, height: H };
}
async function upscale(file, opts = {}) {
  const src = resolveMedia(file);
  ensureDirs();
  const scale = clamp(opts.scale, 1.25, 4, 2);
  const info = await probe(src);
  const W = Math.round((info.width || 720) * scale / 2) * 2, H = Math.round((info.height || 1280) * scale / 2) * 2;
  const out = path.join(OUT_DIR, slug(path.parse(src).name) + `-upscale${scale}x-` + Date.now().toString(36) + '.mp4');
  await run('ffmpeg', ['-y', '-i', src, '-vf',
    `scale=${W}:${H}:flags=lanczos,hqdn3d=2:1.5:3:2,unsharp=5:5:1.2:5:5:0.4`,
    '-c:v', 'libx264', '-preset', 'slow', '-crf', '18', '-c:a', 'copy', out]);
  return { ok: true, file: out, width: W, height: H,
    note: 'Ye FFmpeg lanczos+sharpen upscale hai. Asli AI upscale chahiye to Real-ESRGAN optional hook: pip3 install realesrgan (bada model, M4 par slow) — phir frames par chalega.' };
}
async function removeBackground(file, opts = {}) {
  const src = resolveMedia(file);
  ensureDirs();
  const out = path.join(OUT_DIR, slug(path.parse(src).name) + '-nobg-' + Date.now().toString(36) + '.png');
  const script = 'import sys\nfrom rembg import remove\nfrom PIL import Image\nimg = Image.open(sys.argv[1])\nremove(img).save(sys.argv[2])\n';
  try {
    await execFileP('python3', ['-c', script, src, out], { timeout: 600000, maxBuffer: 8 * 1024 * 1024 });
    return { ok: true, file: out, note: 'Background hat gaya (transparent PNG). Video ke liye frame-by-frame lagega — slow, chhote clip par use karo.' };
  } catch (e) {
    const err = new Error('Background remove ke liye rembg install karo: pip3 install rembg pillow (ek baar model download, phir offline)');
    err.code = 'REMBG_NOT_INSTALLED'; err.status = 503;
    err.setup = ['pip3 install rembg pillow', 'Green screen hai to chromaKey effect bina install ke chalega.'];
    throw err;
  }
}

/* ---------------- natural language editing ---------------- */
function nlPlanRules(instruction, project) {
  const s = String(instruction || '').toLowerCase();
  const actions = []; const notes = [];
  const cut = /(?:pehle|first|shuru ke?)\s*(\d+(?:\.\d+)?)\s*(?:second|sec|s)\b.*(?:kaat|cut|hata|trim)/.exec(s)
    || /(?:kaat|cut|hata|trim).{0,20}?(\d+(?:\.\d+)?)\s*(?:second|sec)/.exec(s);
  if (cut) actions.push({ type: 'trimFirstClip', trimStartAdd: Number(cut[1]), label: `Pehle ${cut[1]} second kaat do` });
  const speed = /(slow|dheere|slow-mo)/.test(s) ? 0.5 : /(fast|tez|speed up)/.test(s) ? 1.5 : null;
  if (speed) actions.push({ type: 'setSpeed', speed, label: speed < 1 ? 'Slow-mo karo' : 'Tez karo' });
  if (/music|gaana|background song/.test(s)) actions.push({ type: 'addMusic', label: 'Music library ka pehla copyright-safe track lagao (ducking ke saath)' });
  if (/caption|subtitle/.test(s)) actions.push({ type: 'autoCaptions', label: 'Hindi auto captions banao aur burn karo' });
  if (/silence|khamoshi|pause hata/.test(s)) actions.push({ type: 'removeSilence', label: 'Silence/pause hatao' });
  if (/dewas|warm|golden/.test(s)) actions.push({ type: 'setFilter', filter: 'dewas', label: 'Dewas warm grade lagao' });
  else if (/cinematic|film jaisa/.test(s)) actions.push({ type: 'setFilter', filter: 'cinematic', label: 'Cinematic grade lagao' });
  else if (/black.*white|b&w|kala safed/.test(s)) actions.push({ type: 'setFilter', filter: 'bw', label: 'Black & white karo' });
  if (/transition|fade/.test(s)) actions.push({ type: 'setTransition', transition: 'fade', label: 'Har clip par fade transition' });
  if (/short|reel|vertical|9:16/.test(s)) actions.push({ type: 'setFormat', format: '9:16', label: 'Vertical Short/Reel format' });
  else if (/youtube|16:9|horizontal/.test(s)) actions.push({ type: 'setFormat', format: '16:9', label: 'YouTube 16:9 format' });
  if (/reverse|ulta/.test(s)) actions.push({ type: 'setReverse', label: 'Video ulta (reverse) chalao' });
  if (/thumbnail/.test(s)) actions.push({ type: 'thumbnail', label: 'Best frame se thumbnail banao' });
  const titleM = /title[:\s]+["“]([^"”]+)["”]/.exec(instruction || '');
  if (titleM) actions.push({ type: 'addText', text: titleM[1], label: 'Title lagao: ' + titleM[1] });
  if (!actions.length) notes.push('Rule se kuch samajh nahi aaya — Ollama chalu ho to AI plan banega, warna aise bolo: "pehle 5 second kaat do, music lagao, captions Hindi me, Dewas grade"');
  return { actions, notes, source: 'rules' };
}
async function nlPlan(instruction, project) {
  const health = await ollama.health().catch(() => ({ reachable: false }));
  if (health.reachable) {
    try {
      const reply = await ollama.chat(
        'Tum video editor ho. User instruction ko JSON actions me badlo. Sirf JSON array do, koi text nahi.\n' +
        'Allowed actions: {"type":"trimFirstClip","trimStartAdd":5} {"type":"setSpeed","speed":0.5} ' +
        '{"type":"addMusic"} {"type":"autoCaptions"} {"type":"removeSilence"} ' +
        '{"type":"setFilter","filter":"dewas|cinematic|vintage|bw|vivid"} {"type":"setTransition","transition":"fade"} ' +
        '{"type":"setFormat","format":"9:16|16:9|1:1|4:5"} {"type":"setReverse"} {"type":"thumbnail"} ' +
        '{"type":"addText","text":"..."}\nInstruction: ' + instruction);
      const m = /\[[\s\S]*\]/.exec(reply);
      if (m) {
        const actions = JSON.parse(m[0]).filter(a => a && a.type);
        if (actions.length) return { actions, notes: [], source: 'ollama' };
      }
    } catch (_) { /* rules fallback */ }
  }
  return nlPlanRules(instruction, project);
}
async function nlApply(project, plan, opts = {}) {
  if (!opts.approved) {
    const e = new Error('Pehle plan approve karo, phir render hoga');
    e.status = 400; e.code = 'APPROVAL_REQUIRED'; throw e;
  }
  let proj = normalizeProject(project);
  const done = [];
  for (const a of plan.actions || []) {
    switch (a.type) {
      case 'trimFirstClip':
        if (proj.clips[0]) proj.clips[0].trimStart += Number(a.trimStartAdd) || 0;
        done.push(a.label || 'trim'); break;
      case 'setSpeed': proj.clips.forEach(c => { c.speed = clamp(a.speed, 0.1, 8, 1); }); done.push('speed ' + a.speed); break;
      case 'setFilter': proj.clips.forEach(c => { c.effects.filter = FILTER_PRESETS[a.filter] != null ? a.filter : 'dewas'; c.effects.vignette = true; }); done.push('filter ' + a.filter); break;
      case 'setTransition': proj.clips.forEach((c, i) => { if (i) c.transition = { type: TRANSITIONS.includes(a.transition) ? a.transition : 'fade', duration: 0.5 }; }); done.push('transition'); break;
      case 'setFormat': if (FORMATS[a.format]) { proj.format = a.format; proj.width = FORMATS[a.format].width; proj.height = FORMATS[a.format].height; } done.push('format ' + a.format); break;
      case 'setReverse': proj.clips.forEach(c => { c.reverse = true; }); done.push('reverse'); break;
      case 'addText': proj.texts.push({ text: a.text, style: 'hook', start: 0, duration: 3.5, animation: 'slide' }); done.push('title'); break;
      case 'addMusic': {
        const audiolib = require('./audiolib');
        const tracks = audiolib.listLibrary({});
        if (!tracks.length) { done.push('music: library khaali hai — Audio Library tab se pehle track download/import karo'); break; }
        proj.audio.music = { trackId: tracks[0].id, volume: 0.35, duck: true, fadeIn: 0.5, fadeOut: 1.5 };
        done.push('music: ' + (tracks[0].title || tracks[0].id)); break;
      }
      case 'autoCaptions': {
        if (!proj.clips[0]) break;
        const caps = await autoCaptions(proj.clips[0].src, { language: 'hi' });
        proj.subtitles = caps.subtitles; proj.burnSubtitles = true;
        done.push('captions ' + caps.subtitles.length); break;
      }
      case 'removeSilence': {
        if (!proj.clips[0]) break;
        const det = await silenceDetect(proj.clips[0].src);
        if (det.keepSegments.length) {
          const first = proj.clips[0];
          proj.clips = det.keepSegments.map(k => normalizeClip({ ...first, id: uid(), trimStart: k.start, trimEnd: k.end }));
        }
        done.push('silence removed, bacha ' + det.savedSeconds + 's'); break;
      }
      case 'thumbnail': done.push('thumbnail render ke baad banega'); proj._wantThumbnail = true; break;
      default: done.push('skip: ' + a.type);
    }
  }
  const preset = proj.format === '9:16' ? 'shorts-reel' : proj.format === '16:9' ? 'youtube-1080p' : 'instagram-post';
  const out = await renderProject(proj, { preset });
  let thumb = null;
  if (proj._wantThumbnail) thumb = await thumbnail(out.file, { title: proj.name });
  return { ok: true, done, render: out, thumbnail: thumb, project: proj };
}

module.exports = {
  FORMATS, EXPORT_PRESETS, TRANSITIONS, FILTER_PRESETS, TEXT_STYLES, EDITOR_DIR, ASSET_DIR, OUT_DIR,
  status, probe, importAsset, listAssets,
  normalizeProject, normalizeClip, saveProject, getProject, deleteProject, loadProjects,
  timelineOp, clipDuration, projectDuration,
  renderProject, previewProject, batchExport,
  sceneDetect, silenceDetect, removeSilence, autoShort, autoCaptions,
  thumbnail, upscale, removeBackground,
  subtitlesToSrt, subtitlesToVtt, nlPlan, nlPlanRules, nlApply
};
