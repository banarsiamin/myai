'use strict';
/**
 * myai Coding Agent v1.2 — "jo karne ko bolo, vo karega" (approval ke saath).
 *
 * Flow (Cursor-jaisa, par safety ke saath):
 *   instruction (Hindi/Hinglish/English)
 *     -> plan + proposed files + unified diffs   [kuch likha nahi jata]
 *     -> Amin Approve kare tabhi files workspace/projects/<project>/ me lagti hain
 *     -> commands/tests sirf approval ke baad, batch-wise
 *     -> error aaye to fix proposal (diff) -> approve -> dobara run
 *     -> loop maxIterations tak, ya Amin Stop dabaye
 * Dangerous commands hamesha block. Sab local Ollama coder model se;
 * Ollama band ho to template/heuristic fallback, saaf label ke saath.
 * Koi paid API nahi.
 */
const fs = require('fs');
const path = require('path');
const { exec } = require('child_process');
const { ROOT } = require('./store');
const { slugify } = require('./util');
const ollama = require('./ollama');
const design = require('./design');
const scaffold = require('./scaffold');
const review = require('./review');
const deps = require('./deps');
const { resolveProjectDir } = require('./projectroot');

const CODER_MODEL = process.env.OLLAMA_CODER_MODEL || 'qwen2.5-coder:7b';
const PROJECTS_ROOT = path.join(ROOT, 'workspace', 'projects'); // default (naya project)
const DATA_FILE = path.join(ROOT, 'data', 'coding-sessions.json');
const MAX_FILE_BYTES = 200 * 1024;
const SKIP_DIRS = new Set(['node_modules', 'vendor', '.git', 'dist', 'build', '__pycache__', '.next', 'cache', 'output']);
const CODE_EXT = /\.(js|jsx|ts|tsx|php|py|html|css|json|md|sql|env\.example|txt|ya?ml|toml)$/i;

// ---------------------------------------------------------------- utilities
function projectDir(project, workspaceRoot) {
  // workspaceRoot ho to Amin ka khula hua purana project hi project hai.
  return resolveProjectDir(project, workspaceRoot);
}
function safeFilePath(project, rel, workspaceRoot) {
  const base = projectDir(project, workspaceRoot);
  const target = path.resolve(base, String(rel || ''));
  if (target !== base && !target.startsWith(base + path.sep)) {
    throw new Error('File project folder ke bahar nahi likh sakte: ' + rel);
  }
  if (/(^|\/)\.env$/.test(String(rel)) || /token|secret|credential/i.test(path.basename(String(rel)))) {
    throw new Error('Secret/token file agent nahi likhega: ' + rel + ' (.env.example chalega)');
  }
  return target;
}
function readProjectFiles(project, limit = 120, workspaceRoot) {
  const base = projectDir(project, workspaceRoot);
  const out = [];
  if (!fs.existsSync(base)) return out;
  (function walk(dir) {
    if (out.length >= limit) return;
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      if (out.length >= limit) return;
      if (entry.isDirectory()) { if (!SKIP_DIRS.has(entry.name)) walk(path.join(dir, entry.name)); continue; }
      const full = path.join(dir, entry.name);
      const rel = path.relative(base, full);
      if (!CODE_EXT.test(entry.name) && !['.gitignore', 'composer.json', 'package.json'].includes(entry.name)) continue;
      try {
        const st = fs.statSync(full);
        if (st.size > MAX_FILE_BYTES) continue;
        out.push({ path: rel, content: fs.readFileSync(full, 'utf8') });
      } catch (_) { /* unreadable file skip */ }
    }
  })(base);
  return out;
}
function existingContent(project, rel, workspaceRoot) {
  try { return fs.readFileSync(safeFilePath(project, rel, workspaceRoot), 'utf8'); } catch (_) { return null; }
}

/** Chhota unified-diff (LCS lines) — approval screen par dikhane ke liye. */
function unifiedDiff(oldText, newText, file) {
  const a = oldText == null ? [] : String(oldText).split('\n');
  const b = String(newText == null ? '' : newText).split('\n');
  const head = [`--- a/${file}${oldText == null ? ' (nayi file)' : ''}`, `+++ b/${file}`];
  if (a.length > 800 || b.length > 800) {
    return head.concat([`@@ badi file: ${a.length} -> ${b.length} lines (poora diff UI me file kholkar dekho) @@`]).join('\n');
  }
  const dp = Array.from({ length: a.length + 1 }, () => new Uint32Array(b.length + 1));
  for (let i = a.length - 1; i >= 0; i--) {
    for (let j = b.length - 1; j >= 0; j--) {
      dp[i][j] = a[i] === b[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
    }
  }
  const lines = [...head];
  let i = 0; let j = 0; let shown = 0;
  while (i < a.length || j < b.length) {
    if (shown > 400) { lines.push('… (diff kata hua hai)'); break; }
    if (i < a.length && j < b.length && a[i] === b[j]) { lines.push(' ' + a[i]); i++; j++; }
    else if (j < b.length && (i >= a.length || dp[i][j + 1] >= dp[i + 1][j])) { lines.push('+' + b[j]); j++; }
    else { lines.push('-' + a[i]); i++; }
    shown++;
  }
  return lines.join('\n');
}

// ---------------------------------------------------------------- sessions
function loadSessions() {
  try { return JSON.parse(fs.readFileSync(DATA_FILE, 'utf8')); } catch (_) { return { sessions: [] }; }
}
function saveSessions(data) {
  fs.mkdirSync(path.dirname(DATA_FILE), { recursive: true });
  const tmp = DATA_FILE + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2));
  fs.renameSync(tmp, DATA_FILE);
}
function newSession(kind, project, instruction, extra = {}) {
  const data = loadSessions();
  const session = {
    id: Date.now().toString(36) + Math.random().toString(36).slice(2, 6),
    kind, project: slugify(project), instruction: String(instruction || ''),
    status: 'planned', iteration: 0,
    maxIterations: Math.min(10, Math.max(1, Number(extra.maxIterations) || 3)),
    explainLanguage: extra.explainLanguage === 'en' ? 'en' : 'hinglish',
    workspaceRoot: extra.workspaceRoot || null,
    steps: [], files: [], commands: [], history: [], createdAt: new Date().toISOString(),
    ...extra.meta
  };
  data.sessions.unshift(session);
  data.sessions = data.sessions.slice(0, 60);
  saveSessions(data);
  return session;
}
function getSession(id) {
  const session = loadSessions().sessions.find(s => s.id === id);
  if (!session) { const e = new Error('Coding session nahi mila: ' + id); e.status = 404; throw e; }
  return session;
}
function updateSession(session) {
  const data = loadSessions();
  const idx = data.sessions.findIndex(s => s.id === session.id);
  if (idx >= 0) data.sessions[idx] = session; else data.sessions.unshift(session);
  saveSessions(data);
  return session;
}
function attachDiffs(session) {
  session.files = (session.files || []).map(f => {
    const before = existingContent(session.project, f.path, session.workspaceRoot);
    return { path: f.path, content: String(f.content == null ? '' : f.content),
      isNew: before == null, diff: unifiedDiff(before, f.content, f.path) };
  });
  return session;
}

// ---------------------------------------------------------------- commands safety
const DANGEROUS = [
  /\brm\s+(-[a-z]*r[a-z]*f|-[a-z]*f[a-z]*r)\b/i, /\bsudo\b/i, /\bmkfs\b/i,
  /\bdd\s+if=/i, />\s*\/dev\/(?!null)/, /\bchmod\s+(-R\s+)?777\b/, /\bchown\s+-R\b/,
  /\bcurl\b[^|]*\|\s*(ba)?sh\b/i, /\bwget\b[^|]*\|\s*(ba)?sh\b/i,
  /\bgit\s+push\b.*--force/i, /\bgit\s+reset\s+--hard\b/, /\bdrop\s+(database|table)\b/i,
  /\bshutdown\b|\breboot\b/i, /:\(\)\s*\{/, /\bnpm\s+publish\b/i
];
function checkCommand(command) {
  const cmd = String(command || '').trim();
  if (!cmd) return { ok: false, reason: 'Khaali command' };
  if (cmd.length > 500) return { ok: false, reason: 'Command bahut lamba hai' };
  for (const re of DANGEROUS) {
    if (re.test(cmd)) return { ok: false, reason: 'Dangerous command block kiya gaya: ' + cmd };
  }
  return { ok: true };
}
function runCommand(command, cwd, timeoutMs = 120000) {
  const check = checkCommand(command);
  if (!check.ok) return Promise.resolve({ command, ok: false, blocked: true, error: check.reason, stdout: '', stderr: '' });
  return new Promise(resolve => {
    exec(command, { cwd, timeout: timeoutMs, maxBuffer: 5 * 1024 * 1024,
      env: { ...process.env, CI: '1', NO_COLOR: '1' } },
    (err, stdout, stderr) => resolve({
      command, ok: !err, exitCode: err && typeof err.code === 'number' ? err.code : (err ? 1 : 0),
      stdout: String(stdout).slice(-6000), stderr: String(stderr).slice(-4000),
      error: err ? String(err.message).slice(0, 500) : null
    }));
  });
}

// ---------------------------------------------------------------- model helpers
async function modelJson(prompt, model) {
  const health = await ollama.health();
  if (!health.reachable) return null;
  try {
    const raw = await ollama.chat(prompt, model || CODER_MODEL);
    const match = raw.match(/\{[\s\S]*\}/);
    return JSON.parse(match ? match[0] : raw);
  } catch (_) { return null; }
}
function langNote(session) {
  return session && session.explainLanguage === 'en'
    ? 'Explain in simple English.' : 'Samjhaya Hindi/Hinglish me karo, code English me rakho.';
}
function detectKind(text) {
  const t = String(text || '').toLowerCase();
  if (/(layout|design|landing|dashboard|homepage|home page|ui banao|website banao|page banao|admin panel)/.test(t)) return 'design';
  if (/(laravel|mern|express|react app|php.*mysql|project banao|naya project|scaffold|fastapi|flask)/.test(t)) return 'scaffold';
  if (/(error|fix|bug|crash|nahi chal|kaam nahi|wrong|galat)/.test(t)) return 'fix';
  if (/(review|check karo|security|refactor|clean)/.test(t)) return 'review';
  return 'agent';
}
function detectPreset(text) {
  const t = String(text || '').toLowerCase();
  if (/dashboard|admin/.test(t)) return 'dashboard';
  if (/shop|e-?commerce|store|dukan/.test(t)) return 'ecommerce';
  if (/portfolio/.test(t)) return 'portfolio';
  if (/school|coaching|academy|institute/.test(t)) return 'school';
  if (/youtube|channel|video/.test(t)) return 'channel';
  if (/mobile|app ui/.test(t)) return 'mobile';
  if (/saas|software|startup/.test(t)) return 'saas';
  return 'landing';
}
function detectScaffoldType(text) {
  const t = String(text || '').toLowerCase();
  if (/laravel/.test(t)) return 'laravel';
  if (/mern/.test(t)) return 'mern';
  if (/react/.test(t)) return 'react-vite';
  if (/fastapi|python/.test(t)) return 'python-fastapi';
  if (/express|node/.test(t)) return 'node-express';
  return 'php-mysql';
}
function testCommandsFor(files, project) {
  const paths = files.map(f => f.path);
  const cmds = [];
  if (paths.includes('package.json')) cmds.push({ command: 'npm test', why: 'Tests chalakar check karo ki sab sahi hai' });
  if (paths.some(p => p.endsWith('.php'))) cmds.push({ command: 'php -l index.php 2>/dev/null || find . -name "*.php" -exec php -l {} \\;', why: 'PHP syntax check' });
  if (paths.some(p => p.endsWith('.py'))) cmds.push({ command: 'python3 -m py_compile $(find . -name "*.py" | head -20)', why: 'Python syntax check' });
  if (paths.some(p => p.endsWith('.js'))) cmds.push({ command: 'for f in $(find . -name "*.js" -not -path "./node_modules/*" | head -20); do node --check "$f" || exit 1; done; echo JS_OK', why: 'JavaScript syntax check' });
  if (!cmds.length) cmds.push({ command: 'ls -la', why: 'Project files dekho' });
  return cmds;
}

// ---------------------------------------------------------------- 1. agent plan
async function agentPlan({ instruction, project, workspaceRoot, model, maxIterations, explainLanguage, files: givenFiles }) {
  if (!instruction) { const e = new Error('instruction zaroori hai — kya karna hai batao'); e.status = 400; throw e; }
  const projectName = slugify(project || instruction.split(/\s+/).slice(0, 4).join('-'));
  const existing = Array.isArray(givenFiles) && givenFiles.length ? givenFiles : readProjectFiles(projectName, 120, workspaceRoot);
  const kind = detectKind(instruction);
  const session = newSession('agent', projectName, instruction, { maxIterations, explainLanguage, workspaceRoot });

  // Design / scaffold maanga hai to template engine pakka result dega,
  // model uske upar content behtar kar sakta hai (v1.2 me template hi base hai).
  if (kind === 'design' && !existing.length) {
    const out = design.generateDesign({ preset: detectPreset(instruction),
      stack: /react/i.test(instruction) ? 'react' : 'html',
      name: projectName.replace(/-/g, ' '), description: instruction,
      hindi: /hindi|हिंदी/i.test(instruction) });
    session.steps = ['Layout design banaya (' + out.preset + ', ' + out.stack + ')',
      'Diff dekho, Approve karo — files project me lagengi',
      'Preview tab me live layout dekho, phir "header bada karo" jaise bolkar badlo'];
    session.files = out.files;
    session.commands = testCommandsFor(out.files, projectName);
    session.source = 'template-design';
    session.previewPath = out.previewPath || 'index.html';
    session.dependencies = deps.detectAndPropose({ project: projectName, workspaceRoot, files: session.files, instruction });
    return updateSession(attachDiffs(session));
  }
  if (kind === 'scaffold' && !existing.length) {
    const out = scaffold.generateScaffold({ type: detectScaffoldType(instruction),
      name: projectName, description: instruction });
    session.steps = ['Project scaffold banaya (' + out.type + ')', 'Diff approve karo',
      'README ke run commands approval ke baad chalao'];
    session.files = out.files;
    session.commands = out.runCommands || testCommandsFor(out.files, projectName);
    session.source = 'template-scaffold';
    session.dependencies = deps.detectAndPropose({ project: projectName, workspaceRoot, files: session.files, instruction });
    return updateSession(attachDiffs(session));
  }

  const context = existing.slice(0, 25)
    .map(f => `--- ${f.path} ---\n${String(f.content).slice(0, 4000)}`).join('\n\n');
  const plan = await modelJson(
    `Tum Amin ke senior coding agent ho (React, Node, PHP, Python, MySQL, 15 saal experience wale user ke liye). ${langNote(session)}\n` +
    `Instruction: ${instruction}\nProject: ${projectName}\n` +
    (context ? `Existing files:\n${context}\n` : 'Project abhi khaali hai.\n') +
    `Sirf JSON do: {"summary":"...","steps":["..."],"files":[{"path":"relative/path","content":"poora file content"}],` +
    `"commands":[{"command":"npm test","why":"..."}]}\n` +
    `Rules: files sirf project ke andar relative path; poora content do (patch nahi); ` +
    `security: prepared statements, input validation, secrets kabhi hardcode nahi; ` +
    `commands sirf test/run ke, koi delete/sudo/install-global nahi.`, model);

  if (plan && Array.isArray(plan.files) && plan.files.length) {
    session.summary = plan.summary || '';
    session.steps = Array.isArray(plan.steps) ? plan.steps : [];
    session.files = require('./limits').applyLimit(plan.files.filter(f => f && f.path), require('./limits').LIMITS.codingFiles());
    session.commands = (Array.isArray(plan.commands) ? plan.commands : [])
      .map(c => typeof c === 'string' ? { command: c, why: '' } : c)
      .filter(c => c && checkCommand(c.command).ok);
    session.commands = require('./limits').applyLimit(session.commands, require('./limits').LIMITS.codingCommands());
    if (!session.commands.length) session.commands = testCommandsFor(session.files, projectName);
    session.source = 'ollama:' + (model || CODER_MODEL);
  } else {
    // Ollama band / JSON fail — imaandaar fallback, jhootha code nahi.
    session.summary = 'Ollama coder model se plan nahi mila (band hai ya JSON galat aaya). ' +
      'Basic starter note banaya hai — model chalu karke (ollama pull ' + CODER_MODEL + ') dobara bolo to asli code banega.';
    session.steps = ['Instruction note file me save karo (approval ke baad)',
      'Ollama chalu karo: ollama serve', 'Wahi instruction dobara do'];
    session.files = [{ path: 'TASK.md', content: `# Task\n\n${instruction}\n\n## Plan\n- [ ] Ollama coder model chalu karo\n- [ ] Instruction dobara do\n- [ ] Diff approve karke test chalao\n` }];
    session.commands = [{ command: 'ollama list', why: 'Check karo coder model download hai ya nahi' }];
    session.source = 'fallback-no-model';
  }
  // Nayi library chahiye to proposal banao — install sirf approval ke baad (deps.js)
  session.dependencies = deps.detectAndPropose({ project: projectName, workspaceRoot, files: session.files, instruction });
  if (session.dependencies.some(d => d.status === 'pending-approval')) {
    session.steps.push('📦 Kuch nayi library chahiye — neeche har package ke liye Approve install / Reject dabao. Bina approval kuch download nahi hoga.');
  }
  return updateSession(attachDiffs(session));
}

// ---------------------------------------------------------------- apply / run / fix loop
async function applySession(id, { approved, fileIndexes } = {}) {
  if (approved !== true) { const e = new Error('Approval zaroori hai — bina Approve dabaye file nahi lagegi'); e.status = 400; throw e; }
  const session = getSession(id);
  if (session.status === 'stopped') { const e = new Error('Session stop ho chuka hai, naya plan banao'); e.status = 400; throw e; }
  const base = projectDir(session.project, session.workspaceRoot);
  fs.mkdirSync(base, { recursive: true });
  const chosen = Array.isArray(fileIndexes)
    ? fileIndexes.map(i => session.files[i]).filter(Boolean) : session.files;
  const results = [];
  for (const f of chosen) {
    const target = safeFilePath(session.project, f.path, session.workspaceRoot);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, String(f.content == null ? '' : f.content));
    results.push({ path: f.path, ok: true, bytes: Buffer.byteLength(String(f.content || '')) });
  }
  session.status = 'applied';
  session.history.push({ at: new Date().toISOString(), action: 'apply', iteration: session.iteration, results });
  updateSession(session);
  return { session, results, projectDir: session.workspaceRoot ? base : path.relative(ROOT, base),
    previewUrl: session.previewPath ? `/preview/${session.project}/${session.previewPath}` : null };
}

async function proposeFix(session, failureText, model) {
  const parsed = review.parseStackTrace(failureText);
  const explained = review.explainError({ errorText: failureText, parsed });
  const existing = readProjectFiles(session.project, 120, session.workspaceRoot);
  const relevant = pickRelevantFiles(existing, parsed, explained);
  const context = relevant.slice(0, 8)
    .map(f => `--- ${f.path} ---\n${String(f.content).slice(0, 5000)}`).join('\n\n');
  const plan = await modelJson(
    `Tum senior debugger ho. ${langNote(session)}\nError:\n${String(failureText).slice(0, 4000)}\n` +
    `Root cause hint: ${explained.rootCause}\nFiles:\n${context || '(koi file nahi mili)'}\n` +
    `Sirf JSON do: {"summary":"root cause Hinglish me","steps":["..."],` +
    `"files":[{"path":"relative/path","content":"poora fixed content"}],` +
    `"commands":[{"command":"wahi failing command dobara","why":"regression check"}]}\n` +
    `Sirf zaroori file badlo, baaki code waisa hi rakho.`, model);
  if (plan && Array.isArray(plan.files) && plan.files.length) {
    session.summary = plan.summary || explained.rootCause;
    session.steps = Array.isArray(plan.steps) ? plan.steps : explained.steps;
    session.files = require('./limits').applyLimit(plan.files.filter(f => f && f.path), require('./limits').LIMITS.codingFiles());
    session.commands = (Array.isArray(plan.commands) ? plan.commands : [])
      .map(c => typeof c === 'string' ? { command: c, why: 'Regression check' } : c)
      .filter(c => c && checkCommand(c.command).ok);
    session.commands = require('./limits').applyLimit(session.commands, require('./limits').LIMITS.codingCommands());
    session.source = 'ollama-fix:' + (model || CODER_MODEL);
  } else {
    session.summary = explained.rootCause;
    session.steps = explained.steps;
    session.files = [];
    session.source = 'heuristic-fix-no-model';
    session.note = 'Model band hai isliye auto-fix diff nahi bana — upar root cause aur steps diye hain. ' +
      'Ollama chalu karke dobara run karo to fix diff banega.';
  }
  session.parsedError = parsed;
  // Missing module wala error hai to fix code ki jagah pehle package proposal
  session.dependencies = deps.detectAndPropose({ project: session.project,
    workspaceRoot: session.workspaceRoot, errorText: failureText, files: session.files });
  if (session.dependencies.some(d => d.status === 'pending-approval')) {
    session.steps = ['📦 Error ki wajah missing library hai — neeche Approve install dabao, myai download+install karke import verify karega.',
      'Install ke baad wahi command dobara chalao (regression check).', ...session.steps];
  }
  return attachDiffs(session);
}

async function runSession(id, { approved, commandIndexes, commands, model } = {}) {
  if (approved !== true) { const e = new Error('Approval zaroori hai — bina Approve dabaye command nahi chalega'); e.status = 400; throw e; }
  const session = getSession(id);
  if (session.status === 'stopped') { const e = new Error('Session stop ho chuka hai'); e.status = 400; throw e; }
  const base = projectDir(session.project, session.workspaceRoot);
  fs.mkdirSync(base, { recursive: true });
  let chosen;
  if (Array.isArray(commands) && commands.length) {
    chosen = commands.map(c => typeof c === 'string' ? { command: c } : c);
  } else if (Array.isArray(commandIndexes)) {
    chosen = commandIndexes.map(i => session.commands[i]).filter(Boolean);
  } else chosen = session.commands;
  if (!chosen.length) { const e = new Error('Chalane ke liye koi command chuna nahi gaya'); e.status = 400; throw e; }

  const results = [];
  for (const c of chosen) results.push(await runCommand(c.command, base));
  const failed = results.filter(r => !r.ok);
  session.history.push({ at: new Date().toISOString(), action: 'run', iteration: session.iteration, results });
  if (!failed.length) {
    session.status = 'done';
    session.summary = '✅ Sab commands pass ho gaye. Kaam pura.';
    updateSession(session);
    return { session, results, done: true };
  }
  // Fix loop
  session.iteration += 1;
  if (session.iteration > session.maxIterations) {
    session.status = 'needs-human';
    session.summary = `⚠️ ${session.maxIterations} baar fix try ho gaya, phir bhi error hai. ` +
      'Ab Amin khud dekhe — error history me save hai. Max iterations badha kar naya plan bhi bana sakte ho.';
    updateSession(session);
    return { session, results, done: false, needsHuman: true };
  }
  const failureText = failed.map(r => `$ ${r.command}\n${r.stdout}\n${r.stderr}\n${r.error || ''}`).join('\n\n');
  session.status = 'fix-proposed';
  await proposeFix(session, failureText, model);
  updateSession(session);
  return { session, results, done: false,
    next: session.files.length
      ? 'Fix diff taiyaar hai — dekho, Approve karo, phir command dobara chalao (regression check).'
      : 'Root cause bataya hai — model chalu karke dobara try karo ya haath se fix karo.' };
}
function stopSession(id) {
  const session = getSession(id);
  session.status = 'stopped';
  session.history.push({ at: new Date().toISOString(), action: 'stop' });
  return updateSession(session);
}
function listSessions() { return loadSessions().sessions; }

// ---------------------------------------------------------------- 2. error fixer
function pickRelevantFiles(files, parsed, explained) {
  const terms = new Set([...(parsed.hints || []), ...(explained.searchTerms || [])]
    .map(s => String(s).toLowerCase()).filter(s => s.length > 2));
  const frameFiles = (parsed.frames || []).map(f => path.basename(String(f.file || '')));
  const scored = files.map(f => {
    let score = 0;
    if (frameFiles.includes(path.basename(f.path))) score += 10;
    const hay = (f.path + '\n' + f.content).toLowerCase();
    for (const t of terms) if (hay.includes(t)) score += 1;
    return { f, score };
  }).sort((a, b) => b.score - a.score);
  return scored.filter(s => s.score > 0).map(s => s.f).concat(
    scored.filter(s => s.score === 0).map(s => s.f)).slice(0, 12);
}
function searchProject(project, query, workspaceRoot) {
  const files = readProjectFiles(project, 300, workspaceRoot);
  const q = String(query || '').toLowerCase();
  if (!q) return [];
  const hits = [];
  for (const f of files) {
    f.content.split('\n').forEach((line, i) => {
      if (line.toLowerCase().includes(q) && hits.length < 80) {
        hits.push({ file: f.path, line: i + 1, text: line.trim().slice(0, 200) });
      }
    });
  }
  return hits;
}

async function fixError({ errorText, project, workspaceRoot, imageBase64, model, maxIterations, explainLanguage }) {
  let text = String(errorText || '');
  let visionNote = null;
  if (!text && imageBase64) {
    try {
      const vision = require('./vision');
      const out = await vision.screenshotError({ image: imageBase64, imageBase64 });
      text = String(out.text || out.reply || '');
      visionNote = 'Screenshot vision model (' + (out.model || 'local') + ') se padha gaya.';
    } catch (e) {
      const err = new Error('Screenshot padh nahi paya: ' + e.message +
        ' — error text paste kar do, ya vision model chalu karo (ollama pull gemma3:4b).');
      err.status = 503; throw err;
    }
  }
  if (!text.trim()) { const e = new Error('errorText ya screenshot zaroori hai'); e.status = 400; throw e; }
  const projectName = slugify(project || 'my-project');
  const session = newSession('fix', projectName, text.slice(0, 300), { maxIterations, explainLanguage, workspaceRoot });
  session.errorText = text.slice(0, 6000);
  if (visionNote) session.note = visionNote;
  await proposeFix(session, text, model);
  session.status = session.files.length ? 'fix-proposed' : 'explained';
  if (!session.commands.length) {
    session.commands = testCommandsFor(readProjectFiles(projectName, 120, workspaceRoot), projectName);
  }
  updateSession(session);
  const relevant = pickRelevantFiles(readProjectFiles(projectName, 120, workspaceRoot),
    session.parsedError || review.parseStackTrace(text),
    review.explainError({ errorText: text }));
  return { session, relevantFiles: relevant.map(f => f.path),
    next: 'Fix diff approve karo, phir regression command chalao. Bina approval kuch nahi badlega.' };
}

// ---------------------------------------------------------------- 3. design
async function designPlan({ preset, stack, name, project, workspaceRoot, description, hindi, theme, instruction, maxIterations, explainLanguage }) {
  const projectName = slugify(project || name || preset || 'my-design');
  const out = design.generateDesign({ preset: preset || detectPreset(instruction || description),
    stack: stack || (/react/i.test(instruction || '') ? 'react' : 'html'),
    name: name || projectName.replace(/-/g, ' '),
    description: description || instruction || '', hindi: !!hindi, theme });
  const session = newSession('design', projectName, instruction || description || out.preset,
    { maxIterations, explainLanguage, workspaceRoot });
  session.steps = ['Preset: ' + out.preset + ' · Stack: ' + out.stack,
    'Diff approve karo — layout project me lagega', 'Preview iframe me live dekho',
    'Badlav chahiye to bolo: "header bada karo", "colour neela karo", "dark mode"'];
  session.files = out.files;
  session.commands = testCommandsFor(out.files, projectName);
  session.previewPath = out.previewPath || 'index.html';
  session.source = 'template-design';
  session.presets = design.PRESETS;
  return updateSession(attachDiffs(session));
}
async function designIterate({ project, workspaceRoot, instruction, model, maxIterations, explainLanguage }) {
  if (!instruction) { const e = new Error('instruction zaroori hai — kya badalna hai batao'); e.status = 400; throw e; }
  const projectName = slugify(project || 'my-design');
  const existing = readProjectFiles(projectName, 120, workspaceRoot);
  if (!existing.length) { const e = new Error('Project khaali hai — pehle layout banao (Design tab) phir badlo'); e.status = 400; throw e; }
  const session = newSession('design-iterate', projectName, instruction, { maxIterations, explainLanguage, workspaceRoot });
  const out = design.iterateDesign({ files: existing, instruction });
  if (out.files && out.files.length) {
    session.files = out.files;
    session.steps = out.changes && out.changes.length ? out.changes : [out.explanation];
    session.summary = out.explanation;
    session.source = 'heuristic-design-iterate';
  } else {
    // Bada badlav — model ko do
    const plan = await modelJson(
      `Layout badalna hai. ${langNote(session)}\nInstruction: ${instruction}\nFiles:\n` +
      existing.slice(0, 6).map(f => `--- ${f.path} ---\n${f.content.slice(0, 6000)}`).join('\n\n') +
      `\nSirf JSON: {"summary":"...","files":[{"path":"...","content":"poora badla content"}]}`, model);
    if (plan && Array.isArray(plan.files) && plan.files.length) {
      session.files = plan.files.filter(f => f && f.path);
      session.summary = plan.summary || instruction;
      session.steps = [session.summary];
      session.source = 'ollama-design:' + (model || CODER_MODEL);
    } else {
      session.files = [];
      session.summary = out.explanation ||
        'Ye badlav samajh nahi aaya aur model bhi band hai. Try karo: "header bada karo", "colour neela karo", "dark mode karo", "font bada karo".';
      session.steps = [session.summary];
      session.source = 'fallback-no-model';
    }
  }
  session.previewPath = 'index.html';
  session.commands = testCommandsFor(existing, projectName);
  return updateSession(attachDiffs(session));
}

// ---------------------------------------------------------------- 4. scaffold
async function scaffoldPlan({ type, name, project, workspaceRoot, description, instruction, maxIterations, explainLanguage }) {
  const projectName = slugify(project || name || 'my-app');
  const out = scaffold.generateScaffold({ type: type || detectScaffoldType(instruction || ''),
    name: projectName, description: description || instruction || '' });
  const session = newSession('scaffold', projectName, instruction || description || out.type,
    { maxIterations, explainLanguage, workspaceRoot });
  session.steps = ['Stack: ' + out.type, 'Diff approve karo — poora project structure banega',
    'README padho, run commands approval ke baad chalao'];
  session.files = out.files;
  session.commands = out.runCommands || testCommandsFor(out.files, projectName);
  session.source = 'template-scaffold';
  session.scaffoldTypes = scaffold.TYPES;
  return updateSession(attachDiffs(session));
}

// ---------------------------------------------------------------- 5. review
async function reviewProject({ project, workspaceRoot, code, fileName, model, explainLanguage }) {
  let files;
  if (code) files = [{ path: fileName || 'pasted-code.txt', content: String(code) }];
  else files = readProjectFiles(slugify(project || 'my-project'), 200, workspaceRoot);
  if (!files.length) {
    const e = new Error('Review ke liye code nahi mila — project banao ya code paste karo');
    e.status = 400; throw e;
  }
  const staticOut = review.reviewCode({ files });
  let modelReview = null;
  const health = await ollama.health();
  if (health.reachable) {
    try {
      modelReview = await ollama.chat(
        `Senior code reviewer bano. ${explainLanguage === 'en' ? 'Simple English.' : 'Hinglish me.'} ` +
        `Wrong code, security (SQL injection/XSS), performance aur clean-code par short review do, ` +
        `har point file:line ke saath.\n\n` +
        files.slice(0, 10).map(f => `--- ${f.path} ---\n${f.content.slice(0, 4000)}`).join('\n\n'),
        model || CODER_MODEL);
    } catch (_) { modelReview = null; }
  }
  return { filesReviewed: files.map(f => f.path), ...staticOut, modelReview,
    note: modelReview ? 'Static check + local model review dono hain.'
      : 'Sirf static check hai (Ollama band hai). Model chalu ho to gehara review bhi milega.' };
}

// ---------------------------------------------------------------- preview
const MIME = { '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8', '.json': 'application/json', '.svg': 'image/svg+xml',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.md': 'text/plain; charset=utf-8' };
function previewFile(project, rel, workspaceRoot) {
  const target = safeFilePath(project, rel || 'index.html', workspaceRoot);
  if (!fs.existsSync(target) || fs.statSync(target).isDirectory()) return null;
  return { data: fs.readFileSync(target), mime: MIME[path.extname(target).toLowerCase()] || 'text/plain; charset=utf-8' };
}
function listProjects() {
  try {
    return fs.readdirSync(PROJECTS_ROOT, { withFileTypes: true })
      .filter(e => e.isDirectory()).map(e => e.name);
  } catch (_) { return []; }
}
function status() {
  return { coderModel: CODER_MODEL, projectsRoot: path.relative(ROOT, PROJECTS_ROOT),
    projects: listProjects(), designPresets: design.PRESETS, scaffoldTypes: scaffold.TYPES,
    safety: 'Har file diff approval ke baad, har command batch approval ke baad, har nayi library (npm/pip/composer) alag Approve install ke baad. Dangerous command hamesha block. ' +
      'Agent sirf chune hue project folder ke andar likhta hai (purana project khula ho to wahi, warna workspace/projects/<project>/), secret file kabhi nahi.' };
}

module.exports = { CODER_MODEL, PROJECTS_ROOT, agentPlan, applySession, runSession, stopSession,
  listSessions, getSession, fixError, designPlan, designIterate, scaffoldPlan, reviewProject,
  searchProject, previewFile, listProjects, status, checkCommand, unifiedDiff, slugify };
