'use strict';
/**
 * myai backend — plain Node, zero npm dependencies.
 * Sirf 127.0.0.1 par sunta hai. Koi paid API nahi.
 * Endpoints: GET /health, POST /chat, POST /short, GET/POST /queue,
 *            POST /queue/:id/status, POST /queue/:id/upload-youtube (stub), GET /assets
 */
const http = require('http');
const fs = require('fs');
const path = require('path');
const { execFile } = require('child_process');
const { promisify } = require('util');
const execFileP = promisify(execFile);
const { ROOT, load, save, nextQueueSlot } = require('./lib/store');
const ollama = require('./lib/ollama');
const { createShort } = require('./lib/pipeline');
const codeAi = require('./lib/code');
const voice = require('./lib/voice');
const tasks = require('./lib/tasks');
const rag = require('./lib/rag');
const imagegen = require('./lib/imagegen');
const post = require('./lib/post');
const stockvideo = require('./lib/stockvideo');
const video = require('./lib/video');
const youtube = require('./lib/youtube');
const social = require('./lib/social');
const batch = require('./lib/batch');
const meta = require('./lib/meta');
const livevideo = require('./lib/livevideo');
const audiolib = require('./lib/audiolib');
const voicestudio = require('./lib/voicestudio');
const vision = require('./lib/vision');
const coding = require('./lib/coding');
const deps = require('./lib/deps');
const editor = require('./lib/editor');
const suggest = require('./lib/suggest');
const autovideo = require('./lib/autovideo');
const limits = require('./lib/limits');
const ide = require('./lib/ide');
const studiopro = require('./lib/studiopro');
const modelmanager = require('./lib/modelmanager');
const audiopro = require('./lib/audiopro');
const outputs = require('./lib/outputs');
const piperLib = require('./lib/piper');
function errSend(res,e){ return send(res, e.status||500, {ok:false,error:String(e.message||e),code:e.code||null,setup:e.setup||e.install||null}); }

const PORT = Number(process.env.PORT || 3877);
const HOST = '127.0.0.1';

function send(res, code, obj) {
  const body = JSON.stringify(obj, null, 2);
  res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8',
    'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'Content-Type',
    'Access-Control-Allow-Methods': 'GET,POST,DELETE,OPTIONS' });
  res.end(body);
}
function readBody(req) {
  return new Promise((resolve, reject) => {
    let data = '';
    const max = limits.LIMITS.bodyBytes(); // default 256MB safety, MYAI_MAX_BODY_MB=0 = unlimited
    req.on('data', c => { data += c; if (data.length > max) req.destroy(); });
    req.on('end', () => { try { resolve(data ? JSON.parse(data) : {}); } catch (e) { reject(new Error('Galat JSON body')); } });
    req.on('error', reject);
  });
}
function readRaw(req, limit = 25e6) {
  return new Promise((resolve, reject) => {
    const chunks = []; let size = 0;
    req.on('data', c => { size += c.length; if (size > limit) req.destroy(); chunks.push(c); });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}
function extractMultipartFile(buf, contentType) {
  const m = /boundary=(.+)$/.exec(contentType || '');
  if (!m) return null;
  const boundary = Buffer.from('--' + m[1].trim());
  let start = buf.indexOf(boundary);
  while (start !== -1) {
    const headerEnd = buf.indexOf('\r\n\r\n', start);
    if (headerEnd === -1) break;
    const header = buf.slice(start, headerEnd).toString();
    const dataStart = headerEnd + 4;
    const next = buf.indexOf(boundary, dataStart);
    if (next === -1) break;
    if (header.includes('name="audio"')) {
      const mime = (/Content-Type:\s*([^\r\n]+)/i.exec(header) || [])[1] || 'audio/webm';
      return { data: buf.slice(dataStart, next - 2), mime };
    }
    start = next;
  }
  return null;
}
async function cmdVersion(cmd, args) {
  try { const { stdout } = await execFileP(cmd, args); return stdout.split('\n')[0]; }
  catch (_) { return null; }
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${HOST}:${PORT}`);
  try {
    if (req.method === 'OPTIONS') return send(res, 200, { ok: true });

    if (req.method === 'GET' && url.pathname === '/health') {
      const [oll, ffmpeg] = await Promise.all([ollama.health(), cmdVersion('ffmpeg', ['-version'])]);
      const [voiceS, comfy, yt, stock, socialS] = await Promise.all([
        voice.voiceStatus().catch(e=>({error:String(e.message||e)})),
        imagegen.status().catch(e=>({reachable:false,error:String(e.message||e)})),
        Promise.resolve().then(()=>youtube.status()).catch(e=>({configured:false,error:String(e.message||e)})),
        Promise.resolve().then(()=>stockvideo.status()).catch(e=>({error:String(e.message||e)})),
        Promise.resolve().then(()=>social.status()).catch(e=>({error:String(e.message||e)}))]);
      return send(res, 200, { ok: true, service: 'myai', version: '2.4.1',
        ollama: oll, ffmpeg, voice: voiceS, comfyui: comfy, youtube: yt, stockVideo: stock, social: socialS, meta: meta.status(), audioLibrary: audiolib.status(),
        voiceStudio: await voicestudio.listEngines().catch(e=>({error:String(e.message||e)})),
        vision: await vision.status().catch(e=>({error:String(e.message||e)})),
        coding: coding.status(), autovideo: { jobs: autovideo.listJobs().length, running: autovideo.status().running }, unlimited: limits.audit(), editor: await editor.status().catch(e=>({ok:false,error:String(e.message||e)})), suggestionsDue: suggest.checkDue(),
        piper: voiceS.piper || null,
        whisper: voiceS.stt || null, pdf: voiceS.pdf || null,
        comfyCheckpoint: comfy ? { available: Boolean(comfy.checkpointAvailable), checkpoints: comfy.checkpoints || [],
          checkpointDir: comfy.checkpointDir || null, status: comfy.statusText || (typeof comfy.status === 'string' ? comfy.status : null) } : null,
        outputLibrary: (() => { try { const o = outputs.list(); return { total: o.total, counts: o.counts, latestAt: o.latestAt, ui: '/#output' }; } catch (_) { return null; } })(),
        platform: process.platform, node: process.version,
        note: oll.reachable ? 'Sab ready hai. Offline kaam karega.' : oll.setup });
    }

    if (req.method === 'POST' && url.pathname === '/chat') {
      const body = await readBody(req);
      if (!body.message) return send(res, 400, { error: 'message zaroori hai' });
      const health = await ollama.health();
      if (!health.reachable) return send(res, 503, { error: 'Ollama chal nahi raha', setup: health.setup });
      const reply = await ollama.chat(body.message, body.model || ollama.DEFAULT_MODEL);
      const store = load();
      store.history.push({ at: new Date().toISOString(), message: body.message, reply });
      save(store);
      return send(res, 200, { reply, model: body.model || ollama.DEFAULT_MODEL });
    }

    if (req.method === 'POST' && url.pathname === '/short') {
      const body = await readBody(req);
      const result = await createShort({ topic: body.topic, model: body.model || ollama.DEFAULT_MODEL,
        allowOnline: body.allowOnline !== false });
      let queueItem = null;
      if (body.addToQueue !== false) {
        const store = load();
        queueItem = { id: Date.now().toString(36), title: result.title, file: result.video,
          topic: result.topic, status: 'queued',
          scheduledAt: nextQueueSlot(store.queue).toISOString(), createdAt: new Date().toISOString() };
        store.queue.push(queueItem); save(store);
      }
      return send(res, 200, { ok: true, ...result, queueItem });
    }

    if (req.method === 'GET' && url.pathname === '/queue') {
      return send(res, 200, { queue: load().queue });
    }
    if (req.method === 'POST' && url.pathname === '/queue') {
      const body = await readBody(req);
      if (!body.title || !body.file) return send(res, 400, { error: 'title aur file zaroori hain' });
      const store = load();
      const item = { id: Date.now().toString(36), title: body.title, file: body.file,
        topic: body.topic || '', description: body.description||'', caption: body.caption||'', tags: body.tags||[], hashtags: body.hashtags||[], platforms: body.platforms||['youtube'], videoUrl: body.videoUrl||null, coverFile: body.coverFile||null, status: 'queued',
        scheduledAt: body.scheduledAt || nextQueueSlot(store.queue).toISOString(),
        createdAt: new Date().toISOString() };
      store.queue.push(item); save(store);
      return send(res, 200, { ok: true, item });
    }
    const statusMatch = url.pathname.match(/^\/queue\/([^/]+)\/status$/);
    if (req.method === 'POST' && statusMatch) {
      const body = await readBody(req);
      const store = load();
      const item = store.queue.find(q => q.id === statusMatch[1]);
      if (!item) return send(res, 404, { error: 'Queue item nahi mila' });
      item.status = body.status || item.status;
      if (body.url) item.url = body.url;
      save(store);
      return send(res, 200, { ok: true, item });
    }
    const uploadMatch = url.pathname.match(/^\/queue\/([^/]+)\/upload-youtube$/);
    if (req.method === 'POST' && uploadMatch) {
      const body = await readBody(req).catch(()=>({}));
      const store = load(); const item = store.queue.find(q=>q.id===uploadMatch[1]);
      if (!item) return send(res,404,{error:'Queue item nahi mila'});
      if (!item.file) return send(res,400,{error:'Is item ki video file abhi bani nahi hai (batch job hai)'});
      try {
        const out = await youtube.uploadVideo({ file:item.file, title:item.title,
          description: body.description||item.description||'', tags: body.tags||item.tags||[],
          privacyStatus: body.privacyStatus||item.privacyStatus||'private',
          publishAt: body.publishAt||item.scheduledAt||null,
          categoryId: item.categoryId, madeForKids: !!item.madeForKids });
        item.status = out.publishAt ? 'scheduled' : 'uploaded'; item.url=out.url; item.videoId=out.videoId;
        item.publishAt=out.publishAt||null; item.uploadedAt=new Date().toISOString(); save(store);
        return send(res,200,{ok:true,item,upload:out});
      } catch(e){ return errSend(res,e); }
    }

    // --- Cursor-like code features (suggestion only, apply extension me approval se) ---
    if (req.method === 'POST' && url.pathname === '/code/chat') {
      const body = await readBody(req);
      if (!body.question) return send(res, 400, { error: 'question zaroori hai' });
      return send(res, 200, await codeAi.codeChat(body));
    }
    if (req.method === 'POST' && url.pathname === '/code/edit') {
      const body = await readBody(req);
      if (!body.instruction) return send(res, 400, { error: 'instruction zaroori hai' });
      return send(res, 200, await codeAi.editCode(body));
    }
    if (req.method === 'POST' && url.pathname === '/code/complete') {
      const body = await readBody(req);
      return send(res, 200, await codeAi.completeCode(body));
    }
    if (req.method === 'POST' && url.pathname === '/code/agent-plan') {
      const body = await readBody(req);
      if (!body.task) return send(res, 400, { error: 'task zaroori hai' });
      return send(res, 200, await codeAi.agentPlan(body));
    }

    if (req.method === 'GET' && url.pathname === '/assets') {
      return send(res, 200, { assets: load().assets });
    }


    // --- 📁 Output library (UI me play/preview/download, manual folder nahi) ---
    if (req.method === 'GET' && url.pathname === '/output/list') {
      return send(res, 200, { ok: true, ...outputs.list({ type: url.searchParams.get('type') || 'all',
        q: url.searchParams.get('q') || '', date: url.searchParams.get('date') || '' }) });
    }
    const outFile = url.pathname.match(/^\/output\/file\/([^/]+)$/);
    if (req.method === 'GET' && outFile) return outputs.serve(req, res, decodeURIComponent(outFile[1]), url.searchParams.get('download') === '1');
    const outMeta = url.pathname.match(/^\/output\/meta\/([^/]+)$/);
    if (req.method === 'GET' && outMeta) { try { return send(res, 200, { ok: true, ...outputs.metadataFor(decodeURIComponent(outMeta[1])) }); } catch (e) { return errSend(res, e); } }
    if (req.method === 'POST' && url.pathname === '/output/bulk-delete') {
      const body = await readBody(req).catch(() => ({}));
      try { return send(res, 200, { ok: true, ...outputs.bulkRemove(body.ids,
        { confirm: body.confirm === true, permanent: body.permanent === true }) }); }
      catch (e) { return errSend(res, e); }
    }
    if (req.method === 'GET' && url.pathname === '/output/cleanup-preview') {
      return send(res, 200, { ok: true, ...outputs.cleanupPreview({
        olderThanDays: url.searchParams.get('days') || 0,
        type: url.searchParams.get('type') || 'all' }) });
    }
    if (req.method === 'POST' && url.pathname === '/output/cleanup') {
      const body = await readBody(req).catch(() => ({}));
      try { return send(res, 200, { ok: true, ...outputs.cleanup({
        olderThanDays: body.olderThanDays || body.days || 0, type: body.type || 'all',
        confirm: body.confirm === true, permanent: body.permanent === true }) }); }
      catch (e) { return errSend(res, e); }
    }
    if (req.method === 'GET' && url.pathname === '/output/trash') {
      return send(res, 200, { ok: true, ...outputs.listTrash() });
    }
    if (req.method === 'POST' && url.pathname === '/output/trash/restore') {
      const body = await readBody(req).catch(() => ({}));
      try { return send(res, 200, { ok: true, ...outputs.restore(body.trashId) }); }
      catch (e) { return errSend(res, e); }
    }
    if (req.method === 'POST' && url.pathname === '/output/trash/empty') {
      const body = await readBody(req).catch(() => ({}));
      try { return send(res, 200, { ok: true, ...outputs.emptyTrash({ confirm: body.confirm === true }) }); }
      catch (e) { return errSend(res, e); }
    }
    const trashDel = url.pathname.match(/^\/output\/trash\/([^/]+)$/);
    if (req.method === 'DELETE' && trashDel) {
      const body = await readBody(req).catch(() => ({}));
      try { return send(res, 200, { ok: true, ...outputs.deleteTrashItem(decodeURIComponent(trashDel[1]),
        { confirm: body.confirm === true || url.searchParams.get('confirm') === '1' }) }); }
      catch (e) { return errSend(res, e); }
    }
    const outDel = url.pathname.match(/^\/output\/([^/]+)$/);
    if (req.method === 'DELETE' && outDel && !['list', 'trash', 'bulk-delete', 'cleanup', 'cleanup-preview'].includes(outDel[1])) {
      const body = await readBody(req).catch(() => ({}));
      try { return send(res, 200, { ok: true, ...outputs.remove(decodeURIComponent(outDel[1]),
        { confirm: body.confirm === true || url.searchParams.get('confirm') === '1',
          permanent: body.permanent === true || url.searchParams.get('permanent') === '1' }) }); }
      catch (e) { return errSend(res, e); }
    }
    if (req.method === 'POST' && url.pathname === '/output/open-finder') {
      const body = await readBody(req);
      try { return send(res, 200, { ok: true, ...await outputs.openInFinder(body.id || null, { approved: body.approved === true }) }); }
      catch (e) { return errSend(res, e); }
    }
    if (req.method === 'POST' && url.pathname === '/voice/test') {
      const body = await readBody(req).catch(() => ({}));
      try { return send(res, 200, await piperLib.testVoice(body.text)); }
      catch (e) { return send(res, 503, { ok: false, error: String(e.message || e), install: e.install || null, piper: await piperLib.detect().catch(() => null) }); }
    }
    if (req.method === 'GET' && url.pathname === '/voice/piper') return send(res, 200, await piperLib.detect(true));

    // --- Standalone web app (bina VS Code/Antigravity) ---
    if (req.method === 'GET' && (url.pathname === '/' || url.pathname === '/app')) {
      const html = fs.readFileSync(path.join(ROOT, 'web', 'index.html'));
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }); return res.end(html);
    }
    if (req.method === 'GET' && url.pathname === '/manifest.json') {
      return send(res, 200, { name: 'myai', short_name: 'myai', start_url: '/',
        display: 'standalone', background_color: '#111827', theme_color: '#f59e0b', icons: [] });
    }
    // --- Tasks (approval ke bina kuch nahi hota) ---
    if (req.method === 'POST' && url.pathname === '/tasks/plan') {
      const body = await readBody(req);
      if (!body.task) return send(res, 400, { error: 'task zaroori hai' });
      return send(res, 200, { ok: true, task: await tasks.planTask(body.task, body.model) });
    }
    if (req.method === 'GET' && url.pathname === '/tasks') {
      return send(res, 200, { tasks: tasks.listTasks() });
    }
    const taskApply = url.pathname.match(/^\/tasks\/([^/]+)\/apply$/);
    if (req.method === 'POST' && taskApply) {
      const body = await readBody(req);
      try { return send(res, 200, { ok: true, ...(await tasks.applyTask(taskApply[1], body)) }); }
      catch (e) { return send(res, 400, { error: String(e.message || e) }); }
    }
    // --- Voice chat (offline STT/TTS) ---
    if (req.method === 'GET' && url.pathname === '/voice/status') {
      return send(res, 200, await voice.voiceStatus());
    }
    if (req.method === 'POST' && url.pathname === '/voice/transcribe') {
      const raw = await readRaw(req);
      const file = extractMultipartFile(raw, req.headers['content-type']);
      const audio = file ? file.data : raw;
      const mime = file ? file.mime : (req.headers['content-type'] || 'audio/webm');
      if (!audio.length) return send(res, 400, { error: 'audio nahi mila' });
      try { return send(res, 200, { ok: true, ...(await voice.transcribe(audio, mime)) }); }
      catch (e) { return send(res, 503, { error: String(e.message || e), install: e.install || voice.INSTALL_HINTS.stt }); }
    }
    if (req.method === 'POST' && url.pathname === '/voice/speak') {
      const body = await readBody(req);
      try {
        const out = await voice.speak(body.text);
        res.writeHead(200, { 'Content-Type': out.mime, 'X-Myai-Tts-Engine': out.engine,
          'Access-Control-Allow-Origin': '*' });
        return res.end(out.audio);
      } catch (e) { return send(res, 503, { error: String(e.message || e), install: e.install || voice.INSTALL_HINTS.tts }); }
    }
    if (req.method === 'POST' && url.pathname === '/voice/chat') {
      // Ek hi call: audio -> transcript -> Ollama jawab -> text (+TTS alag /voice/speak se)
      const raw = await readRaw(req);
      const file = extractMultipartFile(raw, req.headers['content-type']);
      try {
        const t = await voice.transcribe(file ? file.data : raw, file ? file.mime : 'audio/webm');
        const health = await ollama.health();
        if (!health.reachable) return send(res, 503, { transcript: t.text, error: 'Ollama chal nahi raha', setup: health.setup });
        const reply = await ollama.chat(t.text);
        return send(res, 200, { ok: true, transcript: t.text, reply });
      } catch (e) { return send(res, 503, { error: String(e.message || e), install: e.install || null }); }
    }


    // --- All phases: RAG / Image / Post / Video / Stock / Social / Batch ---
    try {
      if (req.method==='POST' && url.pathname==='/rag/ingest'){ const b=await readBody(req); return send(res,200,{ok:true,...await rag.ingest(b)}); }
      if (req.method==='POST' && url.pathname==='/rag/chat'){ const b=await readBody(req); const r=await rag.chatWithSources(b); return send(res,r.ok===false?(r.status||503):200,r); }
      if (req.method==='GET' && url.pathname==='/rag/docs') return send(res,200,{docs:rag.listDocs()});
      if (req.method==='GET' && url.pathname==='/image/status') return send(res,200,await imagegen.status());
      if (req.method==='POST' && url.pathname==='/image/generate'){ const b=await readBody(req); const r=await imagegen.generateImage(b); return send(res,r.ok===false?(r.status||503):200,r); }
      if (req.method==='POST' && url.pathname==='/post/create'){ const b=await readBody(req); const r=(b.formats||b.themes)?await post.createBatch(b):await post.createPost(b); return send(res,200,{ok:true,...(Array.isArray(r)?{posts:r}:r)}); }
      if (req.method==='GET' && url.pathname==='/stock-video/status') return send(res,200,stockvideo.status());
      if (req.method==='GET' && url.pathname==='/stock-video/search') return send(res,200,await stockvideo.searchStockVideos({query:url.searchParams.get('q')||'',source:url.searchParams.get('source')||'auto',orientation:url.searchParams.get('orientation')||'portrait'}));
      if (req.method==='GET' && url.pathname==='/stock-video/cache') return send(res,200,{items:stockvideo.listCachedStockVideos(url.searchParams.get('q')||'')});
      if (req.method==='POST' && url.pathname==='/stock-video/get'){ const b=await readBody(req); return send(res,200,{ok:true,...await stockvideo.getStockVideo(b)}); }
      if (req.method==='GET' && url.pathname==='/video/formats') return send(res,200,{formats:video.FORMATS,durations:video.DURATION_PRESETS});
      if (req.method==='POST' && url.pathname==='/video/build'){ const b=await readBody(req); return send(res,200,{ok:true,job:await video.buildVideo(b)}); }
      if (req.method==='GET' && url.pathname==='/video/jobs') return send(res,200,{jobs:video.listJobs()});
      const vjob=url.pathname.match(/^\/video\/jobs\/([^/]+)(\/retry)?$/);
      if (vjob && req.method==='GET' && !vjob[2]) return send(res,200,{job:video.getJob(vjob[1])});
      if (vjob && req.method==='POST' && vjob[2]) return send(res,200,{ok:true,job:await video.retryJob(vjob[1])});
      if (req.method==='GET' && url.pathname==='/video/comfy/status') return send(res,200,await video.comfyStatus());
      if (req.method==='POST' && url.pathname==='/video/comfy'){ const b=await readBody(req); return send(res,200,{ok:true,...await video.submitComfyVideo(b)}); }
      if (req.method==='GET' && url.pathname==='/youtube/status') return send(res,200,youtube.status());
      if (req.method==='GET' && url.pathname==='/youtube/auth-url') return send(res,200,{url:youtube.buildAuthUrl()});
      if (req.method==='GET' && url.pathname==='/oauth/youtube/callback'){
        const code=url.searchParams.get('code'); if(!code) return send(res,400,{error:'code nahi mila'});
        await youtube.exchangeCode(code);
        res.writeHead(200,{'Content-Type':'text/html; charset=utf-8'});
        return res.end('<h2>✅ myai YouTube se connect ho gaya</h2><p>Ye tab band kar do, myai Queue tab par wapas jao.</p>');
      }
      const ytst=url.pathname.match(/^\/youtube\/video\/([^/]+)\/status$/);
      if (req.method==='GET' && ytst) return send(res,200,await youtube.getVideoStatus(ytst[1]));
      if (req.method==='GET' && url.pathname==='/social/status') return send(res,200,social.status());
      if (req.method==='POST' && url.pathname==='/social/publish'){ const b=await readBody(req); return send(res,200,{ok:true,...await social.publishSocial(b)}); }
      if (req.method==='POST' && url.pathname==='/social/caption-pack'){ const b=await readBody(req); return send(res,200,{ok:true,...await social.exportCaptionPack(b)}); }

      // --- v1.1: Meta IG/FB, Live moving video, Audio library, Voice studio, Vision ---
      if (req.method==='GET' && url.pathname==='/meta/status') return send(res,200,meta.status());
      if (req.method==='POST' && url.pathname==='/meta/check-token'){ const b=await readBody(req).catch(()=>({})); return send(res,200,await meta.checkToken(b)); }
      if (req.method==='POST' && url.pathname==='/meta/exchange-token'){ const b=await readBody(req); return send(res,200,{ok:true,...await meta.exchangeLongLivedToken(b.token||b.shortToken)}); }
      if (req.method==='POST' && url.pathname==='/meta/discover'){ const b=await readBody(req).catch(()=>({})); return send(res,200,{ok:true,...await meta.discoverAccounts(b)}); }
      if (req.method==='POST' && url.pathname==='/meta/page-token'){ const b=await readBody(req); return send(res,200,{ok:true,...await meta.getPageAccessToken(b.pageId)}); }
      if (req.method==='POST' && url.pathname==='/meta/publish'){ const b=await readBody(req); return send(res,200,{ok:true,...await meta.publishMeta(b)}); }
      if (req.method==='GET' && url.pathname==='/meta/ig-limit') return send(res,200,await meta.checkInstagramPublishingLimit());
      if (req.method==='POST' && url.pathname==='/video/live/plan'){ const b=await readBody(req); const scenes=await livevideo.planScenes(b); return send(res,200,{ok:true,scenes,source:scenes.source||null,notes:scenes.notes||[]}); }
      if (req.method==='POST' && url.pathname==='/video/live'){ const b=await readBody(req);
        if (b.musicTrackId && !b.musicFile){ const t=audiolib.getTrack(b.musicTrackId); if(t) b.musicFile=t.absFile||t.file; }
        const job=await livevideo.buildLiveVideo(b);
        let queueItem=null;
        if (b.addToQueue){ const store=load(); queueItem={id:Date.now().toString(36),title:(job.suggestions&&job.suggestions.title)||b.title||b.topic||'Live video',file:job.output,description:((job.suggestions&&job.suggestions.description)||'')+(b.musicTrackId?'\n\n'+audiolib.attributionText([b.musicTrackId]):''),tags:(job.suggestions&&job.suggestions.tags)||[],platforms:b.platforms||['youtube'],status:'queued',scheduledAt:nextQueueSlot(store.queue).toISOString(),createdAt:new Date().toISOString()}; store.queue.push(queueItem); save(store); }
        return send(res,200,{ok:true,job,queueItem}); }
      if (req.method==='GET' && url.pathname==='/video/live/jobs') return send(res,200,{jobs:livevideo.listLiveJobs(),modes:livevideo.MODES});
      if (req.method==='GET' && url.pathname==='/audio/status') return send(res,200,audiolib.status());
      if (req.method==='GET' && url.pathname==='/audio/library') return send(res,200,{tracks:audiolib.listLibrary({query:url.searchParams.get('q')||'',type:url.searchParams.get('type')||undefined})});
      if (req.method==='GET' && url.pathname==='/audio/search') return send(res,200,{results:await audiolib.searchOpenverseAudio({query:url.searchParams.get('q')||'',type:url.searchParams.get('type')||undefined})});
      if (req.method==='POST' && url.pathname==='/audio/download'){ const b=await readBody(req); return send(res,200,{ok:true,...await audiolib.downloadTrack(b.item||b,{allowRisky:!!b.allowRisky})}); }
      if (req.method==='POST' && url.pathname==='/audio/import'){ const b=await readBody(req); return send(res,200,{ok:true,track:await audiolib.importLocalFile(b)}); }
      if (req.method==='GET' && url.pathname==='/audio/import-folder') return send(res,200,{files:audiolib.listImportFolder()});
      const audioDel=url.pathname.match(/^\/audio\/library\/([^/]+)$/);
      if (req.method==='DELETE' && audioDel) return send(res,200,{ok:true,...audiolib.deleteTrack(decodeURIComponent(audioDel[1]))});
      if (req.method==='POST' && url.pathname==='/audio/mix'){ const b=await readBody(req); return send(res,200,{ok:true,...await audiolib.mixAudio(b)}); }
      if (req.method==='GET' && url.pathname==='/voice/studio/engines') return send(res,200,{engines:await voicestudio.listEngines(),defaultEngine:voicestudio.DEFAULT_ENGINE,requiredAttestation:voicestudio.REQUIRED_ATTESTATION});
      if (req.method==='GET' && url.pathname==='/voice/studio/voices') return send(res,200,{voices:await voicestudio.listVoices(url.searchParams.get('engine')||undefined)});
      if (req.method==='POST' && url.pathname==='/voice/studio/synthesize'){ const b=await readBody(req); return send(res,200,{ok:true,...await voicestudio.synthesize(b)}); }
      if (req.method==='POST' && url.pathname==='/voice/studio/preview'){ const b=await readBody(req).catch(()=>({})); return send(res,200,{ok:true,...await voicestudio.preview(b)}); }
      if (req.method==='GET' && url.pathname==='/voice/studio/clones') return send(res,200,{profiles:voicestudio.listCloneProfiles(),requiredAttestation:voicestudio.REQUIRED_ATTESTATION});
      if (req.method==='POST' && url.pathname==='/voice/studio/clones'){ const b=await readBody(req); return send(res,200,{ok:true,profile:await voicestudio.createCloneProfile(b)}); }
      const cloneDel=url.pathname.match(/^\/voice\/studio\/clones\/([^/]+)$/);
      if (req.method==='DELETE' && cloneDel) return send(res,200,{ok:true,...voicestudio.deleteCloneProfile(decodeURIComponent(cloneDel[1]))});
      if (req.method==='GET' && url.pathname==='/vision/status') return send(res,200,await vision.status());
      if (req.method==='POST' && url.pathname==='/vision/analyze'){ const b=await readBody(req); return send(res,200,await vision.analyzeImage(b)); }
      if (req.method==='POST' && url.pathname==='/vision/video'){ const b=await readBody(req); return send(res,200,await vision.analyzeVideoFrames(b)); }
      if (req.method==='POST' && url.pathname==='/vision/screenshot-error'){ const b=await readBody(req); return send(res,200,await vision.screenshotError(b)); }
// --- v1.2: Coding agent (jo bolo vo karega, approval ke saath) ---
      if (req.method==='GET' && url.pathname==='/code/status') return send(res,200,{ok:true,...coding.status()});
      if (req.method==='GET' && url.pathname==='/code/projects') return send(res,200,{projects:coding.listProjects()});
      if (req.method==='POST' && url.pathname==='/code/agent/plan'){ const b=await readBody(req); return send(res,200,{ok:true,session:await coding.agentPlan(b)}); }
      if (req.method==='POST' && url.pathname==='/code/design'){ const b=await readBody(req); return send(res,200,{ok:true,session:await coding.designPlan(b)}); }
      if (req.method==='POST' && url.pathname==='/code/design/iterate'){ const b=await readBody(req); return send(res,200,{ok:true,session:await coding.designIterate(b)}); }
      if (req.method==='POST' && url.pathname==='/code/scaffold'){ const b=await readBody(req); return send(res,200,{ok:true,session:await coding.scaffoldPlan(b)}); }
      if (req.method==='POST' && url.pathname==='/code/fix'){ const b=await readBody(req); return send(res,200,{ok:true,...await coding.fixError(b)}); }
      if (req.method==='POST' && url.pathname==='/code/review'){ const b=await readBody(req); return send(res,200,{ok:true,...await coding.reviewProject(b)}); }
      if (req.method==='GET' && url.pathname==='/code/search') return send(res,200,{hits:coding.searchProject(url.searchParams.get('project')||'', url.searchParams.get('q')||'')});
      if (req.method==='GET' && url.pathname==='/code/sessions') return send(res,200,{sessions:coding.listSessions()});
// --- v1.3: Dependency manager (nayi library sirf approval ke baad install) ---
      if (req.method==='GET' && url.pathname==='/code/deps/status') return send(res,200,{ok:true,...deps.status(url.searchParams.get('project')||undefined, url.searchParams.get('workspaceRoot')||undefined)});
      if (req.method==='GET' && url.pathname==='/code/deps') return send(res,200,{ok:true,...deps.listRequests(url.searchParams.get('project')||undefined)});
      if (req.method==='POST' && url.pathname==='/code/deps/scan'){ const b=await readBody(req); return send(res,200,{ok:true,...deps.scanProject(b.project||'my-project', b.files, b.workspaceRoot)}); }
      if (req.method==='POST' && url.pathname==='/code/deps/detect'){ const b=await readBody(req); return send(res,200,{ok:true,proposals:deps.detectAndPropose({project:b.project||'my-project',errorText:b.errorText,files:b.files,instruction:b.instruction})}); }
      if (req.method==='POST' && url.pathname==='/code/deps/propose'){ const b=await readBody(req); return send(res,200,{ok:true,proposal:deps.makeProposal(b)}); }
      if (req.method==='POST' && url.pathname==='/code/deps/install'){ const b=await readBody(req); return send(res,200,{ok:true,...await deps.install(b)}); }
      if (req.method==='POST' && url.pathname==='/code/deps/uninstall'){ const b=await readBody(req); return send(res,200,{ok:true,...await deps.uninstall(b)}); }
      if (req.method==='POST' && url.pathname==='/code/deps/retry-queued'){ const b=await readBody(req); return send(res,200,{ok:true,...await deps.retryQueued(b)}); }
      const depReq=url.pathname.match(/^\/code\/deps\/([^/]+)\/reject$/);
      if (depReq && req.method==='POST'){ const b=await readBody(req).catch(()=>({})); return send(res,200,{ok:true,...deps.reject(depReq[1], b.reason)}); }
      const csess=url.pathname.match(/^\/code\/sessions\/([^/]+)(\/(apply|run|stop))?$/);
      if (csess && req.method==='GET' && !csess[2]) return send(res,200,{session:coding.getSession(csess[1])});
      if (csess && req.method==='POST' && csess[3]==='apply'){ const b=await readBody(req); return send(res,200,{ok:true,...await coding.applySession(csess[1],b)}); }
      if (csess && req.method==='POST' && csess[3]==='run'){ const b=await readBody(req); return send(res,200,{ok:true,...await coding.runSession(csess[1],b)}); }
      if (csess && req.method==='POST' && csess[3]==='stop'){ await readBody(req).catch(()=>({})); return send(res,200,{ok:true,session:coding.stopSession(csess[1])}); }
      const prev=url.pathname.match(/^\/preview\/([^/]+)\/(.+)$/);
      if (req.method==='GET' && prev){
        const f=coding.previewFile(decodeURIComponent(prev[1]), decodeURIComponent(prev[2]));
        if(!f) return send(res,404,{error:'Preview file nahi mili — pehle layout approve karke banao'});
        res.writeHead(200,{'Content-Type':f.mime,'Cache-Control':'no-store'}); return res.end(f.data);
      }

// --- v1.4: Video Editor studio + self-improvement suggestions ---
      if (req.method==='GET' && url.pathname==='/editor/status') return send(res,200,await editor.status());
      if (req.method==='GET' && url.pathname==='/editor/projects') return send(res,200,{projects:editor.loadProjects()});
      if (req.method==='POST' && url.pathname==='/editor/projects'){ const b=await readBody(req); return send(res,200,{ok:true,project:editor.saveProject(b.project||b)}); }
      if (req.method==='GET' && url.pathname==='/editor/assets') return send(res,200,{assets:editor.listAssets()});
      if (req.method==='POST' && url.pathname==='/editor/import'){ const b=await readBody(req); return send(res,200,{ok:true,asset:await editor.importAsset(b)}); }
      if (req.method==='POST' && url.pathname==='/editor/upload'){
        const raw=await readRaw(req, 500e6);
        const name=url.searchParams.get('name')||'clip.mp4';
        return send(res,200,{ok:true,asset:await editor.importAsset({base64:raw.toString('base64'),name})});
      }
      if (req.method==='POST' && url.pathname==='/editor/probe'){ const b=await readBody(req); return send(res,200,{ok:true,...await editor.probe(b.file||b.src)}); }
      if (req.method==='POST' && url.pathname==='/editor/timeline'){ const b=await readBody(req);
        const proj=editor.timelineOp(b.project, b.op);
        return send(res,200,{ok:true,project:b.save===false?proj:editor.saveProject(proj),duration:await editor.projectDuration(proj).catch(()=>null)}); }
      if (req.method==='POST' && url.pathname==='/editor/render'){ const b=await readBody(req);
        const proj=b.projectId?editor.getProject(b.projectId):b.project;
        const out=await editor.renderProject(proj,{preset:b.preset,crf:b.crf,codec:b.codec});
        let queueItem=null;
        if (b.addToQueue){ const store=load(); queueItem={id:Date.now().toString(36),title:b.title||out.name,file:out.file,
          description:b.description||'',tags:b.tags||[],platforms:b.platforms||['youtube','facebook','instagram'],
          status:'queued',scheduledAt:nextQueueSlot(store.queue).toISOString(),createdAt:new Date().toISOString()};
          store.queue.push(queueItem); save(store); }
        return send(res,200,{ok:true,...out,queueItem}); }
      if (req.method==='POST' && url.pathname==='/editor/preview'){ const b=await readBody(req);
        return send(res,200,{ok:true,...await editor.previewProject(b.projectId?editor.getProject(b.projectId):b.project)}); }
      if (req.method==='POST' && url.pathname==='/editor/batch-export'){ const b=await readBody(req);
        return send(res,200,await editor.batchExport(b.projectId?editor.getProject(b.projectId):b.project,b.presets)); }
      if (req.method==='POST' && url.pathname==='/editor/scenes'){ const b=await readBody(req); return send(res,200,{ok:true,...await editor.sceneDetect(b.file,b.threshold)}); }
      if (req.method==='POST' && url.pathname==='/editor/silence'){ const b=await readBody(req);
        return send(res,200,{ok:true,...(b.remove?await editor.removeSilence(b.file,b):await editor.silenceDetect(b.file,b.noiseDb,b.minSilence))}); }
      if (req.method==='POST' && url.pathname==='/editor/auto-short'){ const b=await readBody(req); return send(res,200,{ok:true,...await editor.autoShort(b.file,b)}); }
      if (req.method==='POST' && url.pathname==='/editor/captions'){ const b=await readBody(req); return send(res,200,await editor.autoCaptions(b.file,b)); }
      if (req.method==='POST' && url.pathname==='/editor/thumbnail'){ const b=await readBody(req); return send(res,200,await editor.thumbnail(b.file,b)); }
      if (req.method==='POST' && url.pathname==='/editor/upscale'){ const b=await readBody(req); return send(res,200,await editor.upscale(b.file,b)); }
      if (req.method==='POST' && url.pathname==='/editor/remove-bg'){ const b=await readBody(req); return send(res,200,await editor.removeBackground(b.file,b)); }
      if (req.method==='POST' && url.pathname==='/editor/nl/plan'){ const b=await readBody(req);
        return send(res,200,{ok:true,plan:await editor.nlPlan(b.instruction,b.project)}); }
      if (req.method==='POST' && url.pathname==='/editor/nl/apply'){ const b=await readBody(req);
        return send(res,200,await editor.nlApply(b.project,b.plan,{approved:!!b.approved})); }
      const edProj=url.pathname.match(/^\/editor\/projects\/([^/]+)$/);
      if (edProj && req.method==='GET') return send(res,200,{project:editor.getProject(edProj[1])});
      if (edProj && req.method==='DELETE') return send(res,200,{ok:true,...editor.deleteProject(edProj[1])});
      if (req.method==='GET' && url.pathname==='/suggest/status') return send(res,200,{ok:true,...suggest.checkDue(),settings:suggest.getSettings()});
      if (req.method==='POST' && url.pathname==='/suggest/settings'){ const b=await readBody(req); return send(res,200,{ok:true,settings:suggest.saveSettings(b)}); }
      if (req.method==='POST' && url.pathname==='/suggest/online-check'){ await readBody(req).catch(()=>({}));
        const online=await suggest.onlineCheck();
        suggest.saveSettings({lastRun:new Date().toISOString()});
        return send(res,200,{ok:true,online,selfCheck:await suggest.selfCheck(),...suggest.suggestions(online)}); }
      if (req.method==='GET' && url.pathname==='/suggest/self-check') return send(res,200,{ok:true,...await suggest.selfCheck()});
      if (req.method==='GET' && url.pathname==='/suggest') return send(res,200,{ok:true,...suggest.suggestions()});
      if (req.method==='POST' && url.pathname==='/suggest/implement'){ const b=await readBody(req);
        return send(res,200,await suggest.implement(b.suggestion,{project:b.project})); }
      // --- v1.5: Script-to-Video AUTO + unlimited self-hosted ---
      if (req.method==='GET' && url.pathname==='/limits/audit') return send(res,200,limits.audit());
      if (req.method==='GET' && url.pathname==='/unlimited/status') return send(res,200,limits.audit());
      if (req.method==='GET' && url.pathname==='/video/auto/status') return send(res,200,autovideo.status());
      if (req.method==='GET' && url.pathname==='/video/auto/jobs') return send(res,200,{jobs:autovideo.listJobs()});
      if (req.method==='POST' && url.pathname==='/video/auto'){ const b=await readBody(req);
        const job=await autovideo.startAutoVideo(b); return send(res,b.wait?200:202,{ok:true,job}); }
      if (req.method==='POST' && url.pathname==='/video/auto/batch'){ const b=await readBody(req);
        const batch=await autovideo.startBatch(b); return send(res,b.wait?200:202,{ok:true,batch,jobs:batch.jobIds.map(id=>autovideo.getJob(id))}); }
      const autoJob=url.pathname.match(/^\/video\/auto\/jobs\/([^/]+)(\/(retry|retry-scene))?$/);
      if (autoJob && req.method==='GET' && !autoJob[2]){ const job=autovideo.getJob(autoJob[1]);
        return job?send(res,200,{ok:true,job}):send(res,404,{error:'Auto video job nahi mila'}); }
      if (autoJob && req.method==='POST' && autoJob[2]){ const b=await readBody(req).catch(()=>({}));
        if (autoJob[3]==='retry-scene' && b.sceneIndex==null) return send(res,400,{error:'sceneIndex zaroori hai (0 se shuru)'});
        const job=await autovideo.retryJob(autoJob[1],{...b,retrySceneIndex:autoJob[3]==='retry-scene'?Number(b.sceneIndex):b.retrySceneIndex});
        return send(res,b.wait?200:202,{ok:true,job}); }

      // --- v2.0: Coding IDE + Studio Pro + Model/Audio Manager ---
      if (req.method==='POST' && url.pathname==='/ide/index'){ const b=await readBody(req); return send(res,200,{ok:true,...ide.projectIndex(b.root||ROOT)}); }
      if (req.method==='POST' && url.pathname==='/ide/security'){ const b=await readBody(req); return send(res,200,{ok:true,...ide.securityScan(b.root||ROOT)}); }
      if (req.method==='POST' && url.pathname==='/ide/git'){ const b=await readBody(req); return send(res,200,{ok:true,result:await ide.gitAssistant(b.root||ROOT,b.action||'status',b)}); }
      if (req.method==='POST' && url.pathname==='/ide/api'){ const b=await readBody(req); return send(res,200,{ok:true,result:await ide.apiStudio(b)}); }
      if (req.method==='POST' && url.pathname==='/ide/database'){ const b=await readBody(req); return send(res,200,{ok:true,result:await ide.databaseAssistant(b)}); }
      if (req.method==='GET' && url.pathname==='/ide/xampp') return send(res,200,{ok:true,...ide.xamppDetect()});
      if (req.method==='POST' && url.pathname==='/ide/artisan'){ const b=await readBody(req); return send(res,200,{ok:true,result:await ide.artisanAssistant(b.command,b)}); }
      if (req.method==='POST' && url.pathname==='/ide/deploy'){ const b=await readBody(req); return send(res,200,{ok:true,...ide.deploymentPlan(b.type||'hostinger-laravel')}); }
      if (req.method==='POST' && url.pathname==='/ide/test-gen'){ const b=await readBody(req); return send(res,200,{ok:true,result:ide.testGenerator(b.root||ROOT,b.file,b)}); }
      if (req.method==='POST' && url.pathname==='/ide/optimize'){ const b=await readBody(req); return send(res,200,{ok:true,result:ide.optimizeHints(b.file,b.content)}); }
      if (req.method==='POST' && url.pathname==='/ide/screenshot-code'){ const b=await readBody(req); return send(res,200,{ok:true,result:ide.screenshotToCodePlan(b)}); }
      if (req.method==='POST' && url.pathname==='/studio/storyboard'){ const b=await readBody(req); return send(res,200,{ok:true,...studiopro.storyboard(b.script||b.text||'',b)}); }
      if (req.method==='POST' && url.pathname==='/studio/long-to-shorts'){ const b=await readBody(req); return send(res,200,{ok:true,result:await studiopro.longToShorts(b.file||b.input,b)}); }
      if (req.method==='POST' && url.pathname==='/studio/image-edit'){ const b=await readBody(req); return send(res,200,{ok:true,result:await studiopro.imageEdit(b.file||b.input,b.op||'upscale',b)}); }
      if (req.method==='GET' && url.pathname==='/studio/social-sizes') return send(res,200,{ok:true,sizes:studiopro.socialSizes()});
      if (req.method==='POST' && url.pathname==='/studio/poster'){ const b=await readBody(req); return send(res,200,{ok:true,result:await studiopro.generatePoster(b)}); }
      if (req.method==='POST' && url.pathname==='/studio/carousel'){ const b=await readBody(req); return send(res,200,{ok:true,result:await studiopro.generateCarousel(b)}); }
      if (req.method==='POST' && url.pathname==='/studio/brand-kit'){ const b=await readBody(req); return send(res,200,{ok:true,result:b.action==='list'?studiopro.listBrandKits():b.action==='load'?studiopro.loadBrandKit(b.name):studiopro.saveBrandKit(b)}); }
      if (req.method==='POST' && url.pathname==='/studio/beat'){ const b=await readBody(req); return send(res,200,{ok:true,result:await studiopro.beatDetect(b.file)}); }
      if (req.method==='GET' && url.pathname==='/models') return send(res,200,{ok:true,...await modelmanager.listModels(),resources:modelmanager.systemResources(),offline:await modelmanager.offlineDetect()});
      if (req.method==='POST' && url.pathname==='/models/select'){ const b=await readBody(req); return send(res,200,{ok:true,result:await modelmanager.ramAwareSelect(b.task||'chat')}); }
      if (req.method==='POST' && url.pathname==='/models/benchmark'){ const b=await readBody(req); return send(res,200,{ok:true,result:await modelmanager.benchmark(b.model)}); }
      if (req.method==='POST' && url.pathname==='/models/pull'){ const b=await readBody(req); return send(res,200,{ok:true,result:await modelmanager.pullModel(b.model,!!b.approved)}); }
      if (req.method==='POST' && url.pathname==='/models/remove'){ const b=await readBody(req); return send(res,200,{ok:true,result:await modelmanager.removeModel(b.model,!!b.approved)}); }
      if (req.method==='POST' && url.pathname==='/models/unload'){ const b=await readBody(req); return send(res,200,{ok:true,result:await modelmanager.unloadModel(b.model)}); }
      if (req.method==='POST' && url.pathname==='/models/cache'){ const b=await readBody(req).catch(()=>({})); return send(res,200,{ok:true,result:await modelmanager.cacheManager(b)}); }
      if (req.method==='POST' && url.pathname==='/models/ssd'){ const b=await readBody(req); return send(res,200,{ok:true,result:b.path?modelmanager.setExternalSsd(b.path):modelmanager.getExternalSsd()}); }
      if (req.method==='POST' && url.pathname==='/audio/enhance'){ const b=await readBody(req); return send(res,200,{ok:true,result:await audiopro.audioEnhance(b.file,b)}); }
      if (req.method==='POST' && url.pathname==='/audio/extract'){ const b=await readBody(req); return send(res,200,{ok:true,result:await audiopro.extractAudio(b.file,b)}); }
      if (req.method==='POST' && url.pathname==='/audio/transcribe'){ const b=await readBody(req); return send(res,200,{ok:true,result:await audiopro.transcribe(b.file,b)}); }
      if (req.method==='POST' && url.pathname==='/audio/tts-plan'){ const b=await readBody(req); return send(res,200,{ok:true,result:await audiopro.ttsPlan(b.lang||'hi')}); }
      if (req.method==='POST' && url.pathname==='/audio/ducking'){ const b=await readBody(req); return send(res,200,{ok:true,result:await audiopro.duckingMix(b)}); }
      if (req.method==='GET' && url.pathname==='/templates') return send(res,200,{templates:batch.listTemplates()});
      if (req.method==='POST' && url.pathname==='/batch'){ const b=await readBody(req); return send(res,200,{ok:true,batch:batch.createBatch(b)}); }
      const qretry=url.pathname.match(/^\/queue\/([^/]+)\/retry$/);
      if (req.method==='POST' && qretry) return send(res,200,{ok:true,item:batch.retryItem(qretry[1])});
      if (req.method==='POST' && url.pathname==='/queue/worker/run-once'){
        const worker=require('./queue-worker'); return send(res,200,{ok:true,...await worker.runOnce({})});
      }
    } catch(e){ return errSend(res,e); }

    return send(res, 404, { error: 'Endpoint nahi mila — backend purana ho sakta hai. Stop MyAI phir MyAI double-click karke restart karo.', version: '2.4.1', endpoints: ['GET / (web app)', 'GET /health', 'POST /chat', 'POST /tasks/plan', 'GET /tasks', 'POST /voice/transcribe', 'POST /voice/speak', 'GET /voice/status', 'POST /short', 'GET /queue', 'POST /queue', 'GET /assets','POST /rag/ingest','POST /rag/chat','GET /image/status','POST /image/generate','POST /post/create','POST /video/build','GET /youtube/status','POST /batch'] });
  } catch (e) {
    return send(res, 500, { error: String(e.message || e) });
  }
});

if (require.main === module) {
  for (const d of ['data', 'data/assets', 'cache/assets', 'cache/stock-video', 'cache/audio-library', 'cache/audio-import', 'cache/voice-profiles', 'assets/generated', 'output', 'output/posts', 'queue', 'models', 'workspace']) {
    fs.mkdirSync(path.join(ROOT, d), { recursive: true });
  }
  server.listen(PORT, HOST, () => {
    console.log(`myai backend: http://${HOST}:${PORT}`);
    console.log('Health check: curl http://127.0.0.1:' + PORT + '/health');
  });
}
module.exports = server;
