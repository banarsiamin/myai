'use strict';
/**
 * myai RAG — apne documents (TXT/MD/PDF) se sawal-jawab, poora offline.
 * Embeddings: Ollama nomic-embed-text (/api/embeddings). Vector store: data/rag.json
 * (plain JSON, zero npm deps — MacBook Air M4 16GB ke liye kaafi hai, hazaaron chunks tak).
 * Embeddings na mile (Ollama band / model pull nahi) to keyword search fallback,
 * result me mode:'keyword-fallback' saaf label hota hai — chupchaap galat daawa nahi.
 *
 * Parent (server.js) ko wire karna hai:
 *   POST /rag/ingest  {name?, text?} | {name?, filePath} | {name, base64}   -> ingest()
 *   POST /rag/chat    {question|message, topK?, model?}                     -> chatWithSources()
 *   GET  /rag/docs                                                          -> {docs: listDocs()}
 * (base64 = PDF/TXT/MD file ke bytes, browser upload ke liye; ~25MB raw limit server par rakho)
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { execFile } = require('child_process');
const { promisify } = require('util');
const execFileP = promisify(execFile);
const { ROOT } = require('./store');
const piperLib = require('./piper');
const ollama = require('./ollama');

const RAG_FILE = process.env.MYAI_RAG_FILE || path.join(ROOT, 'data', 'rag.json');
const EMBED_MODEL = process.env.OLLAMA_EMBED_MODEL || 'nomic-embed-text';
const PDF_SCRIPT = path.join(__dirname, '..', 'scripts', 'pdf_text.py');
const PDF_INSTALL = 'python3 -m pip install --user pypdf   # ek baar online; phir PDF offline chalega';
const EMBED_SETUP = `Embeddings ke liye Ollama chalao aur model pull karo: ollama pull ${EMBED_MODEL} (ek baar online, ~274MB; phir offline). Tab tak keyword search chal raha hai.`;

function id(prefix) { return prefix + '_' + crypto.randomBytes(6).toString('hex'); }
function sha(s) { return crypto.createHash('sha256').update(s).digest('hex'); }

/* ---------------- chunking ---------------- */
// Paragraph -> sentence aware chunking, overlap ke saath taaki context na tute.
function chunkText(text, opts = {}) {
  const size = opts.size || 900;
  const overlap = Math.min(opts.overlap != null ? opts.overlap : 150, Math.floor(size / 2));
  const clean = String(text || '').replace(/\r\n/g, '\n').replace(/[ \t]+/g, ' ').trim();
  if (!clean) return [];
  const units = [];
  for (const para of clean.split(/\n{2,}/)) {
    const p = para.trim();
    if (!p) continue;
    if (p.length <= size) { units.push(p); continue; }
    // Lamba paragraph: sentence (। . ! ?) par todo, phir bhi lamba ho to hard-cut.
    for (const s of p.split(/(?<=[।.!?])\s+/)) {
      if (s.length <= size) { if (s.trim()) units.push(s.trim()); continue; }
      for (let i = 0; i < s.length; i += size - overlap) units.push(s.slice(i, i + size).trim());
    }
  }
  const chunks = [];
  let cur = '';
  for (const u of units) {
    if (cur && (cur.length + 1 + u.length) > size) { chunks.push(cur); cur = overlap ? cur.slice(-overlap) + '\n' + u : u; }
    else cur = cur ? cur + '\n' + u : u;
  }
  if (cur.trim()) chunks.push(cur.trim());
  return chunks.filter(c => c.length > 0);
}

/* ---------------- store (data/rag.json) ---------------- */
function loadStore(file = RAG_FILE) {
  try {
    const d = JSON.parse(fs.readFileSync(file, 'utf8'));
    return { version: 1, docs: d.docs || [], chunks: d.chunks || [] };
  } catch (_) { return { version: 1, docs: [], chunks: [] }; }
}
function saveStore(store, file = RAG_FILE) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = file + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(store));
  fs.renameSync(tmp, file);
}
function listDocs(opts = {}) {
  return loadStore(opts.storePath).docs.map(d => ({ ...d }));
}
function deleteDoc(docId, opts = {}) {
  const store = loadStore(opts.storePath);
  const before = store.docs.length;
  store.docs = store.docs.filter(d => d.id !== docId);
  store.chunks = store.chunks.filter(c => c.docId !== docId);
  saveStore(store, opts.storePath);
  return { ok: store.docs.length < before, deleted: docId, docs: store.docs.length };
}

/* ---------------- embeddings ---------------- */
async function embed(text, opts = {}) {
  if (opts.embedFn) return opts.embedFn(text); // tests / custom engine
  const data = await ollama.fetchJson(`${ollama.OLLAMA_URL}/api/embeddings`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ model: opts.embedModel || EMBED_MODEL, prompt: text })
  }, opts.timeoutMs || 60000);
  if (!data || !Array.isArray(data.embedding) || !data.embedding.length) {
    throw new Error('Ollama se embedding nahi mili (model pull hai? ' + EMBED_MODEL + ')');
  }
  return data.embedding;
}
function cosineSimilarity(a, b) {
  if (!a || !b || a.length !== b.length) return 0;
  let dot = 0, na = 0, nb = 0;
  for (let i = 0; i < a.length; i++) { dot += a[i] * b[i]; na += a[i] * a[i]; nb += b[i] * b[i]; }
  return (na && nb) ? dot / (Math.sqrt(na) * Math.sqrt(nb)) : 0;
}

/* ---------------- keyword fallback ---------------- */
const STOP = new Set(('the a an and or of to in is are was were for on with as at by it this that from be ' +
  'hai hain ka ki ke ko me mein se par aur ya bhi nahi kya ye woh ek do tha thi hoga kare kar raha rahi').split(' '));
function tokenize(s) {
  return String(s || '').toLowerCase().match(/[\p{L}\p{N}]+/gu)?.filter(w => w.length > 1 && !STOP.has(w)) || [];
}
function keywordScore(queryTokens, text) {
  if (!queryTokens.length) return 0;
  const freq = new Map();
  for (const t of tokenize(text)) freq.set(t, (freq.get(t) || 0) + 1);
  let score = 0;
  for (const q of new Set(queryTokens)) score += Math.min(freq.get(q) || 0, 5);
  return score / (queryTokens.length * 2); // rough 0..~1 scale, sirf ranking ke liye
}

/* ---------------- PDF ---------------- */
async function extractPdfText(filePath, opts = {}) {
  const python = opts.python || (await piperLib.findPython()).bin || 'python3';
  let stdout;
  try {
    ({ stdout } = await execFileP(python, [PDF_SCRIPT, filePath], { timeout: 120000, maxBuffer: 64 * 1024 * 1024 }));
  } catch (e) {
    stdout = e.stdout || '';
    if (!stdout) {
      const err = new Error(`PDF script nahi chala (${python} mila?). ${PDF_INSTALL}`);
      err.install = PDF_INSTALL; err.status = 503; throw err;
    }
  }
  let out;
  try { out = JSON.parse(stdout.trim().split('\n').pop()); }
  catch (_) { throw new Error('PDF script se samajh nahi aaya output: ' + String(stdout).slice(0, 200)); }
  if (!out.ok) {
    const err = new Error(out.error || 'PDF se text nahi nikla');
    err.install = out.install || PDF_INSTALL; err.status = 503; throw err;
  }
  return out; // {ok, text, pages, engine}
}

/* ---------------- ingest ---------------- */
/**
 * ingest({name, text} | {name, filePath} | {name, base64}, opts)
 * txt/md: seedha text. pdf: scripts/pdf_text.py (pypdf/PyPDF2).
 * Embedding fail ho to bhi doc save hota hai (keyword search se chalega), note ke saath.
 * Wahi content dobara ingest = purana doc replace (hash dedupe).
 */
async function ingest(input = {}, opts = {}) {
  let name = input.name || (input.filePath ? path.basename(input.filePath) : 'untitled.txt');
  let text = input.text || '';
  let pages = null;
  const ext = path.extname(name).toLowerCase();

  if (!text && input.filePath) {
    if (ext === '.pdf') { const r = await extractPdfText(input.filePath, opts); text = r.text; pages = r.pages; }
    else text = fs.readFileSync(input.filePath, 'utf8');
  } else if (!text && input.base64) {
    const buf = Buffer.from(input.base64, 'base64');
    if (ext === '.pdf') {
      const tmp = path.join(os.tmpdir(), `myai-rag-${Date.now()}.pdf`);
      fs.writeFileSync(tmp, buf);
      try { const r = await extractPdfText(tmp, opts); text = r.text; pages = r.pages; }
      finally { try { fs.unlinkSync(tmp); } catch (_) {} }
    } else text = buf.toString('utf8');
  }
  text = String(text || '').trim();
  if (!text) { const e = new Error('Ingest ke liye text/filePath/base64 me kuch nahi mila'); e.status = 400; throw e; }
  if (!['.txt', '.md', '.markdown', '.pdf', ''].includes(ext) && !input.text) {
    const e = new Error(`Sirf .txt, .md, .pdf support hai (mila: ${ext || 'bina extension'})`); e.status = 400; throw e;
  }

  const pieces = chunkText(text, opts);
  const hash = sha(name + '\n' + text);
  const doc = { id: id('doc'), name, hash, chars: text.length, chunks: pieces.length,
    pages, embedded: 0, ingestedAt: new Date().toISOString() };

  let embedError = null;
  const chunkRows = [];
  for (let i = 0; i < pieces.length; i++) {
    let embedding = null;
    if (!embedError) { // pehli baar fail = baaki try mat karo, time bachega
      try { embedding = await embed(pieces[i], opts); doc.embedded++; }
      catch (e) { embedError = String(e.message || e); }
    }
    chunkRows.push({ id: id('chk'), docId: doc.id, docName: name, index: i, text: pieces[i], embedding });
  }

  const store = loadStore(opts.storePath);
  const old = store.docs.find(d => d.hash === hash);
  if (old) { // dedupe: purane chunks hatao
    store.docs = store.docs.filter(d => d.id !== old.id);
    store.chunks = store.chunks.filter(c => c.docId !== old.id);
  }
  store.docs.push(doc);
  store.chunks.push(...chunkRows);
  saveStore(store, opts.storePath);

  return { ok: true, doc, replaced: !!old,
    mode: doc.embedded ? 'embeddings' : 'keyword-fallback',
    note: doc.embedded ? null : `Embeddings nahi bane (${embedError}). Doc save ho gaya, keyword search chalega. ${EMBED_SETUP}` };
}
const ingestText = (name, text, opts) => ingest({ name, text }, opts);
const ingestFile = (filePath, opts) => ingest({ filePath }, opts);

/* ---------------- search ---------------- */
async function search(query, opts = {}) {
  const topK = opts.topK || 5;
  const store = loadStore(opts.storePath);
  if (!store.chunks.length) return { mode: 'empty', results: [], note: 'Abhi koi document ingest nahi hai. Pehle POST /rag/ingest karo.' };

  const withVec = store.chunks.filter(c => Array.isArray(c.embedding) && c.embedding.length);
  if (withVec.length) {
    try {
      const qv = await embed(query, opts);
      const results = withVec
        .map(c => ({ docId: c.docId, docName: c.docName, chunkIndex: c.index, text: c.text, score: +cosineSimilarity(qv, c.embedding).toFixed(4) }))
        .sort((a, b) => b.score - a.score).slice(0, topK);
      return { mode: 'embeddings', model: opts.embedModel || EMBED_MODEL, results };
    } catch (e) {
      const fb = keywordSearch(query, store, topK);
      fb.note = `Embedding search fail (${e.message || e}) — keyword fallback use hua. ${EMBED_SETUP}`;
      return fb;
    }
  }
  const fb = keywordSearch(query, store, topK);
  fb.note = `Documents ke embeddings nahi hain — keyword fallback use hua. ${EMBED_SETUP}`;
  return fb;
}
function keywordSearch(query, store, topK) {
  const qt = tokenize(query);
  const results = store.chunks
    .map(c => ({ docId: c.docId, docName: c.docName, chunkIndex: c.index, text: c.text, score: +keywordScore(qt, c.text).toFixed(4) }))
    .filter(r => r.score > 0).sort((a, b) => b.score - a.score).slice(0, topK);
  return { mode: 'keyword-fallback', results };
}

/* ---------------- chat with sources ---------------- */
/**
 * chatWithSources({question, topK?, model?}, opts) ->
 *   {ok:true, answer, sources:[{n,docName,chunkIndex,score,text}], mode, model}
 *   Ollama band ho to {ok:false, status:503, error, setup, sources, mode} (sources phir bhi milte hain).
 */
async function chatWithSources(input = {}, opts = {}) {
  const question = input.question || input.message || '';
  if (!question.trim()) { const e = new Error('question zaroori hai'); e.status = 400; throw e; }
  const found = await search(question, { ...opts, topK: input.topK || opts.topK || 5 });
  const sources = found.results.map((r, i) => ({ n: i + 1, ...r }));
  if (!sources.length) {
    return { ok: true, mode: found.mode, sources: [],
      answer: 'Tumhare documents me is sawal se juda kuch nahi mila. Pehle sambandhit TXT/MD/PDF ingest karo, ya sawal doosre shabdon me puchho.',
      note: found.note || null };
  }
  const context = sources.map(s => `[${s.n}] (${s.docName} #${s.chunkIndex})\n${s.text}`).join('\n\n');
  const prompt =
    'Neeche diye gaye document hisso ke aadhar par hi jawab do. Har daawe ke saath source number [1] jaise likho. ' +
    'Agar jawab in hisso me nahi hai to saaf bolo ki documents me ye jaankari nahi hai — apni taraf se mat banao. ' +
    'Jawab Hindi/Hinglish me, saaf aur chhota rakho.\n\n--- DOCUMENTS ---\n' + context +
    '\n--- SAWAL ---\n' + question;
  try {
    const chatFn = opts.chatFn || ((msg, model) => ollama.chat(msg, model));
    const answer = await chatFn(prompt, input.model || opts.model || ollama.DEFAULT_MODEL);
    return { ok: true, answer, sources, mode: found.mode, note: found.note || null,
      model: input.model || opts.model || ollama.DEFAULT_MODEL };
  } catch (e) {
    const health = await ollama.health().catch(() => null);
    return { ok: false, status: 503, error: 'Ollama se jawab nahi mila: ' + String(e.message || e),
      setup: (health && health.setup) || 'Ollama chalao: ollama serve, phir ollama pull ' + ollama.DEFAULT_MODEL,
      sources, mode: found.mode, note: found.note || null };
  }
}

module.exports = {
  RAG_FILE, EMBED_MODEL, EMBED_SETUP, PDF_INSTALL,
  chunkText, embed, cosineSimilarity, tokenize, keywordScore,
  extractPdfText, ingest, ingestText, ingestFile,
  listDocs, deleteDoc, search, chatWithSources, loadStore,
};
