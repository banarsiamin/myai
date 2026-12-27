'use strict';
/**
 * myai Script-to-Video AUTO — ek click me poora video.
 * Topic ya poora script (Hindi/Hinglish/English) -> scenes -> har scene moving
 * clip (online free stock licence+credit/cache, offline cache/AI/parallax
 * labelled fallback) -> camera motion/transition/grade/caption animation ->
 * voice (Piper/Kokoro/Mac, scene-wise timing) -> music + SFX + ambient
 * (copyright-safe library/online free/generated fallback, ducking) ->
 * thumbnail + title/description/tags + source report -> formats export ->
 * upload queue (1-hour gap, YouTube/Facebook/Instagram).
 *
 * Unlimited self-hosted: batch/scenes/duration/queue par myai ka koi cap ya
 * token nahi. Bahari API/platform quota aur Mac ki taqat hi asli limit hai.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFile } = require('child_process');
const { promisify } = require('util');
const execFileP = promisify(execFile);
const { ROOT, load, save, nextQueueSlot } = require('./store');
const limits = require('./limits');
const livevideo = require('./livevideo');
const pipeline = require('./pipeline');
const voicestudio = require('./voicestudio');
const audiolib = require('./audiolib');
const { slugify } = require('./assets');

const JOBS_FILE = path.join(ROOT, 'data', 'autovideo-jobs.json');
const running = new Map();

function abs(p) { return path.isAbsolute(p) ? p : path.join(ROOT, p); }
function rel(p) { return path.relative(ROOT, p); }
function now() { return new Date().toISOString(); }
function id() { return Date.now().toString(36) + Math.random().toString(36).slice(2, 8); }

function loadJobs() {
  try {
    const data = JSON.parse(fs.readFileSync(JOBS_FILE, 'utf8'));
    return Array.isArray(data.jobs) ? data.jobs : [];
  } catch (_) { return []; }
}
function saveJobs(jobs) {
  fs.mkdirSync(path.dirname(JOBS_FILE), { recursive: true });
  const tmp = JOBS_FILE + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify({ jobs: limits.applyLimit(jobs, limits.LIMITS.jobHistory()) }, null, 2));
  fs.renameSync(tmp, JOBS_FILE);
}
function upsert(job) {
  const jobs = loadJobs();
  const i = jobs.findIndex(j => j.id === job.id);
  job.updatedAt = now();
  if (i >= 0) jobs[i] = job; else jobs.unshift(job);
  saveJobs(jobs);
  return job;
}
function listJobs() { return loadJobs(); }
function getJob(jobId) { return loadJobs().find(j => j.id === jobId) || null; }
function setProgress(job, stage, percent, message, extra = {}) {
  job.stage = stage;
  job.percent = Math.max(0, Math.min(100, Math.round(percent)));
  job.progressMessage = message;
  job.progress = [...(job.progress || []), { at: now(), stage, percent: job.percent, message, ...extra }];
  return upsert(job);
}

async function probeDuration(file) {
  try {
    const { stdout } = await execFileP('ffprobe',
      ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', file]);
    return parseFloat(stdout.trim()) || null;
  } catch (_) { return null; }
}
async function concatAudio(files, outFile) {
  if (files.length === 1) { fs.copyFileSync(files[0], outFile); return outFile; }
  const list = outFile + '.concat.txt';
  fs.writeFileSync(list, files.map(f => `file '${String(f).replace(/'/g, "'\\''")}'`).join('\n'));
  await execFileP('ffmpeg', ['-y', '-f', 'concat', '-safe', '0', '-i', list,
    '-ar', '48000', '-ac', '2', outFile], { maxBuffer: 1024 * 1024 * 16 });
  fs.rmSync(list, { force: true });
  return outFile;
}
async function silentAudio(file, durationSec) {
  await execFileP('ffmpeg', ['-y', '-f', 'lavfi', '-i', 'anullsrc=r=48000:cl=stereo',
    '-t', String(Math.max(0.5, durationSec)), file]);
  return file;
}

/** Scene-wise voice: har scene ki asli duration milti hai, timing perfect rehti hai. */
async function makeSceneVoice({ scenes, opts, workDir, job }) {
  const files = [];
  const durations = [];
  const notes = [];
  let engine = null;
  for (let i = 0; i < scenes.length; i++) {
    const text = scenes[i].narration || '';
    const out = path.join(workDir, `voice-scene-${i}.wav`);
    setProgress(job, 'voice', 18 + Math.round(18 * i / Math.max(1, scenes.length)),
      `Scene ${i + 1}/${scenes.length} ki voice bana raha hoon`, { sceneIndex: i });
    if (opts.voice === false || !text) {
      await silentAudio(out, scenes[i].durationSec || 4);
      engine = engine || 'silent';
      notes.push(`Scene ${i + 1}: voice band/khaali narration, silent track.`);
    } else {
      try {
        const r = await voicestudio.synthesize({
          text, outFile: out, engine: opts.voiceEngine, voice: opts.voiceName,
          language: opts.language || (/[\u0900-\u097F]/.test(text) ? 'hi' : 'hinglish'),
          speed: opts.voiceSpeed, pitch: opts.voicePitch, emotion: opts.voiceEmotion
        });
        engine = r.engine;
        notes.push(...(r.warnings || []).map(w => `Scene ${i + 1} voice: ${w}`));
      } catch (e) {
        // Pipeline fallback (Piper env / Mac say / silent) — kaam kabhi rukta nahi.
        const fb = await pipeline.makeVoice(text, workDir).catch(() => null);
        if (fb && fb.file && fs.existsSync(fb.file)) {
          fs.copyFileSync(fb.file, out);
          engine = fb.engine;
          notes.push(`Scene ${i + 1}: Voice Studio nahi chala (${e.message}), ${fb.engine} fallback use hua.`);
          if (fb.note) notes.push(fb.note);
        } else {
          await silentAudio(out, scenes[i].durationSec || 4);
          engine = 'silent';
          notes.push(`Scene ${i + 1}: koi voice engine nahi mila, silent track. Mac par Piper setup karo.`);
        }
      }
    }
    files.push(out);
    durations.push((await probeDuration(out)) || scenes[i].durationSec || 4);
  }
  const voiceFile = path.join(workDir, 'voice-full.wav');
  await concatAudio(files, voiceFile);
  return { file: voiceFile, durations, engine, notes };
}

function trackReport(kind, track, extra = {}) {
  if (!track) return { kind, source: extra.source || 'none', ...extra };
  return {
    kind, id: track.id || null, title: track.title || '',
    source: track.source || extra.source || 'audio-library',
    licence: track.licence || track.license || '',
    author: track.author || '', sourceUrl: track.sourceUrl || '',
    attribution: track.attribution || '', file: track.file || (track.absFile ? rel(track.absFile) : ''),
    ...extra
  };
}

/**
 * Music/SFX/ambient chunna:
 * explicit file/trackId > local library > online Openverse free CC download+cache
 * > generated original sound fallback (labelled). Copyrighted kabhi nahi.
 */
async function pickAudio({ kind, opts, query, workDir, job }) {
  const fileOpt = opts[`${kind}File`];
  const trackId = opts[`${kind}TrackId`];
  if (fileOpt) {
    if (!fs.existsSync(abs(fileOpt))) throw new Error(`${kind} file nahi mili: ${fileOpt}`);
    return { file: abs(fileOpt), report: { kind, source: 'own-file', file: rel(abs(fileOpt)),
      licence: 'Apni di gayi file — rights caller ke paas', attribution: 'Own audio file provided by caller.' } };
  }
  if (trackId) {
    const track = audiolib.getTrack(trackId);
    if (!track || !track.exists) throw new Error(`${kind} track library me nahi mila: ${trackId}`);
    audiolib.assertLicenceAllowed(track.licence, { allowRisky: !!opts.allowRiskyAudio, context: `${kind} use` });
    return { file: track.absFile, report: trackReport(kind, track) };
  }
  if (opts[`auto${kind[0].toUpperCase()}${kind.slice(1)}`] === false || opts.autoAudio === false) {
    return { file: null, report: { kind, source: 'off' } };
  }
  const type = kind === 'music' ? 'music' : kind === 'sfx' ? 'sfx' : 'ambient';
  // 1) Local library/cache (offline)
  try {
    const local = audiolib.listLibrary({ query, type, commercialOnly: true, onlyExisting: true });
    const anyLocal = local.length ? local : audiolib.listLibrary({ type, commercialOnly: true, onlyExisting: true });
    if (anyLocal.length) return { file: anyLocal[0].absFile, report: trackReport(kind, anyLocal[0], { fromCache: true }) };
  } catch (_) { /* library khaali ho sakti hai */ }
  // 2) Online free CC (Openverse) -> download + licence sidecar + cache
  if (opts.allowOnline !== false) {
    try {
      setProgress(job, 'audio', job.percent || 40, `${kind} online free library se la raha hoon: ${query}`);
      const results = await audiolib.searchOpenverseAudio({ query, type, pageSize: 10 });
      for (const item of results) {
        try {
          const dl = await audiolib.downloadTrack(item, { allowRisky: false });
          const track = dl.track || dl;
          const file = track.absFile || (track.file ? abs(track.file) : null);
          if (file && fs.existsSync(file)) return { file, report: trackReport(kind, track, { downloadedOnline: true }) };
        } catch (_) { /* agla result try karo */ }
      }
    } catch (e) {
      job.notes.push(`${kind} online nahi mila (${e.message}) — generated/original fallback lagega.`);
    }
  }
  // 3) Generated original fallback — koi copyright risk nahi, saaf label
  if (opts.generatedSound === false) return { file: null, report: { kind, source: 'none' } };
  const out = path.join(workDir, `${kind}-generated.wav`);
  const dur = 30;
  if (kind === 'music') {
    // Halki original pad chord (sine harmonics) — background ke liye
    await execFileP('ffmpeg', ['-y',
      '-f', 'lavfi', '-i', `sine=frequency=220:duration=${dur}`,
      '-f', 'lavfi', '-i', `sine=frequency=277.18:duration=${dur}`,
      '-f', 'lavfi', '-i', `sine=frequency=329.63:duration=${dur}`,
      '-filter_complex', '[0:a][1:a][2:a]amix=inputs=3:normalize=0,volume=0.10,tremolo=f=0.15:d=0.35,lowpass=f=900[a]',
      '-map', '[a]', '-ar', '48000', '-ac', '2', out]);
  } else if (kind === 'ambient') {
    await execFileP('ffmpeg', ['-y', '-f', 'lavfi', '-i', `anoisesrc=color=brown:duration=${dur}:amplitude=0.35`,
      '-af', 'lowpass=f=650,volume=0.35,tremolo=f=0.12:d=0.25', '-ar', '48000', '-ac', '2', out]);
  } else {
    // Soft whoosh jaisa filtered noise swell
    await execFileP('ffmpeg', ['-y', '-f', 'lavfi', '-i', `anoisesrc=color=pink:duration=6:amplitude=0.5`,
      '-af', 'bandpass=f=900:width_type=o:w=1.2,afade=t=in:st=0:d=2.4,afade=t=out:st=3.4:d=2.4,volume=0.5',
      '-ar', '48000', '-ac', '2', out]);
  }
  return { file: out, report: { kind, source: 'generated-original', file: rel(out),
    licence: 'Original generated sound (local FFmpeg), no third-party audio',
    attribution: 'Generated locally by myai — koi copyrighted audio nahi.' } };
}

function audioQuery(kind, topic, script) {
  const text = `${topic || ''} ${script || ''}`.toLowerCase();
  if (kind === 'ambient') {
    if (/नदी|river|झरना|waterfall|तालाब|lake/.test(text)) return 'river water nature ambience';
    if (/मंदिर|temple|टेकरी|tekri/.test(text)) return 'temple bells birds morning ambience';
    if (/बाज़ार|बाजार|market|शहर|city/.test(text)) return 'city street ambience india';
    if (/जंगल|forest|wildlife|हाथी|elephant|पक्षी|bird/.test(text)) return 'forest birds ambience';
    return 'calm nature ambience birds';
  }
  if (kind === 'sfx') return 'soft whoosh transition';
  if (/wildlife|हाथी|elephant|शेर|lion|पक्षी|bird/.test(text)) return 'cinematic nature background music';
  if (/मंदिर|temple|देवास|dewas/.test(text)) return 'calm indian flute background music';
  return 'calm cinematic background music';
}

function addToQueue(job, result, opts) {
  const store = load();
  const platforms = opts.platforms && opts.platforms.length ? opts.platforms : ['youtube', 'facebook', 'instagram'];
  const audioCredits = (result.audioReports || [])
    .filter(a => a.attribution && a.source !== 'off' && a.source !== 'none')
    .map(a => `${a.kind}: ${a.attribution}${a.licence ? ` [${a.licence}]` : ''}`);
  const description = [result.suggestions.description,
    audioCredits.length ? `\nAudio credits:\n${audioCredits.join('\n')}` : '',
    result.sourceReport ? `\nSource report: ${result.sourceReport}` : ''].join('\n');
  const item = {
    id: id(), title: result.suggestions.title, file: result.output,
    topic: job.topic || '', description, caption: description,
    tags: result.suggestions.tags || [], hashtags: (result.suggestions.tags || []).map(t => '#' + String(t).replace(/\s+/g, '')),
    platforms, coverFile: result.thumbnail || null,
    status: 'queued', scheduledAt: nextQueueSlot(store.queue).toISOString(),
    createdAt: now(), autovideoJobId: job.id
  };
  store.queue = limits.applyLimit([...store.queue, item], limits.LIMITS.queueItems());
  save(store);
  return item;
}

async function runAutoVideo(job, opts = {}) {
  job.status = 'running'; job.attempts = (job.attempts || 0) + 1; job.error = null;
  job.notes = job.notes || [];
  upsert(job);
  const workDir = fs.mkdtempSync(path.join(os.tmpdir(), 'myai-auto-'));
  try {
    limits.assertDiskSpace('auto video');
    setProgress(job, 'script', 5, 'Script taiyaar kar raha hoon');
    let topic = String(opts.topic || job.topic || '').trim();
    let script = String(opts.script || job.script || '').trim();
    let scriptData = null;
    if (!script) {
      if (!topic) throw new Error('topic ya script — kuch to do');
      scriptData = await pipeline.makeScript(topic, opts.model);
      script = scriptData.script;
      job.notes.push(`Script source: ${scriptData.source}${scriptData.note ? ' — ' + scriptData.note : ''}`);
    }
    if (!topic) topic = script.split(/[।.!?\n]/)[0].slice(0, 80);
    job.topic = topic; job.script = script; upsert(job);

    setProgress(job, 'scenes', 12, 'Script ko scenes me tod raha hoon');
    let scenes;
    if (Array.isArray(opts.scenes) && opts.scenes.length) {
      scenes = opts.scenes.map((s, i) => typeof s === 'string' ? { narration: s, index: i } : { ...s, index: i });
    } else {
      scenes = await livevideo.planScenes({
        topic, script, durationSec: opts.durationSec, format: opts.format || '9:16',
        model: opts.model, useOllama: opts.useOllama
      });
      scenes = [...scenes];
      job.notes.push(`Scene plan: ${scenes.length} scenes.`);
    }
    scenes = limits.applyLimit(scenes, limits.LIMITS.scenes());
    job.sceneCount = scenes.length; upsert(job);

    // Voice pehle — scene duration voice se exact hogi
    let voiceFile = opts.voiceFile || null;
    let voiceReport = { kind: 'voice', source: voiceFile ? 'own-file' : 'none' };
    if (!voiceFile && opts.voice !== false) {
      const v = await makeSceneVoice({ scenes, opts, workDir, job });
      voiceFile = v.file;
      scenes.forEach((s, i) => { s.durationSec = Math.max(1.5, Math.round(v.durations[i] * 10) / 10); });
      voiceReport = { kind: 'voice', source: v.engine, engine: v.engine,
        licence: 'Local TTS engine (Voice Studio settings dekho)' };
      job.notes.push(...v.notes);
    } else if (voiceFile) {
      if (!fs.existsSync(abs(voiceFile))) throw new Error('Voice file nahi mili: ' + voiceFile);
      voiceFile = abs(voiceFile);
    }

    setProgress(job, 'audio', 40, 'Music, SFX aur ambient sound chun raha hoon');
    const [music, sfx, ambient] = [
      await pickAudio({ kind: 'music', opts, query: opts.musicQuery || audioQuery('music', topic, script), workDir, job }),
      await pickAudio({ kind: 'sfx', opts, query: opts.sfxQuery || audioQuery('sfx', topic, script), workDir, job }),
      await pickAudio({ kind: 'ambient', opts, query: opts.ambientQuery || audioQuery('ambient', topic, script), workDir, job })
    ];
    const audioReports = [voiceReport, music.report, sfx.report, ambient.report];

    const formats = [...new Set((opts.formats && opts.formats.length ? opts.formats : [opts.format || '9:16']).map(String))];
    const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
    const baseDir = opts.outDir ? abs(opts.outDir)
      : path.join(ROOT, 'output', 'auto-video', `${stamp}-${slugify(opts.title || topic)}`);
    fs.mkdirSync(baseDir, { recursive: true });
    const exportsList = [];
    let primary = null;
    for (let fi = 0; fi < formats.length; fi++) {
      const format = formats[fi];
      setProgress(job, 'render', 50 + Math.round(38 * fi / formats.length),
        `${format} format render kar raha hoon (${fi + 1}/${formats.length})`);
      const outFile = path.join(baseDir, `video-${format.replace(':', 'x')}.mp4`);
      const liveJob = await livevideo.buildLiveVideo({
        topic, script, scenes, format,
        mode: opts.mode || 'mixed', title: opts.title || (scriptData && scriptData.title),
        voiceFile, musicFile: music.file, sfxFile: sfx.file, ambientFile: ambient.file,
        musicVolume: opts.musicVolume, sfxVolume: opts.sfxVolume, ambientVolume: opts.ambientVolume,
        allowOnline: opts.allowOnline !== false, stockSource: opts.stockSource,
        sceneClips: opts.sceneClips, transition: opts.transition || 'fade',
        transitionSec: opts.transitionSec, grade: opts.grade, effect: opts.effect,
        captionAnimation: opts.captionAnimation || 'fade', captions: opts.captions,
        speed: opts.speed, slowmo: opts.slowmo, loudnorm: opts.loudnorm !== false,
        ducking: opts.ducking, fps: opts.fps, crf: opts.crf, preset: opts.preset,
        resolutionScale: opts.resolutionScale, outFile,
        resume: opts.resume !== false, retrySceneIndex: opts.retrySceneIndex,
        model: opts.model, useOllama: opts.useOllama,
        onProgress: p => setProgress(job, p.stage || 'render',
          50 + Math.round(38 * (fi + (p.percent || 0) / 100) / formats.length),
          `${format}: ${p.message || ''}`, { sceneIndex: p.sceneIndex })
      });
      const entry = {
        format, file: liveJob.output, thumbnail: liveJob.thumbnail || null,
        metadataJson: liveJob.metadataJson, metadataTxt: liveJob.metadataTxt,
        result: liveJob.result, scenes: liveJob.scenes,
        suggestions: liveJob.suggestions, disclosure: liveJob.disclosure,
        notes: liveJob.notes || []
      };
      exportsList.push(entry);
      if (!primary) primary = entry;
      job.notes.push(...(liveJob.notes || []).map(n => `${format}: ${n}`));
    }

    // Source report — har clip/audio ka licence/credit ek jagah
    const sourceReport = {
      topic, title: primary.suggestions.title, createdAt: now(),
      script, scriptSource: scriptData ? scriptData.source : 'caller',
      scenes: primary.scenes, audio: audioReports,
      disclosure: primary.disclosure,
      exports: exportsList.map(e => ({ format: e.format, file: e.file, thumbnail: e.thumbnail })),
      unlimitedNote: 'myai internal cap/token nahi hai; bahari API/platform quota aur Mac ki taqat hi limit hai.'
    };
    const reportJson = path.join(baseDir, 'source-report.json');
    const reportTxt = path.join(baseDir, 'source-report.txt');
    fs.writeFileSync(reportJson, JSON.stringify(sourceReport, null, 2));
    fs.writeFileSync(reportTxt, [
      `TITLE: ${sourceReport.title}`, '', 'SCENES:',
      ...primary.scenes.map(s => `${s.index + 1}. [${s.startSec}s-${s.endSec}s] ${s.sourceType} | ${s.visualKeywords}\n   Licence: ${s.license || '-'}\n   Credit: ${s.attribution || '-'}`),
      '', 'AUDIO:',
      ...audioReports.map(a => `- ${a.kind}: ${a.source} | ${a.licence || '-'} | ${a.attribution || ''}`),
      '', `DISCLOSURE: ${primary.disclosure}`
    ].join('\n'));
    fs.writeFileSync(path.join(baseDir, 'script.txt'), script);
    fs.writeFileSync(path.join(baseDir, 'youtube-details.txt'), [
      `TITLE:\n${primary.suggestions.title}`, '',
      `DESCRIPTION:\n${primary.suggestions.description}`, '',
      `TAGS:\n${(primary.suggestions.tags || []).join(', ')}`
    ].join('\n'));

    const result = {
      output: primary.file, thumbnail: primary.thumbnail,
      exports: exportsList, suggestions: primary.suggestions,
      disclosure: primary.disclosure, scenes: primary.scenes,
      audioReports, sourceReport: rel(reportJson), sourceReportTxt: rel(reportTxt),
      outDir: rel(baseDir), script, topic
    };
    job.result = result;
    job.output = primary.file;
    job.thumbnail = primary.thumbnail;
    if (opts.addToQueue !== false) {
      setProgress(job, 'queue', 96, 'Upload queue me 1-ghanta gap ke saath daal raha hoon');
      job.queueItem = addToQueue(job, result, opts);
    }
    job.status = 'done';
    setProgress(job, 'done', 100, 'Video ready hai — queue me bhi daal diya');
    return upsert(job);
  } catch (e) {
    job.status = 'failed';
    job.error = String(e.message || e).slice(0, 1500);
    job.failedStage = job.stage || null;
    setProgress(job, 'failed', job.percent || 0, `Fail hua: ${job.error}`);
    upsert(job);
    e.job = job;
    throw e;
  } finally {
    if (!opts.keepWorkDir) fs.rmSync(workDir, { recursive: true, force: true });
  }
}

function createJob(opts = {}) {
  if (!opts.topic && !opts.script && !opts.scenes) throw new Error('topic ya script zaroori hai');
  const job = {
    id: id(), type: 'auto-video', status: 'queued', stage: 'queued', percent: 0,
    progressMessage: 'Queue me hai', progress: [], attempts: 0,
    topic: opts.topic || '', script: opts.script || '',
    params: { ...opts, onProgress: undefined },
    notes: [], result: null, output: null, thumbnail: null, queueItem: null,
    error: null, createdAt: now(), updatedAt: now()
  };
  return upsert(job);
}

/** Async start — UI progress poll karegi. wait:true ho to pura hone tak ruko (test/batch). */
async function startAutoVideo(opts = {}) {
  const job = opts.jobId ? getJob(opts.jobId) : createJob(opts);
  if (!job) throw new Error('Auto video job nahi mila: ' + opts.jobId);
  if (running.has(job.id)) return job;
  const params = { ...(job.params || {}), ...opts, jobId: undefined };
  const promise = runAutoVideo(job, params).catch(() => getJob(job.id));
  running.set(job.id, promise);
  promise.finally(() => running.delete(job.id));
  if (opts.wait) return promise;
  return job;
}

async function retryJob(jobId, opts = {}) {
  const job = getJob(jobId);
  if (!job) throw new Error('Auto video job nahi mila: ' + jobId);
  job.status = 'queued'; job.error = null;
  job.notes.push(`Retry ${now()}${opts.retrySceneIndex != null ? ` (scene ${Number(opts.retrySceneIndex) + 1} dobara)` : ''} — resume cache se bache hue scenes reuse honge.`);
  upsert(job);
  return startAutoVideo({ ...opts, jobId, wait: opts.wait });
}

/** Unlimited batch: topics/scripts ki list, ek-ek karke, har ek queue me 1hr gap. */
async function startBatch(opts = {}) {
  const items = [];
  if (Array.isArray(opts.items)) items.push(...opts.items);
  if (Array.isArray(opts.topics)) items.push(...opts.topics.map(topic => ({ topic })));
  if (Array.isArray(opts.scripts)) items.push(...opts.scripts.map(script => ({ script })));
  if (typeof opts.topicsText === 'string') {
    items.push(...opts.topicsText.split(/\r?\n/).map(s => s.trim()).filter(Boolean).map(topic => ({ topic })));
  }
  const list = limits.applyLimit(items, limits.LIMITS.batchItems());
  if (!list.length) throw new Error('Batch ke liye topics/scripts/items do (ek line = ek topic bhi chalega)');
  const batch = {
    id: id(), type: 'auto-video-batch', status: 'running', total: list.length,
    done: 0, failed: 0, jobIds: [], createdAt: now(), updatedAt: now()
  };
  const jobs = list.map(item => createJob({ ...opts, ...item, items: undefined, topics: undefined, scripts: undefined, topicsText: undefined }));
  batch.jobIds = jobs.map(j => j.id);
  const run = async () => {
    for (const job of jobs) {
      const done = await startAutoVideo({ jobId: job.id, wait: true });
      if (done && done.status === 'done') batch.done++; else batch.failed++;
      batch.updatedAt = now();
    }
    batch.status = batch.failed && !batch.done ? 'failed' : 'done';
    batch.updatedAt = now();
    return batch;
  };
  const promise = run();
  running.set(batch.id, promise);
  promise.finally(() => running.delete(batch.id));
  if (opts.wait) await promise;
  return batch;
}

function status() {
  return {
    ok: true, modes: livevideo.MODES, grades: Object.keys(livevideo.GRADE_FILTERS),
    captionAnimations: livevideo.CAPTION_ANIMATIONS,
    jobs: listJobs().length, running: [...running.keys()],
    unlimited: limits.audit()
  };
}

module.exports = {
  JOBS_FILE, status, createJob, startAutoVideo, startBatch, retryJob,
  listJobs, getJob, runAutoVideo
};
