'use strict';
/**
 * myai self-improvement / auto-suggestion engine.
 * Online ho to free public sources check karta hai (npm registry, GitHub public
 * API, Hacker News Algolia, Dev.to) — koi paid API, koi token zaroori nahi.
 * Offline ho to cache + local history/templates se suggestion deta hai.
 * Kabhi khud code change/upload nahi karta — Implement dabane par bhi pehle
 * plan/diff, phir Amin ki approval.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFile } = require('child_process');
const { promisify } = require('util');
const execFileP = promisify(execFile);
const { ROOT, load } = require('./store');
const ollama = require('./ollama');

const DATA_DIR = path.join(ROOT, 'data');
const CACHE_FILE = path.join(DATA_DIR, 'suggest-cache.json');
const SETTINGS_FILE = path.join(DATA_DIR, 'suggest-settings.json');

function readJson(file, dflt) { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch (_) { return dflt; } }
function writeJson(file, obj) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = file + '.tmp'; fs.writeFileSync(tmp, JSON.stringify(obj, null, 2)); fs.renameSync(tmp, file);
}
async function fetchJson(url, timeoutMs = 8000) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(url, { signal: ctrl.signal, headers: { 'User-Agent': 'myai-self-check', Accept: 'application/json' } });
    if (res.status === 403 || res.status === 429) {
      const e = new Error('Rate limit (HTTP ' + res.status + ') — thodi der baad try karo, cache use ho raha hai');
      e.code = 'RATE_LIMIT'; throw e;
    }
    if (!res.ok) throw new Error('HTTP ' + res.status);
    return await res.json();
  } finally { clearTimeout(timer); }
}
function cmpVer(a, b) {
  const pa = String(a).replace(/^[^\d]*/, '').split('.').map(n => parseInt(n) || 0);
  const pb = String(b).replace(/^[^\d]*/, '').split('.').map(n => parseInt(n) || 0);
  for (let i = 0; i < 3; i++) if (pa[i] !== pb[i]) return pa[i] - pb[i];
  return 0;
}

/* ---------- online sources (free, public) ---------- */
function projectDeps() {
  const out = [];
  const roots = [ROOT, path.join(ROOT, 'workspace', 'projects')];
  const scan = (dir, project) => {
    const pj = path.join(dir, 'package.json');
    if (!fs.existsSync(pj)) return;
    try {
      const j = JSON.parse(fs.readFileSync(pj, 'utf8'));
      for (const [name, ver] of Object.entries({ ...(j.dependencies || {}), ...(j.devDependencies || {}) })) {
        out.push({ project, name, wanted: ver });
      }
    } catch (_) {}
  };
  scan(ROOT, 'myai');
  try {
    for (const d of fs.readdirSync(roots[1])) scan(path.join(roots[1], d), d);
  } catch (_) {}
  return out;
}
async function checkNpmDeps() {
  const deps = projectDeps().slice(0, 25);
  const results = [];
  for (const d of deps) {
    try {
      const j = await fetchJson('https://registry.npmjs.org/' + encodeURIComponent(d.name) + '/latest');
      results.push({ ...d, latest: j.version, deprecated: j.deprecated || null,
        outdated: cmpVer(d.wanted, j.version) < 0,
        source: 'npm registry', sourceUrl: 'https://www.npmjs.com/package/' + d.name });
    } catch (e) { results.push({ ...d, error: String(e.message || e) }); }
  }
  return results;
}
async function checkGithubTrending() {
  const since = new Date(Date.now() - 7 * 864e5).toISOString().slice(0, 10);
  const q = encodeURIComponent(`created:>${since} stars:>50 language:javascript`);
  const j = await fetchJson(`https://api.github.com/search/repositories?q=${q}&sort=stars&order=desc&per_page=8`);
  return (j.items || []).map(r => ({ name: r.full_name, description: r.description, stars: r.stargazers_count,
    url: r.html_url, language: r.language, source: 'GitHub public API (bina token, rate limit lag sakta hai)' }));
}
async function checkHackerNews() {
  const j = await fetchJson('https://hn.algolia.com/api/v1/search?tags=story&query=' +
    encodeURIComponent('AI coding video') + '&hitsPerPage=8');
  return (j.hits || []).map(h => ({ title: h.title, url: h.url || ('https://news.ycombinator.com/item?id=' + h.objectID),
    points: h.points, date: h.created_at, source: 'Hacker News (Algolia public API)' }));
}
async function checkDevTo() {
  const j = await fetchJson('https://dev.to/api/articles?tag=javascript&top=7&per_page=8');
  return (Array.isArray(j) ? j : []).map(a => ({ title: a.title, url: a.url, reactions: a.positive_reactions_count,
    date: a.published_at, source: 'Dev.to public API' }));
}
async function onlineCheck() {
  const started = new Date().toISOString();
  const settle = async (name, fn) => {
    try { return { name, ok: true, items: await fn() }; }
    catch (e) { return { name, ok: false, error: String(e.message || e), items: [] }; }
  };
  const [npm, github, hn, devto] = await Promise.all([
    settle('npm', checkNpmDeps), settle('github', checkGithubTrending),
    settle('hackernews', checkHackerNews), settle('devto', checkDevTo)
  ]);
  const anyOk = [npm, github, hn, devto].some(x => x.ok);
  const result = { checkedAt: started, online: anyOk, npm, github, hackernews: hn, devto,
    youtubeNote: 'YouTube trending ka free public API bina key ke nahi hai — isliye video ideas local Dewas/wildlife templates + queue history se aate hain. Key lagao to aage jud sakta hai, paid kabhi nahi.' };
  if (anyOk) writeJson(CACHE_FILE, result);
  return result;
}

/* ---------- self-check: myai khud kaisa hai ---------- */
async function selfCheck() {
  const checks = [];
  const pkg = readJson(path.join(ROOT, 'package.json'), {});
  checks.push({ name: 'myai version', value: pkg.version || '?', ok: true });
  checks.push({ name: 'Node', value: process.version, ok: cmpVer(process.version, '20.0.0') >= 0,
    suggestion: cmpVer(process.version, '20.0.0') < 0 ? 'Node 20+ par update karo (brew upgrade node)' : null });
  let ffmpeg = null;
  try { ffmpeg = (await execFileP('ffmpeg', ['-version'], { timeout: 15000 })).stdout.split('\n')[0]; } catch (_) {}
  checks.push({ name: 'FFmpeg', value: ffmpeg || 'nahi mila', ok: Boolean(ffmpeg),
    suggestion: ffmpeg ? null : 'brew install ffmpeg — video editor ke liye zaroori' });
  const oll = await ollama.health().catch(() => ({ reachable: false, models: [] }));
  const wanted = ['qwen3:8b', 'qwen2.5-coder:7b', 'nomic-embed-text'];
  const missing = wanted.filter(m => !(oll.models || []).some(x => x.startsWith(m.split(':')[0])));
  checks.push({ name: 'Ollama models', value: oll.reachable ? (oll.models || []).join(', ') || 'koi model nahi' : 'Ollama band hai',
    ok: oll.reachable && !missing.length,
    suggestion: !oll.reachable ? 'Ollama chalao: ollama serve'
      : missing.length ? 'Ye model download karo: ' + missing.map(m => 'ollama pull ' + m).join(' && ') : null });
  const totalRam = os.totalmem(), freeRam = os.freemem();
  checks.push({ name: 'RAM', value: `${Math.round(freeRam / 1073741824 * 10) / 10}GB free / ${Math.round(totalRam / 1073741824)}GB total`,
    ok: freeRam > 2 * 1073741824, suggestion: freeRam <= 2 * 1073741824 ? 'RAM kam hai — ek time par ek heavy kaam (chat/code/render) chalao' : null });
  let disk = null;
  try { const s = fs.statfsSync(ROOT); disk = Math.round(s.bavail * s.bsize / 1073741824 * 10) / 10; } catch (_) {}
  checks.push({ name: 'Disk free', value: disk == null ? 'pata nahi' : disk + 'GB', ok: disk == null || disk > 10,
    suggestion: disk != null && disk <= 10 ? 'Disk bhar rahi hai — output/ aur cache/ purani files saaf karo, models ~11GB lete hain' : null });
  try {
    const editor = require('./editor');
    const es = await editor.status();
    checks.push({ name: 'Video Editor', value: es.ok ? 'ready (xfade/drawtext/chroma: ' +
      [es.features.xfade, es.features.drawtext, es.features.chromakey].filter(Boolean).length + '/3)' : 'FFmpeg missing', ok: es.ok });
  } catch (e) { checks.push({ name: 'Video Editor', value: String(e.message || e), ok: false }); }
  return { checkedAt: new Date().toISOString(), checks,
    upgrades: checks.filter(c => c.suggestion).map(c => ({ title: c.name + ' sudhaaro', plan: c.suggestion })) };
}

/* ---------- suggestions ---------- */
const VIDEO_IDEAS = [
  { title: 'Dewas Tekri sunrise Short — hook pehle 2 second me', why: 'Dewas series ka sabse pehchana topic, subah ki roshni me live clip + Hindi caption', topic: 'Dewas Tekri Chamunda Mata Temple sunrise' },
  { title: 'Wildlife: maa ne bacche ko bachaya (live clip)', why: 'Wildlife rescue Shorts channel par chal rahe hain, emotion + hook strong hai', topic: 'baby elephant rescue mother' },
  { title: 'Dewas ke 5 chhupe hue sthan — ek Short, tez cuts', why: 'List format save/share zyada hota hai, Top 100 series se judta hai', topic: 'Dewas hidden places' },
  { title: 'Meetha Talab shaam — slow-mo + Dewas grade', why: 'Golden hour + warm grade channel ki pehchan ban sakta hai', topic: 'Meetha Talab Dewas evening' },
  { title: 'Chameleon ki jeebh slow-mo me', why: 'Slow-mo wildlife moment replay karwata hai, watch time badhta hai', topic: 'chameleon tongue slow motion' }
];
const CODING_IDEAS = [
  { title: 'myai me daily Shorts batch auto-plan', why: 'Roz topic sochne ka time bachega, queue 1-ghante gap se bharegi', instruction: 'Daily Shorts batch plan feature banao: topic list se script, video aur queue entry approval ke saath' },
  { title: 'Apne project me search + filter feature', why: 'User ko cheez jaldi milti hai, har website/app me kaam ka', instruction: 'Is project me search aur filter feature jodo, Hindi placeholder ke saath' },
  { title: 'Login security check: password hashing + rate limit', why: 'Purane PHP/Node projects me yahi sabse badi kamzori hoti hai', instruction: 'Login code review karke password hashing, prepared statements aur rate limit fix karo' },
  { title: 'Mobile responsive layout sudhaaro', why: 'Zyada viewer mobile par hai, layout tootta hai to user bhaagta hai', instruction: 'Layout ko mobile responsive banao, menu hamburger ke saath, preview dikhao' }
];
function suggestions(online) {
  const cache = online || readJson(CACHE_FILE, null);
  const store = load();
  const out = [];
  const today = new Date().toISOString().slice(0, 10);
  // npm outdated / deprecated
  for (const d of (cache && cache.npm && cache.npm.items) || []) {
    if (d.outdated || d.deprecated) {
      out.push({ id: 'npm-' + d.project + '-' + d.name, category: 'coding', kind: 'library-upgrade',
        title: `${d.name} update karo (${d.wanted} → ${d.latest}) — project: ${d.project}`,
        why: d.deprecated ? 'Package deprecated hai: ' + d.deprecated : 'Naya version aaya hai, bug/security fix ho sakte hain',
        effort: 'chhota', benefit: 'security + stability', source: d.source, sourceUrl: d.sourceUrl,
        date: cache.checkedAt, implement: { kind: 'deps', project: d.project, package: d.name, instruction: d.name + ' ko ' + d.latest + ' par update karo aur test chalao' } });
    }
  }
  for (const r of ((cache && cache.github && cache.github.items) || []).slice(0, 3)) {
    out.push({ id: 'gh-' + r.name, category: 'coding', kind: 'idea',
      title: 'Naya trending project dekho: ' + r.name,
      why: (r.description || 'Is hafte GitHub par tez badha') + ` (${r.stars} stars)`,
      effort: 'padhna', benefit: 'naya idea/technique seekhna', source: r.source, sourceUrl: r.url, date: cache.checkedAt,
      implement: { kind: 'coding', instruction: r.name + ' jaisi technique apne project me kaise use ho sakti hai, plan banao: ' + (r.description || '') } });
  }
  for (const h of ((cache && cache.hackernews && cache.hackernews.items) || []).slice(0, 2)) {
    out.push({ id: 'hn-' + h.title.slice(0, 24), category: 'coding', kind: 'news',
      title: h.title, why: 'Hacker News par charcha me hai (' + (h.points || 0) + ' points)',
      effort: 'padhna', benefit: 'AI/coding duniya ki khabar', source: h.source, sourceUrl: h.url, date: h.date || (cache && cache.checkedAt),
      implement: { kind: 'coding', instruction: 'Is topic par myai me kya jud sakta hai, plan banao: ' + h.title } });
  }
  // local templates, din ke hisaab se rotate
  const dayIdx = Math.floor(Date.now() / 864e5);
  VIDEO_IDEAS.forEach((v, i) => {
    if ((i + dayIdx) % 2) return;
    out.push({ id: 'video-' + i, category: 'video', kind: 'short-topic', title: v.title, why: v.why,
      effort: 'medium', benefit: 'channel growth', source: 'myai local templates (Dewas/wildlife series)',
      sourceUrl: null, date: today, implement: { kind: 'video', topic: v.topic, instruction: v.title } });
  });
  CODING_IDEAS.forEach((c, i) => {
    if ((i + dayIdx) % 2) return;
    out.push({ id: 'code-' + i, category: 'coding', kind: 'feature', title: c.title, why: c.why,
      effort: 'medium', benefit: 'kaam tez/safe', source: 'myai local templates', sourceUrl: null, date: today,
      implement: { kind: 'coding', instruction: c.instruction } });
  });
  // queue/history se: jo topic pehle chala, usi series ka agla
  const pastTopics = [...new Set((store.queue || []).map(q => q.topic || q.title).filter(Boolean))].slice(0, 3);
  for (const t of pastTopics) {
    out.push({ id: 'series-' + t.slice(0, 20), category: 'video', kind: 'series-next',
      title: '"' + t + '" ka Part 2 / agla episode', why: 'Pehle ye topic queue me gaya tha, series continuity se viewer rukta hai',
      effort: 'medium', benefit: 'watch time', source: 'tumhari queue history (local)', sourceUrl: null, date: today,
      implement: { kind: 'video', topic: t + ' part 2', instruction: t + ' ka agla Short banao, hook pehle 2 second me' } });
  }
  return { generatedAt: new Date().toISOString(), onlineCheckedAt: cache ? cache.checkedAt : null,
    fromCache: Boolean(cache), suggestions: out };
}

/* ---------- settings / schedule ---------- */
function getSettings() {
  return Object.assign({ enabled: false, frequency: 'daily', lastRun: null }, readJson(SETTINGS_FILE, {}));
}
function saveSettings(patch) {
  const s = { ...getSettings(), ...patch };
  writeJson(SETTINGS_FILE, s);
  return s;
}
function checkDue() {
  const s = getSettings();
  if (!s.enabled) return { due: false, settings: s };
  const gapMs = s.frequency === 'weekly' ? 7 * 864e5 : 864e5;
  const due = !s.lastRun || Date.now() - new Date(s.lastRun).getTime() > gapMs;
  return { due, settings: s, note: due ? 'Self-check ka time ho gaya — Suggestions tab me "Online check karo" dabao. Khud se kuch change nahi hoga.' : null };
}

/** Implement = sirf plan banao. Apply/render/upload hamesha alag approval se. */
async function implement(suggestion, opts = {}) {
  if (!suggestion || !suggestion.implement) throw new Error('suggestion.implement zaroori hai');
  const impl = suggestion.implement;
  if (impl.kind === 'coding') {
    const coding = require('./coding');
    const session = await coding.agentPlan({ instruction: impl.instruction, project: opts.project || impl.project || 'my-project' });
    return { ok: true, kind: 'coding', session, next: 'Diff dekho, Approve karo tabhi file lagegi. Khud se kuch change nahi hua.' };
  }
  if (impl.kind === 'deps') {
    const deps = require('./deps');
    const proposal = deps.makeProposal({ project: impl.project || opts.project || 'my-project', ecosystem: 'npm', package: impl.package });
    return { ok: true, kind: 'deps', proposal, next: 'Approve install dabao tabhi library lagegi.' };
  }
  if (impl.kind === 'video') {
    const editor = require('./editor');
    const plan = await editor.nlPlan((impl.instruction || impl.topic) + ' — vertical reel, Dewas grade, captions Hindi me, music lagao', null);
    return { ok: true, kind: 'video', topic: impl.topic, plan,
      next: 'Video Editor tab me clip jodo, plan approve karo, tab render hoga. Upload queue me bhi approval se jayega.' };
  }
  throw new Error('Unknown implement kind: ' + impl.kind);
}

module.exports = { onlineCheck, selfCheck, suggestions, implement, getSettings, saveSettings, checkDue, projectDeps };
