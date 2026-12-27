'use strict';
/**
 * myai unlimited/self-hosted limit policy.
 * myai ke andar koi token, credit, daily cap ya artificial batch cap nahi hai.
 * Default: unlimited. User chahe to env se apni safety limit laga sakta hai:
 *   MYAI_MAX_SCENES=100, MYAI_MAX_BATCH=50, MYAI_MAX_JOBS_HISTORY=500
 * 0 / -1 / unlimited / none = unlimited.
 * Sirf safety guards rehte hain: approval, dangerous command block, disk check,
 * aur bahari platform/API ki apni limits (jinhe myai hata nahi sakta).
 */
const fs = require('fs');
const { ROOT } = require('./store');

function parseLimit(value, fallback = Infinity) {
  if (value == null || value === '') return fallback;
  const s = String(value).trim().toLowerCase();
  if (['0', '-1', 'unlimited', 'none', 'inf', 'infinity'].includes(s)) return Infinity;
  const n = Number(s);
  return Number.isFinite(n) && n > 0 ? n : fallback;
}
function envLimit(name, fallback = Infinity) { return parseLimit(process.env[name], fallback); }
function applyLimit(items, limit) {
  const arr = Array.isArray(items) ? items : [];
  return Number.isFinite(limit) ? arr.slice(0, Math.floor(limit)) : arr;
}
function show(limit) { return Number.isFinite(limit) ? limit : 'unlimited'; }

const LIMITS = {
  scenes: () => envLimit('MYAI_MAX_SCENES'),
  batchItems: () => envLimit('MYAI_MAX_BATCH'),
  queueItems: () => envLimit('MYAI_MAX_QUEUE'),
  jobHistory: () => envLimit('MYAI_MAX_JOBS_HISTORY'),
  codingFiles: () => envLimit('MYAI_MAX_CODING_FILES'),
  codingCommands: () => envLimit('MYAI_MAX_CODING_COMMANDS'),
  dependencyHistory: () => envLimit('MYAI_MAX_DEPENDENCY_HISTORY'),
  scanFiles: () => envLimit('MYAI_MAX_SCAN_FILES'),
  ttsCharsPerChunk: () => envLimit('MYAI_TTS_CHARS_PER_CHUNK', 4500),
  // JSON body memory me aati hai, isliye ye ek safety guard hai — par bahut bada
  // aur configurable hai. MYAI_MAX_BODY_MB=0 karne par unlimited (apne risk par).
  bodyBytes: () => {
    const mb = parseLimit(process.env.MYAI_MAX_BODY_MB, 256);
    return Number.isFinite(mb) ? mb * 1024 * 1024 : Infinity;
  },
  minFreeDiskBytes: () => {
    const mb = parseLimit(process.env.MYAI_MIN_FREE_DISK_MB, 512);
    return Number.isFinite(mb) ? mb * 1024 * 1024 : 0;
  }
};

function diskStatus(dir = ROOT) {
  try {
    const st = fs.statfsSync(dir);
    const freeBytes = Number(st.bavail) * Number(st.bsize);
    const totalBytes = Number(st.blocks) * Number(st.bsize);
    return { ok: true, freeBytes, totalBytes,
      freeGB: Math.round(freeBytes / 1e8) / 10,
      minFreeBytes: LIMITS.minFreeDiskBytes() };
  } catch (e) {
    return { ok: false, error: String(e.message || e), freeBytes: null };
  }
}
function assertDiskSpace(label = 'video render') {
  const d = diskStatus();
  if (d.ok && d.freeBytes < d.minFreeBytes) {
    const err = new Error(
      `Disk space kam hai (${d.freeGB}GB free) — ${label} rok diya taaki Mac atak na jaye. ` +
      'Kuch output/cache saaf karo, ya MYAI_MIN_FREE_DISK_MB kam set karo.');
    err.code = 'DISK_SPACE_LOW'; err.status = 507; err.disk = d;
    throw err;
  }
  return d;
}

function audit() {
  return {
    ok: true,
    product: 'myai self-hosted',
    tokenSystem: false,
    credits: false,
    dailyCap: false,
    internalLimits: {
      scenesPerVideo: show(LIMITS.scenes()),
      batchItems: show(LIMITS.batchItems()),
      queueItems: show(LIMITS.queueItems()),
      jobHistory: show(LIMITS.jobHistory()),
      codingFilesPerPlan: show(LIMITS.codingFiles()),
      codingCommandsPerPlan: show(LIMITS.codingCommands()),
      dependencyHistory: show(LIMITS.dependencyHistory()),
      projectScanFiles: show(LIMITS.scanFiles()),
      videoDuration: 'unlimited (disk/RAM/render time par depend)',
      uploadQueueGap: '1 hour by design (Amin ka rule, spam/quota safety)'
    },
    configurableSafetyGuards: {
      jsonBodyMB: show(parseLimit(process.env.MYAI_MAX_BODY_MB, 256)),
      minFreeDiskMB: show(parseLimit(process.env.MYAI_MIN_FREE_DISK_MB, 512)),
      ttsCharsPerChunk: show(LIMITS.ttsCharsPerChunk()),
      note: 'Env me 0/unlimited set karke hata sakte ho. Approval aur dangerous-command block hamesha rahenge.'
    },
    externalLimitsThatCannotBeRemoved: [
      'Pexels/Pixabay/Openverse free API rate limits (cache se offline reuse hota hai)',
      'YouTube Data API free quota aur channel upload limits',
      'Meta/Instagram Graph API publishing quota, app review aur public-URL requirement',
      'MacBook Air M4 16GB speed, heat, RAM, disk aur battery',
      'Local model context window aur quality (8B/7B class)',
      'Platform rules: title/description/caption length, copyright aur reused-content policy'
    ],
    disk: diskStatus()
  };
}

module.exports = { parseLimit, envLimit, applyLimit, show, LIMITS, diskStatus, assertDiskSpace, audit };
