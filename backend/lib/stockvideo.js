'use strict';
/**
 * myai stock video — Pexels + Pixabay free video search/download.
 * Dono free hain (paid API nahi), bas free API key chahiye:
 *   PEXELS_API_KEY   -> https://www.pexels.com/api/   (free signup)
 *   PIXABAY_API_KEY  -> https://pixabay.com/api/docs/ (free signup)
 * Key na ho to saaf error + signup steps milte hain, crash nahi.
 * Download cache/stock-video/ me hota hai, saath me .license.json sidecar
 * (licence + author + source URL) aur store.assets me entry — taaki
 * description me credit hamesha diya ja sake. Offline me cache reuse hota hai.
 * Licence note: Pexels/Pixabay licence aam taur par commercial use allow karti
 * hai bina attribution ke, phir bhi hum credit save + dete hain (safe side).
 * Identifiable log/brand/trademark wale clip ko endorsement jaise mat dikhao.
 */
const fs = require('fs');
const path = require('path');
const { ROOT, load, save } = require('./store');
const { slugify } = require('./assets');

const CACHE_DIR = path.join(ROOT, 'cache', 'stock-video');

const SETUP = {
  pexels: [
    'Pexels free API key (paid nahi hai):',
    '1. https://www.pexels.com/api/ par free account banao / login karo',
    '2. "Your API Key" section se key copy karo',
    '3. Terminal me set karo:  export PEXELS_API_KEY="tumhari-key"',
    '   (launchd/queue ke liye plist ke EnvironmentVariables me bhi dalo)',
    '4. Backend restart karo. Free limit aam taur par 200 request/hour hai.'
  ],
  pixabay: [
    'Pixabay free API key (paid nahi hai):',
    '1. https://pixabay.com/accounts/register/ par free account banao / login karo',
    '2. https://pixabay.com/api/docs/ kholo — login ke baad wahi tumhari key dikhegi',
    '3. Terminal me set karo:  export PIXABAY_API_KEY="tumhari-key"',
    '4. Backend restart karo. Free limit aam taur par 100 request/60 second hai.'
  ]
};

function keys() {
  return {
    pexels: process.env.PEXELS_API_KEY || null,
    pixabay: process.env.PIXABAY_API_KEY || null
  };
}

function missingKeyError(source) {
  const names = source === 'auto' ? ['pexels', 'pixabay'] : [source];
  const err = new Error(
    `Stock video API key nahi hai (${names.map(n => n.toUpperCase() + '_API_KEY').join(' / ')}). ` +
    'Dono free hain — ek bhi key set kar do, ya offline cache se kaam chalao (listCachedStockVideos).');
  err.code = 'STOCK_API_KEY_MISSING';
  err.status = 503;
  err.setup = names.flatMap(n => SETUP[n]);
  return err;
}

function status() {
  const k = keys();
  let cached = 0;
  try { cached = fs.readdirSync(CACHE_DIR).filter(f => f.endsWith('.license.json')).length; } catch (_) { /* cache abhi bana nahi */ }
  return {
    pexels: { configured: Boolean(k.pexels), setup: k.pexels ? null : SETUP.pexels },
    pixabay: { configured: Boolean(k.pixabay), setup: k.pixabay ? null : SETUP.pixabay },
    cacheDir: path.relative(ROOT, CACHE_DIR),
    cachedClips: cached,
    note: 'Ek bhi key ho to search chalega. Download hue clip offline cache se reuse hote hain.'
  };
}

async function fetchJson(url, headers = {}, timeoutMs = 30000) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(url, { headers: { 'User-Agent': 'myai/0.2 (personal use)', ...headers }, signal: ctrl.signal });
    const text = await res.text();
    let json = null;
    try { json = JSON.parse(text); } catch (_) { /* plain text error */ }
    if (!res.ok) {
      const err = new Error(`Stock API HTTP ${res.status}: ${text.slice(0, 200)}`);
      err.code = res.status === 401 || res.status === 403 ? 'STOCK_API_KEY_INVALID' : 'STOCK_API_ERROR';
      err.status = res.status === 429 ? 429 : 502;
      if (err.code === 'STOCK_API_KEY_INVALID') err.setup = [...SETUP.pexels, ...SETUP.pixabay];
      throw err;
    }
    return json;
  } finally { clearTimeout(timer); }
}

/** Pexels video_files me se sabse achha MP4 chuno (HD tak, 4K avoid — M4/storage). */
function pickPexelsFile(files) {
  const mp4 = (files || []).filter(f => f.link && /mp4/i.test(f.file_type || 'mp4'));
  if (!mp4.length) return null;
  const sorted = [...mp4].sort((a, b) => (b.width || 0) - (a.width || 0));
  return sorted.find(f => (f.width || 0) <= 1920) || sorted[sorted.length - 1];
}

async function searchPexels(query, { perPage = 10, orientation } = {}) {
  const key = keys().pexels;
  if (!key) throw missingKeyError('pexels');
  const params = new URLSearchParams({ query, per_page: String(Math.min(80, Math.max(1, perPage))) });
  if (orientation) params.set('orientation', orientation); // landscape|portrait|square
  const data = await fetchJson(`https://api.pexels.com/videos/search?${params}`,
    { Authorization: key });
  return (data.videos || []).map(v => {
    const file = pickPexelsFile(v.video_files);
    if (!file) return null;
    const author = (v.user && v.user.name) || 'Unknown';
    return {
      id: `pexels-${v.id}`, source: 'Pexels', query,
      title: `Pexels video ${v.id}`, tags: [],
      author, authorUrl: (v.user && v.user.url) || '',
      pageUrl: v.url || '', durationSec: v.duration || null,
      width: file.width || v.width || null, height: file.height || v.height || null,
      previewUrl: v.image || '', downloadUrl: file.link,
      license: 'Pexels License (free use, attribution not required — credit phir bhi dete hain)',
      licenseUrl: 'https://www.pexels.com/license/',
      attribution: `Video by ${author} from Pexels — ${v.url || 'https://www.pexels.com'}`
    };
  }).filter(Boolean);
}

async function searchPixabay(query, { perPage = 10 } = {}) {
  const key = keys().pixabay;
  if (!key) throw missingKeyError('pixabay');
  const params = new URLSearchParams({
    key, q: query, per_page: String(Math.min(200, Math.max(3, perPage))),
    video_type: 'all', safesearch: 'true'
  });
  const data = await fetchJson(`https://pixabay.com/api/videos/?${params}`);
  return (data.hits || []).map(h => {
    const vids = h.videos || {};
    // large bahut bada ho sakta hai; medium aam taur par 1280 ke aas-paas — M4 ke liye theek
    const file = vids.medium || vids.large || vids.small || vids.tiny;
    if (!file || !file.url) return null;
    const author = h.user || 'Unknown';
    return {
      id: `pixabay-${h.id}`, source: 'Pixabay', query,
      title: h.tags || `Pixabay video ${h.id}`,
      tags: String(h.tags || '').split(',').map(s => s.trim()).filter(Boolean),
      author, authorUrl: h.user_id ? `https://pixabay.com/users/${author}-${h.user_id}/` : '',
      pageUrl: h.pageURL || '', durationSec: h.duration || null,
      width: file.width || null, height: file.height || null,
      previewUrl: file.thumbnail || '', downloadUrl: file.url,
      license: 'Pixabay Content License (free use, attribution not required — credit phir bhi dete hain)',
      licenseUrl: 'https://pixabay.com/service/license-summary/',
      attribution: `Video by ${author} from Pixabay — ${h.pageURL || 'https://pixabay.com'}`
    };
  }).filter(Boolean);
}

/**
 * searchStockVideos({query, source:'auto'|'pexels'|'pixabay', perPage, orientation})
 * auto = jo key available hai usse (dono ho to dono, Pexels pehle).
 */
async function searchStockVideos({ query, source = 'auto', perPage = 10, orientation } = {}) {
  if (!query || !String(query).trim()) throw new Error('query zaroori hai (jaise "river sunrise india")');
  query = String(query).trim();
  const k = keys();
  if (source === 'pexels') return searchPexels(query, { perPage, orientation });
  if (source === 'pixabay') return searchPixabay(query, { perPage });
  if (!k.pexels && !k.pixabay) throw missingKeyError('auto');
  const results = [];
  const errors = [];
  if (k.pexels) { try { results.push(...await searchPexels(query, { perPage, orientation })); } catch (e) { errors.push(e.message); } }
  if (k.pixabay) { try { results.push(...await searchPixabay(query, { perPage })); } catch (e) { errors.push(e.message); } }
  if (!results.length && errors.length) {
    const err = new Error('Stock search fail: ' + errors.join(' | '));
    err.code = 'STOCK_API_ERROR'; err.status = 502;
    throw err;
  }
  return results;
}

function cacheFileFor(item) {
  return path.join(CACHE_DIR, `${slugify(item.query || item.title || 'clip')}-${item.id}.mp4`);
}

/** Offline cache listing — sidecar .license.json se padhta hai, net nahi chahiye. */
function listCachedStockVideos(query) {
  fs.mkdirSync(CACHE_DIR, { recursive: true });
  const words = query ? slugify(query).split('-').filter(w => w.length > 2) : null;
  const out = [];
  for (const name of fs.readdirSync(CACHE_DIR)) {
    if (!name.endsWith('.license.json')) continue;
    try {
      const meta = JSON.parse(fs.readFileSync(path.join(CACHE_DIR, name), 'utf8'));
      const abs = path.join(ROOT, meta.file || '');
      if (!meta.file || !fs.existsSync(abs)) continue;
      if (words && !words.some(w => slugify(`${meta.query || ''} ${meta.title || ''}`).includes(w))) continue;
      out.push({ ...meta, absFile: abs, fromCache: true });
    } catch (_) { /* kharab sidecar skip */ }
  }
  return out.sort((a, b) => String(b.fetchedAt || '').localeCompare(String(a.fetchedAt || '')));
}

/**
 * downloadStockVideo(item) — item search result ho. Cache me pehle se ho to
 * dobara download nahi (offline reuse). Licence sidecar + store.assets entry.
 */
async function downloadStockVideo(item) {
  if (!item || !item.downloadUrl || !item.id) throw new Error('downloadStockVideo ko search result item chahiye (id + downloadUrl)');
  fs.mkdirSync(CACHE_DIR, { recursive: true });
  const file = cacheFileFor(item);
  const sidecar = file + '.license.json';
  if (fs.existsSync(file) && fs.existsSync(sidecar)) {
    const meta = JSON.parse(fs.readFileSync(sidecar, 'utf8'));
    return { file, meta, fromCache: true };
  }
  const res = await fetch(item.downloadUrl, { headers: { 'User-Agent': 'myai/0.2 (personal use)' } });
  if (!res.ok) throw new Error(`Stock video download HTTP ${res.status} (${item.source} ${item.id})`);
  const buf = Buffer.from(await res.arrayBuffer());
  if (buf.length < 10000) throw new Error('Download hua clip bahut chhota hai — shayad error page mila, dusra clip try karo');
  const tmp = file + '.part';
  fs.writeFileSync(tmp, buf);
  fs.renameSync(tmp, file);
  const meta = {
    type: 'stock-video', id: item.id, query: item.query || '', title: item.title || '',
    file: path.relative(ROOT, file), source: item.source,
    author: item.author || 'Unknown', authorUrl: item.authorUrl || '',
    license: item.license || '', licenseUrl: item.licenseUrl || '',
    sourceUrl: item.pageUrl || '', durationSec: item.durationSec || null,
    width: item.width || null, height: item.height || null,
    attribution: item.attribution || `Video by ${item.author || 'Unknown'} from ${item.source}`,
    fetchedAt: new Date().toISOString()
  };
  fs.writeFileSync(sidecar, JSON.stringify(meta, null, 2));
  try {
    const store = load();
    if (!store.assets.some(a => a.id === meta.id && a.file === meta.file)) {
      store.assets.push(meta); save(store);
    }
  } catch (_) { /* store na likh paye to bhi clip + sidecar kaafi hai */ }
  return { file, meta, fromCache: false };
}

/**
 * getStockVideo({query, source, orientation, allowOnline}) — ek-call helper:
 * online search+download, fail/offline ho to cache, cache bhi na ho to
 * saaf error (key setup steps ke saath agar key hi nahi hai).
 */
async function getStockVideo({ query, source = 'auto', orientation, allowOnline = true } = {}) {
  if (allowOnline) {
    try {
      const results = await searchStockVideos({ query, source, perPage: 5, orientation });
      if (results.length) return await downloadStockVideo(results[0]);
      throw new Error(`"${query}" ke liye stock clip nahi mila — English keywords try karo (jaise "temple sunrise")`);
    } catch (e) {
      const cached = listCachedStockVideos(query);
      if (cached.length) return { file: cached[0].absFile, meta: cached[0], fromCache: true, note: `Online nahi mila (${e.message}), cache wala clip use hua.` };
      throw e;
    }
  }
  const cached = listCachedStockVideos(query);
  if (cached.length) return { file: cached[0].absFile, meta: cached[0], fromCache: true };
  const err = new Error(`Offline mode: "${query}" ka cached stock clip nahi hai. Online hokar ek baar download karo, phir offline chalega.`);
  err.code = 'STOCK_CACHE_EMPTY'; err.status = 404;
  throw err;
}

module.exports = {
  CACHE_DIR, SETUP, status, searchStockVideos, searchPexels, searchPixabay,
  downloadStockVideo, listCachedStockVideos, getStockVideo
};
