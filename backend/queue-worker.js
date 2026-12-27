'use strict';
/**
 * myai queue worker — daemon jo data/store.json ki queue se due item uthata
 * hai aur YouTube par upload karta hai (backend/lib/youtube.js).
 *
 * Rules:
 * - 1-ghante gap: pichhle successful upload se 60 minute se pehle agla nahi,
 *   chahe scheduledAt due ho gaya ho. Ek run me sirf EK upload.
 * - Retry backoff: 5m -> 15m -> 1h -> 4h, max 5 attempts, phir status failed.
 * - YouTube setup/token na ho to item fail NAHI hota: queued rehta hai,
 *   lastError + setup note lagta hai, 1 ghante baad dobara check. (Quota/
 *   network error par normal backoff.)
 * - Instagram/Facebook: Meta Graph API (meta.js) se publish; setup adhura/
 *   fail ho to caption pack fallback (status 'caption-pack'). IG schedule API
 *   nahi deta, isliye worker due time par publish karta hai; FB server-side
 *   scheduled_publish_time support karta hai. Gap sab platforms par lagta hai.
 * - Lock file data/queue-worker.lock: do worker ek saath nahi chalenge.
 * - Log: console + data/queue-worker.log
 *
 * Chalao:  node backend/queue-worker.js            (daemon, har 60s check)
 *          node backend/queue-worker.js --once     (ek check, testing/cron)
 *          node backend/queue-worker.js --once --dry-run
 * Mac par hamesha chalane ke liye: templates/com.myai.queue.plist (launchd).
 * Env: QUEUE_POLL_SEC (default 60), QUEUE_GAP_MIN (default 60),
 *      QUEUE_UPLOAD_AHEAD_MIN (default 0; >0 ho to scheduledAt se itna pehle
 *      private upload + publishAt schedule — YouTube time par public karega).
 */
const fs = require('fs');
const path = require('path');
const { ROOT, load, save } = require('./lib/store');
const youtube = require('./lib/youtube');
const social = require('./lib/social');
const meta = require('./lib/meta');

const LOG_FILE = path.join(ROOT, 'data', 'queue-worker.log');
const LOCK_FILE = path.join(ROOT, 'data', 'queue-worker.lock');
const GAP_MS = (Number(process.env.QUEUE_GAP_MIN) || 60) * 60 * 1000;
const AHEAD_MS = (Number(process.env.QUEUE_UPLOAD_AHEAD_MIN) || 0) * 60 * 1000;
const BACKOFF_MIN = [5, 15, 60, 240];
const MAX_ATTEMPTS = 5;

function log(msg) {
  const line = `[${new Date().toISOString()}] ${msg}`;
  console.log(line);
  try {
    fs.mkdirSync(path.dirname(LOG_FILE), { recursive: true });
    fs.appendFileSync(LOG_FILE, line + '\n');
  } catch (_) { /* log file na bane to console kaafi hai */ }
}

function acquireLock() {
  fs.mkdirSync(path.dirname(LOCK_FILE), { recursive: true });
  try {
    const stat = fs.statSync(LOCK_FILE);
    if (Date.now() - stat.mtimeMs > 2 * 60 * 60 * 1000) fs.unlinkSync(LOCK_FILE); // purana lock
  } catch (_) { /* lock hai hi nahi */ }
  try {
    fs.writeFileSync(LOCK_FILE, String(process.pid), { flag: 'wx' });
    return true;
  } catch (_) { return false; }
}
function releaseLock() {
  try {
    if (fs.readFileSync(LOCK_FILE, 'utf8') === String(process.pid)) fs.unlinkSync(LOCK_FILE);
  } catch (_) { /* pehle se gaya */ }
}

function lastUploadAt(queue) {
  const times = queue
    .filter(q => q.uploadedAt && ['uploaded', 'published'].includes(q.status))
    .map(q => new Date(q.uploadedAt).getTime())
    .filter(t => !Number.isNaN(t));
  return times.length ? Math.max(...times) : null;
}

/**
 * runOnce({now, dryRun}) -> summary {checked, due, action, itemId?, reason?}
 * Testing ke liye export hai; daemon isi ko loop me bulata hai.
 */
async function runOnce({ now = new Date(), dryRun = false } = {}) {
  const store = load();
  const queue = store.queue || [];
  const summary = { checked: queue.length, due: 0, action: 'idle', at: now.toISOString() };

  const due = queue
    .filter(q => ['queued', 'scheduled'].includes(q.status))
    .filter(q => !q.nextRetryAt || new Date(q.nextRetryAt).getTime() <= now.getTime())
    .filter(q => {
      const at = q.scheduledAt ? new Date(q.scheduledAt).getTime() : 0;
      return Number.isNaN(at) || at - AHEAD_MS <= now.getTime();
    })
    .sort((a, b) => String(a.scheduledAt || '').localeCompare(String(b.scheduledAt || '')));
  summary.due = due.length;
  if (!due.length) {
    log(`Queue check: ${queue.length} item, koi due nahi.`);
    return summary;
  }

  // 1-ghante gap enforcement
  const last = lastUploadAt(queue);
  if (last && now.getTime() - last < GAP_MS) {
    const waitMin = Math.ceil((GAP_MS - (now.getTime() - last)) / 60000);
    summary.action = 'gap-wait';
    summary.reason = `1-ghante gap: pichhla upload ${new Date(last).toISOString()} ko hua, agla ${waitMin} minute baad.`;
    log(summary.reason);
    return summary;
  }

  const item = due[0];
  summary.itemId = item.id;
  const platforms = (item.platforms && item.platforms.length ? item.platforms : ['youtube'])
    .map(p => String(p).toLowerCase());

  if (dryRun) {
    summary.action = 'dry-run';
    summary.reason = `Due item "${item.title}" (${platforms.join(',')}) upload hota, dry-run me skip.`;
    log(summary.reason);
    return summary;
  }

  // Instagram/Facebook only (YouTube nahi): Meta Graph API try karo,
  // fail/setup adhura ho to caption pack fallback (meta.publishMeta khud deta hai).
  // IG schedule API nahi deta — worker due time par hi chalata hai (1hr gap upar).
  if (!platforms.includes('youtube')) {
    item.status = 'uploading';
    item.attempts = (item.attempts || 0) + 1;
    save(store);
    try {
      const out = await meta.publishMeta({
        platforms, file: item.file, videoUrl: item.videoUrl || null,
        title: item.title, caption: item.caption || item.title,
        description: item.description || '', hashtags: item.hashtags || item.tags || [],
        coverFile: item.coverFile || null, coverUrl: item.coverUrl || null,
        // FB server-side schedule: scheduledAt future ho to wahi, IG worker-time par publish
        scheduleAt: platforms.includes('facebook') && item.scheduledAt && new Date(item.scheduledAt) > now ? item.scheduledAt : null
      });
      item.metaResults = out.results;
      const pack = out.results.find(r => r.pack);
      if (pack) item.captionPack = pack.pack.dir;
      if (out.anyOk) {
        item.status = out.results.some(r => r.scheduled) ? 'scheduled' : 'published';
        item.url = (out.results.find(r => r.permalink) || {}).permalink || item.url || null;
        item.uploadedAt = now.toISOString();
        item.lastError = null; item.nextRetryAt = null;
        summary.action = 'meta-published';
        log(`Meta publish ho gaya: "${item.title}" (${platforms.join(',')})`);
      } else if (pack) {
        item.status = 'caption-pack';
        item.uploadedAt = now.toISOString();
        item.lastError = out.results.map(r => r.platform + ': ' + (r.error || '')).join(' | ');
        summary.action = 'caption-pack';
        summary.pack = pack.pack;
        log(`Meta API se nahi gaya, caption pack bana: "${item.title}" -> ${pack.pack.dir} (META-SETUP.md dekho)`);
      } else {
        throw new Error(out.results.map(r => r.platform + ': ' + (r.error || 'fail')).join(' | '));
      }
      save(store);
    } catch (e) {
      if (item.attempts >= MAX_ATTEMPTS) { item.status = 'failed'; }
      else {
        const waitMin = BACKOFF_MIN[Math.min(item.attempts - 1, BACKOFF_MIN.length - 1)];
        item.status = 'queued';
        item.nextRetryAt = new Date(now.getTime() + waitMin * 60000).toISOString();
      }
      item.lastError = e.message;
      save(store);
      summary.action = item.status === 'failed' ? 'failed' : 'retry-scheduled';
      summary.reason = e.message;
      log(`Meta publish fail: "${item.title}" — ${e.message}`);
    }
    return summary;
  }

  // YouTube upload
  item.status = 'uploading';
  item.attempts = (item.attempts || 0) + 1;
  save(store);
  try {
    const scheduled = item.scheduledAt ? new Date(item.scheduledAt) : null;
    const publishAt = scheduled && scheduled.getTime() > now.getTime() ? scheduled.toISOString() : null;
    log(`Upload shuru: "${item.title}" (attempt ${item.attempts}/${MAX_ATTEMPTS})${publishAt ? ' publishAt ' + publishAt : ''}`);
    const result = await youtube.uploadVideo({
      file: item.file,
      title: item.title,
      description: item.description || '',
      tags: item.tags || [],
      privacyStatus: item.privacyStatus || (publishAt ? 'private' : 'public'),
      publishAt,
      categoryId: item.categoryId,
      madeForKids: Boolean(item.madeForKids)
    });
    item.status = 'uploaded'; // publishAt ho to YouTube us time par public karega
    item.url = result.url;
    item.videoId = result.videoId;
    item.publishAt = result.publishAt;
    item.uploadedAt = new Date().toISOString();
    item.lastError = null;
    item.nextRetryAt = null;
    save(store);
    summary.action = 'uploaded';
    summary.url = result.url;
    log(`Upload ho gaya: "${item.title}" -> ${result.url}${result.publishAt ? ' (public hoga ' + result.publishAt + ')' : ''}`);
    // Saath me IG/FB manga tha to Meta API se bhi bhejo (fail par caption pack)
    const others = platforms.filter(p => p !== 'youtube');
    if (others.length) {
      try {
        const out = await meta.publishMeta({
          platforms: others, file: item.file, videoUrl: item.videoUrl || null,
          title: item.title, caption: item.caption || item.title,
          description: item.description || '', hashtags: item.hashtags || item.tags || [],
          coverFile: item.coverFile || null, coverUrl: item.coverUrl || null
        });
        const fresh = load();
        const it = fresh.queue.find(q => q.id === item.id);
        if (it) {
          it.metaResults = out.results;
          const pack = out.results.find(r => r.pack);
          if (pack) it.captionPack = pack.pack.dir;
          save(fresh);
        }
        log(out.anyOk ? `IG/FB Meta publish ho gaya: ${others.join(',')}` : 'IG/FB API se nahi gaya, caption pack bana (META-SETUP.md dekho)');
      } catch (e) { log('Meta publish nahi hua: ' + e.message); }
    }
  } catch (e) {
    const setupCodes = ['YOUTUBE_NOT_CONFIGURED', 'YOUTUBE_NOT_AUTHORIZED', 'YOUTUBE_NO_REFRESH_TOKEN'];
    if (setupCodes.includes(e.code)) {
      // Setup adhura hai — item ki galti nahi, attempt wapas, 1 ghante baad check
      item.status = 'queued';
      item.attempts = Math.max(0, item.attempts - 1);
      item.lastError = e.message + ' (YOUTUBE-OAUTH.md dekho)';
      item.nextRetryAt = new Date(now.getTime() + 60 * 60 * 1000).toISOString();
      summary.action = 'waiting-setup';
      summary.reason = e.message;
      log(`YouTube setup adhura, item queued rakha: ${e.message}`);
    } else if (item.attempts >= MAX_ATTEMPTS) {
      item.status = 'failed';
      item.lastError = e.message;
      summary.action = 'failed';
      summary.reason = e.message;
      log(`Upload fail (attempts khatam): "${item.title}" — ${e.message}`);
    } else {
      const waitMin = BACKOFF_MIN[Math.min(item.attempts - 1, BACKOFF_MIN.length - 1)];
      item.status = 'queued';
      item.lastError = e.message;
      item.nextRetryAt = new Date(now.getTime() + waitMin * 60000).toISOString();
      summary.action = 'retry-scheduled';
      summary.reason = e.message;
      log(`Upload fail, ${waitMin} minute baad retry: "${item.title}" — ${e.message}`);
    }
    save(store);
  }
  return summary;
}

async function main() {
  const args = process.argv.slice(2);
  const once = args.includes('--once');
  const dryRun = args.includes('--dry-run');
  if (!acquireLock()) {
    log('Dusra queue-worker pehle se chal raha hai (lock file hai) — band ho raha hun.');
    return;
  }
  const cleanup = () => { releaseLock(); process.exit(0); };
  process.on('SIGTERM', cleanup);
  process.on('SIGINT', cleanup);
  try {
    if (once) {
      const summary = await runOnce({ dryRun });
      log('Ek check pura: ' + JSON.stringify(summary));
      releaseLock();
      return;
    }
    const pollSec = Math.max(15, Number(process.env.QUEUE_POLL_SEC) || 60);
    log(`Queue worker daemon shuru (har ${pollSec}s check, gap ${GAP_MS / 60000} minute). Band karne ke liye Ctrl+C.`);
    for (;;) {
      try { await runOnce({ dryRun }); }
      catch (e) { log('Worker error: ' + e.message); }
      // Lock taaza rakho taaki stale na samjha jaye
      try { const t = new Date(); fs.utimesSync(LOCK_FILE, t, t); } catch (_) { /* ignore */ }
      await new Promise(r => setTimeout(r, pollSec * 1000));
    }
  } finally {
    if (once) releaseLock();
  }
}

module.exports = { runOnce, LOG_FILE, LOCK_FILE };

if (require.main === module) {
  main().catch(e => { console.error(e); releaseLock(); process.exitCode = 1; });
}
