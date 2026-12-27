'use strict';
/**
 * myai audiolib — copyright-safe audio library (music + SFX), offline-first.
 * Zero npm dependencies, koi paid API nahi. Hinglish notes parent/UI ke liye.
 *
 * Kya-kya hai:
 *  - Library folder:  cache/audio-library/        (audio file + <file>.license.json sidecar)
 *  - Metadata index:  data/audio-library.json     (sidecar se rebuild ho sakta hai)
 *  - Manual import folder: cache/audio-import/    (yahan file rakho, phir importLocalFile)
 *  - Online search: Openverse audio API (https://api.openverse.org/v1/audio/)
 *    bina API key ke chalta hai, lekin anonymous rate limit hai (429 aa sakta hai —
 *    tab cache/library use karo, thodi der baad try karo, ya free register karke
 *    OPENVERSE_API_TOKEN env set kar do, limit badh jayegi).
 *  - Ek baar download/import ho gaya to sab offline: listLibrary / getTrack /
 *    attributionText / mixAudio ko net nahi chahiye.
 *
 * Licence rules (commercial safety, default):
 *  - SAFE: cc0, pdm (public domain), by, by-sa, pixabay, youtube-audio-library, own
 *    (apni khud ki recording). by / by-sa par attribution zaroori hai.
 *  - REFUSE (default): licence unknown, ya naam me nc (non-commercial) ya nd
 *    (no-derivatives — trim/mix karna hi derivative hai) ho.
 *    Sirf opts.allowRisky=true par allow hoga, aur track metadata me
 *    risky:true + warning save hoga taaki baad me pata chale.
 *  - Download/import/mix-use teeno par ye check lagta hai.
 *
 * Manual sources (API nahi hai, browser se download karke import karo):
 *  - Pixabay Music: https://pixabay.com/music/ — Pixabay ki public API sirf
 *    images/videos ke liye hai, music ke liye koi API nahi. Track page se MP3
 *    download karo, phir:
 *      importLocalFile({ file, title, author, licence: 'pixabay', sourceUrl: '<track page url>' })
 *  - YouTube Audio Library: https://studio.youtube.com/ -> Audio Library —
 *    iska bhi koi API nahi, manual download hi hai. Kuch tracks par attribution
 *    zaroori hota hai (wahan column me dikhta hai), isliye:
 *      importLocalFile({ file, title, author, licence: 'youtube-audio-library',
 *                        sourceUrl, attributionRequired: true/false })
 *    Default attributionRequired=true rakha hai (safe side).
 *  - Apni recording / khud banaya tone: licence: 'own'.
 *
 * Parent integration example:
 *   const audiolib = require('./lib/audiolib');
 *   const results = await audiolib.searchOpenverseAudio({ query: 'calm piano' });
 *   const track   = await audiolib.downloadTrack(results[0]);       // cache reuse offline
 *   const mixed   = await audiolib.mixAudio({ voiceFile, musicFile: track.id, outFile });
 *   const credit  = audiolib.attributionText([track.id]);           // description me daalo
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { execFile } = require('child_process');
const { promisify } = require('util');
const execFileP = promisify(execFile);
const { ROOT } = require('./store');
const { slugify } = require('./assets');

const LIB_DIR = path.join(ROOT, 'cache', 'audio-library');
const IMPORT_DIR = path.join(ROOT, 'cache', 'audio-import');
const INDEX_FILE = path.join(ROOT, 'data', 'audio-library.json');
const OPENVERSE_AUDIO_URL = 'https://api.openverse.org/v1/audio/';
const SAFE_LICENCES = ['cc0', 'pdm', 'by', 'by-sa', 'pixabay', 'youtube-audio-library', 'own'];
const AUDIO_EXTS = ['mp3', 'wav', 'ogg', 'oga', 'opus', 'm4a', 'aac', 'flac', 'webm'];
const FFMPEG = process.env.FFMPEG_BIN || 'ffmpeg';
const FFPROBE = process.env.FFPROBE_BIN || 'ffprobe';
const UA = 'myai/0.2 (personal use; offline AI suite)';

// ---------------------------------------------------------------- licence ---

const LICENCE_INFO = {
  'cc0': { label: 'CC0 (public domain dedication)', commercialUse: true, attributionRequired: false,
    url: 'https://creativecommons.org/publicdomain/zero/1.0/' },
  'pdm': { label: 'Public Domain Mark', commercialUse: true, attributionRequired: false,
    url: 'https://creativecommons.org/publicdomain/mark/1.0/' },
  'by': { label: 'CC BY', commercialUse: true, attributionRequired: true,
    url: 'https://creativecommons.org/licenses/by/4.0/' },
  'by-sa': { label: 'CC BY-SA', commercialUse: true, attributionRequired: true, shareAlike: true,
    url: 'https://creativecommons.org/licenses/by-sa/4.0/' },
  'by-nc': { label: 'CC BY-NC', commercialUse: false, attributionRequired: true,
    url: 'https://creativecommons.org/licenses/by-nc/4.0/' },
  'by-nd': { label: 'CC BY-ND', commercialUse: false, attributionRequired: true,
    url: 'https://creativecommons.org/licenses/by-nd/4.0/' },
  'by-nc-sa': { label: 'CC BY-NC-SA', commercialUse: false, attributionRequired: true,
    url: 'https://creativecommons.org/licenses/by-nc-sa/4.0/' },
  'by-nc-nd': { label: 'CC BY-NC-ND', commercialUse: false, attributionRequired: true,
    url: 'https://creativecommons.org/licenses/by-nc-nd/4.0/' },
  'pixabay': { label: 'Pixabay Content Licence', commercialUse: true, attributionRequired: false,
    url: 'https://pixabay.com/service/license-summary/' },
  // YouTube Audio Library: video me use + monetize allowed, lekin kuch tracks
  // attribution maangte hain — isliye default attributionRequired=true (safe side),
  // import ke time per-track override kar sakte ho.
  'youtube-audio-library': { label: 'YouTube Audio Library', commercialUse: true, attributionRequired: true,
    url: 'https://support.google.com/youtube/answer/3376882' },
  'own': { label: 'Own recording / original', commercialUse: true, attributionRequired: false, url: '' }
};

/** 'CC BY-SA 4.0' / 'cc-by-nc-nd-3.0' / 'Pixabay Content License' -> canonical licence id. */
function normalizeLicence(raw) {
  if (!raw) return 'unknown';
  const s = String(raw).toLowerCase().trim();
  if (!s || s === 'unknown' || s === 'none' || s === 'n/a') return 'unknown';
  if (s.includes('pixabay')) return 'pixabay';
  if (s.includes('youtube')) return 'youtube-audio-library';
  if (/\bcc0\b/.test(s) || s.includes('cc-0') || s.includes('zero')) return 'cc0';
  if (s.includes('public domain') || s === 'pdm' || s.includes('public-domain')) return 'pdm';
  if (['own', 'original', 'self', 'self-owned', 'my own', 'owned'].includes(s)) return 'own';
  // Creative Commons naam saaf karo: 'cc-by-sa-4.0' / 'CC BY 3.0' -> 'by-sa' / 'by'
  const cleaned = s
    .replace(/creative\s*commons/g, ' ')
    .replace(/\bcc\b/g, ' ')
    .replace(/licen[cs]e/g, ' ')
    .replace(/\b\d+(\.\d+)?\b/g, ' ')          // version number hatao
    .replace(/[^a-z]+/g, '-')                   // bacha hua sab '-' se jodo
    .replace(/^-+|-+$/g, '');
  if (LICENCE_INFO[cleaned]) return cleaned;
  const m = cleaned.match(/^(by(?:-(?:nc|nd|sa))*)/); // 'by-sa-something' jaisa case
  if (m && LICENCE_INFO[m[1]]) return m[1];
  return cleaned || 'unknown';
}

/**
 * licenceInfo(raw) -> { licence, label, commercialUse, attributionRequired,
 *                       safe, risky, reason, licenceUrl }
 * safe = commercial video me bina extra permission use kar sakte ho.
 */
function licenceInfo(raw) {
  const licence = normalizeLicence(raw);
  const known = LICENCE_INFO[licence];
  if (known && SAFE_LICENCES.includes(licence)) {
    return { licence, label: known.label, commercialUse: known.commercialUse,
      attributionRequired: known.attributionRequired, shareAlike: Boolean(known.shareAlike),
      safe: true, risky: false, reason: null, licenceUrl: known.url };
  }
  let reason;
  if (licence === 'unknown') reason = 'Licence pata nahi hai — bina licence jaane use karna copyright risk hai.';
  else if (licence.includes('nc')) reason = `${known ? known.label : licence}: non-commercial hai, monetized/commercial video me use nahi kar sakte.`;
  else if (licence.includes('nd')) reason = `${known ? known.label : licence}: no-derivatives hai, trim/mix/fade karna allowed nahi.`;
  else reason = `Licence "${licence}" safe list me nahi hai — pehle khud verify karo.`;
  return { licence, label: known ? known.label : licence, commercialUse: false,
    attributionRequired: known ? known.attributionRequired : true,
    shareAlike: Boolean(known && known.shareAlike),
    safe: false, risky: true, reason, licenceUrl: known ? known.url : '' };
}

/**
 * assertLicenceAllowed(rawLicence, { allowRisky, context }) -> licenceInfo
 * Unsafe licence par throw karta hai (code LICENCE_NOT_SAFE) jab tak
 * allowRisky=true na ho; allowRisky par info.warning set hota hai.
 */
function assertLicenceAllowed(rawLicence, { allowRisky = false, context = 'use' } = {}) {
  const info = licenceInfo(rawLicence);
  if (info.safe) return { ...info, warning: null };
  if (!allowRisky) {
    const err = new Error(
      `Audio ${context} roka gaya: ${info.reason} ` +
      'Safe licence chuno (cc0/pdm/by/by-sa/pixabay/youtube-audio-library/own), ' +
      'ya risk samajh kar allowRisky:true bhejo.');
    err.code = 'LICENCE_NOT_SAFE';
    err.status = 403;
    err.licence = info.licence;
    err.setup = [
      'Safe options: Openverse search (default filter safe hai), Pixabay Music manual download,',
      'YouTube Audio Library manual download, ya apni recording (licence: "own").',
      'allowRisky:true sirf tab jab tumhe pakka pata ho ki use allowed hai — warning metadata me save hogi.'
    ];
    throw err;
  }
  return { ...info, warning: `RISKY LICENCE (${info.licence}): ${info.reason} allowRisky se allow hua hai.` };
}

// ----------------------------------------------------------------- helpers ---

function ensureDirs() {
  fs.mkdirSync(LIB_DIR, { recursive: true });
  fs.mkdirSync(IMPORT_DIR, { recursive: true });
  fs.mkdirSync(path.dirname(INDEX_FILE), { recursive: true });
}

function hashOf(str) {
  return crypto.createHash('sha1').update(String(str)).digest('hex').slice(0, 10);
}

function normalizeTags(tags) {
  if (!tags) return [];
  const arr = Array.isArray(tags) ? tags : String(tags).split(',');
  return [...new Set(arr.map(t => String(t && t.name ? t.name : t).trim().toLowerCase()).filter(Boolean))].slice(0, 30);
}

const SFX_WORDS = ['sfx', 'sound effect', 'sound-effect', 'foley', 'whoosh', 'impact', 'notification',
  'click', 'pop sound', 'transition sound', 'riser', 'stinger'];
function inferType({ title = '', tags = [], genres = [] } = {}) {
  const hay = `${title} ${tags.join(' ')} ${genres.join(' ')}`.toLowerCase();
  return SFX_WORDS.some(w => hay.includes(w)) ? 'sfx' : 'music';
}

function buildAttribution({ title, author, licence, licenceUrl, source, sourceUrl }) {
  const info = licenceInfo(licence);
  const parts = [`"${title || 'Untitled'}" by ${author || 'Unknown'}`];
  parts.push(`Licence: ${info.label}${licenceUrl || info.licenceUrl ? ` (${licenceUrl || info.licenceUrl})` : ''}`);
  if (source) parts.push(`Source: ${source}${sourceUrl ? ` — ${sourceUrl}` : ''}`);
  else if (sourceUrl) parts.push(sourceUrl);
  if (info.shareAlike) parts.push('ShareAlike: derivative work bhi same licence par share karna hoga.');
  return parts.join(' | ');
}

/** Relative path ROOT se, absolute as-is, warna cwd se — jo exist kare wahi. */
function resolveInputPath(file) {
  if (!file) return null;
  if (path.isAbsolute(file)) return file;
  const fromRoot = path.join(ROOT, file);
  if (fs.existsSync(fromRoot)) return fromRoot;
  const fromCwd = path.resolve(process.cwd(), file);
  if (fs.existsSync(fromCwd)) return fromCwd;
  return fromRoot; // output path ke liye default ROOT-relative
}

/** Stored track -> bahar dene layak copy (absFile + exists jod kar). */
function enrich(track, extra = {}) {
  if (!track) return null;
  const absFile = track.file ? resolveInputPath(track.file) : null;
  return { ...track, absFile, exists: Boolean(absFile && fs.existsSync(absFile)), ...extra };
}

// ------------------------------------------------------------------- index ---

/** Sidecars se index dobara banao (index file kharab/delete ho jaye to). */
function rebuildIndex() {
  ensureDirs();
  const tracks = [];
  for (const name of fs.readdirSync(LIB_DIR)) {
    if (!name.endsWith('.license.json')) continue;
    try {
      const meta = JSON.parse(fs.readFileSync(path.join(LIB_DIR, name), 'utf8'));
      if (meta && meta.id && meta.file) tracks.push(meta);
    } catch (_) { /* kharab sidecar skip */ }
  }
  const index = { version: 1, updatedAt: new Date().toISOString(), tracks };
  saveIndex(index);
  return index;
}

function loadIndex() {
  try {
    const data = JSON.parse(fs.readFileSync(INDEX_FILE, 'utf8'));
    if (data && Array.isArray(data.tracks)) return data;
    throw new Error('index format galat');
  } catch (_) {
    // Index nahi hai / kharab hai: sidecars se rebuild (pehli baar khali milega).
    try { return rebuildIndex(); } catch (_) { return { version: 1, updatedAt: null, tracks: [] }; }
  }
}

function saveIndex(index) {
  ensureDirs();
  index.updatedAt = new Date().toISOString();
  const tmp = INDEX_FILE + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(index, null, 2));
  fs.renameSync(tmp, INDEX_FILE);
}

/** Track ko index + sidecar dono me save karo (upsert by id). */
function upsertTrack(track) {
  const index = loadIndex();
  const i = index.tracks.findIndex(t => t.id === track.id);
  if (i >= 0) index.tracks[i] = track; else index.tracks.push(track);
  saveIndex(index);
  if (track.file) {
    const sidecar = path.join(resolveInputPath(track.file) + '.license.json');
    fs.writeFileSync(sidecar, JSON.stringify(track, null, 2));
  }
  return track;
}

function makeTrack(fields) {
  const info = fields._licenceInfo;
  const track = {
    id: fields.id,
    title: fields.title || 'Untitled',
    author: fields.author || 'Unknown',
    licence: info.licence,
    licenceUrl: fields.licenceUrl || info.licenceUrl || '',
    source: fields.source || 'manual-import',
    sourceUrl: fields.sourceUrl || '',
    attribution: fields.attribution || '',
    file: fields.file || null,                       // ROOT-relative path
    durationSec: fields.durationSec != null ? Math.round(fields.durationSec * 100) / 100 : null,
    tags: normalizeTags(fields.tags),
    type: fields.type === 'sfx' ? 'sfx' : 'music',
    commercialUse: fields.commercialUse != null ? Boolean(fields.commercialUse) : info.commercialUse,
    attributionRequired: fields.attributionRequired != null
      ? Boolean(fields.attributionRequired) : info.attributionRequired,
    fetchedAt: fields.fetchedAt || new Date().toISOString()
  };
  if (fields.audioUrl) track.audioUrl = fields.audioUrl;
  if (info.risky) { track.risky = true; track.warning = info.warning || info.reason; }
  if (!track.attribution) track.attribution = buildAttribution(track);
  return track;
}

// ------------------------------------------------------------------- probe ---

/** ffprobe se duration (seconds) — file na mile/ffprobe fail ho to null. */
async function probeDuration(file) {
  const abs = resolveInputPath(file);
  if (!abs || !fs.existsSync(abs)) return null;
  try {
    const { stdout } = await execFileP(FFPROBE,
      ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', abs],
      { timeout: 30000 });
    const d = parseFloat(String(stdout).trim());
    return Number.isFinite(d) && d > 0 ? d : null;
  } catch (_) { return null; }
}

/** ffprobe detail: { durationSec, codec, sampleRate, channels, bitRate } ya null. */
async function probeAudio(file) {
  const abs = resolveInputPath(file);
  if (!abs || !fs.existsSync(abs)) return null;
  try {
    const { stdout } = await execFileP(FFPROBE,
      ['-v', 'error', '-select_streams', 'a:0',
       '-show_entries', 'stream=codec_name,sample_rate,channels,bit_rate',
       '-show_entries', 'format=duration', '-of', 'json', abs],
      { timeout: 30000 });
    const data = JSON.parse(stdout);
    const stream = (data.streams || [])[0] || {};
    return {
      file: abs,
      durationSec: data.format && data.format.duration ? parseFloat(data.format.duration) : null,
      codec: stream.codec_name || null,
      sampleRate: stream.sample_rate ? Number(stream.sample_rate) : null,
      channels: stream.channels || null,
      bitRate: stream.bit_rate ? Number(stream.bit_rate) : null
    };
  } catch (_) { return null; }
}

// ------------------------------------------------------- Openverse search ---

/**
 * searchOpenverseAudio({ query, page=1, pageSize=20, licenseType, type, allowRisky })
 * Openverse audio API, bina key. Default filter commercial-safe hai:
 *   license=cc0,pdm,by,by-sa  +  license_type=commercial,modification
 * (nc = non-commercial aur nd = no-derivatives dono bahar). licenseType
 * override kar sakte ho, lekin result phir bhi post-filter hota hai jab tak
 * allowRisky=true na ho. Anonymous rate limit par 429 error milega
 * (code OPENVERSE_RATE_LIMIT) — tab library/cache use karo ya thoda ruko.
 * Return: normalized results array (har item downloadTrack ko de sakte ho).
 */
async function searchOpenverseAudio(opts = {}) {
  const query = String(opts.query || opts.q || '').trim();
  if (!query) throw new Error('query zaroori hai (jaise "calm piano" ya "rain sound")');
  const page = Math.max(1, Number(opts.page) || 1);
  const pageSize = Math.min(50, Math.max(1, Number(opts.pageSize || opts.perPage) || 20));
  const allowRisky = Boolean(opts.allowRisky);
  const params = new URLSearchParams({
    q: query,
    page: String(page),
    page_size: String(pageSize),
    filter_dead: 'false'
  });
  if (!allowRisky) params.set('license', 'cc0,pdm,by,by-sa');
  params.set('license_type', opts.licenseType || opts.licenceType || 'commercial,modification');

  const headers = { 'User-Agent': UA, Accept: 'application/json' };
  // Optional free registration token — anonymous limit se zyada quota milta hai.
  if (process.env.OPENVERSE_API_TOKEN) headers.Authorization = `Bearer ${process.env.OPENVERSE_API_TOKEN}`;

  let res;
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 30000);
  try {
    res = await fetch(`${OPENVERSE_AUDIO_URL}?${params}`, { headers, signal: ctrl.signal });
  } catch (e) {
    const err = new Error(`Openverse tak pahuncha nahi (${e.message}). Offline ho to listLibrary se cached track use karo.`);
    err.code = 'OPENVERSE_UNREACHABLE'; err.status = 502;
    throw err;
  } finally { clearTimeout(timer); }

  const text = await res.text();
  if (!res.ok) {
    const isRate = res.status === 429;
    const err = new Error(isRate
      ? 'Openverse anonymous rate limit hit ho gayi (429). Thodi der baad try karo, ' +
        'library/cache se kaam chalao, ya free register karke OPENVERSE_API_TOKEN set karo ' +
        '(https://api.openverse.org/v1/#tag/auth).'
      : `Openverse HTTP ${res.status}: ${text.slice(0, 200)}`);
    err.code = isRate ? 'OPENVERSE_RATE_LIMIT' : 'OPENVERSE_ERROR';
    err.status = isRate ? 429 : 502;
    throw err;
  }
  let data;
  try { data = JSON.parse(text); } catch (_) {
    const err = new Error('Openverse se galat JSON aaya — dobara try karo.');
    err.code = 'OPENVERSE_ERROR'; err.status = 502;
    throw err;
  }

  const results = (data.results || []).map(r => {
    const licence = normalizeLicence(r.license);
    const info = licenceInfo(licence);
    const tags = normalizeTags(r.tags);
    const genres = Array.isArray(r.genres) ? r.genres.map(String) : [];
    const title = r.title || 'Untitled';
    const author = r.creator || 'Unknown';
    const sourceUrl = r.foreign_landing_url || '';
    const item = {
      id: `openverse-${r.id}`,
      title, author,
      authorUrl: r.creator_url || '',
      licence, license: licence,
      licenceUrl: r.license_url || info.licenceUrl,
      licenseUrl: r.license_url || info.licenceUrl,
      source: `Openverse${r.provider ? ` (${r.provider})` : ''}`,
      sourceUrl, pageUrl: sourceUrl,
      audioUrl: r.url || '', url: r.url || '', downloadUrl: r.url || '',
      // Openverse duration milliseconds me deta hai.
      durationSec: r.duration ? Math.round((Number(r.duration) / 1000) * 100) / 100 : null,
      filetype: r.filetype || null,
      tags: [...new Set([...tags, ...genres.map(g => g.toLowerCase())])],
      type: inferType({ title, tags, genres }),
      commercialUse: info.commercialUse,
      attributionRequired: info.attributionRequired,
      risky: info.risky,
      attribution: r.attribution || buildAttribution(
        { title, author, licence, licenceUrl: r.license_url, source: 'Openverse', sourceUrl })
    };
    return item;
  }).filter(item => item.audioUrl && (allowRisky || !item.risky))
    .filter(item => !opts.type || item.type === opts.type);
  return results;
}

// ------------------------------------------------------------ download ---

function extFor(item, contentType) {
  const fromType = String(item.filetype || '').toLowerCase().replace(/[^a-z0-9]/g, '');
  if (AUDIO_EXTS.includes(fromType)) return fromType;
  try {
    const ext = path.extname(new URL(item.audioUrl || item.url || '').pathname).slice(1).toLowerCase();
    if (AUDIO_EXTS.includes(ext)) return ext;
  } catch (_) { /* URL parse fail — neeche fallback */ }
  const ctMap = { 'audio/mpeg': 'mp3', 'audio/wav': 'wav', 'audio/x-wav': 'wav', 'audio/ogg': 'ogg',
    'audio/mp4': 'm4a', 'audio/aac': 'aac', 'audio/flac': 'flac', 'audio/opus': 'opus' };
  return ctMap[String(contentType || '').split(';')[0].trim()] || 'mp3';
}

/**
 * downloadTrack(item, { allowRisky }) — search result (ya {audioUrl, licence, ...})
 * ko cache/audio-library/ me download karo + sidecar + index.
 * Pehle se library me ho (same id/sourceUrl/audioUrl aur file exist) to
 * dobara download nahi — offline reuse, fromCache:true.
 * Unsafe licence (unknown/nc/nd) par refuse, jab tak allowRisky na ho.
 */
async function downloadTrack(item, opts = {}) {
  if (!item || typeof item !== 'object') throw new Error('downloadTrack ko search result item chahiye');
  const audioUrl = item.audioUrl || item.downloadUrl || item.url;
  if (!audioUrl || !/^https?:\/\//i.test(audioUrl)) {
    throw new Error('Item me direct audioUrl (http/https) nahi hai — search result wala item bhejo');
  }
  const info = assertLicenceAllowed(item.licence || item.license,
    { allowRisky: Boolean(opts.allowRisky), context: 'download' });
  ensureDirs();

  const id = item.id || `audio-${hashOf(audioUrl)}`;
  // Cache reuse: index me same track aur file disk par ho to net ki zaroorat nahi.
  const existing = loadIndex().tracks.find(t =>
    t.id === id || (item.sourceUrl && t.sourceUrl === item.sourceUrl) || t.audioUrl === audioUrl);
  if (existing) {
    const abs = resolveInputPath(existing.file);
    if (abs && fs.existsSync(abs)) return enrich(existing, { fromCache: true });
  }

  let res;
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 120000);
  try {
    res = await fetch(audioUrl, { headers: { 'User-Agent': UA }, signal: ctrl.signal, redirect: 'follow' });
  } catch (e) {
    const err = new Error(`Audio download fail (${e.message}). Offline ho to listLibrary se cached track chuno.`);
    err.code = 'AUDIO_DOWNLOAD_FAILED'; err.status = 502;
    throw err;
  } finally { clearTimeout(timer); }
  if (!res.ok) {
    const err = new Error(`Audio download HTTP ${res.status} (${audioUrl}) — dusra track try karo.`);
    err.code = 'AUDIO_DOWNLOAD_FAILED'; err.status = 502;
    throw err;
  }
  const contentType = res.headers.get('content-type') || '';
  if (/text\/html|application\/json/.test(contentType)) {
    throw new Error(`Download par audio ki jagah ${contentType} mila — direct audio link nahi hai, dusra track try karo.`);
  }
  const declared = Number(res.headers.get('content-length')) || 0;
  if (declared > 150 * 1024 * 1024) throw new Error('Audio file 150MB se badi hai — chhota track chuno.');
  const buf = Buffer.from(await res.arrayBuffer());
  if (buf.length < 1024) throw new Error('Download hui file bahut chhoti hai — shayad error page mila, dusra track try karo.');

  const ext = extFor(item, contentType);
  const fileName = `${slugify(item.title || 'track')}-${hashOf(audioUrl)}.${ext}`;
  const absFile = path.join(LIB_DIR, fileName);
  const tmp = absFile + '.part';
  fs.writeFileSync(tmp, buf);
  fs.renameSync(tmp, absFile);

  const durationSec = (await probeDuration(absFile)) || item.durationSec || null;
  const track = makeTrack({
    _licenceInfo: info,
    id, title: item.title, author: item.author || item.creator,
    licenceUrl: item.licenceUrl || item.licenseUrl,
    source: item.source || 'Openverse',
    sourceUrl: item.sourceUrl || item.pageUrl || '',
    attribution: item.attribution,
    file: path.relative(ROOT, absFile),
    durationSec,
    tags: item.tags,
    type: item.type || inferType({ title: item.title || '', tags: normalizeTags(item.tags) }),
    commercialUse: item.commercialUse,
    attributionRequired: item.attributionRequired,
    audioUrl
  });
  upsertTrack(track);
  return enrich(track, { fromCache: false });
}

// --------------------------------------------------------------- import ---

/**
 * importLocalFile({ file, title, author, licence, licenceUrl, source,
 *                   sourceUrl, tags, type, attribution, attributionRequired,
 *                   commercialUse, allowRisky, move })
 * Manual download ki hui file (Pixabay Music / YouTube Audio Library — dono ka
 * music API nahi hai, upar header dekho) ko library me copy + metadata save.
 * Licence dena zaroori hai: 'pixabay' | 'youtube-audio-library' | 'cc0' |
 * 'by' | 'by-sa' | 'own' ... Unknown/nc/nd refuse hoga (allowRisky bina).
 * Same content pehle se ho to wahi track return (fromCache:true).
 */
async function importLocalFile(opts = {}) {
  const src = resolveInputPath(opts.file || opts.path);
  if (!src || !fs.existsSync(src) || !fs.statSync(src).isFile()) {
    const err = new Error(`Import file nahi mili: ${opts.file || '(file nahi diya)'} — sahi path bhejo (absolute ya project-relative).`);
    err.code = 'AUDIO_FILE_NOT_FOUND'; err.status = 404;
    throw err;
  }
  const ext = path.extname(src).slice(1).toLowerCase();
  if (!AUDIO_EXTS.includes(ext)) {
    throw new Error(`"${ext}" audio format support nahi hai. Supported: ${AUDIO_EXTS.join(', ')}`);
  }
  const info = assertLicenceAllowed(opts.licence || opts.license,
    { allowRisky: Boolean(opts.allowRisky), context: 'import' });
  ensureDirs();

  const contentHash = crypto.createHash('sha1').update(fs.readFileSync(src)).digest('hex').slice(0, 10);
  const existing = loadIndex().tracks.find(t => t.id === `import-${contentHash}`);
  if (existing && fs.existsSync(resolveInputPath(existing.file))) {
    if (existing.licence === info.licence) return enrich(existing, { fromCache: true });
    // Same file, nayi licence/metadata: purani (shayad risky) entry ko sudharo,
    // file dobara copy nahi hogi.
    const corrected = makeTrack({
      _licenceInfo: info, id: existing.id,
      title: opts.title || existing.title,
      author: opts.author || opts.creator || existing.author,
      licenceUrl: opts.licenceUrl || opts.licenseUrl,
      source: opts.source || existing.source,
      sourceUrl: opts.sourceUrl || opts.pageUrl || existing.sourceUrl,
      attribution: opts.attribution,
      file: existing.file, durationSec: existing.durationSec,
      tags: opts.tags || existing.tags, type: opts.type || existing.type,
      commercialUse: opts.commercialUse, attributionRequired: opts.attributionRequired,
      fetchedAt: existing.fetchedAt
    });
    upsertTrack(corrected);
    return enrich(corrected, { fromCache: true, metadataUpdated: true });
  }

  const title = opts.title || path.basename(src, path.extname(src)).replace(/[-_]+/g, ' ').trim() || 'Untitled';
  const fileName = `${slugify(title)}-${contentHash}.${ext}`;
  const absFile = path.join(LIB_DIR, fileName);
  if (path.resolve(src) !== path.resolve(absFile)) {
    if (opts.move) fs.renameSync(src, absFile);
    else fs.copyFileSync(src, absFile);
  }
  const defaultSource = info.licence === 'pixabay' ? 'Pixabay Music (manual download)'
    : info.licence === 'youtube-audio-library' ? 'YouTube Audio Library (manual download)'
    : info.licence === 'own' ? 'Own recording' : 'manual-import';
  const track = makeTrack({
    _licenceInfo: info,
    id: `import-${contentHash}`,
    title, author: opts.author || opts.creator || 'Unknown',
    licenceUrl: opts.licenceUrl || opts.licenseUrl,
    source: opts.source || defaultSource,
    sourceUrl: opts.sourceUrl || opts.pageUrl || '',
    attribution: opts.attribution,
    file: path.relative(ROOT, absFile),
    durationSec: await probeDuration(absFile),
    tags: opts.tags,
    type: opts.type || inferType({ title, tags: normalizeTags(opts.tags) }),
    commercialUse: opts.commercialUse,
    attributionRequired: opts.attributionRequired
  });
  if (track.attributionRequired && track.author === 'Unknown') {
    track.warning = [track.warning, 'Attribution zaroori hai lekin author "Unknown" hai — asli author naam daalo.']
      .filter(Boolean).join(' ');
  }
  upsertTrack(track);
  return enrich(track, { fromCache: false });
}

/** cache/audio-import/ me padi files (import ke intezaar me) — sirf listing. */
function listImportFolder() {
  ensureDirs();
  return fs.readdirSync(IMPORT_DIR)
    .filter(name => AUDIO_EXTS.includes(path.extname(name).slice(1).toLowerCase()))
    .map(name => ({ name, file: path.join(IMPORT_DIR, name),
      relFile: path.relative(ROOT, path.join(IMPORT_DIR, name)) }));
}

// --------------------------------------------------------- library CRUD ---

/** listLibrary({ query, type, licence, commercialOnly, onlyExisting }) — offline, index se. */
function listLibrary(opts = {}) {
  const words = opts.query ? slugify(opts.query).split('-').filter(w => w.length > 2) : null;
  return loadIndex().tracks
    .filter(t => !opts.type || t.type === opts.type)
    .filter(t => !opts.licence || t.licence === normalizeLicence(opts.licence))
    .filter(t => !opts.commercialOnly || (t.commercialUse && !t.risky))
    .filter(t => {
      if (!words || !words.length) return true;
      const hay = slugify(`${t.title} ${t.author} ${(t.tags || []).join(' ')} ${t.source} ${t.type}`);
      return words.some(w => hay.includes(w));
    })
    .map(t => enrich(t))
    .filter(t => !opts.onlyExisting || t.exists)
    .sort((a, b) => String(b.fetchedAt || '').localeCompare(String(a.fetchedAt || '')));
}

/** getTrack(id) -> track (absFile + exists ke saath) ya null. */
function getTrack(id) {
  const track = loadIndex().tracks.find(t => t.id === id);
  return track ? enrich(track) : null;
}

/** deleteTrack(id) — file + sidecar + index entry, teeno saaf. Library ke bahar kabhi delete nahi. */
function deleteTrack(id) {
  const index = loadIndex();
  const track = index.tracks.find(t => t.id === id);
  if (!track) {
    const err = new Error(`Track nahi mila: ${id}`);
    err.code = 'TRACK_NOT_FOUND'; err.status = 404;
    throw err;
  }
  const abs = resolveInputPath(track.file);
  if (abs && abs.startsWith(LIB_DIR + path.sep)) {
    for (const p of [abs, abs + '.license.json']) {
      try { fs.unlinkSync(p); } catch (_) { /* pehle se gaya hua */ }
    }
  }
  index.tracks = index.tracks.filter(t => t.id !== id);
  saveIndex(index);
  return { ok: true, deleted: id, file: track.file };
}

/**
 * attributionText(trackIds, { header, includeOptional=false, onMissing='throw' })
 * Description/caption ke end me daalne layak credit block.
 * Default sirf wahi tracks aate hain jinki attribution zaroori hai
 * (by/by-sa, kuch YouTube Audio Library tracks); cc0/pdm/pixabay/own skip —
 * sab chahiye to includeOptional:true. Koi credit na bane to '' return.
 * trackIds me id string ya track object, dono chalenge.
 */
function attributionText(trackIds, opts = {}) {
  const ids = Array.isArray(trackIds) ? trackIds : [trackIds];
  const lines = [];
  const seen = new Set();
  const missing = [];
  for (const entry of ids) {
    const track = entry && typeof entry === 'object' ? entry : getTrack(entry);
    if (!track) { missing.push(String(entry)); continue; }
    if (seen.has(track.id)) continue;
    seen.add(track.id);
    if (!track.attributionRequired && !opts.includeOptional) continue;
    lines.push(`- ${track.attribution || buildAttribution(track)}`);
    if (track.risky) lines.push(`  ⚠ Risky licence (${track.licence}) — commercial use se pehle verify karo.`);
  }
  if (missing.length && opts.onMissing !== 'skip') {
    const err = new Error(`Attribution ke liye track nahi mila: ${missing.join(', ')} — id check karo ya onMissing:"skip" bhejo.`);
    err.code = 'TRACK_NOT_FOUND'; err.status = 404;
    throw err;
  }
  if (!lines.length) return '';
  return `${opts.header || 'Audio credits:'}\n${lines.join('\n')}`;
}

// -------------------------------------------------------------------- mix ---

/** musicFile/voiceFile: track id bhi chalega, file path bhi. Sidecar/track licence check yahi hota hai. */
function resolveMediaInput(value, { allowRisky = false, checkLicence = false, label = 'audio' } = {}) {
  if (!value) return null;
  const track = getTrack(value);
  if (track) {
    if (!track.exists) throw new Error(`${label} track "${value}" ki file disk par nahi hai (${track.file}) — dobara download/import karo.`);
    if (checkLicence) {
      assertLicenceAllowed(track.licence, { allowRisky, context: 'use (mix)' });
      if (track.risky && !allowRisky) {
        const err = new Error(`Track "${track.title}" risky licence (${track.licence}) par hai — mix me use karne ke liye allowRisky:true bhejo.`);
        err.code = 'LICENCE_NOT_SAFE'; err.status = 403;
        throw err;
      }
    }
    return { file: track.absFile, track };
  }
  const abs = resolveInputPath(value);
  if (!abs || !fs.existsSync(abs)) {
    const err = new Error(`${label} file/track nahi mila: ${value}`);
    err.code = 'AUDIO_FILE_NOT_FOUND'; err.status = 404;
    throw err;
  }
  if (checkLicence) {
    // File ke saath sidecar ho to uski licence check karo; sidecar na ho to
    // file caller ki zimmedari hai (apni voice recording jaisi).
    try {
      const sidecar = JSON.parse(fs.readFileSync(abs + '.license.json', 'utf8'));
      if (sidecar && sidecar.licence) {
        assertLicenceAllowed(sidecar.licence, { allowRisky, context: 'use (mix)' });
      }
    } catch (e) {
      if (e.code === 'LICENCE_NOT_SAFE') throw e;
      /* sidecar nahi hai — theek hai */
    }
  }
  return { file: abs, track: null };
}

/**
 * mixAudio({ voiceFile, musicFile, outFile, musicVolume=0.12, fadeSec=1.5,
 *            ducking=true, durationSec, loudnorm=true, allowRisky })
 *  - voice + music: music loop hokar voice ki length tak, fade in/out,
 *    sidechaincompress ducking (voice bole to music apne aap dheema),
 *    final loudnorm-ish single-pass (I=-16, TP=-1.5 — YouTube/Reels ke liye theek).
 *  - sirf music: durationSec tak loop (na do to music ki apni length).
 *    Music-only me musicVolume na do to 0.9 (0.12 sirf voice ke peeche ke liye hai).
 *  - voiceFile/musicFile track id ya file path, dono chalenge.
 *  - outFile na do to output/audio-mix-<time>.mp3 banta hai.
 * Return: { outFile, absFile, durationSec, voiceDurationSec, musicDurationSec,
 *           musicVolume, ducking, fadeSec, attribution, warning }
 */
async function mixAudio(opts = {}) {
  const voiceIn = resolveMediaInput(opts.voiceFile || opts.voiceTrackId, { label: 'Voice' });
  const musicIn = resolveMediaInput(opts.musicFile || opts.musicTrackId,
    { allowRisky: Boolean(opts.allowRisky), checkLicence: true, label: 'Music' });
  if (!voiceIn && !musicIn) throw new Error('mixAudio ko voiceFile aur/ya musicFile chahiye (track id ya file path)');

  const voiceDur = voiceIn ? await probeDuration(voiceIn.file) : null;
  const musicDur = musicIn ? await probeDuration(musicIn.file) : null;
  if (voiceIn && !voiceDur) throw new Error(`Voice file ki duration padh nahi paya (ffprobe): ${voiceIn.file} — file sahi audio hai? ffmpeg installed hai?`);
  if (musicIn && !musicDur) throw new Error(`Music file ki duration padh nahi paya (ffprobe): ${musicIn.file} — file sahi audio hai? ffmpeg installed hai?`);

  const durationSec = Number(opts.durationSec || opts.targetDurationSec) ||
    (voiceIn ? voiceDur : musicDur);
  if (!durationSec || durationSec <= 0) throw new Error('durationSec pata nahi chala — durationSec explicitly bhejo');
  const D = Math.round(durationSec * 1000) / 1000;

  const musicVolume = opts.musicVolume != null
    ? Math.min(1.5, Math.max(0, Number(opts.musicVolume)))
    : (voiceIn ? 0.12 : 0.9);
  const fadeSec = Math.max(0, Math.min(Number(opts.fadeSec != null ? opts.fadeSec : 1.5), D / 2));
  const ducking = Boolean(voiceIn && musicIn && opts.ducking !== false);
  const useLoudnorm = opts.loudnorm !== false;

  const outAbs = opts.outFile
    ? (path.isAbsolute(opts.outFile) ? opts.outFile : path.join(ROOT, opts.outFile))
    : path.join(ROOT, 'output', `audio-mix-${Date.now()}.mp3`);
  fs.mkdirSync(path.dirname(outAbs), { recursive: true });

  // ffmpeg inputs: voice pehle (agar hai), music hamesha loop mode me.
  const args = ['-y', '-hide_banner', '-loglevel', 'error'];
  if (voiceIn) args.push('-i', voiceIn.file);
  if (musicIn) args.push('-stream_loop', '-1', '-i', musicIn.file);
  const voiceIdx = voiceIn ? 0 : null;
  const musicIdx = musicIn ? (voiceIn ? 1 : 0) : null;

  const fadeOutStart = Math.max(0, D - fadeSec).toFixed(3);
  const musicChain = musicIn
    ? `[${musicIdx}:a]aresample=48000,aformat=sample_fmts=fltp:channel_layouts=stereo,` +
      `atrim=0:${D},asetpts=PTS-STARTPTS,volume=${musicVolume}` +
      (fadeSec > 0 ? `,afade=t=in:st=0:d=${fadeSec},afade=t=out:st=${fadeOutStart}:d=${fadeSec}` : '')
    : null;
  const finalChain = (label) =>
    `[${label}]` + (useLoudnorm ? 'loudnorm=I=-16:TP=-1.5:LRA=11,aresample=48000,' : '') +
    // asetpts=N/48000/TB + apad: MP3 loop/loudnorm ke timestamp gap ke baad bhi
    // exact duration mile (sample count se timestamps dobara bante hain).
    `asetpts=N/48000/TB,apad,atrim=0:${D},asetpts=PTS-STARTPTS[out]`;

  let graph;
  if (voiceIn && musicIn && ducking) {
    const threshold = opts.duckThreshold != null ? Number(opts.duckThreshold) : 0.02;
    const ratio = opts.duckRatio != null ? Number(opts.duckRatio) : 8;
    graph = [
      `[${voiceIdx}:a]aresample=48000,aformat=sample_fmts=fltp:channel_layouts=stereo,` +
        `apad,atrim=0:${D},asetpts=PTS-STARTPTS,asplit=2[voice][sidechain]`,
      `${musicChain}[music]`,
      // Voice sidechain: voice aate hi music dab jata hai, chup hote hi wapas.
      `[music][sidechain]sidechaincompress=threshold=${threshold}:ratio=${ratio}:attack=20:release=350:makeup=1[ducked]`,
      `[voice][ducked]amix=inputs=2:duration=first:dropout_transition=0:normalize=0[mixed]`,
      finalChain('mixed')
    ].join(';');
  } else if (voiceIn && musicIn) {
    graph = [
      `[${voiceIdx}:a]aresample=48000,aformat=sample_fmts=fltp:channel_layouts=stereo,` +
        `apad,atrim=0:${D},asetpts=PTS-STARTPTS[voice]`,
      `${musicChain}[music]`,
      `[voice][music]amix=inputs=2:duration=first:dropout_transition=0:normalize=0[mixed]`,
      finalChain('mixed')
    ].join(';');
  } else if (musicIn) {
    graph = [`${musicChain}[music]`, finalChain('music')].join(';');
  } else {
    graph = [
      `[${voiceIdx}:a]aresample=48000,aformat=sample_fmts=fltp:channel_layouts=stereo,` +
        `apad,atrim=0:${D},asetpts=PTS-STARTPTS` +
        (fadeSec > 0 ? `,afade=t=out:st=${fadeOutStart}:d=${fadeSec}` : '') + '[voice]',
      finalChain('voice')
    ].join(';');
  }

  const ext = path.extname(outAbs).slice(1).toLowerCase();
  const codec = { mp3: ['-codec:a', 'libmp3lame', '-q:a', '2'],
    wav: ['-codec:a', 'pcm_s16le'], m4a: ['-codec:a', 'aac', '-b:a', '192k'],
    aac: ['-codec:a', 'aac', '-b:a', '192k'], ogg: ['-codec:a', 'libvorbis', '-q:a', '5'],
    opus: ['-codec:a', 'libopus', '-b:a', '128k'], flac: ['-codec:a', 'flac'] }[ext] ||
    ['-codec:a', 'libmp3lame', '-q:a', '2'];
  args.push('-filter_complex', graph, '-map', '[out]', '-vn', ...codec, outAbs);

  try {
    await execFileP(FFMPEG, args, { timeout: 300000, maxBuffer: 16 * 1024 * 1024 });
  } catch (e) {
    const tail = String(e.stderr || e.message || '').trim().split('\n').slice(-3).join(' ');
    const err = new Error(`ffmpeg mix fail: ${tail} (ffmpeg installed hai? brew install ffmpeg)`);
    err.code = 'FFMPEG_MIX_FAILED'; err.status = 500;
    throw err;
  }
  if (!fs.existsSync(outAbs) || fs.statSync(outAbs).size === 0) {
    throw new Error('ffmpeg ne output file nahi banayi — inputs check karo');
  }
  const outDur = await probeDuration(outAbs);
  return {
    outFile: path.relative(ROOT, outAbs),
    absFile: outAbs,
    durationSec: outDur ? Math.round(outDur * 100) / 100 : D,
    voiceDurationSec: voiceDur ? Math.round(voiceDur * 100) / 100 : null,
    musicDurationSec: musicDur ? Math.round(musicDur * 100) / 100 : null,
    musicVolume, ducking, fadeSec,
    musicTrackId: musicIn && musicIn.track ? musicIn.track.id : null,
    attribution: musicIn && musicIn.track ? attributionText([musicIn.track]) : '',
    warning: musicIn && musicIn.track && musicIn.track.risky ? musicIn.track.warning : null
  };
}

// ----------------------------------------------------------------- status ---

/** status() — sync, net nahi chahiye. Health/UI ke liye. */
function status() {
  ensureDirs();
  const tracks = loadIndex().tracks;
  const byType = { music: 0, sfx: 0 };
  const byLicence = {};
  let totalDurationSec = 0;
  let riskyCount = 0;
  for (const t of tracks) {
    byType[t.type === 'sfx' ? 'sfx' : 'music']++;
    byLicence[t.licence] = (byLicence[t.licence] || 0) + 1;
    totalDurationSec += t.durationSec || 0;
    if (t.risky) riskyCount++;
  }
  return {
    libraryDir: path.relative(ROOT, LIB_DIR),
    indexFile: path.relative(ROOT, INDEX_FILE),
    importDir: path.relative(ROOT, IMPORT_DIR),
    trackCount: tracks.length,
    byType, byLicence, riskyCount,
    totalDurationSec: Math.round(totalDurationSec),
    waitingInImportFolder: listImportFolder().length,
    openverse: {
      url: OPENVERSE_AUDIO_URL,
      apiKeyNeeded: false,
      tokenConfigured: Boolean(process.env.OPENVERSE_API_TOKEN),
      licenceFilter: 'cc0,pdm,by,by-sa + license_type=commercial,modification (nc/nd bahar)',
      note: 'Bina key chalta hai lekin anonymous rate limit hai — 429 aaye to thoda ruko, ' +
        'library/cache use karo, ya free register karke OPENVERSE_API_TOKEN set karo. ' +
        'Quality mixed hai (community uploads) — download se pehle title/duration dekh lo.'
    },
    manualImportSources: [
      { name: 'Pixabay Music', url: 'https://pixabay.com/music/', api: false,
        how: 'Pixabay API sirf images/videos ke liye hai, music API nahi. Browser se MP3 download karo, ' +
          'cache/audio-import/ me rakho ya seedha importLocalFile({file, title, author, licence:"pixabay", sourceUrl}) karo.' },
      { name: 'YouTube Audio Library', url: 'https://studio.youtube.com/', api: false,
        how: 'Studio -> Audio Library se manual download (koi API nahi). Attribution wala column check karke ' +
          'importLocalFile({file, title, author, licence:"youtube-audio-library", attributionRequired:true/false}) karo.' },
      { name: 'Own recording', url: null, api: false,
        how: 'Apni voice/tone/recording: importLocalFile({file, title, licence:"own"}).' }
    ],
    licenceRules: [
      'Safe (commercial OK): cc0, pdm, by, by-sa, pixabay, youtube-audio-library, own.',
      'by / by-sa par attribution zaroori — attributionText() se credit block banao, description me daalo.',
      'by-sa = ShareAlike: derivative bhi same licence par share karna pad sakta hai.',
      'Unknown / nc (non-commercial) / nd (no-derivatives) licence default refuse hoti hai; ' +
        'allowRisky:true par hi chalegi aur metadata me warning save hogi.',
      'Download/import ke baad sab offline chalta hai — file + .license.json sidecar + index local hai.'
    ],
    ffmpegNote: 'mixAudio/probeDuration ke liye ffmpeg + ffprobe chahiye (brew install ffmpeg).'
  };
}

module.exports = {
  LIB_DIR, IMPORT_DIR, INDEX_FILE, SAFE_LICENCES,
  searchOpenverseAudio, downloadTrack, importLocalFile, listImportFolder,
  listLibrary, getTrack, deleteTrack, attributionText,
  mixAudio, probeDuration, probeAudio, status,
  normalizeLicence, licenceInfo, assertLicenceAllowed, rebuildIndex
};
