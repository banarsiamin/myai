'use strict';
/**
 * myai Dependency Manager v1.3 — nayi library chahiye to download+install,
 * par SIRF Amin ki approval ke baad. Kabhi silent install nahi.
 *
 * Flow:
 *   code/error/plan se missing package detect
 *     -> proposal: package, version, kyun chahiye, size, licence,
 *        pehle se installed alternative, exact command, warnings
 *     -> Amin: ✅ Approve install / ❌ Reject / alternative use karo
 *     -> approval par project folder ke andar hi install
 *        (npm / pip venv-aware / composer), live log, import verify,
 *        npm audit, history. Fail ho to rollback command diya jata hai.
 *   Offline: npm cache / pnpm store / pip wheelhouse pehle try;
 *   internet chahiye aur offline hai to install queue me chala jata hai.
 * Security: typosquat warning, install-script warning, sudo hamesha block,
 * global install bina extra approval block, curl|sh kabhi nahi,
 * package naam strict validate (shell injection nahi — spawn args array).
 */
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');
const { ROOT } = require('./store');
const { slugify } = require('./util');
const { resolveProjectDir } = require('./projectroot');

const PROJECTS_ROOT = path.join(ROOT, 'workspace', 'projects');
const DATA_FILE = path.join(ROOT, 'data', 'dependency-requests.json');
const WHEELHOUSE = path.join(ROOT, 'cache', 'wheelhouse');

// ------------------------------------------------------------ known catalog
// size/licence approx hai (registry par badal sakta hai) — proposal me
// "approx" saaf likha jata hai. alternative = bina install kaam chal sakta hai.
const CATALOG = {
  npm: {
    express: { why: 'Node web server / API routes ke liye', licence: 'MIT', size: '~1 MB (+deps)', alt: 'Node ka built-in http module (bina package)' },
    cors: { why: 'Browser se API call allow karne (CORS headers) ke liye', licence: 'MIT', size: '~50 KB', alt: 'Khud CORS headers likh sakte ho' },
    helmet: { why: 'Security headers ke liye', licence: 'MIT', size: '~200 KB', alt: 'Headers haath se set kar sakte ho' },
    dotenv: { why: '.env file se config padhne ke liye', licence: 'BSD-2-Clause', size: '~100 KB', alt: 'Node 20+ me --env-file built-in hai' },
    axios: { why: 'HTTP requests ke liye', licence: 'MIT', size: '~500 KB', alt: 'Built-in fetch (Node 18+) — aksar yahi kaafi hai' },
    lodash: { why: 'Utility functions ke liye', licence: 'MIT', size: '~1.4 MB', alt: 'Modern JS ke built-in methods aksar kaafi hain' },
    moment: { why: 'Date/time ke liye (purana, bada package)', licence: 'MIT', size: '~4 MB', alt: 'dayjs (2 KB) ya Intl.DateTimeFormat built-in behtar hai' },
    dayjs: { why: 'Date/time ke liye halka package', licence: 'MIT', size: '~20 KB', alt: 'Intl.DateTimeFormat built-in' },
    uuid: { why: 'Unique ID banane ke liye', licence: 'MIT', size: '~100 KB', alt: 'crypto.randomUUID() built-in hai' },
    mongoose: { why: 'MongoDB ke liye ODM', licence: 'MIT', size: '~8 MB', alt: 'mongodb official driver seedha use kar sakte ho' },
    mongodb: { why: 'MongoDB official driver', licence: 'Apache-2.0', size: '~5 MB', alt: null },
    mysql2: { why: 'MySQL connection (prepared statements support)', licence: 'MIT', size: '~1 MB', alt: null },
    pg: { why: 'PostgreSQL driver', licence: 'MIT', size: '~500 KB', alt: null },
    jsonwebtoken: { why: 'Login token (JWT) banane/check karne ke liye', licence: 'MIT', size: '~300 KB', alt: null },
    bcrypt: { why: 'Password hash ke liye (native build chahiye)', licence: 'MIT', size: '~1 MB', alt: 'bcryptjs (pure JS, build nahi chahiye)' },
    bcryptjs: { why: 'Password hash, pure JS', licence: 'MIT', size: '~200 KB', alt: 'Node crypto.scrypt built-in bhi hai' },
    multer: { why: 'File upload (multipart) ke liye', licence: 'MIT', size: '~300 KB', alt: null },
    nodemailer: { why: 'Email bhejne ke liye', licence: 'MIT', size: '~1 MB', alt: null },
    socketio: { why: 'Real-time chat/live update ke liye', licence: 'MIT', size: '~3 MB', alt: 'ws package halka hai' },
    ws: { why: 'WebSocket server ke liye', licence: 'MIT', size: '~300 KB', alt: null },
    react: { why: 'UI library', licence: 'MIT', size: '~200 KB', alt: null },
    'react-dom': { why: 'React ko browser me render karne ke liye', licence: 'MIT', size: '~1 MB', alt: null },
    vite: { why: 'Frontend dev server + build tool', licence: 'MIT', size: '~15 MB', dev: true, alt: null },
    typescript: { why: 'TypeScript compiler', licence: 'Apache-2.0', size: '~25 MB', dev: true, alt: null },
    nodemon: { why: 'Code badalne par server auto-restart (dev only)', licence: 'MIT', size: '~2 MB', dev: true, alt: 'node --watch built-in hai (Node 18+)' },
    eslint: { why: 'Code quality check (dev only)', licence: 'MIT', size: '~10 MB', dev: true, alt: null },
    jest: { why: 'Testing framework (dev only)', licence: 'MIT', size: '~30 MB', dev: true, alt: 'node --test built-in hai' },
    zod: { why: 'Data validation ke liye', licence: 'MIT', size: '~600 KB', alt: 'Haath se validation likh sakte ho' },
    sharp: { why: 'Image resize/process ke liye (native binary)', licence: 'Apache-2.0', size: '~30 MB', alt: 'FFmpeg jo pehle se hai, usse bhi hota hai' },
    puppeteer: { why: 'Browser automation/screenshot (Chromium download hoga, bada hai)', licence: 'Apache-2.0', size: '~300 MB+', alt: 'playwright-core + system Chrome halka padta hai' },
    'node-cron': { why: 'Schedule par kaam chalane ke liye', licence: 'ISC', size: '~100 KB', alt: 'macOS launchd / setInterval' },
    ejs: { why: 'Server-side HTML template ke liye', licence: 'Apache-2.0', size: '~200 KB', alt: 'Template string haath se bhi banta hai' }
  },
  pip: {
    requests: { why: 'HTTP requests ke liye', licence: 'Apache-2.0', size: '~500 KB', alt: 'urllib built-in hai' },
    flask: { why: 'Chhota web server/API', licence: 'BSD-3-Clause', size: '~1 MB', alt: null },
    fastapi: { why: 'Modern API framework', licence: 'MIT', size: '~2 MB', alt: null },
    uvicorn: { why: 'FastAPI chalane wala server', licence: 'BSD-3-Clause', size: '~2 MB', alt: null },
    django: { why: 'Poora web framework', licence: 'BSD-3-Clause', size: '~10 MB', alt: null },
    pandas: { why: 'Data/Excel/CSV kaam ke liye (bada hai)', licence: 'BSD-3-Clause', size: '~40 MB+', alt: 'csv module built-in, chhote kaam ke liye kaafi' },
    numpy: { why: 'Number/array calculation (bada hai)', licence: 'BSD-3-Clause', size: '~30 MB', alt: null },
    pillow: { why: 'Image kholna/badlana (PIL)', licence: 'HPND', size: '~10 MB', alt: 'FFmpeg pehle se hai' },
    'python-dotenv': { why: '.env padhne ke liye', licence: 'BSD-3-Clause', size: '~50 KB', alt: 'os.environ haath se set kar sakte ho' },
    sqlalchemy: { why: 'Database ORM', licence: 'MIT', size: '~5 MB', alt: 'sqlite3 built-in hai' },
    pytest: { why: 'Testing (dev only)', licence: 'MIT', size: '~2 MB', dev: true, alt: 'unittest built-in hai' },
    'faster-whisper': { why: 'Offline speech-to-text (myai voice ke liye)', licence: 'MIT', size: '~100 MB+ model alag', alt: null },
    'piper-tts': { why: 'Offline Hindi voice (myai ke liye)', licence: 'MIT', size: '~50 MB+ voice model alag', alt: 'macOS say fallback hai' },
    beautifulsoup4: { why: 'HTML parse/scrape ke liye', licence: 'MIT', size: '~500 KB', alt: 'html.parser built-in hai' },
    openpyxl: { why: 'Excel file padhna/likhna', licence: 'MIT', size: '~3 MB', alt: null },
    pydantic: { why: 'Data validation', licence: 'MIT', size: '~5 MB', alt: 'dataclasses built-in hai' }
  },
  composer: {
    'guzzlehttp/guzzle': { why: 'HTTP requests ke liye', licence: 'MIT', size: '~1 MB', alt: 'PHP curl extension / file_get_contents' },
    'vlucas/phpdotenv': { why: '.env padhne ke liye', licence: 'BSD-3-Clause', size: '~200 KB', alt: 'getenv() haath se' },
    'monolog/monolog': { why: 'Logging ke liye', licence: 'MIT', size: '~500 KB', alt: 'error_log() built-in hai' },
    'phpmailer/phpmailer': { why: 'Email bhejne ke liye', licence: 'LGPL-2.1', size: '~500 KB', alt: 'mail() built-in hai par kamzor hai' },
    'intervention/image': { why: 'Image resize/process', licence: 'MIT', size: '~1 MB', alt: 'GD extension seedha use kar sakte ho' },
    'ramsey/uuid': { why: 'Unique ID ke liye', licence: 'MIT', size: '~300 KB', alt: 'random_bytes() se khud bana sakte ho' },
    'nesbot/carbon': { why: 'Date/time aasan banane ke liye', licence: 'MIT', size: '~2 MB', alt: 'DateTime built-in hai' },
    'phpunit/phpunit': { why: 'Testing (dev only)', licence: 'BSD-3-Clause', size: '~10 MB', dev: true, alt: null },
    'laravel/framework': { why: 'Laravel framework (poora project composer create-project se banta hai)', licence: 'MIT', size: '~50 MB+', alt: null }
  }
};
// Python import naam -> pip package naam (aksar alag hota hai)
const PY_IMPORT_TO_PACKAGE = { PIL: 'pillow', cv2: 'opencv-python', sklearn: 'scikit-learn',
  bs4: 'beautifulsoup4', yaml: 'pyyaml', dotenv: 'python-dotenv', Crypto: 'pycryptodome',
  jwt: 'pyjwt', MySQLdb: 'mysqlclient', psycopg2: 'psycopg2-binary', attr: 'attrs',
  dateutil: 'python-dateutil', telegram: 'python-telegram-bot', speech_recognition: 'SpeechRecognition' };
// PHP class -> composer package (common)
const PHP_CLASS_TO_PACKAGE = { 'GuzzleHttp\\Client': 'guzzlehttp/guzzle', 'Dotenv\\Dotenv': 'vlucas/phpdotenv',
  'Monolog\\Logger': 'monolog/monolog', 'PHPMailer\\PHPMailer\\PHPMailer': 'phpmailer/phpmailer',
  'Carbon\\Carbon': 'nesbot/carbon', 'Ramsey\\Uuid\\Uuid': 'ramsey/uuid',
  'Intervention\\Image\\ImageManager': 'intervention/image' };
const NODE_BUILTINS = new Set(['fs', 'path', 'http', 'https', 'crypto', 'os', 'util', 'events',
  'stream', 'url', 'querystring', 'child_process', 'net', 'tls', 'zlib', 'buffer', 'assert',
  'readline', 'worker_threads', 'cluster', 'dns', 'dgram', 'timers', 'process', 'module',
  'vm', 'string_decoder', 'punycode', 'tty', 'v8', 'perf_hooks', 'async_hooks', 'inspector',
  'trace_events', 'wasi', 'test', 'sqlite']);
const PY_BUILTINS = new Set(['os', 'sys', 'json', 're', 'math', 'time', 'datetime', 'random',
  'pathlib', 'subprocess', 'threading', 'collections', 'itertools', 'functools', 'typing',
  'urllib', 'http', 'sqlite3', 'csv', 'io', 'hashlib', 'base64', 'logging', 'argparse',
  'unittest', 'dataclasses', 'enum', 'string', 'textwrap', 'shutil', 'glob', 'tempfile',
  'socket', 'ssl', 'email', 'html', 'xml', 'zipfile', 'tarfile', 'configparser', 'uuid',
  'decimal', 'fractions', 'statistics', 'asyncio', 'concurrent', 'multiprocessing', 'queue',
  'signal', 'platform', 'traceback', 'warnings', 'contextlib', 'copy', 'pprint', 'secrets']);

// ------------------------------------------------------------ utilities
function projectDir(project, workspaceRoot) {
  return resolveProjectDir(project, workspaceRoot);
}
function loadStore() {
  try { const d = JSON.parse(fs.readFileSync(DATA_FILE, 'utf8'));
    return { requests: d.requests || [], history: d.history || [] };
  } catch (_) { return { requests: [], history: [] }; }
}
function saveStore(data) {
  fs.mkdirSync(path.dirname(DATA_FILE), { recursive: true });
  const tmp = DATA_FILE + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2));
  fs.renameSync(tmp, DATA_FILE);
}
function newId() { return Date.now().toString(36) + Math.random().toString(36).slice(2, 6); }
function readJson(file) { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch (_) { return null; } }

function levenshtein(a, b) {
  const dp = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array(b.length).fill(0)]);
  for (let j = 0; j <= b.length; j++) dp[0][j] = j;
  for (let i = 1; i <= a.length; i++) for (let j = 1; j <= b.length; j++) {
    dp[i][j] = Math.min(dp[i - 1][j] + 1, dp[i][j - 1] + 1,
      dp[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
  }
  return dp[a.length][b.length];
}
/** Typosquat check: mashhoor package se milta-julta par alag naam = khatra. */
function typosquatCheck(ecosystem, pkg) {
  const known = Object.keys(CATALOG[ecosystem] || {});
  const base = pkg.replace(/^@[^/]+\//, '').toLowerCase();
  if (known.includes(pkg.toLowerCase()) || known.includes(base)) return null;
  for (const k of known) {
    const kb = k.replace(/^[^/]+\//, '');
    if (base !== kb && levenshtein(base, kb) <= 2 && Math.abs(base.length - kb.length) <= 2) {
      return `⚠️ Naam mashhoor package "${k}" se bahut milta-julta hai par wahi nahi hai — ` +
        'typosquat (nakli package) ho sakta hai. Spelling pakki check karo, tabhi extra approval do.';
    }
  }
  if (/[-_]{2,}|[0-9]{3,}|free|official|secure|login|wallet|crypto-?miner/i.test(base)) {
    return '⚠️ Naam me shak wale shabd hain — registry par package ka author/downloads check karke hi extra approval do.';
  }
  return null;
}

const NAME_RULES = {
  npm: /^(@[a-z0-9][a-z0-9._-]*\/)?[a-z0-9][a-z0-9._-]*$/,
  pip: /^[A-Za-z0-9][A-Za-z0-9._-]*(\[[A-Za-z0-9,._-]+\])?$/,
  composer: /^[a-z0-9][a-z0-9._-]*\/[a-z0-9][a-z0-9._-]*$/
};
function validatePackage(ecosystem, pkg, version) {
  if (!NAME_RULES[ecosystem]) { const e = new Error('Ecosystem galat hai: ' + ecosystem); e.status = 400; throw e; }
  if (!NAME_RULES[ecosystem].test(String(pkg || ''))) {
    const e = new Error('Package naam sahi nahi lagta: ' + pkg + ' — install rok diya (suraksha).');
    e.status = 400; throw e;
  }
  if (version && !/^[A-Za-z0-9.^~<>=*|x -]{1,40}$/.test(String(version))) {
    const e = new Error('Version sahi nahi lagta: ' + version); e.status = 400; throw e;
  }
}

// ------------------------------------------------------------ installed check
function installedNpm(project, workspaceRoot) {
  const dir = projectDir(project, workspaceRoot);
  const pkg = readJson(path.join(dir, 'package.json')) || {};
  const out = {};
  for (const [name, ver] of Object.entries(pkg.dependencies || {})) out[name] = { version: ver, dev: false };
  for (const [name, ver] of Object.entries(pkg.devDependencies || {})) out[name] = { version: ver, dev: true };
  for (const name of Object.keys(out)) {
    out[name].onDisk = fs.existsSync(path.join(dir, 'node_modules', ...name.split('/')));
  }
  return out;
}
function installedPip(project, workspaceRoot) {
  const dir = projectDir(project, workspaceRoot);
  const out = {};
  for (const file of ['requirements.txt', 'requirements-dev.txt']) {
    try {
      for (const line of fs.readFileSync(path.join(dir, file), 'utf8').split('\n')) {
        const m = line.trim().match(/^([A-Za-z0-9._-]+)(\[[^\]]+\])?\s*([=<>!~]=?[^;#\s]*)?/);
        if (m && !line.trim().startsWith('#')) out[m[1].toLowerCase()] = { version: m[3] || '', file };
      }
    } catch (_) { /* file nahi hai */ }
  }
  const pyproject = (() => { try { return fs.readFileSync(path.join(dir, 'pyproject.toml'), 'utf8'); } catch (_) { return ''; } })();
  for (const m of pyproject.matchAll(/"([A-Za-z0-9._-]+)(?:\[[^\]]+\])?\s*[=<>!~][^"]*"/g)) {
    out[m[1].toLowerCase()] = out[m[1].toLowerCase()] || { version: '', file: 'pyproject.toml' };
  }
  return out;
}
function installedComposer(project, workspaceRoot) {
  const dir = projectDir(project, workspaceRoot);
  const cj = readJson(path.join(dir, 'composer.json')) || {};
  const out = {};
  for (const [name, ver] of Object.entries(cj.require || {})) {
    if (name !== 'php' && !name.startsWith('ext-')) out[name] = { version: ver, dev: false };
  }
  for (const [name, ver] of Object.entries(cj['require-dev'] || {})) out[name] = { version: ver, dev: true };
  for (const name of Object.keys(out)) out[name].onDisk = fs.existsSync(path.join(dir, 'vendor', ...name.split('/')));
  return out;
}
function installedFor(ecosystem, project, workspaceRoot) {
  return ecosystem === 'npm' ? installedNpm(project, workspaceRoot)
    : ecosystem === 'pip' ? installedPip(project, workspaceRoot) : installedComposer(project, workspaceRoot);
}
function venvPython(project, workspaceRoot) {
  const dir = projectDir(project, workspaceRoot);
  for (const cand of ['.venv/bin/python', 'venv/bin/python', '.venv/Scripts/python.exe', 'venv/Scripts/python.exe']) {
    const full = path.join(dir, cand);
    if (fs.existsSync(full)) return full;
  }
  return null;
}

// ------------------------------------------------------------ detection
function npmPackageOf(spec) {
  const s = String(spec || '').trim();
  if (!s || s.startsWith('.') || s.startsWith('/') || s.startsWith('node:')) return null;
  const base = s.startsWith('@') ? s.split('/').slice(0, 2).join('/') : s.split('/')[0];
  if (NODE_BUILTINS.has(base)) return null;
  return base;
}
function detectFromCode(files) {
  // files: [{path, content}] — import/require/use se missing package dhoondho
  const found = new Map(); // key ecosystem:pkg -> {ecosystem, package, from:[], importName}
  const add = (ecosystem, pkg, from, importName) => {
    if (!pkg) return;
    const key = ecosystem + ':' + pkg.toLowerCase();
    if (!found.has(key)) found.set(key, { ecosystem, package: pkg, from: [], importName: importName || pkg });
    if (from && !found.get(key).from.includes(from)) found.get(key).from.push(from);
  };
  for (const f of files || []) {
    const content = String(f.content || '');
    if (/\.(js|jsx|ts|tsx|mjs|cjs)$/i.test(f.path)) {
      for (const m of content.matchAll(/(?:from\s+|require\(\s*|import\(\s*|import\s+)['"]([^'"]+)['"]/g)) {
        add('npm', npmPackageOf(m[1]), f.path);
      }
    } else if (/\.py$/i.test(f.path)) {
      for (const m of content.matchAll(/^\s*(?:from|import)\s+([A-Za-z_][A-Za-z0-9_]*)/gm)) {
        if (PY_BUILTINS.has(m[1])) continue;
        add('pip', PY_IMPORT_TO_PACKAGE[m[1]] || m[1].toLowerCase(), f.path, m[1]);
      }
    } else if (/\.php$/i.test(f.path)) {
      for (const m of content.matchAll(/(?:^|[;{\n]|\?>|<\?php)\s*use\s+\\?([A-Za-z][A-Za-z0-9\\]*)/gm)) {
        const cls = m[1].replace(/\\[A-Z][A-Za-z0-9_]*$/, '');
        const pkg = PHP_CLASS_TO_PACKAGE[m[1]] || PHP_CLASS_TO_PACKAGE[cls];
        if (pkg) add('composer', pkg, f.path, m[1]);
      }
    }
  }
  return [...found.values()];
}
function detectFromError(errorText) {
  const text = String(errorText || '');
  const found = [];
  const seen = new Set();
  const add = (ecosystem, pkg, importName, evidence) => {
    if (!pkg) return;
    const key = ecosystem + ':' + pkg.toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);
    found.push({ ecosystem, package: pkg, from: ['error'], importName: importName || pkg, evidence });
  };
  for (const m of text.matchAll(/Cannot find module ['"]([^'"]+)['"]/g)) add('npm', npmPackageOf(m[1]), m[1], m[0]);
  for (const m of text.matchAll(/ERR_MODULE_NOT_FOUND[^'"]*['"]([^'"]+)['"]/g)) add('npm', npmPackageOf(m[1]), m[1], m[0].slice(0, 120));
  for (const m of text.matchAll(/ModuleNotFoundError: No module named ['"]([A-Za-z_][A-Za-z0-9_.]*)['"]/g)) {
    const top = m[1].split('.')[0];
    if (!PY_BUILTINS.has(top)) add('pip', PY_IMPORT_TO_PACKAGE[top] || top.toLowerCase(), top, m[0]);
  }
  for (const m of text.matchAll(/ImportError: No module named ([A-Za-z_][A-Za-z0-9_]*)/g)) {
    if (!PY_BUILTINS.has(m[1])) add('pip', PY_IMPORT_TO_PACKAGE[m[1]] || m[1].toLowerCase(), m[1], m[0]);
  }
  for (const m of text.matchAll(/Class ["']([A-Za-z\\][A-Za-z0-9\\]*)["'] not found/g)) {
    const pkg = PHP_CLASS_TO_PACKAGE[m[1]];
    if (pkg) add('composer', pkg, m[1], m[0]);
    else found.push({ ecosystem: 'composer', package: null, className: m[1], from: ['error'],
      evidence: m[0], note: 'Is class ka composer package pakka nahi pata — packagist.org par class naam search karke package naam khud batao, myai guess karke galat package nahi layega.' });
  }
  for (const m of text.matchAll(/npm (?:ERR!|error) code E404[\s\S]{0,200}?['"]([^'"]+)['"]/g)) {
    add('npm', npmPackageOf(m[1]), m[1], 'npm registry par ye package mila hi nahi (404) — naam galat ho sakta hai');
  }
  return found;
}

// ------------------------------------------------------------ proposals
function commandPreview(ecosystem, pkg, version, dev, project, opts = {}) {
  const spec = version ? (ecosystem === 'pip' ? `${pkg}==${String(version).replace(/^[=<>~^]+/, '')}`
    : ecosystem === 'composer' ? `${pkg}:${version}` : `${pkg}@${version}`) : pkg;
  if (ecosystem === 'npm') return `npm install ${dev ? '-D ' : ''}${spec}${opts.offline ? ' --prefer-offline' : ''}`;
  if (ecosystem === 'pip') return `${opts.venv ? '.venv/bin/python -m pip' : 'python3 -m pip'} install ${spec}` +
    (opts.wheelhouse ? ' --find-links cache/wheelhouse' : '');
  return `composer require ${dev ? '--dev ' : ''}${spec}`;
}
function rollbackPreview(ecosystem, pkg, project, workspaceRoot) {
  if (ecosystem === 'npm') return `npm uninstall ${pkg}`;
  if (ecosystem === 'pip') return `${venvPython(project, workspaceRoot) ? '.venv/bin/python -m pip' : 'python3 -m pip'} uninstall -y ${pkg}`;
  return `composer remove ${pkg}`;
}
function makeProposal({ project, workspaceRoot, ecosystem, package: pkg, version, dev, why, from, importName, evidence }) {
  validatePackage(ecosystem, pkg, version);
  const info = (CATALOG[ecosystem] || {})[String(pkg).toLowerCase()] || {};
  const installed = installedFor(ecosystem, project, workspaceRoot);
  const already = installed[String(pkg).toLowerCase()] || installed[pkg];
  const warnings = [];
  const typo = typosquatCheck(ecosystem, pkg);
  if (typo) warnings.push(typo);
  if (!info.why) warnings.push('Ye package myai ki known list me nahi hai — licence/size registry par khud check kar lena.');
  warnings.push('Install ke time package ke install-scripts chal sakte hain (npm/pip/composer) — isiliye sirf bharosemand package approve karo.');
  const alternatives = [];
  if (info.alt) alternatives.push({ name: 'Bina install', note: info.alt });
  for (const [name] of Object.entries(installed)) {
    if (name.toLowerCase() !== String(pkg).toLowerCase() &&
        (CATALOG[ecosystem] || {})[name.toLowerCase()] &&
        info.why && CATALOG[ecosystem][name.toLowerCase()].why === info.why) {
      alternatives.push({ name, note: 'Pehle se installed hai, wahi kaam karega' });
    }
  }
  const proposal = {
    id: newId(), project: slugify(project), workspaceRoot: workspaceRoot || null, ecosystem, package: pkg,
    version: version || 'latest', dev: dev != null ? !!dev : !!info.dev,
    why: why || info.why || 'Code me is package ka import mila hai, par project me installed nahi hai',
    licence: info.licence || 'pata nahi — registry par check karo',
    sizeApprox: info.size || 'pata nahi',
    from: from || [], importName: importName || pkg, evidence: evidence || null,
    alreadyInstalled: already ? { version: already.version, onDisk: !!already.onDisk,
      note: already.onDisk === false
        ? 'package.json/requirements me likha hai par disk par nahi hai — sirf `npm install` (bina naam) / requirements install se aa jayega'
        : 'Pehle se installed hai — dobara install ki zaroorat nahi' } : null,
    alternatives, warnings,
    needsExtraApproval: !!typo,
    command: commandPreview(ecosystem, pkg, version, dev != null ? dev : info.dev, project,
      { venv: !!venvPython(project, workspaceRoot), wheelhouse: fs.existsSync(WHEELHOUSE) }),
    rollback: rollbackPreview(ecosystem, pkg, project, workspaceRoot),
    status: already && already.onDisk ? 'already-installed' : 'pending-approval',
    createdAt: new Date().toISOString(),
    explanation: `📦 ${pkg}${version ? '@' + version : ''} (${ecosystem}) chahiye. ` +
      `${why || info.why || ''} Licence: ${info.licence || 'check karo'}, size approx ${info.size || 'pata nahi'}. ` +
      'Approve karoge tabhi install hoga, project folder ke andar hi. Reject karne par kuch nahi hoga' +
      (info.alt ? `, ya alternative: ${info.alt}` : '') + '.'
  };
  const store = loadStore();
  store.requests.unshift(proposal);
  store.requests = require('./limits').applyLimit(store.requests, require('./limits').LIMITS.dependencyHistory());
  saveStore(store);
  return proposal;
}
function proposeMany(project, detected, why, workspaceRoot) {
  return (detected || []).map(d => d.package
    ? makeProposal({ project, workspaceRoot, ecosystem: d.ecosystem, package: d.package,
        why: why || (d.evidence ? 'Error me mila: ' + d.evidence : undefined),
        from: d.from, importName: d.importName, evidence: d.evidence })
    : { ecosystem: d.ecosystem, package: null, className: d.className, status: 'needs-package-name',
        note: d.note, evidence: d.evidence });
}
function scanProject(project, extraFiles, workspaceRoot) {
  const dir = projectDir(project, workspaceRoot);
  let files = Array.isArray(extraFiles) ? extraFiles : [];
  if (!files.length && fs.existsSync(dir)) {
    const SKIP = new Set(['node_modules', 'vendor', '.git', '.venv', 'venv', '__pycache__', 'dist', 'build']);
    (function walk(d) {
      for (const e of fs.readdirSync(d, { withFileTypes: true })) {
        if (files.length >= require('./limits').LIMITS.scanFiles()) return;
        if (e.isDirectory()) { if (!SKIP.has(e.name)) walk(path.join(d, e.name)); continue; }
        if (!/\.(js|jsx|ts|tsx|mjs|cjs|py|php)$/i.test(e.name)) continue;
        const full = path.join(d, e.name);
        try { if (fs.statSync(full).size <= 200 * 1024) {
          files.push({ path: path.relative(dir, full), content: fs.readFileSync(full, 'utf8') });
        } } catch (_) { /* skip */ }
      }
    })(dir);
  }
  const detected = detectFromCode(files);
  const proposals = proposeMany(project, detected, undefined, workspaceRoot);
  return { project: slugify(project), filesScanned: files.length, detected,
    proposals, missing: proposals.filter(p => p.status === 'pending-approval'),
    note: proposals.some(p => p.status === 'pending-approval')
      ? 'Missing package mile hain — har ek ke liye alag Approve/Reject dabao. Bina approval kuch install nahi hoga.'
      : 'Koi missing package nahi mila. ✅' };
}
function detectAndPropose({ project, workspaceRoot, errorText, files, instruction }) {
  const out = [];
  if (errorText) out.push(...proposeMany(project, detectFromError(errorText), undefined, workspaceRoot));
  if (Array.isArray(files) && files.length) out.push(...proposeMany(project, detectFromCode(files), undefined, workspaceRoot));
  if (instruction) {
    // Plan/instruction me naam aaya ho: "axios install karo", "pip install requests"
    const text = String(instruction);
    for (const m of text.matchAll(/\b(npm|pip|composer)\s+(?:install|add|require)\s+(?:-D\s+|--dev\s+)?(@?[a-z0-9][a-z0-9._/-]*)/gi)) {
      const eco = m[1].toLowerCase() === 'pip' ? 'pip' : m[1].toLowerCase();
      try { out.push(makeProposal({ project, workspaceRoot, ecosystem: eco, package: m[2],
        why: 'Tumne instruction me maanga: ' + m[0], from: ['instruction'] })); } catch (_) { /* galat naam skip */ }
    }
    // Boli me package ka naam: "axios install karo", "requests library chahiye"
    if (/install|library|package|chahiye|add karo|lagao/i.test(text)) {
      for (const [eco, pkgs] of Object.entries(CATALOG)) {
        for (const name of Object.keys(pkgs)) {
          const re = new RegExp('\\b' + name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\b', 'i');
          if (re.test(text)) {
            try { out.push(makeProposal({ project, workspaceRoot, ecosystem: eco, package: name,
              why: 'Tumne instruction me maanga: ' + text.slice(0, 120), from: ['instruction'] })); }
            catch (_) { /* skip */ }
          }
        }
      }
    }
  }
  // duplicate proposal hatao (ek hi package do baar)
  const seen = new Set();
  return out.filter(p => { const k = p.ecosystem + ':' + (p.package || p.className);
    if (seen.has(k)) return false; seen.add(k); return true; });
}

// ------------------------------------------------------------ install
function runSpawn(cmd, args, cwd, timeoutMs = 300000) {
  return new Promise(resolve => {
    const log = [];
    let child;
    try { child = spawn(cmd, args, { cwd, env: { ...process.env, CI: '1', NO_COLOR: '1',
      npm_config_fund: 'false', PIP_DISABLE_PIP_VERSION_CHECK: '1' } }); }
    catch (e) { return resolve({ ok: false, exitCode: 1, log: [String(e.message)], error: e.message }); }
    const timer = setTimeout(() => { try { child.kill('SIGTERM'); } catch (_) {} }, timeoutMs);
    const push = buf => { for (const line of String(buf).split('\n')) {
      if (line.trim()) log.push(line.slice(0, 300)); if (log.length > 400) log.shift(); } };
    child.stdout.on('data', push);
    child.stderr.on('data', push);
    child.on('error', e => { clearTimeout(timer);
      resolve({ ok: false, exitCode: 1, log, error: e.code === 'ENOENT'
        ? `${cmd} is machine par mila nahi — pehle ${cmd} install karo (setup.sh dekho)` : e.message }); });
    child.on('close', code => { clearTimeout(timer);
      resolve({ ok: code === 0, exitCode: code, log, error: code === 0 ? null : `${cmd} exit code ${code}` }); });
  });
}
function isNetworkError(logText) {
  return /ENOTFOUND|ETIMEDOUT|ECONNRESET|ECONNREFUSED|EAI_AGAIN|network|getaddrinfo|Could not resolve|Connection error|Temporary failure|No matching distribution|Could not find a version/i
    .test(logText || '');
}
async function verifyImport(ecosystem, pkg, importName, dir, project, workspaceRoot) {
  if (ecosystem === 'npm') {
    const r = await runSpawn('node', ['-e',
      `try{require.resolve(${JSON.stringify(pkg)});console.log('OK')}catch(e){` +
      `import(${JSON.stringify(pkg)}).then(()=>console.log('OK')).catch(()=>{console.error(e.message);process.exit(1)})}`],
      dir, 30000);
    return { ok: r.ok, detail: r.ok ? `require/import "${pkg}" chal gaya ✅` : (r.log.join(' ') || r.error) };
  }
  if (ecosystem === 'pip') {
    const py = venvPython(project, workspaceRoot) || 'python3';
    const mod = (importName || pkg).replace(/-/g, '_');
    const r = await runSpawn(py, ['-c', `import ${mod}; print(getattr(${mod}, "__version__", "OK"))`], dir, 30000);
    return { ok: r.ok, detail: r.ok ? `import ${mod} chal gaya ✅ (${r.log.join(' ')})` : (r.log.join(' ') || r.error) };
  }
  const r = await runSpawn('php', ['-r',
    `require "vendor/autoload.php"; echo file_exists("vendor/${pkg}/composer.json") ? "OK" : "MISSING";`],
    dir, 30000);
  return { ok: r.ok && r.log.join('').includes('OK'),
    detail: r.ok ? `vendor/${pkg} autoload me hai ✅` : (r.log.join(' ') || r.error || 'php mila nahi') };
}
async function auditAfter(ecosystem, dir, project, workspaceRoot) {
  if (ecosystem === 'npm') {
    const r = await runSpawn('npm', ['audit', '--json'], dir, 120000);
    try {
      const raw = r.log.join('\n');
      const j = JSON.parse(raw.slice(raw.indexOf('{'), raw.lastIndexOf('}') + 1));
      if (!j.metadata || !j.metadata.vulnerabilities) {
        return { ran: false, note: 'npm audit nahi ho paya (registry/offline dikkat: ' +
          String(j.message || 'result adhura').slice(0, 160) + ') — net par "npm audit" khud chalakar check kar lena.' };
      }
      const v = j.metadata.vulnerabilities;
      const total = v.total != null ? v.total
        : Object.values(v).reduce((a, b) => a + (Number(b) || 0), 0);
      return { ran: true, vulnerabilities: v, total,
        note: total ? `⚠️ npm audit: ${total} vulnerability mili — "npm audit fix" chalane se pehle report dekho.`
          : 'npm audit saaf hai ✅' };
    } catch (_) { return { ran: false, note: 'npm audit ka result padh nahi paya (offline ho sakta hai): ' + r.log.slice(-2).join(' ') }; }
  }
  if (ecosystem === 'composer') {
    const r = await runSpawn('composer', ['audit', '--no-interaction'], dir, 120000);
    return { ran: r.ok || r.log.length > 0, note: r.log.slice(-3).join(' ') || 'composer audit chal gaya' };
  }
  const py = venvPython(project, workspaceRoot) || 'python3';
  const r = await runSpawn(py, ['-m', 'pip', 'check'], dir, 60000);
  return { ran: true, note: r.ok ? 'pip check saaf hai ✅ (koi tooti dependency nahi)'
    : 'pip check me dikkat: ' + r.log.slice(-3).join(' ') };
}

async function install({ requestId, project, workspaceRoot, ecosystem, package: pkg, version, dev,
  approved, extraApproval, global: globalInstall, offline, dryRun, importName }) {
  if (approved !== true) {
    const e = new Error('Approval zaroori hai — bina "Approve install" dabaye koi package download/install nahi hoga.');
    e.status = 400; throw e;
  }
  const store = loadStore();
  let proposal = requestId ? store.requests.find(r => r.id === requestId) : null;
  if (requestId && !proposal) { const e = new Error('Dependency request nahi mila: ' + requestId); e.status = 404; throw e; }
  if (!proposal) {
    if (!project || !ecosystem || !pkg) {
      const e = new Error('requestId ya (project + ecosystem + package) chahiye'); e.status = 400; throw e;
    }
    proposal = makeProposal({ project, workspaceRoot, ecosystem, package: pkg, version, dev, importName });
  }
  if (proposal.status === 'rejected') {
    const e = new Error('Ye request Reject ho chuki hai — naya proposal banao.'); e.status = 400; throw e;
  }
  if (proposal.needsExtraApproval && extraApproval !== true) {
    const e = new Error('⚠️ Is package par typosquat/shak warning hai. Naam pakka check karke ' +
      'extra approval (extraApproval) do, tabhi install hoga. Warnings: ' + proposal.warnings.join(' '));
    e.status = 403; throw e;
  }
  if (globalInstall && extraApproval !== true) {
    const e = new Error('Global install bina extra approval ke block hai. myai default project ke andar hi install karta hai.');
    e.status = 403; throw e;
  }
  validatePackage(proposal.ecosystem, proposal.package,
    proposal.version === 'latest' ? null : proposal.version);
  const dir = projectDir(proposal.project, proposal.workspaceRoot || workspaceRoot);
  fs.mkdirSync(dir, { recursive: true });
  const eco = proposal.ecosystem;
  const spec = proposal.version && proposal.version !== 'latest'
    ? (eco === 'pip' ? `${proposal.package}==${String(proposal.version).replace(/^[=<>~^]+/, '')}`
      : eco === 'composer' ? `${proposal.package}:${proposal.version}`
      : `${proposal.package}@${proposal.version}`) : proposal.package;

  let cmd; let args;
  if (eco === 'npm') {
    if (!fs.existsSync(path.join(dir, 'package.json'))) {
      fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify(
        { name: proposal.project, version: '1.0.0', private: true, description: '' }, null, 2) + '\n');
    }
    cmd = 'npm';
    args = ['install', ...(globalInstall ? ['-g'] : []), ...(proposal.dev ? ['-D'] : []), spec,
      offline ? '--offline' : '--prefer-offline', '--no-audit', '--no-fund'];
  } else if (eco === 'pip') {
    const py = venvPython(proposal.project, proposal.workspaceRoot || workspaceRoot);
    cmd = py || 'python3';
    args = ['-m', 'pip', 'install', spec,
      ...(fs.existsSync(WHEELHOUSE) ? ['--find-links', WHEELHOUSE] : []),
      ...(offline ? ['--no-index'] : [])];
    if (!py) proposal.warnings.push('Project me .venv nahi mila — system python me install ho raha hai. ' +
      'Behtar: python3 -m venv .venv bana lo, phir myai wahi use karega.');
  } else {
    cmd = 'composer';
    args = ['require', ...(proposal.dev ? ['--dev'] : []), spec, '--no-interaction'];
  }
  const commandLine = cmd + ' ' + args.join(' ');
  if (dryRun) {
    return { dryRun: true, proposal, command: commandLine, cwd: (proposal.workspaceRoot || workspaceRoot) ? dir : path.relative(ROOT, dir),
      note: 'Dry-run: kuch download/install nahi hua. Asli install ke liye Approve dabao.' };
  }
  proposal.status = 'installing';
  saveStore(loadStoreWith(proposal));
  const started = Date.now();
  const result = await runSpawn(cmd, args, dir);
  const logText = result.log.join('\n');
  let verify = null; let audit = null; let queued = false;
  if (result.ok) {
    verify = await verifyImport(eco, proposal.package, proposal.importName, dir, proposal.project, proposal.workspaceRoot || workspaceRoot);
    audit = await auditAfter(eco, dir, proposal.project, proposal.workspaceRoot || workspaceRoot);
    proposal.status = verify.ok ? 'installed' : 'installed-verify-failed';
  } else if (isNetworkError(logText) || offline) {
    queued = true;
    proposal.status = 'queued-online';
  } else {
    proposal.status = 'failed';
  }
  proposal.installedAt = new Date().toISOString();
  proposal.lastLog = result.log.slice(-60);
  const historyEntry = { id: newId(), requestId: proposal.id, project: proposal.project,
    ecosystem: eco, package: proposal.package, version: proposal.version, dev: proposal.dev,
    command: commandLine, ok: result.ok, status: proposal.status,
    verify: verify && verify.detail, audit: audit && audit.note,
    rollback: proposal.rollback, seconds: Math.round((Date.now() - started) / 1000),
    at: proposal.installedAt, logTail: result.log.slice(-20) };
  const store2 = loadStore();
  const idx = store2.requests.findIndex(r => r.id === proposal.id);
  if (idx >= 0) store2.requests[idx] = proposal; else store2.requests.unshift(proposal);
  store2.history.unshift(historyEntry);
  store2.history = require('./limits').applyLimit(store2.history, require('./limits').LIMITS.dependencyHistory());
  saveStore(store2);
  return { ok: result.ok, proposal, command: commandLine, log: result.log,
    verify, audit, queued,
    note: result.ok
      ? `✅ ${proposal.package} install ho gaya, package.json/lockfile update ho gaya. ${verify.detail} ${audit.note} ` +
        `Pasand na aaye to rollback: ${proposal.rollback}`
      : queued
        ? '🌐 Internet nahi mila / offline hai — install queue me daal diya. Net aane par Queue se "ab install karo" dabana, ' +
          'ya npm cache/pip wheelhouse me package ho to offline bhi chal jayega.'
        : `❌ Install fail hua. Log dekho. Kuch aadha install hua ho to rollback: ${proposal.rollback}` };
}
function loadStoreWith(proposal) {
  const store = loadStore();
  const idx = store.requests.findIndex(r => r.id === proposal.id);
  if (idx >= 0) store.requests[idx] = proposal; else store.requests.unshift(proposal);
  return store;
}
function reject(requestId, reason) {
  const store = loadStore();
  const proposal = store.requests.find(r => r.id === requestId);
  if (!proposal) { const e = new Error('Dependency request nahi mila: ' + requestId); e.status = 404; throw e; }
  proposal.status = 'rejected';
  proposal.rejectedAt = new Date().toISOString();
  proposal.rejectReason = reason || 'Amin ne reject kiya';
  saveStore(store);
  return { proposal, note: `❌ ${proposal.package} reject ho gaya — kuch install nahi hua.` +
    (proposal.alternatives.length ? ' Alternative: ' + proposal.alternatives.map(a => a.note).join('; ') : '') };
}
async function uninstall({ requestId, project, workspaceRoot, ecosystem, package: pkg, approved }) {
  if (approved !== true) {
    const e = new Error('Approval zaroori hai — bina approval package remove nahi hoga.'); e.status = 400; throw e;
  }
  const store = loadStore();
  const proposal = requestId ? store.requests.find(r => r.id === requestId) : null;
  const eco = ecosystem || (proposal && proposal.ecosystem);
  const name = pkg || (proposal && proposal.package);
  const proj = project || (proposal && proposal.project);
  if (!eco || !name || !proj) { const e = new Error('ecosystem + package + project chahiye'); e.status = 400; throw e; }
  validatePackage(eco, name);
  const dir = projectDir(proj, workspaceRoot || (proposal && proposal.workspaceRoot));
  let cmd; let args;
  if (eco === 'npm') { cmd = 'npm'; args = ['uninstall', name]; }
  else if (eco === 'pip') { cmd = venvPython(proj, workspaceRoot || (proposal && proposal.workspaceRoot)) || 'python3'; args = ['-m', 'pip', 'uninstall', '-y', name]; }
  else { cmd = 'composer'; args = ['remove', name, '--no-interaction']; }
  const result = await runSpawn(cmd, args, dir, 180000);
  if (proposal) { proposal.status = result.ok ? 'uninstalled' : proposal.status; saveStore(loadStoreWith(proposal)); }
  const store2 = loadStore();
  store2.history.unshift({ id: newId(), action: 'uninstall', project: slugify(proj), ecosystem: eco,
    package: name, command: cmd + ' ' + args.join(' '), ok: result.ok, at: new Date().toISOString(),
    logTail: result.log.slice(-20) });
  saveStore(store2);
  return { ok: result.ok, command: cmd + ' ' + args.join(' '), log: result.log,
    note: result.ok ? `✅ ${name} remove ho gaya (rollback pura).` : `❌ Remove fail hua, log dekho.` };
}
async function retryQueued({ approved } = {}) {
  if (approved !== true) {
    const e = new Error('Approval zaroori hai — queue wala install bhi tumhare Approve se chalega.');
    e.status = 400; throw e;
  }
  const queued = loadStore().requests.filter(r => r.status === 'queued-online');
  const results = [];
  for (const q of queued) {
    results.push(await install({ requestId: q.id, approved: true, extraApproval: true }));
  }
  return { queued: queued.length, results,
    note: queued.length ? 'Queue ke install try ho gaye — har ek ka result dekho.'
      : 'Queue khaali hai, koi pending install nahi.' };
}
function listRequests(project) {
  const store = loadStore();
  const filter = project ? slugify(project) : null;
  return { requests: store.requests.filter(r => !filter || r.project === filter),
    history: store.history.filter(h => !filter || h.project === filter),
    queued: store.requests.filter(r => r.status === 'queued-online' && (!filter || r.project === filter)) };
}
function status(project, workspaceRoot) {
  const out = { safety: 'Bina Approve dabaye kuch download/install nahi hota. Sudo hamesha block, ' +
      'global install bina extra approval block, typosquat par warning + extra approval. ' +
      'Install sirf chune hue project folder ke andar (purana project khula ho to wahi, warna workspace/projects/<project>/).',
    wheelhouse: fs.existsSync(WHEELHOUSE) ? path.relative(ROOT, WHEELHOUSE) : null,
    offlineNote: 'Offline me npm cache / pnpm store / pip wheelhouse (cache/wheelhouse) se install try hoga; ' +
      'na mile to queue me jayega, net aane par chalega.',
    ...listRequests(project) };
  if (project) out.installed = { npm: installedNpm(project, workspaceRoot), pip: installedPip(project, workspaceRoot),
    composer: installedComposer(project, workspaceRoot), venv: !!venvPython(project, workspaceRoot) };
  return out;
}

module.exports = { CATALOG, detectFromCode, detectFromError, detectAndPropose, scanProject,
  makeProposal, install, reject, uninstall, retryQueued, listRequests, status,
  typosquatCheck, validatePackage, commandPreview, installedFor };
