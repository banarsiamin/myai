'use strict';
/**
 * myai Output library — jo bhi bane, UI me yahin dikhe/play/download ho.
 * Manual folder baar-baar kholna na pade, isiliye 📁 Output tab.
 * Roots: output/ + assets/generated/ (image generation wahi save karta hai).
 * Safety: sirf in roots ke andar ki files; delete sirf confirm:true par;
 * Finder open sirf approved:true par.
 * Delete default me output/.trash me jata hai (restore possible), permanent
 * delete alag se permanent:true par hi hota hai. Bulk + purane-output
 * cleanup bhi yahin hai, sab safe-path check ke saath.
 */
const fs = require('fs');
const path = require('path');
const { execFile } = require('child_process');
const { promisify } = require('util');
const execFileP = promisify(execFile);
const { ROOT } = require('./store');

const ROOTS = [
  { dir: path.join(ROOT, 'output'), label: 'output' },
  { dir: path.join(ROOT, 'assets', 'generated'), label: 'assets/generated' },
];
const TRASH_DIR = path.join(ROOT, 'output', '.trash');
const TRASH_FILES = path.join(TRASH_DIR, 'files');
const TRASH_MANIFEST = path.join(TRASH_DIR, 'manifest.json');
const TYPES = {
  video: ['.mp4', '.mov', '.webm', '.mkv', '.m4v'],
  image: ['.png', '.jpg', '.jpeg', '.webp', '.gif', '.svg'],
  audio: ['.mp3', '.wav', '.m4a', '.aac', '.ogg', '.flac'],
  post: [], // naam/folder se pehchan (poster/post/thumbnail/carousel)
  metadata: ['.json', '.txt', '.md', '.srt', '.vtt'],
};
const MIME = { '.mp4': 'video/mp4', '.mov': 'video/quicktime', '.webm': 'video/webm', '.mkv': 'video/x-matroska',
  '.m4v': 'video/x-m4v', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp',
  '.gif': 'image/gif', '.svg': 'image/svg+xml', '.mp3': 'audio/mpeg', '.wav': 'audio/wav', '.m4a': 'audio/mp4',
  '.aac': 'audio/aac', '.ogg': 'audio/ogg', '.flac': 'audio/flac', '.json': 'application/json',
  '.txt': 'text/plain; charset=utf-8', '.md': 'text/markdown; charset=utf-8', '.srt': 'text/plain; charset=utf-8',
  '.vtt': 'text/vtt; charset=utf-8', '.pdf': 'application/pdf' };

function typeOf(rel, ext) {
  const low = rel.toLowerCase();
  if (/(poster|thumbnail|carousel|post)/.test(low) && TYPES.image.includes(ext)) return 'post';
  for (const [t, exts] of Object.entries(TYPES)) if (exts.includes(ext)) return t;
  return 'other';
}
function idOf(rel) { return Buffer.from(rel).toString('base64url'); }
function relOf(id) {
  try { return Buffer.from(String(id), 'base64url').toString('utf8'); } catch (_) { return null; }
}
/** id/relative path -> absolute, roots ke bahar jaaye to null (traversal block). */
function resolveSafe(idOrRel) {
  const decoded = relOf(idOrRel);
  // Sirf tab id samjho jab decode hokar asli output path bane; warna plain path hai.
  let rel = (decoded && (decoded.startsWith('output/') || decoded.startsWith('assets/generated/')))
    ? decoded : String(idOrRel || '');
  if (rel.includes('\0')) return null;
  if (decoded && decoded.split('/').includes('..')) return null;
  rel = rel.replace(/\\/g, '/').replace(/^\.\//, '');
  if (rel.split('/').includes('.trash') || rel.split('/').includes('..')) return null;
  for (const r of ROOTS) {
    const prefix = r.label + '/';
    if (rel === r.label || rel.startsWith(prefix)) {
      const abs = path.resolve(ROOT, rel);
      if (!(abs === r.dir || abs.startsWith(r.dir + path.sep))) return null;
      return realInside(abs, r) ? { abs, rel, root: r } : null;
    }
  }
  // Sirf output ke andar ka relative (jaise posts/x.png)
  const abs = path.resolve(ROOTS[0].dir, rel);
  if (abs.startsWith(ROOTS[0].dir + path.sep) && realInside(abs, ROOTS[0]))
    return { abs, rel: 'output/' + rel, root: ROOTS[0] };
  return null;
}

/** Symlink se root ke bahar jaane wali file block karo (file maujood ho tab). */
function realInside(abs, root) {
  try {
    if (!fs.existsSync(abs)) return true;
    const real = fs.realpathSync(abs);
    const realRoot = fs.realpathSync(root.dir);
    return real === realRoot || real.startsWith(realRoot + path.sep);
  } catch (_) { return false; }
}

function walk(dir, base, out, depth = 0) {
  if (depth > 8) return;
  let entries = [];
  try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch (_) { return; }
  for (const e of entries) {
    if (e.name.startsWith('.')) continue;
    const abs = path.join(dir, e.name);
    const rel = path.relative(ROOT, abs).split(path.sep).join('/');
    if (e.isDirectory()) walk(abs, base, out, depth + 1);
    else if (e.isFile()) {
      let st; try { st = fs.statSync(abs); } catch (_) { continue; }
      const ext = path.extname(e.name).toLowerCase();
      const type = typeOf(rel, ext);
      const id = idOf(rel);
      out.push({ id, name: e.name, file: rel, folder: path.dirname(rel), type, ext,
        sizeBytes: st.size, sizeMB: Math.round(st.size / 104857.6) / 10,
        createdAt: st.birthtime.toISOString(), modifiedAt: st.mtime.toISOString(),
        date: st.mtime.toISOString().slice(0, 10),
        url: '/output/file/' + id, downloadUrl: '/output/file/' + id + '?download=1',
        isTest: /(^|[\/_\-.])(test|sample|demo|tmp|temp)([\/_\-.]|$)/i.test(rel),
        playable: type === 'video' || type === 'audio', previewable: type === 'image' || type === 'post' });
    }
  }
}

function list(opts = {}) {
  const items = [];
  for (const r of ROOTS) { fs.mkdirSync(r.dir, { recursive: true }); walk(r.dir, r.dir, items); }
  items.sort((a, b) => b.modifiedAt.localeCompare(a.modifiedAt));
  let filtered = items;
  if (opts.type && opts.type !== 'all') filtered = filtered.filter(i => i.type === opts.type);
  if (opts.date) filtered = filtered.filter(i => i.date === opts.date);
  if (opts.q) { const q = String(opts.q).toLowerCase();
    filtered = filtered.filter(i => (i.name + ' ' + i.file).toLowerCase().includes(q)); }
  const counts = {};
  for (const i of items) counts[i.type] = (counts[i.type] || 0) + 1;
  const totalBytes = items.reduce((a, i) => a + i.sizeBytes, 0);
  const trash = trashSummary();
  let disk = null;
  try { const st = fs.statfsSync(ROOT);
    disk = { freeBytes: st.bavail * st.bsize, totalBytes: st.blocks * st.bsize }; } catch (_) {}
  return { items: filtered, total: items.length, shown: filtered.length, counts,
    totalBytes, trash, disk,
    latestAt: items.length ? items[0].modifiedAt : null,
    roots: ROOTS.map(r => r.label),
    note: 'Naya output bante hi yahan dikhega — tab khula ho to auto-refresh hota hai. ' +
      'Delete karne par file pehle Trash me jati hai, wahan se restore ho sakti hai.' };
}

function metadataFor(id) {
  const hit = resolveSafe(id);
  if (!hit || !fs.existsSync(hit.abs)) { const e = new Error('Output file nahi mili'); e.status = 404; throw e; }
  const dir = path.dirname(hit.abs); const base = path.basename(hit.abs);
  const stem = base.replace(/\.[^.]+$/, '');
  const siblings = [];
  try {
    for (const f of fs.readdirSync(dir)) {
      const ext = path.extname(f).toLowerCase();
      if (!['.json', '.txt', '.md', '.srt', '.vtt'].includes(ext)) continue;
      if (!(f.startsWith(stem) || /metadata|source|credit|script|caption|youtube|description/i.test(f))) continue;
      const p = path.join(dir, f);
      const st = fs.statSync(p);
      siblings.push({ name: f, file: path.relative(ROOT, p).split(path.sep).join('/'),
        sizeBytes: st.size,
        content: st.size <= 200 * 1024 ? fs.readFileSync(p, 'utf8') : '(badi file hai — download karke dekho)' });
    }
  } catch (_) {}
  const st = fs.statSync(hit.abs);
  return { file: hit.rel, name: base, sizeBytes: st.size, modifiedAt: st.mtime.toISOString(), siblings,
    note: siblings.length ? 'Saath wali metadata/source files upar hain.' : 'Is output ke saath koi metadata/source file nahi mili.' };
}

function needConfirm(opts, what) {
  if (!opts.confirm) { const e = new Error(what + ' ke liye confirm:true zaroori hai'); e.status = 400; throw e; }
}
function loadManifest() {
  try { const m = JSON.parse(fs.readFileSync(TRASH_MANIFEST, 'utf8'));
    return Array.isArray(m) ? m : []; } catch (_) { return []; }
}
function saveManifest(m) {
  fs.mkdirSync(TRASH_DIR, { recursive: true });
  const tmp = TRASH_MANIFEST + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(m, null, 2));
  fs.renameSync(tmp, TRASH_MANIFEST);
}
function trashSummary() {
  const m = loadManifest();
  return { count: m.length, totalBytes: m.reduce((a, x) => a + (x.sizeBytes || 0), 0) };
}
/** Ek file ko Trash me bhejo (manifest ke saath, restore ke liye). */
function moveToTrash(hit) {
  const st = fs.statSync(hit.abs);
  const trashId = Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 8);
  const destDir = path.join(TRASH_FILES, trashId);
  fs.mkdirSync(destDir, { recursive: true });
  const dest = path.join(destDir, path.basename(hit.abs));
  try { fs.renameSync(hit.abs, dest); }
  catch (_) { fs.copyFileSync(hit.abs, dest); fs.unlinkSync(hit.abs); }
  const entry = { trashId, originalRel: hit.rel, name: path.basename(hit.abs),
    type: typeOf(hit.rel, path.extname(hit.abs).toLowerCase()),
    sizeBytes: st.size, modifiedAt: st.mtime.toISOString(),
    deletedAt: new Date().toISOString() };
  const m = loadManifest(); m.unshift(entry); saveManifest(m);
  return entry;
}
function remove(id, opts = {}) {
  needConfirm(opts, 'Delete');
  const hit = resolveSafe(id);
  if (!hit || !fs.existsSync(hit.abs) || !fs.statSync(hit.abs).isFile()) {
    const e = new Error('Output file nahi mili'); e.status = 404; throw e; }
  const sizeBytes = fs.statSync(hit.abs).size;
  if (opts.permanent) { fs.unlinkSync(hit.abs);
    return { deleted: hit.rel, permanent: true, freedBytes: sizeBytes }; }
  const entry = moveToTrash(hit);
  return { deleted: hit.rel, permanent: false, trashed: entry,
    note: 'File Trash me gayi hai — Output tab ke Trash se restore kar sakte ho. ' +
      'Disk space tabhi bachega jab Trash khaali (permanent delete) karo.' };
}
/** Kai files ek saath delete (default Trash me). Galat id fail list me aayegi, baaki chalengi. */
function bulkRemove(ids, opts = {}) {
  needConfirm(opts, 'Bulk delete');
  if (!Array.isArray(ids) || !ids.length) {
    const e = new Error('ids ki list zaroori hai'); e.status = 400; throw e; }
  const done = [], failed = []; let bytes = 0;
  for (const id of [...new Set(ids.map(String))]) {
    try { const r = remove(id, { confirm: true, permanent: !!opts.permanent });
      done.push(r.deleted); bytes += r.freedBytes || (r.trashed && r.trashed.sizeBytes) || 0;
    } catch (e) { failed.push({ id, error: e.message }); }
  }
  return { count: done.length, deleted: done, failed, permanent: !!opts.permanent,
    freedBytes: opts.permanent ? bytes : 0, movedBytes: opts.permanent ? 0 : bytes,
    trash: trashSummary() };
}
/** Purane output cleanup ka preview — kya jayega, kitni jagah bachegi. Kuch delete nahi karta. */
function cleanupPreview(opts = {}) {
  const days = Number(opts.olderThanDays) || 0;
  const type = opts.type || 'all';
  const cutoff = Date.now() - days * 24 * 60 * 60 * 1000;
  let items = list().items;
  if (days > 0) items = items.filter(i => new Date(i.modifiedAt).getTime() < cutoff);
  if (type === 'test') items = items.filter(i => i.isTest);
  else if (type !== 'all') items = items.filter(i => i.type === type);
  const totalBytes = items.reduce((a, i) => a + i.sizeBytes, 0);
  return { olderThanDays: days, type, count: items.length, totalBytes,
    items: items.map(i => ({ id: i.id, name: i.name, file: i.file, type: i.type,
      sizeBytes: i.sizeBytes, modifiedAt: i.modifiedAt })),
    note: items.length
      ? 'Ye ' + items.length + ' file Trash me jayengi. Disk space asal me tab bachega jab Trash permanent khaali karo.'
      : 'Is filter me koi purana output nahi mila.' };
}
function cleanup(opts = {}) {
  needConfirm(opts, 'Cleanup');
  const prev = cleanupPreview(opts);
  if (!prev.count) return { count: 0, deleted: [], failed: [], totalBytes: 0, trash: trashSummary() };
  const r = bulkRemove(prev.items.map(i => i.id), { confirm: true, permanent: !!opts.permanent });
  return { ...r, olderThanDays: prev.olderThanDays, type: prev.type, totalBytes: prev.totalBytes };
}
function listTrash() {
  const items = loadManifest().filter(x =>
    fs.existsSync(path.join(TRASH_FILES, x.trashId, x.name)));
  return { items, count: items.length,
    totalBytes: items.reduce((a, x) => a + (x.sizeBytes || 0), 0),
    note: 'Restore karne par file apni purani jagah wapas jayegi. Permanent delete ke baad wapas nahi aayegi.' };
}
function restore(trashId) {
  const m = loadManifest();
  const entry = m.find(x => x.trashId === String(trashId));
  if (!entry) { const e = new Error('Trash me ye file nahi mili'); e.status = 404; throw e; }
  const src = path.join(TRASH_FILES, entry.trashId, entry.name);
  if (!fs.existsSync(src)) { const e = new Error('Trash file gayab hai'); e.status = 404; throw e; }
  const hit = resolveSafe(entry.originalRel);
  if (!hit) { const e = new Error('Restore ki jagah safe nahi hai'); e.status = 400; throw e; }
  let dest = hit.abs;
  if (fs.existsSync(dest)) { // purani jagah nayi file hai to overwrite nahi, naam badal do
    const ext = path.extname(dest), stem = dest.slice(0, dest.length - ext.length);
    dest = stem + '-restored-' + Date.now().toString(36) + ext;
  }
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  try { fs.renameSync(src, dest); }
  catch (_) { fs.copyFileSync(src, dest); fs.unlinkSync(src); }
  try { fs.rmdirSync(path.join(TRASH_FILES, entry.trashId)); } catch (_) {}
  saveManifest(m.filter(x => x.trashId !== entry.trashId));
  return { restored: path.relative(ROOT, dest).split(path.sep).join('/'), trash: trashSummary() };
}
function deleteTrashItem(trashId, opts = {}) {
  needConfirm(opts, 'Permanent delete');
  const m = loadManifest();
  const entry = m.find(x => x.trashId === String(trashId));
  if (!entry) { const e = new Error('Trash me ye file nahi mili'); e.status = 404; throw e; }
  const dir = path.join(TRASH_FILES, entry.trashId);
  if (!dir.startsWith(TRASH_FILES + path.sep)) {
    const e = new Error('Trash path safe nahi hai'); e.status = 400; throw e; }
  fs.rmSync(dir, { recursive: true, force: true });
  saveManifest(m.filter(x => x.trashId !== entry.trashId));
  return { permanentlyDeleted: entry.originalRel, freedBytes: entry.sizeBytes, trash: trashSummary() };
}
function emptyTrash(opts = {}) {
  needConfirm(opts, 'Trash khaali karna');
  const m = loadManifest();
  const freedBytes = m.reduce((a, x) => a + (x.sizeBytes || 0), 0);
  fs.rmSync(TRASH_FILES, { recursive: true, force: true });
  saveManifest([]);
  return { count: m.length, freedBytes, trash: trashSummary() };
}

async function openInFinder(id, opts = {}) {
  if (!opts.approved) { const e = new Error('Finder kholne ke liye approved:true zaroori hai'); e.status = 403; throw e; }
  const target = id ? resolveSafe(id) : { abs: ROOTS[0].dir, rel: 'output' };
  if (!target || !fs.existsSync(target.abs)) { const e = new Error('Output nahi mila'); e.status = 404; throw e; }
  if (process.platform === 'darwin') {
    // file ho to Finder me select karke dikhao (-R), folder ho to kholo
    const args = fs.statSync(target.abs).isFile() ? ['-R', target.abs] : [target.abs];
    await execFileP('open', args, { timeout: 15000 });
  } else if (process.platform === 'win32') {
    await execFileP('explorer', [fs.statSync(target.abs).isFile() ? '/select,' + target.abs : target.abs], { timeout: 15000 }).catch(() => {});
  } else {
    await execFileP('xdg-open', [fs.statSync(target.abs).isFile() ? path.dirname(target.abs) : target.abs], { timeout: 15000 });
  }
  return { opened: target.rel, platform: process.platform };
}

/** File serve karo, video/audio seek ke liye Range support ke saath. */
function serve(req, res, id, download) {
  const hit = resolveSafe(id);
  if (!hit || !fs.existsSync(hit.abs) || !fs.statSync(hit.abs).isFile()) {
    res.writeHead(404, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify({ error: 'Output file nahi mili' }));
  }
  const st = fs.statSync(hit.abs);
  const mime = MIME[path.extname(hit.abs).toLowerCase()] || 'application/octet-stream';
  const headers = { 'Content-Type': mime, 'Accept-Ranges': 'bytes',
    'Access-Control-Allow-Origin': '*' };
  if (download) headers['Content-Disposition'] =
    `attachment; filename="${path.basename(hit.abs).replace(/"/g, '')}"`;
  const range = req.headers.range;
  const m = range && /^bytes=(\d*)-(\d*)$/.exec(range);
  if (m && !download) {
    let start = m[1] ? parseInt(m[1], 10) : 0;
    let end = m[2] ? parseInt(m[2], 10) : st.size - 1;
    if (!m[1] && m[2]) { start = Math.max(0, st.size - parseInt(m[2], 10)); end = st.size - 1; }
    end = Math.min(end, st.size - 1);
    if (start > end || start >= st.size) {
      res.writeHead(416, { 'Content-Range': `bytes */${st.size}` }); return res.end();
    }
    res.writeHead(206, { ...headers, 'Content-Range': `bytes ${start}-${end}/${st.size}`,
      'Content-Length': end - start + 1 });
    return fs.createReadStream(hit.abs, { start, end }).pipe(res);
  }
  res.writeHead(200, { ...headers, 'Content-Length': st.size });
  return fs.createReadStream(hit.abs).pipe(res);
}

module.exports = { list, metadataFor, remove, bulkRemove, cleanupPreview, cleanup,
  listTrash, restore, deleteTrashItem, emptyTrash, trashSummary,
  openInFinder, serve, resolveSafe, ROOTS, TRASH_DIR };
