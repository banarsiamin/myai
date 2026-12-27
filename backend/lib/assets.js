'use strict';
/**
 * Free copyright-safe image fetcher.
 * Online ho to Openverse (CC-licensed images, bina API key, rate-limited) se leta hai,
 * licence + author + source URL save karta hai, file cache/ me rakhta hai.
 * Offline ho to cached asset reuse, warna original gradient visual (pipeline banata hai).
 * Random Google image kabhi nahi — licence metadata bina asset use nahi hota.
 */
const fs = require('fs');
const path = require('path');
const { ROOT, load, save } = require('./store');

const CACHE_DIR = path.join(ROOT, 'cache', 'assets');

function slugify(s) {
  return String(s).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 60) || 'asset';
}

async function fetchLicensedImage(topic) {
  fs.mkdirSync(CACHE_DIR, { recursive: true });
  const q = encodeURIComponent(topic);
  // Openverse: sirf CC licence wali images, commercial use + modification allowed wali pehle.
  const url = `https://api.openverse.org/v1/images/?q=${q}&license_type=commercial,modification&page_size=10&filter_dead=false`;
  const res = await fetch(url, { headers: { 'User-Agent': 'offline-ai-suite/0.1 (personal use)' } });
  if (!res.ok) throw new Error(`Openverse HTTP ${res.status}`);
  const data = await res.json();
  const results = (data.results || []).filter(r => r.url && r.license);
  if (!results.length) throw new Error('Openverse par is topic ki licensed image nahi mili');
  const pick = results[0];
  const imgRes = await fetch(pick.url, { headers: { 'User-Agent': 'offline-ai-suite/0.1 (personal use)' } });
  if (!imgRes.ok) throw new Error(`Image download HTTP ${imgRes.status}`);
  const buf = Buffer.from(await imgRes.arrayBuffer());
  const ext = (pick.filetype || 'jpg').replace(/[^a-z0-9]/gi, '') || 'jpg';
  const file = path.join(CACHE_DIR, `${slugify(topic)}-${Date.now()}.${ext}`);
  fs.writeFileSync(file, buf);
  const meta = {
    topic, file: path.relative(ROOT, file), source: 'Openverse',
    title: pick.title || '', creator: pick.creator || 'Unknown',
    license: `${String(pick.license).toUpperCase()} ${pick.license_version || ''}`.trim(),
    licenseUrl: pick.license_url || '', sourceUrl: pick.foreign_landing_url || pick.url,
    attribution: `"${pick.title || topic}" by ${pick.creator || 'Unknown'}, licensed under ${String(pick.license).toUpperCase()} ${pick.license_version || ''} — ${pick.foreign_landing_url || pick.url}`,
    fetchedAt: new Date().toISOString()
  };
  fs.writeFileSync(file + '.license.json', JSON.stringify(meta, null, 2));
  const store = load(); store.assets.push(meta); save(store);
  return { file, meta, fromCache: false };
}

function cachedImage(topic) {
  const store = load();
  const words = slugify(topic).split('-').filter(w => w.length > 2);
  const hit = [...store.assets].reverse().find(a =>
    words.some(w => slugify(a.topic).includes(w)) && fs.existsSync(path.join(ROOT, a.file)));
  if (!hit) return null;
  return { file: path.join(ROOT, hit.file), meta: hit, fromCache: true };
}

async function getImage(topic, allowOnline = true) {
  if (allowOnline) {
    try { return await fetchLicensedImage(topic); }
    catch (e) { /* offline ya API fail -> cache */ }
  }
  return cachedImage(topic); // null ho sakta hai -> pipeline original visual banayega
}
module.exports = { getImage, cachedImage, fetchLicensedImage, slugify, CACHE_DIR };
