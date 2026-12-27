'use strict';
/**
 * ide.js — IDE / dev-tools helpers for myai (v1.5, zero npm dependencies).
 *
 * Project index, security scan, git assistant, API studio, database
 * assistant, XAMPP detect, artisan planner, deployment plans, test
 * generator, optimize hints aur screenshot-to-code prompt builder.
 *
 * Safety rules (hard):
 *  - .env / secrets / keys ki CONTENT kabhi read nahi hoti — sirf naam
 *    list hota hai (skippedSecrets), taaki galti se leak na ho.
 *  - Write actions (git commit/rollback/branch-create, file likhna,
 *    artisan execute, migration file) bina `approved:true` ke throw
 *    karte hain (err.code = 'APPROVAL_REQUIRED').
 *  - DB password kabhi args/log/return me nahi jata — mysql CLI ko
 *    MYSQL_PWD env se milta hai, backup plan me sirf $DB_* placeholders.
 *  - Sab heuristic hai (pattern-based, full parser nahi) — findings ko
 *    hint samjho, final decision code padh ke lo.
 */
const fs = require('fs');
const path = require('path');
const http = require('http');
const https = require('https');
const { execFileSync } = require('child_process');

// ---------------------------------------------------------------- helpers

const SKIP_DIRS = new Set([
  'node_modules', '.git', 'vendor', 'dist', 'build', '.next', '.nuxt',
  'coverage', '__pycache__', '.venv', 'venv', 'target', '.idea', '.vscode',
  'bower_components', '.cache', 'tmp', 'temp',
]);
const BINARY_EXT = new Set([
  'png', 'jpg', 'jpeg', 'gif', 'webp', 'ico', 'svg', 'mp3', 'mp4', 'wav',
  'mov', 'avi', 'zip', 'tar', 'gz', 'rar', '7z', 'pdf', 'exe', 'dll', 'so',
  'dylib', 'bin', 'woff', 'woff2', 'ttf', 'otf', 'eot', 'db', 'sqlite',
  'sqlite3', 'class', 'jar', 'pyc', 'lock',
]);
const LANG_BY_EXT = {
  js: 'JavaScript', mjs: 'JavaScript', cjs: 'JavaScript', jsx: 'React JSX',
  ts: 'TypeScript', tsx: 'React TSX', php: 'PHP', py: 'Python', html: 'HTML',
  htm: 'HTML', css: 'CSS', scss: 'SCSS', vue: 'Vue', sql: 'SQL', json: 'JSON',
  md: 'Markdown', sh: 'Shell', yml: 'YAML', yaml: 'YAML', xml: 'XML',
  java: 'Java', rb: 'Ruby', go: 'Go', rs: 'Rust', c: 'C', cpp: 'C++',
  cs: 'C#', blade: 'Blade', env: 'Env (name only)',
};
const MAX_READ_BYTES = 512 * 1024;

function extOf(file) {
  const base = path.basename(String(file || '')).toLowerCase();
  if (base.endsWith('.blade.php')) return 'blade';
  const m = base.match(/\.([a-z0-9]+)$/);
  return m ? m[1] : '';
}

/** Secret-like file? Iski content kabhi read nahi karni. */
function isSecretFile(file) {
  const base = path.basename(String(file || '')).toLowerCase();
  return (
    base === '.env' || base.startsWith('.env.') || base.endsWith('.env') ||
    /\.(pem|key|p12|pfx|keystore)$/.test(base) ||
    /^id_(rsa|dsa|ecdsa|ed25519)(\.pub)?$/.test(base) ||
    base.startsWith('credentials') || base.includes('secret') ||
    base === '.npmrc' || base === '.netrc' || base === 'wp-config.php' ||
    /^service-account.*\.json$/.test(base) || base === '.htpasswd'
  );
}

function redact(text) {
  return String(text || '')
    .replace(/(AKIA[0-9A-Z]{16})/g, 'AKIA***REDACTED***')
    .replace(/\b(ghp|gho|github_pat|sk|xox[baprs])[-_][A-Za-z0-9_\-]{8,}/g, '$1-***REDACTED***')
    .replace(/((?:password|passwd|pwd|api[_-]?key|secret|token|auth)\s*[:=]\s*['"])[^'"]*(['"])/gi, '$1***REDACTED***$2')
    .slice(0, 200);
}

function approvalError(action) {
  const err = new Error(
    'Approval zaroori hai: "' + action + '" ek write action hai. ' +
    'User se confirm karke approved:true bhejo. Kuch execute nahi hua.');
  err.code = 'APPROVAL_REQUIRED';
  err.status = 403;
  return err;
}
function requireApproval(opts, action) {
  if (!opts || opts.approved !== true) throw approvalError(action);
}

function assertRoot(root) {
  if (!root || typeof root !== 'string') throw new Error('root path zaroori hai');
  const abs = path.resolve(root);
  let st;
  try { st = fs.statSync(abs); } catch (_) { throw new Error('Folder nahi mila: ' + abs); }
  if (!st.isDirectory()) throw new Error('root folder nahi hai: ' + abs);
  return abs;
}

/** Walk project. Secret files sirf naam me aati hain, content kabhi nahi. */
function walk(root, opts) {
  const maxFiles = (opts && opts.maxFiles) || 5000;
  const files = [];
  const skippedSecrets = [];
  let truncated = false;
  const stack = [root];
  while (stack.length) {
    const dir = stack.pop();
    let entries;
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch (_) { continue; }
    entries.sort((a, b) => a.name.localeCompare(b.name));
    for (const e of entries) {
      const abs = path.join(dir, e.name);
      const rel = path.relative(root, abs);
      if (e.isDirectory()) {
        if (!SKIP_DIRS.has(e.name)) stack.push(abs);
      } else if (e.isFile()) {
        if (isSecretFile(e.name)) { skippedSecrets.push(rel); continue; }
        let size = 0;
        try { size = fs.statSync(abs).size; } catch (_) { /* ignore */ }
        files.push({ abs, rel, size, ext: extOf(e.name) });
        if (files.length >= maxFiles) { truncated = true; stack.length = 0; break; }
      }
    }
  }
  files.sort((a, b) => a.rel.localeCompare(b.rel));
  return { files, skippedSecrets, truncated };
}

function readSafe(file) {
  if (isSecretFile(file.abs) || BINARY_EXT.has(file.ext) || file.size > MAX_READ_BYTES) return null;
  try { return fs.readFileSync(file.abs, 'utf8'); } catch (_) { return null; }
}

function readJsonSafe(abs) {
  if (isSecretFile(abs)) return null;
  try { return JSON.parse(fs.readFileSync(abs, 'utf8')); } catch (_) { return null; }
}

// ---------------------------------------------------------- projectIndex

const ROUTE_PATTERNS = [
  // Express / Fastify / Koa-ish: app.get('/x'), router.post("/y")
  { re: /\b(?:app|router|server|fastify)\.(get|post|put|patch|delete|all|use)\s*\(\s*['"`]([^'"`]+)['"`]/i, kind: 'express' },
  // Laravel: Route::get('/x', ...)
  { re: /\bRoute::(get|post|put|patch|delete|any|match|resource|apiResource)\s*\(\s*['"]([^'"]+)['"]/i, kind: 'laravel' },
  // Flask: @app.route('/x', methods=['POST'])
  { re: /@\w+\.route\s*\(\s*['"]([^'"]+)['"](?:[^)]*methods\s*=\s*\[([^\]]*)\])?/i, kind: 'flask' },
  // Django: path('x/', view), re_path(...)
  { re: /\b(?:path|re_path|url)\s*\(\s*r?['"]([^'"]*)['"]/i, kind: 'django' },
  // NestJS-ish: @Get('x')
  { re: /@(Get|Post|Put|Patch|Delete)\s*\(\s*['"`]([^'"`]*)['"`]/, kind: 'nest' },
];

function detectRoutes(rel, content) {
  const routes = [];
  const lines = content.split('\n');
  lines.forEach((line, i) => {
    for (const p of ROUTE_PATTERNS) {
      const re = new RegExp(p.re.source, p.re.flags.includes('g') ? p.re.flags : p.re.flags + 'g');
      let m;
      while ((m = re.exec(line))) {
      let method = 'GET';
      let routePath = '';
      if (p.kind === 'flask') {
        routePath = m[1];
        method = m[2] ? m[2].replace(/['"\s]/g, '') : 'GET';
      } else if (p.kind === 'django') {
        routePath = '/' + m[1].replace(/^\//, '');
        method = 'ANY';
      } else {
        method = m[1].toUpperCase();
        routePath = m[2];
        if (method === 'RESOURCE' || method === 'APIRESOURCE') method = 'RESOURCE';
      }
      const key = method + ' ' + routePath;
      if (!routes.some(r => r.line === i + 1 && (r.method + ' ' + r.path) === key)) {
        routes.push({ method, path: routePath, file: rel, line: i + 1, kind: p.kind });
      }
      }
    }
  });
  return routes;
}

function detectFrameworks(root, files) {
  const fw = new Set();
  const rels = new Set(files.map(f => f.rel));
  const pkg = readJsonSafe(path.join(root, 'package.json'));
  if (pkg) {
    const deps = Object.assign({}, pkg.dependencies, pkg.devDependencies);
    const map = {
      express: 'Express', react: 'React', next: 'Next.js', vue: 'Vue',
      '@angular/core': 'Angular', fastify: 'Fastify', '@nestjs/core': 'NestJS',
      mongoose: 'Mongoose/MongoDB', sequelize: 'Sequelize', prisma: 'Prisma',
      mysql2: 'MySQL (mysql2)', electron: 'Electron', jest: 'Jest',
      vitest: 'Vitest', mocha: 'Mocha',
    };
    for (const k of Object.keys(map)) if (deps[k]) fw.add(map[k]);
    if (pkg.engines && pkg.engines.vscode) fw.add('VS Code Extension');
    if (!fw.size) fw.add('Node.js');
  }
  const composer = readJsonSafe(path.join(root, 'composer.json'));
  if (composer) {
    const req = Object.assign({}, composer.require, composer['require-dev']);
    if (req['laravel/framework']) fw.add('Laravel');
    if (req['phpunit/phpunit']) fw.add('PHPUnit');
    if (!fw.has('Laravel')) fw.add('PHP (Composer)');
  }
  if (rels.has('artisan')) fw.add('Laravel');
  if (files.some(f => path.basename(f.rel) === 'wp-config-sample.php') ||
      files.some(f => /(^|\/)wp-content\//.test(f.rel))) fw.add('WordPress');
  if (rels.has('manage.py')) fw.add('Django');
  const reqTxt = files.find(f => f.rel === 'requirements.txt');
  if (reqTxt) {
    const c = readSafe(reqTxt) || '';
    if (/flask/i.test(c)) fw.add('Flask');
    if (/django/i.test(c)) fw.add('Django');
    if (/pytest/i.test(c)) fw.add('pytest');
    fw.add('Python');
  }
  return { frameworks: [...fw], pkg, composer };
}

function projectIndex(root, opts) {
  const abs = assertRoot(root);
  const { files, skippedSecrets, truncated } = walk(abs, opts || {});
  const languages = {};
  let totalBytes = 0;
  for (const f of files) {
    totalBytes += f.size;
    const lang = LANG_BY_EXT[f.ext] || (f.ext ? '.' + f.ext : '(no ext)');
    if (!languages[lang]) languages[lang] = { files: 0, bytes: 0 };
    languages[lang].files += 1;
    languages[lang].bytes += f.size;
  }
  const { frameworks, pkg } = detectFrameworks(abs, files);

  const entryNames = new Set([
    'index.js', 'server.js', 'app.js', 'main.js', 'index.php', 'artisan',
    'manage.py', 'main.py', 'app.py', 'extension.js', 'index.html',
    'main.ts', 'index.ts', 'server.ts',
  ]);
  const entryPoints = [];
  if (pkg && pkg.main) entryPoints.push({ file: pkg.main, why: 'package.json main' });
  if (pkg && pkg.scripts) {
    for (const [name, cmd] of Object.entries(pkg.scripts)) {
      entryPoints.push({ file: 'npm run ' + name, why: String(cmd).slice(0, 120) });
    }
  }

  const routes = [];
  const models = [];
  const components = [];
  const controllers = [];
  const migrations = [];
  const tests = [];
  const topDirs = {};

  for (const f of files) {
    const rel = f.rel;
    const base = path.basename(rel);
    const top = rel.includes(path.sep) ? rel.split(path.sep)[0] : '(root)';
    topDirs[top] = (topDirs[top] || 0) + 1;

    if (entryNames.has(base) && rel.split(path.sep).length <= 3 &&
        !entryPoints.some(e => e.file === rel)) {
      entryPoints.push({ file: rel, why: 'common entry file' });
    }
    if (/(^|\/)(migrations?)\//i.test(rel) || /create_.*_table/i.test(base)) migrations.push(rel);
    if (/(^|\/)(tests?|__tests__|spec)\//i.test(rel) || /\.(test|spec)\.[a-z]+$/i.test(base) ||
        /Test\.php$/.test(base) || /^test_.*\.py$/.test(base)) tests.push(rel);
    if (/controller/i.test(base) && ['php', 'js', 'ts', 'py'].includes(f.ext)) controllers.push(rel);

    const content = readSafe(f);
    if (content == null) continue;
    if (['js', 'ts', 'mjs', 'cjs', 'php', 'py'].includes(f.ext)) {
      routes.push(...detectRoutes(rel, content));
    }
    const isModelDir = /(^|\/)(models?|Models)\//.test(rel);
    if (isModelDir || /extends\s+Model\b/.test(content) ||
        /mongoose\.model\s*\(/.test(content) || /sequelize\.define\s*\(/.test(content) ||
        /class\s+\w+\s*\(\s*models\.Model\s*\)/.test(content)) {
      const cm = content.match(/class\s+(\w+)/);
      models.push({ file: rel, name: cm ? cm[1] : base.replace(/\.[^.]+$/, '') });
    }
    if (['jsx', 'tsx', 'vue'].includes(f.ext) ||
        /(^|\/)components?\//i.test(rel)) {
      const cm = content.match(/(?:function|class|const)\s+([A-Z]\w*)/) ||
                 content.match(/export\s+default\s+(?:function\s+)?([A-Z]\w*)?/);
      components.push({ file: rel, name: (cm && cm[1]) || base.replace(/\.[^.]+$/, '') });
    }
  }

  const cap = (arr, n) => arr.slice(0, n || 200);
  const langSummary = Object.entries(languages)
    .sort((a, b) => b[1].files - a[1].files)
    .slice(0, 5).map(([k, v]) => k + ' (' + v.files + ')').join(', ');
  const summary =
    path.basename(abs) + ': ' + files.length + ' files, ' +
    (frameworks.length ? frameworks.join(' + ') : 'framework detect nahi hua') +
    '. Languages: ' + (langSummary || '—') + '. ' +
    routes.length + ' routes, ' + models.length + ' models, ' +
    components.length + ' components, ' + controllers.length + ' controllers, ' +
    migrations.length + ' migrations, ' + tests.length + ' test files. ' +
    (skippedSecrets.length
      ? skippedSecrets.length + ' secret file(s) sirf naam se list hui, content read nahi hua.'
      : 'Koi secret file nahi mili.');

  return {
    ok: true, root: abs, name: path.basename(abs),
    generatedAt: new Date().toISOString(),
    totalFiles: files.length, totalBytes, truncated,
    languages, frameworks, entryPoints: cap(entryPoints, 50),
    routes: cap(routes, 500), models: cap(models), components: cap(components),
    controllers: cap(controllers), migrations: cap(migrations), tests: cap(tests),
    topDirs, skippedSecrets, summary,
    files: cap(files.map(f => f.rel), 500),
    note: 'Heuristic scan hai. .env/secrets ki content kabhi read nahi hoti.',
  };
}

// ---------------------------------------------------------- securityScan

const PLACEHOLDER_RE = /(your[_-]?|xxxx|placeholder|changeme|example|sample|dummy|process\.env|getenv|\$_ENV|\$\{|<[^>]+>|\*{3,})/i;

const SECURITY_RULES = [
  { category: 'SQLi', rule: 'sql-string-concat', severity: 'high',
    re: /\b(query|execute|exec|raw|whereRaw|selectRaw)\s*\([^)]*(\+\s*\w|\$\{|['"]\s*\.\s*\$)/,
    message: 'SQL query me string jod/interpolation — SQL injection risk.',
    fix: 'Prepared statement / parameter binding use karo (? placeholders, PDO bind, Eloquent binding).' },
  { category: 'SQLi', rule: 'sql-string-build', severity: 'high',
    re: /(?:['"][^'"]*\b(?:SELECT|INSERT INTO|DELETE FROM|UPDATE\s+\w+\s+SET)\b[^'"]*['"]\s*(?:\+|\.\s*\$)|`[^`]*\b(?:SELECT|INSERT INTO|DELETE FROM|UPDATE\s+\w+\s+SET)\b[^`]*\$\{)/i,
    message: 'SQL string variable jod ke ban rahi hai — baad me query me jayegi to SQL injection.',
    fix: 'Query me ? placeholders rakho aur values binding se bhejo, string mat jodo.' },
  { category: 'SQLi', rule: 'sql-php-input', severity: 'high',
    re: /\b(mysqli_query|mysql_query|->query|->exec)\s*\([^)]*\$_(GET|POST|REQUEST|COOKIE)/,
    message: 'User input seedha SQL query me ja raha hai.',
    fix: 'PDO prepared statement + bindParam use karo, input kabhi query string me mat jodo.' },
  { category: 'SQLi', rule: 'sql-python-fstring', severity: 'high',
    re: /\b(execute|executemany)\s*\(\s*f['"]/,
    message: 'Python f-string SQL — injection risk.',
    fix: 'Parameterized query use karo: execute("... WHERE id=%s", (id,)).' },
  { category: 'XSS', rule: 'innerhtml', severity: 'high',
    re: /\.innerHTML\s*=(?!=)|\bdocument\.write\s*\(/,
    message: 'innerHTML/document.write — user data aaya to XSS.',
    fix: 'textContent use karo, ya trusted HTML ko sanitize (DOMPurify) karo.' },
  { category: 'XSS', rule: 'dangerously-set-innerhtml', severity: 'medium',
    re: /dangerouslySetInnerHTML|v-html\s*=/,
    message: 'Raw HTML render ho raha hai — XSS check karo.',
    fix: 'Sirf sanitized HTML do; user input ho to escape/sanitize zaroor.' },
  { category: 'XSS', rule: 'php-echo-input', severity: 'high',
    re: /\b(echo|print)\b[^;]*\$_(GET|POST|REQUEST|COOKIE)/,
    message: 'User input bina escape echo — reflected XSS.',
    fix: 'htmlspecialchars($x, ENT_QUOTES, "UTF-8") se escape karo (Blade me {{ }} auto-escape hai).' },
  { category: 'Secrets', rule: 'hardcoded-secret', severity: 'high',
    re: /\b(password|passwd|api[_-]?key|secret|access[_-]?token|auth[_-]?token)\b\s*[:=]\s*['"][^'"]{6,}['"]/i,
    message: 'Hardcoded secret code me hai — git me gaya to leak.',
    fix: '.env me rakho, code me env se padho, aur purana secret rotate karo.' },
  { category: 'Secrets', rule: 'aws-key', severity: 'high',
    re: /\bAKIA[0-9A-Z]{16}\b/,
    message: 'AWS access key jaisa pattern mila.',
    fix: 'Turant deactivate/rotate karo, env/secret manager use karo.' },
  { category: 'Secrets', rule: 'token-pattern', severity: 'high',
    re: /\b(ghp|gho|github_pat|sk-proj|sk|xox[baprs])[-_][A-Za-z0-9_\-]{16,}/,
    message: 'API token jaisa pattern mila.',
    fix: 'Token revoke karke naya banao, .env me rakho.' },
  { category: 'Secrets', rule: 'private-key', severity: 'high',
    re: /BEGIN (RSA |EC |OPENSSH )?PRIVATE KEY/,
    message: 'Private key code/file me hai.',
    fix: 'Key file ko repo se hatao, rotate karo, .gitignore me daalo.' },
  { category: 'Injection', rule: 'eval-input', severity: 'high',
    re: /\beval\s*\(|new\s+Function\s*\(/,
    message: 'eval/Function — code injection risk, slow bhi.',
    fix: 'JSON.parse / proper parser use karo, eval hatao.' },
  { category: 'Injection', rule: 'shell-exec-concat', severity: 'medium',
    re: /\b(exec|execSync|shell_exec|system|passthru)\s*\([^)]*(\+|\$\{|\.\s*\$)/,
    message: 'Shell command string jod ke ban raha hai — command injection risk.',
    fix: 'execFile + args array use karo, shell string mat banao.' },
  { category: 'Auth', rule: 'weak-hash', severity: 'medium',
    re: /\b(md5|sha1)\s*\([^)]*(pass|pwd)/i,
    message: 'Password ke liye md5/sha1 kamzor hai.',
    fix: 'password_hash() (PHP) / bcrypt / argon2 use karo.' },
  { category: 'Auth', rule: 'cors-wildcard', severity: 'low',
    re: /Access-Control-Allow-Origin['"]?\s*[:=]\s*['"]\*['"]/,
    message: 'CORS sab ke liye khula hai (*).',
    fix: 'Sirf apne domain allow karo, khaaskar credentials ke saath * kabhi nahi.' },
];

function securityScan(root, opts) {
  const abs = assertRoot(root);
  const { files, skippedSecrets, truncated } = walk(abs, opts || {});
  const findings = [];
  let scanned = 0;

  for (const f of files) {
    if (['md', 'txt'].includes(f.ext)) continue; // docs ke examples code nahi hain
    const content = readSafe(f);
    if (content == null) continue;
    scanned += 1;
    const lines = content.split('\n');
    lines.forEach((line, i) => {
      const t = line.trim();
      if (t.startsWith('//') || t.startsWith('#') || t.startsWith('*')) return;
      for (const rule of SECURITY_RULES) {
        if (!rule.re.test(line)) continue;
        if (rule.rule === 'hardcoded-secret' && PLACEHOLDER_RE.test(line)) continue;
        let severity = rule.severity;
        // innerHTML me static/escaped content kam risk hai — severity ghatao
        if (rule.rule === 'innerhtml' &&
            (/escapeHtml|sanitize/i.test(line) ||
             /\.innerHTML\s*=\s*['"][^'"]*['"]\s*;?$/.test(t))) severity = 'low';
        findings.push({
          file: f.rel, line: i + 1, severity,
          category: rule.category, rule: rule.rule,
          message: rule.message, fix: rule.fix, snippet: redact(t),
        });
      }
    });
    // CSRF: POST form bina token ke (file-level heuristic)
    const formMatch = /<form[^>]*method\s*=\s*['"]?post/i.exec(content);
    if (formMatch && !/(csrf|_token|@csrf)/i.test(content)) {
      findings.push({
        file: f.rel,
        line: content.slice(0, formMatch.index).split('\n').length,
        severity: 'medium', category: 'CSRF', rule: 'form-no-csrf',
        message: 'POST form me CSRF token nahi dikha.',
        fix: 'Laravel: @csrf, plain PHP: session token + hidden field, Express: csurf/sameSite cookie.',
        snippet: redact(formMatch[0]),
      });
    }
    // CSRF: Express POST + session/cookie, par csrf ka koi zikr nahi
    if (/\b(app|router)\.post\s*\(/.test(content) &&
        /(session|cookie)/i.test(content) && !/csrf/i.test(content) &&
        ['js', 'ts', 'mjs', 'cjs'].includes(f.ext)) {
      const idx = content.search(/\b(app|router)\.post\s*\(/);
      findings.push({
        file: f.rel, line: content.slice(0, idx).split('\n').length,
        severity: 'low', category: 'CSRF', rule: 'express-post-no-csrf',
        message: 'POST route + session/cookie hai, CSRF protection nahi dikha.',
        fix: 'SameSite=Lax/Strict cookie ya CSRF token middleware lagao.',
        snippet: redact(content.slice(idx, idx + 80)),
      });
    }
  }

  // Secret file repo me padi hai to sirf naam se warn karo (content nahi padhi)
  for (const rel of skippedSecrets) {
    if (/\.example$|\.sample$/.test(rel)) continue;
    findings.push({
      file: rel, line: 0, severity: 'medium', category: 'Secrets',
      rule: 'secret-file-present',
      message: 'Secret file project me hai (content read nahi ki gayi). Git me commit mat karo.',
      fix: '.gitignore me .env/*.key daalo; agar commit ho gayi ho to secrets rotate karo.',
      snippet: '(content intentionally not read)',
    });
  }

  const order = { high: 0, medium: 1, low: 2 };
  findings.sort((a, b) => order[a.severity] - order[b.severity] ||
    a.file.localeCompare(b.file) || a.line - b.line);
  const summary = { high: 0, medium: 0, low: 0, total: findings.length };
  for (const x of findings) summary[x.severity] += 1;
  return {
    ok: true, root: abs, scannedFiles: scanned, truncated,
    skippedSecrets, summary, findings: findings.slice(0, 1000),
    note: 'Pattern-based heuristic hai — har finding code padh ke confirm karo. Secrets ki content read nahi hoti, snippet redacted hai.',
  };
}

// ---------------------------------------------------------- gitAssistant

function runGit(root, args, opts) {
  try {
    return execFileSync('git', ['-C', root].concat(args), {
      encoding: 'utf8', timeout: (opts && opts.timeoutMs) || 30000,
      maxBuffer: 8 * 1024 * 1024,
    });
  } catch (e) {
    const out = String((e.stdout || '') + (e.stderr || '')).trim();
    const err = new Error('git ' + args[0] + ' fail: ' + (out.slice(0, 500) || e.message));
    err.code = /not a git repository/i.test(out) ? 'NOT_GIT_REPO' : 'GIT_ERROR';
    err.stdout = String(e.stdout || '');
    throw err;
  }
}

function gitStatus(root) {
  const raw = runGit(root, ['status', '--porcelain=v1', '-b']);
  const lines = raw.split('\n').filter(Boolean);
  let branch = null;
  const changes = [];
  for (const line of lines) {
    if (line.startsWith('## ')) { branch = line.slice(3).split('...')[0].replace(/^No commits yet on /, '').trim(); continue; }
    changes.push({ status: line.slice(0, 2), file: line.slice(3) });
  }
  return { branch, clean: changes.length === 0, changes };
}

/**
 * gitAssistant(root, action, opts)
 * Read:  'status' | 'diff' | 'branch' | 'log'
 * Write (approved:true zaroori): 'checkpoint'|'commit' | 'rollback' |
 *        'branch-create' | 'checkout'
 */
function gitAssistant(root, action, opts) {
  const abs = assertRoot(root);
  opts = opts || {};
  const act = String(action || 'status').toLowerCase();

  if (act === 'status') return Object.assign({ ok: true, action: act, root: abs }, gitStatus(abs));

  if (act === 'diff') {
    const args = ['diff'];
    if (opts.staged) args.push('--cached');
    if (opts.stat) args.push('--stat');
    if (opts.file) {
      if (String(opts.file).startsWith('-')) throw new Error('Galat file path');
      args.push('--', String(opts.file));
    }
    const diff = runGit(abs, args);
    return { ok: true, action: act, root: abs, staged: !!opts.staged,
      diff: diff.slice(0, 200000), truncated: diff.length > 200000 };
  }

  if (act === 'branch') {
    const current = runGit(abs, ['rev-parse', '--abbrev-ref', 'HEAD']).trim();
    const branches = runGit(abs, ['branch', '--format=%(refname:short)'])
      .split('\n').map(s => s.trim()).filter(Boolean);
    return { ok: true, action: act, root: abs, current, branches };
  }

  if (act === 'log') {
    const n = Math.min(Math.max(parseInt(opts.limit, 10) || 10, 1), 100);
    const raw = runGit(abs, ['log', '-' + n, '--pretty=format:%h%x09%ad%x09%s', '--date=short']);
    const commits = raw.split('\n').filter(Boolean).map(l => {
      const [hash, date, ...rest] = l.split('\t');
      return { hash, date, subject: rest.join('\t') };
    });
    return { ok: true, action: act, root: abs, commits };
  }

  if (act === 'checkpoint' || act === 'commit') {
    requireApproval(opts, 'git ' + act);
    const st = gitStatus(abs);
    // Secret file commit hone se roko — naam hi bataya jata hai, content nahi.
    const secretChanges = st.changes.filter(c => isSecretFile(c.file.replace(/^.* -> /, '')));
    if (secretChanges.length && !opts.allowSecretFiles) {
      const err = new Error('Secret file(s) commit me ja sakti hain: ' +
        secretChanges.map(c => c.file).join(', ') +
        '. Pehle .gitignore me daalo. Kuch commit nahi hua.');
      err.code = 'SECRET_FILES_PRESENT';
      throw err;
    }
    if (Array.isArray(opts.files) && opts.files.length) {
      for (const f of opts.files) {
        if (String(f).startsWith('-') || isSecretFile(f)) {
          throw new Error('Ye file add nahi hogi: ' + f);
        }
      }
      runGit(abs, ['add', '--'].concat(opts.files.map(String)));
    } else {
      runGit(abs, ['add', '-A']);
    }
    let staged = true;
    try { runGit(abs, ['diff', '--cached', '--quiet']); staged = false; }
    catch (_) { staged = true; } // exit 1 = staged changes hain
    if (!staged) {
      return { ok: true, action: act, root: abs, committed: false,
        note: 'Commit karne ko kuch nahi — working tree clean hai.' };
    }
    const message = String(opts.message ||
      'checkpoint: ' + new Date().toISOString().slice(0, 16).replace('T', ' ')).slice(0, 200);
    runGit(abs, ['commit', '-m', message]);
    const hash = runGit(abs, ['rev-parse', '--short', 'HEAD']).trim();
    return { ok: true, action: act, root: abs, committed: true, hash, message,
      note: 'Checkpoint ban gaya. Rollback: gitAssistant(root,"rollback",{ref:"' + hash + '",approved:true})' };
  }

  if (act === 'rollback') {
    requireApproval(opts, 'git rollback');
    const ref = String(opts.ref || 'HEAD');
    if (!/^[A-Za-z0-9][A-Za-z0-9._\-/{}~^@]*$/.test(ref)) throw new Error('Galat git ref: ' + ref);
    const mode = ['soft', 'mixed', 'hard'].includes(opts.mode) ? opts.mode : 'hard';
    const before = runGit(abs, ['rev-parse', '--short', 'HEAD']).trim();
    runGit(abs, ['reset', '--' + mode, ref]);
    const after = runGit(abs, ['rev-parse', '--short', 'HEAD']).trim();
    return { ok: true, action: act, root: abs, mode, ref, before, after,
      warning: mode === 'hard'
        ? 'Hard reset: uncommitted changes chale gaye. Wapas chahiye to reflog dekho: git reflog'
        : 'Reset ho gaya (' + mode + ').' };
  }

  if (act === 'branch-create' || act === 'checkout') {
    requireApproval(opts, 'git ' + act);
    const name = String(opts.name || opts.branch || '');
    if (!/^[A-Za-z0-9][A-Za-z0-9._\-/]*$/.test(name)) throw new Error('Galat branch naam: ' + name);
    if (act === 'branch-create') runGit(abs, ['checkout', '-b', name]);
    else runGit(abs, ['checkout', name]);
    return { ok: true, action: act, root: abs, branch: name };
  }

  throw new Error('Unknown git action: ' + act +
    ' (status|diff|branch|log|checkpoint|commit|rollback|branch-create|checkout)');
}

// ------------------------------------------------------------- apiStudio

function apiDocs(root) {
  const idx = projectIndex(root);
  const paths = {};
  for (const r of idx.routes) {
    const p = r.path.startsWith('/') ? r.path : '/' + r.path;
    if (!paths[p]) paths[p] = {};
    const method = (r.method === 'ANY' || r.method === 'RESOURCE' || r.method === 'USE')
      ? 'get' : r.method.toLowerCase();
    paths[p][method] = {
      summary: r.method + ' ' + p,
      description: 'Detected in ' + r.file + ':' + r.line + ' (' + r.kind + ')',
      responses: { 200: { description: 'OK' } },
    };
  }
  const md = ['# API Docs — ' + idx.name, '',
    idx.routes.length + ' routes detected (heuristic scan).', '',
    '| Method | Path | File |', '|---|---|---|']
    .concat(idx.routes.map(r => '| ' + r.method + ' | `' + r.path + '` | ' + r.file + ':' + r.line + ' |'))
    .join('\n');
  return {
    ok: true, root: idx.root, routeCount: idx.routes.length,
    routes: idx.routes, markdown: md,
    openapi: { openapi: '3.0.0',
      info: { title: idx.name + ' API', version: '0.1.0' }, paths },
  };
}

function httpRequestOnce(urlStr, method, headers, body, timeoutMs) {
  return new Promise((resolve, reject) => {
    const u = new URL(urlStr);
    const lib = u.protocol === 'https:' ? https : http;
    const req = lib.request(u, { method, headers, timeout: timeoutMs }, (res) => {
      const chunks = [];
      let size = 0;
      res.on('data', c => {
        size += c.length;
        if (size <= 1024 * 1024) chunks.push(c);
      });
      res.on('end', () => resolve({
        status: res.statusCode, headers: res.headers,
        body: Buffer.concat(chunks).toString('utf8'),
        truncated: size > 1024 * 1024,
      }));
    });
    req.on('timeout', () => req.destroy(new Error('Request timeout (' + timeoutMs + 'ms)')));
    req.on('error', reject);
    if (body != null && body !== '') req.write(body);
    req.end();
  });
}

/**
 * apiStudio({method,url,headers,body,timeoutMs})  -> HTTP request bhejo
 * apiStudio({action:'docs', root}) ya apiStudio({root}) -> routes se docs
 * Dono diye to request + docs dono milenge.
 */
async function apiStudio(req) {
  req = req || {};
  if ((req.action === 'docs' || req.docs) && req.root && !req.url) return apiDocs(req.root);
  if (!req.url && req.root) return apiDocs(req.root);
  if (!req.url) throw new Error('apiStudio: url ya root (docs ke liye) zaroori hai');

  let urlStr = String(req.url);
  let parsed;
  try { parsed = new URL(urlStr); } catch (_) { throw new Error('Galat URL: ' + urlStr); }
  if (!['http:', 'https:'].includes(parsed.protocol)) {
    throw new Error('Sirf http/https URL allowed hai');
  }
  const method = String(req.method || 'GET').toUpperCase();
  if (!/^(GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS)$/.test(method)) {
    throw new Error('Galat HTTP method: ' + method);
  }
  const headers = Object.assign({}, req.headers || {});
  let body = req.body;
  if (body != null && typeof body === 'object') {
    body = JSON.stringify(body);
    if (!Object.keys(headers).some(k => k.toLowerCase() === 'content-type')) {
      headers['Content-Type'] = 'application/json';
    }
  }
  const timeoutMs = Math.min(Math.max(parseInt(req.timeoutMs, 10) || 15000, 100), 30000);
  const started = Date.now();
  let res = await httpRequestOnce(urlStr, method, headers, body, timeoutMs);
  let redirects = 0;
  while (req.followRedirects !== false && [301, 302, 303, 307, 308].includes(res.status) &&
         res.headers.location && redirects < 5) {
    const next = new URL(res.headers.location, urlStr).toString();
    const h2 = Object.assign({}, headers);
    if (new URL(next).host !== new URL(urlStr).host) {
      // Doosre host ko Authorization/Cookie mat bhejo
      for (const k of Object.keys(h2)) {
        if (/^(authorization|cookie)$/i.test(k)) delete h2[k];
      }
    }
    const m2 = res.status === 303 ? 'GET' : method;
    urlStr = next;
    res = await httpRequestOnce(urlStr, m2, h2, m2 === 'GET' ? null : body, timeoutMs);
    redirects += 1;
  }
  let json = null;
  try { json = JSON.parse(res.body); } catch (_) { /* not json */ }
  const safeHeaders = {};
  for (const [k, v] of Object.entries(res.headers)) {
    safeHeaders[k] = /^(set-cookie|authorization)$/i.test(k) ? '***REDACTED***' : v;
  }
  const out = {
    ok: res.status >= 200 && res.status < 400,
    request: { method, url: String(req.url) }, // headers echo nahi (auth leak na ho)
    status: res.status, headers: safeHeaders,
    body: res.body, json, truncated: res.truncated,
    durationMs: Date.now() - started, redirects,
  };
  if (req.root) out.docs = apiDocs(req.root);
  return out;
}

// ------------------------------------------------------- databaseAssistant

function sqlIdent(name, what) {
  const s = String(name || '');
  if (!/^[A-Za-z_][A-Za-z0-9_]{0,63}$/.test(s)) {
    throw new Error('Galat ' + (what || 'identifier') + ': "' + s + '" (sirf letters/numbers/_ allowed)');
  }
  return s;
}
const SQL_TYPES = {
  string: 'VARCHAR(255)', varchar: 'VARCHAR(255)', text: 'TEXT',
  longtext: 'LONGTEXT', integer: 'INT', int: 'INT', bigint: 'BIGINT',
  smallint: 'SMALLINT', tinyint: 'TINYINT', boolean: 'TINYINT(1)',
  bool: 'TINYINT(1)', decimal: 'DECIMAL(10,2)', float: 'FLOAT',
  double: 'DOUBLE', date: 'DATE', datetime: 'DATETIME',
  timestamp: 'TIMESTAMP NULL', time: 'TIME', json: 'JSON',
};
const LARAVEL_TYPES = {
  string: 'string', varchar: 'string', text: 'text', longtext: 'longText',
  integer: 'integer', int: 'integer', bigint: 'bigInteger',
  smallint: 'smallInteger', tinyint: 'tinyInteger', boolean: 'boolean',
  bool: 'boolean', decimal: 'decimal', float: 'float', double: 'double',
  date: 'date', datetime: 'dateTime', timestamp: 'timestamp', time: 'time',
  json: 'json',
};

function normalizeColumns(opts) {
  let cols = opts.columns || [];
  if (cols && !Array.isArray(cols) && typeof cols === 'object') {
    cols = Object.entries(cols).map(([name, type]) =>
      typeof type === 'string' ? { name, type } : Object.assign({ name }, type));
  }
  if (!Array.isArray(cols) || !cols.length) {
    throw new Error('columns zaroori hain, jaise [{name:"title",type:"string"}] ya {title:"string"}');
  }
  return cols.map(c => {
    const typeKey = String(c.type || 'string').toLowerCase();
    if (typeKey !== 'enum' && !SQL_TYPES[typeKey]) {
      throw new Error('Unknown column type: ' + c.type + ' (allowed: ' +
        Object.keys(SQL_TYPES).join(', ') + ', enum)');
    }
    const col = {
      name: sqlIdent(c.name, 'column name'), type: typeKey,
      length: c.length ? Math.min(parseInt(c.length, 10) || 255, 65535) : null,
      nullable: c.nullable === true, unique: !!c.unique, index: !!c.index,
      primary: !!c.primary, autoIncrement: !!c.autoIncrement,
      default: c.default, values: c.values,
    };
    if (typeKey === 'enum') {
      const vals = (c.values || []).map(v => String(v));
      if (!vals.length || vals.some(v => !/^[A-Za-z0-9_ \-]+$/.test(v))) {
        throw new Error('enum ke liye saaf values do: {type:"enum",values:["draft","live"]}');
      }
      col.values = vals;
    }
    return col;
  });
}

function columnSql(col) {
  let typeSql;
  if (col.type === 'enum') typeSql = "ENUM('" + col.values.join("','") + "')";
  else if ((col.type === 'string' || col.type === 'varchar') && col.length) {
    typeSql = 'VARCHAR(' + col.length + ')';
  } else typeSql = SQL_TYPES[col.type];
  let s = '`' + col.name + '` ' + typeSql;
  if (col.autoIncrement) s += ' AUTO_INCREMENT';
  s += col.nullable ? ' NULL' : ' NOT NULL';
  if (col.default !== undefined) {
    if (col.default === null) s += ' DEFAULT NULL';
    else if (typeof col.default === 'number' || typeof col.default === 'boolean') {
      s += ' DEFAULT ' + (col.default === true ? 1 : col.default === false ? 0 : col.default);
    } else s += " DEFAULT '" + String(col.default).replace(/'/g, "''") + "'";
  }
  if (col.unique) s += ' UNIQUE';
  return s;
}

function schemaBrowser(opts) {
  const env = process.env;
  const host = opts.host || env.DB_HOST || env.MYSQL_HOST;
  const user = opts.user || env.DB_USER || env.DB_USERNAME || env.MYSQL_USER;
  const password = env.DB_PASSWORD || env.MYSQL_PASSWORD || env.MYSQL_PWD;
  const database = opts.database || env.DB_NAME || env.DB_DATABASE || env.MYSQL_DATABASE;
  const port = String(opts.port || env.DB_PORT || env.MYSQL_PORT || 3306);
  const missing = [];
  if (!host) missing.push('DB_HOST');
  if (!user) missing.push('DB_USER');
  if (!password) missing.push('DB_PASSWORD');
  if (!database) missing.push('DB_NAME');
  if (missing.length) {
    return { available: false, missing,
      note: 'Schema browser ke liye env me ye set karo: ' + missing.join(', ') +
        '. Password kabhi code/log me mat likho.' };
  }
  sqlIdent(database, 'database name');
  if (!/^\d+$/.test(port)) throw new Error('Galat DB port');
  const query =
    "SELECT TABLE_NAME, COLUMN_NAME, COLUMN_TYPE, IS_NULLABLE, COLUMN_KEY " +
    "FROM information_schema.COLUMNS WHERE TABLE_SCHEMA='" + database +
    "' ORDER BY TABLE_NAME, ORDINAL_POSITION";
  try {
    const out = execFileSync('mysql', [
      '-h', String(host), '-P', port, '-u', String(user),
      '--batch', '--skip-column-names', '-e', query,
    ], {
      encoding: 'utf8', timeout: 10000, maxBuffer: 4 * 1024 * 1024,
      // Password sirf env se — args/log/return me kabhi nahi.
      env: Object.assign({}, env, { MYSQL_PWD: password }),
    });
    const tables = {};
    for (const line of out.split('\n').filter(Boolean)) {
      const [table, column, type, nullable, key] = line.split('\t');
      if (!tables[table]) tables[table] = [];
      tables[table].push({ column, type, nullable: nullable === 'YES', key: key || '' });
    }
    return { available: true, host: String(host), database,
      tableCount: Object.keys(tables).length, tables };
  } catch (e) {
    let msg = String(e.stderr || e.message || e);
    if (password) msg = msg.split(password).join('***REDACTED***');
    return { available: false, host: String(host), database,
      error: /ENOENT/.test(msg) || e.code === 'ENOENT'
        ? 'mysql CLI nahi mila — XAMPP/MySQL client install karo ya PATH me daalo.'
        : msg.slice(0, 300) };
  }
}

/**
 * databaseAssistant({table, columns, database?, timestamps?, action?, ...})
 * - schema/migration/CRUD SQL generate karta hai (koi DB write nahi)
 * - backup command PLAN deta hai (execute nahi karta)
 * - action:'schema' / schemaBrowser:true par env creds se mysql CLI se
 *   schema padhta hai (password kabhi return/log nahi hota)
 * - outputPath diya to migration file likhta hai — approved:true zaroori
 */
function databaseAssistant(opts) {
  opts = opts || {};
  if (opts.action === 'schema' || opts.schemaBrowser === true) {
    return Object.assign({ ok: true, action: 'schema' }, schemaBrowser(opts));
  }
  const table = sqlIdent(opts.table, 'table name');
  const database = opts.database ? sqlIdent(opts.database, 'database name') : null;
  const cols = normalizeColumns(opts);
  const timestamps = opts.timestamps !== false;
  const hasId = cols.some(c => c.name === 'id' || c.primary);

  const defs = [];
  if (!hasId) defs.push('`id` BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY');
  for (const c of cols) defs.push(columnSql(c));
  for (const c of cols) if (c.primary && c.name !== 'id') defs.push('PRIMARY KEY (`' + c.name + '`)');
  for (const c of cols) if (c.index && !c.unique) defs.push('INDEX `idx_' + table + '_' + c.name + '` (`' + c.name + '`)');
  if (timestamps) {
    if (!cols.some(c => c.name === 'created_at')) defs.push('`created_at` TIMESTAMP NULL DEFAULT NULL');
    if (!cols.some(c => c.name === 'updated_at')) defs.push('`updated_at` TIMESTAMP NULL DEFAULT NULL');
  }
  const createTable =
    'CREATE TABLE IF NOT EXISTS `' + table + '` (\n  ' + defs.join(',\n  ') +
    '\n) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;';
  const dropTable = 'DROP TABLE IF EXISTS `' + table + '`;';

  const writable = cols.filter(c => !c.autoIncrement).map(c => c.name);
  const placeholders = writable.map(() => '?').join(', ');
  const crud = {
    insert: 'INSERT INTO `' + table + '` (' + writable.map(c => '`' + c + '`').join(', ') +
      ') VALUES (' + placeholders + ');',
    selectById: 'SELECT * FROM `' + table + '` WHERE `id` = ?;',
    selectAll: 'SELECT * FROM `' + table + '` ORDER BY `id` DESC LIMIT ? OFFSET ?;',
    update: 'UPDATE `' + table + '` SET ' +
      writable.map(c => '`' + c + '` = ?').join(', ') + ' WHERE `id` = ?;',
    delete: 'DELETE FROM `' + table + '` WHERE `id` = ?;',
    note: 'Hamesha ? placeholders + binding use karo — values query string me kabhi mat jodo (SQLi). LIMIT/OFFSET ko int bind karo.',
  };

  const laravelCols = cols.map(c => {
    let line;
    if (c.type === 'enum') {
      line = "            $table->enum('" + c.name + "', ['" + c.values.join("', '") + "'])";
    } else if ((c.type === 'string' || c.type === 'varchar') && c.length) {
      line = "            $table->string('" + c.name + "', " + c.length + ')';
    } else {
      line = '            $table->' + LARAVEL_TYPES[c.type] + "('" + c.name + "')";
    }
    if (c.nullable) line += '->nullable()';
    if (c.unique) line += '->unique()';
    if (c.index && !c.unique) line += '->index()';
    if (c.default !== undefined && c.default !== null) {
      line += '->default(' + (typeof c.default === 'string'
        ? "'" + String(c.default).replace(/'/g, "\\'") + "'" : c.default) + ')';
    }
    return line + ';';
  });
  const laravelMigration =
    "<?php\n\nuse Illuminate\\Database\\Migrations\\Migration;\n" +
    "use Illuminate\\Database\\Schema\\Blueprint;\n" +
    "use Illuminate\\Support\\Facades\\Schema;\n\n" +
    "return new class extends Migration {\n" +
    "    public function up(): void {\n" +
    "        Schema::create('" + table + "', function (Blueprint $table) {\n" +
    (hasId ? '' : '            $table->id();\n') +
    laravelCols.join('\n') + '\n' +
    (timestamps ? '            $table->timestamps();\n' : '') +
    "        });\n    }\n\n" +
    "    public function down(): void {\n" +
    "        Schema::dropIfExists('" + table + "');\n    }\n};\n";

  const dbName = database || '$DB_NAME';
  const backupPlan = {
    requiresApproval: true, executed: false,
    note: 'Ye sirf plan hai — command khud chalao ya approved flow se. Password command me kabhi mat likho; MYSQL_PWD env ya ~/.my.cnf use karo.',
    commands: [
      'export MYSQL_PWD="$DB_PASSWORD"   # .env se, terminal history me password mat likho',
      'mysqldump -h "$DB_HOST" -u "$DB_USER" --single-transaction --routines ' +
        (database ? database : '"$DB_NAME"') + ' > backup-' + (database || 'db') + '-$(date +%F-%H%M).sql',
      'gzip backup-' + (database || 'db') + '-*.sql   # optional',
      '# Restore (destructive — pehle confirm): mysql -h "$DB_HOST" -u "$DB_USER" ' +
        (database ? database : '"$DB_NAME"') + ' < backup-file.sql',
    ],
    database: dbName,
  };

  const result = {
    ok: true, table, database,
    schema: { createTable, dropTable },
    migration: { sql: createTable, laravelPhp: laravelMigration,
      suggestedFile: 'database/migrations/' +
        new Date().toISOString().slice(0, 10).replace(/-/g, '_') +
        '_000000_create_' + table + '_table.php' },
    crud, backupPlan,
    snippets: {
      phpPdo: "$stmt = $pdo->prepare('" + crud.insert.replace(/'/g, "\\'") + "');\n" +
        '$stmt->execute([' + writable.map(c => '$' + c).join(', ') + ']);',
      nodeMysql2: "await pool.execute('" + crud.insert + "', [" + writable.join(', ') + ']);',
    },
  };

  if (opts.outputPath) {
    requireApproval(opts, 'migration file likhna');
    const outAbs = path.resolve(String(opts.outputPath));
    fs.mkdirSync(path.dirname(outAbs), { recursive: true });
    fs.writeFileSync(outAbs, opts.format === 'sql' ? createTable + '\n' : laravelMigration);
    result.written = outAbs;
  }
  return result;
}

// ------------------------------------------------------------ xamppDetect

function phpVersionOf(phpPath) {
  try {
    const out = execFileSync(phpPath, ['-v'], { encoding: 'utf8', timeout: 5000 });
    const m = /PHP\s+([0-9]+\.[0-9]+\.[0-9]+)/.exec(out);
    return m ? m[1] : out.split('\n')[0].trim();
  } catch (_) { return null; }
}

function listHtdocsProjects(htdocs) {
  const projects = [];
  let entries = [];
  try { entries = fs.readdirSync(htdocs, { withFileTypes: true }); } catch (_) { return projects; }
  for (const e of entries.slice(0, 100)) {
    if (!e.isDirectory() || e.name.startsWith('.')) continue;
    const dir = path.join(htdocs, e.name);
    const has = (n) => { try { return fs.existsSync(path.join(dir, n)); } catch (_) { return false; } };
    projects.push({
      name: e.name, path: dir,
      type: has('artisan') ? 'Laravel'
        : has('wp-config.php') || has('wp-content') ? 'WordPress'
        : has('index.php') ? 'PHP' : has('index.html') ? 'Static' : 'Folder',
      url: 'http://localhost/' + e.name + '/',
    });
  }
  return projects;
}

/** xamppDetect({candidates?, phpPath?}) — macOS + Linux (+Windows path check). */
function xamppDetect(opts) {
  opts = opts || {};
  const candidates = opts.candidates || [
    process.env.XAMPP_HOME,
    '/Applications/XAMPP',            // macOS
    '/Applications/XAMPP/xamppfiles', // macOS (andar wala)
    '/opt/lampp',                     // Linux
    'C:\\xampp',                      // Windows
  ].filter(Boolean);

  for (const root of candidates) {
    let isDir = false;
    try { isDir = fs.statSync(root).isDirectory(); } catch (_) { /* nahi hai */ }
    if (!isDir) continue;
    const htdocs = [path.join(root, 'htdocs'),
      path.join(root, 'xamppfiles', 'htdocs')]
      .find(p => { try { return fs.statSync(p).isDirectory(); } catch (_) { return false; } }) || null;
    const phpPath = opts.phpPath || [
      path.join(root, 'bin', 'php'),
      path.join(root, 'xamppfiles', 'bin', 'php'),
      path.join(root, 'php', 'php.exe'),
      path.join(root, 'php', 'php'),
    ].find(p => { try { return fs.existsSync(p); } catch (_) { return false; } }) || null;
    return {
      ok: true, found: true, platform: process.platform, root, htdocs,
      php: { path: phpPath, version: phpPath ? phpVersionOf(phpPath) : null },
      mysql: { path: [path.join(root, 'bin', 'mysql'),
        path.join(root, 'xamppfiles', 'bin', 'mysql'),
        path.join(root, 'mysql', 'bin', 'mysql.exe')]
        .find(p => { try { return fs.existsSync(p); } catch (_) { return false; } }) || null },
      projects: htdocs ? listHtdocsProjects(htdocs) : [],
      candidatesChecked: candidates,
      note: 'Project htdocs me rakho, browser me http://localhost/<project>/ kholo. Apache+MySQL XAMPP panel se start karo.',
    };
  }
  // XAMPP nahi mila — system PHP hai kya, wo bata do (fallback).
  const sysPhp = opts.phpPath || 'php';
  const sysVersion = phpVersionOf(sysPhp);
  return {
    ok: true, found: false, platform: process.platform, root: null, htdocs: null,
    php: { path: sysVersion ? sysPhp : null, version: sysVersion },
    projects: [], candidatesChecked: candidates,
    installHint: process.platform === 'darwin'
      ? 'XAMPP macOS: apachefriends.org se download karke /Applications/XAMPP me install karo. Ya Homebrew: brew install php mysql'
      : 'XAMPP Linux: apachefriends.org se installer /opt/lampp me lagao. Ya system packages: sudo apt install php mysql-server',
    note: sysVersion
      ? 'XAMPP nahi mila, par system PHP ' + sysVersion + ' hai — php -S localhost:8000 se local server chal sakta hai.'
      : 'XAMPP bhi nahi, system PHP bhi nahi mila.',
  };
}

// -------------------------------------------------------- artisanAssistant

const ARTISAN_ALLOWED = {
  'list': { desc: 'Saare artisan commands list karo', write: false },
  'about': { desc: 'Laravel app info', write: false },
  '--version': { desc: 'Laravel version', write: false },
  'route:list': { desc: 'Saare routes list karo', write: false },
  'migrate:status': { desc: 'Migration status dekho', write: false },
  'test': { desc: 'Tests chalao (code execute hota hai)', write: false },
  'make:model': { desc: 'Model banao', write: true },
  'make:controller': { desc: 'Controller banao', write: true },
  'make:migration': { desc: 'Migration banao', write: true },
  'make:request': { desc: 'Form request banao', write: true },
  'make:resource': { desc: 'API resource banao', write: true },
  'make:seeder': { desc: 'Seeder banao', write: true },
  'make:factory': { desc: 'Factory banao', write: true },
  'make:middleware': { desc: 'Middleware banao', write: true },
  'make:command': { desc: 'Artisan command banao', write: true },
  'migrate': { desc: 'Pending migrations chalao (DB badlega)', write: true },
  'migrate:rollback': { desc: 'Last migration batch rollback (DB badlega)', write: true },
  'db:seed': { desc: 'Seeders chalao (DB me data jayega)', write: true },
  'cache:clear': { desc: 'App cache clear', write: true },
  'config:clear': { desc: 'Config cache clear', write: true },
  'config:cache': { desc: 'Config cache banao (deploy par)', write: true },
  'route:clear': { desc: 'Route cache clear', write: true },
  'route:cache': { desc: 'Route cache banao (deploy par)', write: true },
  'view:clear': { desc: 'Blade view cache clear', write: true },
  'view:cache': { desc: 'Blade views compile karo', write: true },
  'optimize': { desc: 'Optimize cache banao (deploy par)', write: true },
  'optimize:clear': { desc: 'Optimize cache clear', write: true },
  'storage:link': { desc: 'storage symlink banao', write: true },
  'key:generate': { desc: 'APP_KEY banao (.env badlega — purani encrypted data toot sakta hai)', write: true, destructive: true },
  'queue:work': { desc: 'Queue worker (lambe samay chalta hai — terminal me chalao)', write: true, longRunning: true },
  'schedule:run': { desc: 'Due scheduled tasks chalao', write: true },
};
const ARTISAN_BLOCKED = {
  'tinker': 'Interactive shell hai — terminal me khud chalao.',
  'migrate:fresh': 'Saari tables drop karke dobara banata hai — data jayega. Manual confirm ke saath terminal me chalao.',
  'migrate:refresh': 'Rollback + migrate — data risk. Terminal me manual chalao.',
  'db:wipe': 'Poora DB saaf kar deta hai. Blocked.',
  'env': '.env values dikha sakta hai. Blocked.',
  'down': 'Site maintenance mode me jayegi. Manual karo.',
};

/**
 * artisanAssistant(cmd, {root?, execute?, approved?})
 * Default sirf PLAN deta hai. execute:true par whitelist command chalti hai;
 * write commands ke liye approved:true zaroori. Blocked hamesha blocked.
 */
function artisanAssistant(cmd, opts) {
  opts = opts || {};
  const raw = Array.isArray(cmd) ? cmd.join(' ') : String(cmd || '');
  const cleaned = raw.replace(/^php\s+artisan\s+/i, '').trim();
  if (!cleaned) throw new Error('artisan command do, jaise "route:list" ya "make:model Post -m"');
  if (/[;&|`$<>\n\r]|\$\(/.test(cleaned)) {
    return { ok: false, allowed: false, command: 'php artisan ' + cleaned,
      reason: 'Shell metacharacters (; & | ` $) allowed nahi hain.' };
  }
  const tokens = cleaned.split(/\s+/);
  const name = tokens[0];
  const args = tokens.slice(1);
  for (const a of args) {
    if (!/^-{0,2}[A-Za-z0-9][A-Za-z0-9._\-/:=\[\]\\]*$/.test(a)) {
      return { ok: false, allowed: false, command: 'php artisan ' + cleaned,
        reason: 'Argument samajh nahi aaya / allowed nahi: ' + a };
    }
  }
  if (ARTISAN_BLOCKED[name]) {
    return { ok: false, allowed: false, blocked: true,
      command: 'php artisan ' + cleaned, reason: ARTISAN_BLOCKED[name] };
  }
  const spec = ARTISAN_ALLOWED[name];
  if (!spec) {
    return { ok: false, allowed: false, command: 'php artisan ' + cleaned,
      reason: 'Ye command whitelist me nahi hai.',
      allowedCommands: Object.keys(ARTISAN_ALLOWED) };
  }
  const plan = {
    ok: true, allowed: true, command: 'php artisan ' + cleaned,
    argv: ['artisan', name].concat(args), name, args,
    description: spec.desc, write: !!spec.write,
    destructive: !!spec.destructive, longRunning: !!spec.longRunning,
    requiresApproval: !!spec.write, executed: false,
    note: spec.write
      ? 'Write command hai — chalane ke liye user approval (approved:true) zaroori.'
      : 'Read-only command hai.',
  };
  if (args.includes('--force')) {
    plan.requiresApproval = true;
    plan.warning = '--force hai: production par bina confirm mat chalao.';
  }
  if (!opts.execute) return plan;

  if (plan.requiresApproval) requireApproval(opts, 'php artisan ' + name);
  if (spec.longRunning) throw new Error(name + ' lambe samay chalta hai — apne terminal me chalao: ' + plan.command);
  const root = assertRoot(opts.root || '.');
  if (!fs.existsSync(path.join(root, 'artisan'))) {
    throw new Error('artisan file nahi mili: ' + root + ' (Laravel project root do)');
  }
  try {
    const out = execFileSync(opts.phpPath || 'php', plan.argv, {
      cwd: root, encoding: 'utf8', timeout: opts.timeoutMs || 120000,
      maxBuffer: 4 * 1024 * 1024,
    });
    plan.executed = true;
    plan.output = out.slice(0, 50000);
    return plan;
  } catch (e) {
    const err = new Error('artisan fail: ' +
      String((e.stdout || '') + (e.stderr || '') || e.message).slice(0, 1000));
    err.code = 'ARTISAN_ERROR';
    throw err;
  }
}

// ---------------------------------------------------------- deploymentPlan

function deploymentPlan(type, opts) {
  opts = opts || {};
  const t = String(type || 'hostinger-laravel').toLowerCase().replace(/[\s_]+/g, '-');
  const app = opts.appName || 'your-app';
  const plans = {
    'hostinger-laravel': {
      title: 'Laravel ko Hostinger (shared hosting) par deploy karo',
      envKeys: ['APP_NAME', 'APP_ENV=production', 'APP_DEBUG=false', 'APP_URL',
        'APP_KEY', 'DB_CONNECTION=mysql', 'DB_HOST', 'DB_PORT', 'DB_DATABASE',
        'DB_USERNAME', 'DB_PASSWORD', 'MAIL_*'],
      steps: [
        ['Local par taiyaar karo', 'composer install --no-dev --optimize-autoloader && npm ci && npm run build && php artisan test'],
        ['Backup lo', 'Purani site + DB ka backup (hPanel > Backups / mysqldump). Bina backup deploy mat karo.'],
        ['hPanel me DB banao', 'hPanel > Databases > MySQL: database + user banao, naam/user/password note karo (chat me mat bhejo).'],
        ['PHP version set karo', 'hPanel > PHP Configuration: Laravel ke hisaab se PHP 8.2+ chuno, extensions (mbstring, xml, curl, zip, gd) on karo.'],
        ['Files upload karo', 'Project ko public_html ke BAHAR wale folder (jaise ~/laravel-app) me upload karo — .env, node_modules, .git mat bhejo. vendor bhi server par composer se banao ya zip me bhejo.'],
        ['public_html ko public se jodo', 'public_html ka content hata ke Laravel ke public/ ka content wahan rakho, aur index.php me paths ../laravel-app/vendor/autoload.php aur ../laravel-app/bootstrap/app.php ki taraf point karo. (Subdomain ho to document root seedha public/ set kar sakte ho.)'],
        ['.env server par banao', 'Server par .env banao (hPanel File Manager): APP_ENV=production, APP_DEBUG=false, APP_URL=https://domain, DB_* values. Local .env upload mat karo.'],
        ['APP_KEY + migrate', 'php artisan key:generate (sirf pehli baar) phir php artisan migrate --force. Dono write actions hain — approval ke baad.'],
        ['Storage link + permissions', 'php artisan storage:link (shared hosting par symlink na chale to public/storage folder manually banao). storage/ aur bootstrap/cache ko 775 do.'],
        ['Cache banao', 'php artisan config:cache && php artisan route:cache && php artisan view:cache'],
        ['SSL + domain', 'hPanel > SSL: free SSL install karo, Force HTTPS on karo. APP_URL https wala rakho.'],
        ['Cron (scheduler)', 'hPanel > Cron Jobs: har minute — php /home/USER/laravel-app/artisan schedule:run'],
        ['Queue note', 'Shared hosting par queue:work daemon nahi chalta — sync driver ya cron se queue:work --stop-when-empty chalao.'],
        ['Test karo', 'Home, login, ek form submit, image upload, mail — sab live par check karo. Error aaye to storage/logs/laravel.log dekho (APP_DEBUG live par false hi rakho).'],
      ],
      warnings: [
        'APP_DEBUG=true production par kabhi nahi — secrets leak hote hain.',
        '.env git/upload me kabhi mat bhejo.',
        'migrate --force se pehle DB backup zaroor.',
      ],
      rollback: 'Purana folder/zip wapas rakho + DB backup restore karo + php artisan config:clear. Isiliye har deploy se pehle backup.',
    },
    'hostinger-php': {
      title: 'Plain PHP site Hostinger par deploy karo',
      envKeys: ['DB_HOST', 'DB_NAME', 'DB_USER', 'DB_PASSWORD (config file server par, git me nahi)'],
      steps: [
        ['Local test', 'XAMPP par poori site test karo, PHP version note karo.'],
        ['Backup', 'public_html + DB backup lo.'],
        ['DB banao', 'hPanel > MySQL Databases me DB + user banao, SQL import phpMyAdmin se karo.'],
        ['Upload', 'Files public_html me upload karo (FTP/File Manager). Config me server DB details daalo.'],
        ['PHP version', 'hPanel > PHP Configuration me sahi version chuno.'],
        ['Permissions', 'Upload folders ko 755/775, config file ko 600/644.'],
        ['SSL + test', 'Free SSL + Force HTTPS, phir saare pages/forms test karo.'],
      ],
      warnings: ['DB password wali config git me mat rakho.', 'Error display production par off rakho (display_errors=Off).'],
      rollback: 'Backup zip + DB dump restore karo.',
    },
    'laravel': {
      title: 'Laravel deploy (VPS / general server)',
      envKeys: ['APP_ENV=production', 'APP_DEBUG=false', 'APP_KEY', 'DB_*', 'QUEUE_CONNECTION', 'CACHE_STORE'],
      steps: [
        ['Server taiyaar', 'PHP 8.2+, Composer, MySQL, Nginx/Apache, Node (build ke liye).'],
        ['Code lao', 'git clone/pull release folder me; composer install --no-dev --optimize-autoloader; npm ci && npm run build'],
        ['.env', 'Server par .env banao, php artisan key:generate (pehli baar).'],
        ['Migrate', 'DB backup ke baad php artisan migrate --force (approval ke saath).'],
        ['Permissions/link', 'chown www-data storage bootstrap/cache; php artisan storage:link'],
        ['Cache', 'php artisan optimize (config+route+view cache).'],
        ['Web server', 'Document root = public/, HTTPS (Let\'s Encrypt), php-fpm.'],
        ['Queue + scheduler', 'Supervisor se queue:work, cron se schedule:run har minute.'],
        ['Test + monitor', 'Smoke test, logs (storage/logs), uptime check.'],
      ],
      warnings: ['APP_DEBUG=false rakho.', 'Deploy se pehle backup + maintenance window plan karo.'],
      rollback: 'Pichla release folder symlink wapas + migrate:rollback sirf soch ke (data loss ho sakta hai).',
    },
    'node': {
      title: 'Node.js app deploy karo',
      envKeys: ['NODE_ENV=production', 'PORT', 'DATABASE_URL (secret manager/env me)'],
      steps: [
        ['Build', 'npm ci --omit=dev; npm run build (agar hai); npm test'],
        ['Env', 'Server par env vars set karo — .env git me nahi.'],
        ['Process manager', 'pm2 start server.js --name ' + app + ' && pm2 save && pm2 startup'],
        ['Reverse proxy', 'Nginx se domain -> localhost:PORT, HTTPS Let\'s Encrypt se.'],
        ['Test', 'Health endpoint + main flows check karo, pm2 logs dekho.'],
      ],
      warnings: ['App ko root user se mat chalao.', 'Secrets env me rakho, code me nahi.'],
      rollback: 'pm2 se purana version start karo / git checkout pichla tag + npm ci + pm2 reload.',
    },
    'static': {
      title: 'Static site deploy karo',
      envKeys: [],
      steps: [
        ['Build', 'npm run build — output folder (dist/) check karo.'],
        ['Upload', 'dist/ ka content public_html / hosting root me upload karo.'],
        ['SPA fallback', 'React/Vue router ho to .htaccess/nginx rewrite index.html par set karo.'],
        ['SSL + cache', 'HTTPS on karo, assets par cache headers lagao.'],
        ['Test', 'Saare routes refresh karke test karo.'],
      ],
      warnings: ['API keys frontend bundle me dikhti hain — secret key frontend me kabhi nahi.'],
      rollback: 'Purana dist backup wapas upload karo.',
    },
  };
  const key = plans[t] ? t
    : t === 'hostinger' ? 'hostinger-laravel'
    : t === 'php' ? 'hostinger-php' : null;
  if (!key) {
    throw new Error('Unknown deployment type: ' + type +
      ' (hostinger-laravel | hostinger-php | laravel | node | static)');
  }
  const p = plans[key];
  return {
    ok: true, type: key, title: p.title, appName: app,
    steps: p.steps.map(([title, detail], i) => ({ step: i + 1, title, detail })),
    checklist: p.steps.map(([title]) => '[ ] ' + title),
    envKeys: p.envKeys, warnings: p.warnings, rollback: p.rollback,
    note: 'Ye plan hai — server par kuch execute nahi hua. Har write step (migrate, upload, .env) approval ke baad karo.',
  };
}

// ----------------------------------------------------------- testGenerator

function detectExports(content, ext) {
  const names = new Set();
  let m;
  if (['js', 'jsx', 'ts', 'tsx', 'mjs', 'cjs'].includes(ext)) {
    const re1 = /(?:export\s+(?:async\s+)?(?:function|class|const|let|var)\s+|(?:async\s+)?function\s+|class\s+)([A-Za-z_$][\w$]*)/g;
    while ((m = re1.exec(content))) names.add(m[1]);
    const re2 = /exports\.([A-Za-z_$][\w$]*)\s*=/g;
    while ((m = re2.exec(content))) names.add(m[1]);
    const me = /module\.exports\s*=\s*\{([^}]*)\}/.exec(content);
    if (me) me[1].split(',').forEach(part => {
      const n = part.split(':')[0].trim();
      if (/^[A-Za-z_$][\w$]*$/.test(n)) names.add(n);
    });
  } else if (ext === 'php') {
    const re = /class\s+(\w+)|public\s+(?:static\s+)?function\s+(\w+)/g;
    while ((m = re.exec(content))) names.add(m[1] || m[2]);
  } else if (ext === 'py') {
    const re = /^(?:def|class)\s+(\w+)/gm;
    while ((m = re.exec(content))) if (!m[1].startsWith('_')) names.add(m[1]);
  }
  return [...names].slice(0, 30);
}

/**
 * testGenerator(root, file, {write?, approved?, overwrite?})
 * ya testGenerator({root, file, ...})
 * Default sirf content + run-command PLAN. write:true par approved zaroori.
 */
function testGenerator(root, file, opts) {
  if (root && typeof root === 'object') { opts = root; file = opts.file; root = opts.root; }
  opts = opts || {};
  const absRoot = assertRoot(root || '.');
  if (!file) throw new Error('testGenerator: file zaroori hai');
  const srcAbs = path.isAbsolute(file) ? file : path.join(absRoot, file);
  if (isSecretFile(srcAbs)) throw new Error('Secret file ke liye test nahi banega (content read nahi hoti).');
  let content;
  try { content = fs.readFileSync(srcAbs, 'utf8'); }
  catch (_) { throw new Error('File nahi mili: ' + srcAbs); }
  const ext = extOf(srcAbs);
  const base = path.basename(srcAbs).replace(/\.[^.]+$/, '');
  const relSrc = path.relative(absRoot, srcAbs);
  const detected = detectExports(content, ext);

  let framework = 'node:test';
  let suggestedPath;
  let testContent;
  let runCommand;

  if (ext === 'php') {
    framework = 'PHPUnit';
    const className = base.replace(/[^A-Za-z0-9]/g, '') + 'Test';
    suggestedPath = path.join('tests', className + '.php');
    const methods = (detected.length ? detected : ['example']).map(n =>
      '    public function test_' + n + '(): void\n    {\n' +
      '        // TODO: ' + n + ' ka asal behaviour assert karo\n' +
      '        $this->assertTrue(true);\n    }').join('\n\n');
    testContent = '<?php\n\nuse PHPUnit\\Framework\\TestCase;\n\n' +
      'final class ' + className + ' extends TestCase\n{\n' + methods + '\n}\n';
    runCommand = 'vendor/bin/phpunit ' + suggestedPath.split(path.sep).join('/');
  } else if (ext === 'py') {
    framework = 'pytest';
    suggestedPath = path.join('tests', 'test_' + base + '.py');
    const fns = (detected.length ? detected : ['example']).map(n =>
      'def test_' + n + '():\n    # TODO: ' + n + ' ka asal behaviour assert karo\n    assert True').join('\n\n\n');
    testContent = '"""Tests for ' + relSrc + ' (auto-generated stub)."""\n\n\n' + fns + '\n';
    runCommand = 'pytest ' + suggestedPath.split(path.sep).join('/');
  } else if (['js', 'jsx', 'ts', 'tsx', 'mjs', 'cjs'].includes(ext)) {
    const pkg = readJsonSafe(path.join(absRoot, 'package.json')) || {};
    const deps = Object.assign({}, pkg.dependencies, pkg.devDependencies);
    framework = deps.vitest ? 'Vitest' : deps.jest ? 'Jest' : deps.mocha ? 'Mocha' : 'node:test';
    const testExt = ['ts', 'tsx'].includes(ext) ? 'ts' : 'js';
    suggestedPath = path.join('__tests__', base + '.test.' + testExt);
    let relImport = path.relative(path.join(absRoot, '__tests__'), srcAbs)
      .split(path.sep).join('/');
    if (!relImport.startsWith('.')) relImport = './' + relImport;
    const isEsm = /^\s*export\s/m.test(content) || pkg.type === 'module';
    const names = detected.length ? detected : [];
    const cases = (names.length ? names : ['module loads']).map(n => n === 'module loads'
      ? "  it('module loads without error', () => {\n    assert.ok(mod);\n  });"
      : "  it('" + n + " exists', () => {\n    assert.equal(typeof mod." + n +
        ", 'function'); // TODO: asal input/output assert karo\n  });").join('\n');
    if (framework === 'node:test') {
      testContent = "'use strict';\n// Auto-generated stub for " + relSrc + ' — TODOs bharo.\n' +
        (isEsm
          ? "import { describe, it } from 'node:test';\nimport assert from 'node:assert';\nimport * as mod from '" + relImport + "';\n"
          : "const { describe, it } = require('node:test');\nconst assert = require('node:assert');\nconst mod = require('" + relImport + "');\n") +
        "\ndescribe('" + base + "', () => {\n" + cases + '\n});\n';
      runCommand = 'node --test ' + suggestedPath.split(path.sep).join('/');
    } else {
      const jestCases = (names.length ? names : ['module loads']).map(n => n === 'module loads'
        ? "  it('module loads without error', () => { expect(mod).toBeTruthy(); });"
        : "  it('" + n + " exists', () => { expect(typeof mod." + n + ").toBe('function'); }); // TODO").join('\n');
      testContent = '// Auto-generated stub for ' + relSrc + ' — TODOs bharo.\n' +
        (framework === 'Vitest'
          ? "import { describe, it, expect } from 'vitest';\nimport * as mod from '" + relImport + "';\n"
          : "const mod = require('" + relImport + "');\n") +
        "\ndescribe('" + base + "', () => {\n" + jestCases + '\n});\n';
      runCommand = framework === 'Vitest'
        ? 'npx vitest run ' + suggestedPath.split(path.sep).join('/')
        : 'npx jest ' + suggestedPath.split(path.sep).join('/');
    }
  } else {
    throw new Error('Is file type ke liye test generator nahi hai: .' + ext + ' (js/ts/php/py supported)');
  }

  const result = {
    ok: true, root: absRoot, file: relSrc, framework,
    detectedExports: detected, suggestedPath,
    content: testContent, runCommand, executed: false,
    plan: [
      '1. Test file rakho: ' + suggestedPath + ' (write ke liye approved:true)',
      '2. TODO assertions ko asal expected behaviour se bharo',
      '3. Chalao: ' + runCommand,
    ],
  };
  if (opts.write) {
    requireApproval(opts, 'test file likhna');
    const outAbs = path.join(absRoot, suggestedPath);
    if (fs.existsSync(outAbs) && !opts.overwrite) {
      throw new Error('Test file pehle se hai: ' + suggestedPath + ' (overwrite:true do agar badalna hai)');
    }
    fs.mkdirSync(path.dirname(outAbs), { recursive: true });
    fs.writeFileSync(outAbs, testContent);
    result.written = outAbs;
  }
  return result;
}

// ----------------------------------------------------------- optimizeHints

const OPTIMIZE_RULES = [
  { rule: 'await-in-loop', severity: 'medium',
    re: /for\s*\(|while\s*\(|\.forEach\s*\(/,
    needs: /\bawait\b/, window: 6,
    message: 'Loop ke andar await — ek-ek karke chalega, slow hoga.',
    suggestion: 'Independent calls ko Promise.all se parallel karo; dependent ho to comment me wajah likho.' },
  { rule: 'query-in-loop', severity: 'high',
    re: /for\s*\(|while\s*\(|foreach\s*\(/,
    needs: /(\.query\s*\(|\.execute\s*\(|::find|->find\s*\()/i, window: 8,
    message: 'Loop me DB query — N+1 problem ho sakta hai.',
    suggestion: 'Ek query me saara data lao (WHERE IN / JOIN / eager loading with()), phir map karo.' },
  { rule: 'select-star', severity: 'low', re: /SELECT\s+\*\s+FROM/i,
    message: 'SELECT * — faltu columns aa rahe hain.',
    suggestion: 'Sirf zaroori columns select karo, khaaskar badi tables par.' },
  { rule: 'sync-fs', severity: 'medium', re: /\b(readFileSync|writeFileSync|existsSync)\s*\(/,
    message: 'Sync file IO — server request block ho sakti hai.',
    suggestion: 'Request path me async fs (fs.promises) use karo; startup/config me sync theek hai.' },
  { rule: 'console-log', severity: 'low', re: /\bconsole\.(log|debug)\s*\(/,
    message: 'console.log production me reh gaya.',
    suggestion: 'Logger use karo ya hatao; sensitive data log mat karo.' },
  { rule: 'nested-loop', severity: 'medium',
    re: /^\s{8,}(for|while)\s*\(/,
    message: 'Gehra nested loop — bade data par O(n²) ho sakta hai.',
    suggestion: 'Map/Set se lookup banao, ya data ko pehle index karo.' },
  { rule: 'json-deep-clone', severity: 'low',
    re: /JSON\.parse\s*\(\s*JSON\.stringify\s*\(/,
    message: 'JSON deep clone — bade object par slow, Date/function kho jata hai.',
    suggestion: 'structuredClone() use karo.' },
  { rule: 'whole-lodash', severity: 'low',
    re: /(require\(['"]lodash['"]\)|from\s+['"]lodash['"])/,
    message: 'Poora lodash import — bundle bada hoga.',
    suggestion: 'Sirf function import karo: lodash/debounce, ya native JS use karo.' },
  { rule: 'react-index-key', severity: 'low', re: /key\s*=\s*\{\s*(index|i|idx)\s*\}/,
    message: 'List key me index — reorder par galat render ho sakta hai.',
    suggestion: 'Stable id ko key banao (item.id).' },
  { rule: 'img-no-lazy', severity: 'low', re: /<img\s+(?![^>]*loading=)[^>]*src=/i,
    message: 'Image par loading="lazy" nahi hai.',
    suggestion: 'Below-fold images par loading="lazy" + width/height do (CLS kam hoga).' },
  { rule: 'setinterval-no-clear', severity: 'low', re: /\bsetInterval\s*\(/,
    message: 'setInterval — clearInterval na ho to leak/duplicate chalega.',
    suggestion: 'Id save karke cleanup me clearInterval karo (React useEffect return).' },
  { rule: 'string-concat-loop', severity: 'low',
    re: /for\s*\(|while\s*\(/, needs: /\w+\s*\+=\s*['"`]/, window: 6,
    message: 'Loop me string jodna — bade loop me slow.',
    suggestion: 'Array me push karke aakhir me join(\'\') karo.' },
];

/**
 * optimizeHints(file, content?) | optimizeHints(content) | optimizeHints({file,content})
 * Content na diya ho aur file path exist kare to wahi padhta hai (secret nahi).
 */
function optimizeHints(file, content) {
  if (file && typeof file === 'object') { content = file.content; file = file.file || file.path; }
  let name = file ? String(file) : '(inline)';
  if (content == null && file && fs.existsSync(String(file))) {
    if (isSecretFile(file)) throw new Error('Secret file analyze nahi hogi.');
    content = fs.readFileSync(String(file), 'utf8');
    name = String(file);
  }
  if (typeof content !== 'string') {
    // Ek hi argument diya aur wo path nahi hai -> wahi content hai.
    if (typeof file === 'string' && content == null) { content = file; name = '(inline)'; }
    else throw new Error('optimizeHints: file path ya content do');
  }
  const lines = content.split('\n');
  const hints = [];
  lines.forEach((line, i) => {
    for (const rule of OPTIMIZE_RULES) {
      if (!rule.re.test(line)) continue;
      if (rule.needs) {
        const win = lines.slice(i, i + (rule.window || 5)).join('\n');
        if (!rule.needs.test(win)) continue;
      }
      hints.push({ line: i + 1, severity: rule.severity, rule: rule.rule,
        message: rule.message, suggestion: rule.suggestion });
    }
  });
  if (lines.length > 500) {
    hints.push({ line: 0, severity: 'low', rule: 'large-file',
      message: 'File ' + lines.length + ' lines ki hai — samajhna/maintain mushkil.',
      suggestion: 'Chhote modules me todo (ek file = ek zimmedari).' });
  }
  // Lamba function heuristic: do function starts ke beech ka faasla
  const fnStarts = [];
  lines.forEach((l, i) => {
    if (/\b(function\s+\w+|=>\s*\{|public\s+function|def\s+\w+)/.test(l)) fnStarts.push(i);
  });
  fnStarts.forEach((start, idx) => {
    const end = fnStarts[idx + 1] || lines.length;
    if (end - start > 80) {
      hints.push({ line: start + 1, severity: 'low', rule: 'long-function',
        message: 'Function ~' + (end - start) + ' lines lamba lagta hai.',
        suggestion: 'Chhote helper functions me todo, early return use karo.' });
    }
  });
  const weight = { high: 15, medium: 8, low: 3 };
  const score = Math.max(0, 100 - hints.reduce((s, h) => s + weight[h.severity], 0));
  return { ok: true, file: name, lines: lines.length, score, hints,
    note: 'Heuristic hints hain — har jagah lagu nahi hote. Pehle measure karo (profile), phir optimize karo.' };
}

// ----------------------------------------------------- screenshotToCodePlan

/**
 * screenshotToCodePlan({imagePath?, description?, stack?, style?, responsive?})
 * Vision model ko dene ke liye ready prompt + checklist banata hai.
 * Image ki content yahan read nahi hoti — sirf naam/size check hota hai.
 */
function screenshotToCodePlan(opts) {
  opts = opts || {};
  const stack = opts.stack || opts.framework || 'HTML + CSS + vanilla JS';
  const style = opts.style || 'clean, modern, mobile-first';
  let image = null;
  if (opts.imagePath) {
    const p = String(opts.imagePath);
    if (!/\.(png|jpe?g|webp)$/i.test(p)) {
      throw new Error('Screenshot png/jpg/webp hona chahiye: ' + p);
    }
    let size = null;
    try { size = fs.statSync(p).size; } catch (_) { /* file baad me attach hogi */ }
    image = { path: p, sizeBytes: size, exists: size != null };
  }
  const description = opts.description || 'Attached screenshot jaisa UI';
  const prompt = [
    'Tum ek senior frontend developer ho. Attached screenshot ko dekh ke',
    'usi layout ko code me dobara banao.',
    '',
    'Kaam: ' + description,
    'Stack: ' + stack,
    'Style: ' + style,
    '',
    'Rules:',
    '1. Pehle screenshot ke sections list karo (header, hero, cards, footer...)',
    '   aur har section ka component/section banao.',
    '2. Colors, spacing, font sizes screenshot se match karo — guess kam,',
    '   jo dikhe wahi. Ek CSS variables block me colors define karo.',
    '3. Responsive: mobile (375px), tablet (768px), desktop (1280px) —',
    '   teeno par layout sahi dikhe, horizontal scroll na aaye.',
    '4. Semantic HTML (header/nav/main/section/footer), alt text,',
    '   labels, focus states — accessibility ka dhyaan rakho.',
    '5. Screenshot ka text/logo agar kisi brand ka hai to usey copy mat',
    '   karo — placeholder text/logo rakho, layout waisa hi rakho.',
    '6. Images ke liye placeholder divs (sahi aspect ratio ke saath) rakho,',
    '   baad me asal photo lagegi.',
    '7. Sirf code do, file-wise alag blocks me, har file ka path upar likho.',
    '   Koi lambi explanation nahi — aakhir me 3 line me batao kya banaya',
    '   aur kya placeholder hai.',
    opts.extra ? '8. Extra: ' + opts.extra : '',
  ].filter(Boolean).join('\n');

  return {
    ok: true, image, stack, style, prompt,
    systemPrompt: 'You are a senior frontend developer who recreates UI ' +
      'screenshots as clean, responsive, accessible code. Output code only, ' +
      'split by file with paths. Never copy brand logos or copyrighted text ' +
      'from the screenshot; use placeholders.',
    steps: [
      '1. Screenshot attach karo (vision model — myai vision / local llava type model)',
      '2. Upar wala prompt bhejo',
      '3. Mile code ko project me rakho, browser me khol ke screenshot se side-by-side compare karo',
      '4. Fark bata ke ek iteration aur: "spacing zyada hai, button color match karo" type feedback do',
      '5. Placeholder text/images ko asal content se badlo',
    ],
    checklist: [
      '[ ] Layout sections screenshot jaise hain',
      '[ ] Mobile par horizontal scroll nahi',
      '[ ] Colors/fonts match',
      '[ ] Buttons/links ke hover+focus states',
      '[ ] Placeholder brand text/logo badla gaya',
      '[ ] Images par alt text',
    ],
    suggestedFiles: /react/i.test(stack)
      ? ['src/App.jsx', 'src/components/Header.jsx', 'src/components/Hero.jsx', 'src/index.css']
      : /laravel|blade/i.test(stack)
        ? ['resources/views/home.blade.php', 'public/css/app.css', 'public/js/app.js']
        : ['index.html', 'css/style.css', 'js/main.js'],
    note: 'Prompt builder hai — image yahan process nahi hoti, vision model ko attach karni hogi.',
  };
}

// ---------------------------------------------------------------- exports

module.exports = {
  projectIndex,
  securityScan,
  gitAssistant,
  apiStudio,
  apiDocs,
  databaseAssistant,
  xamppDetect,
  artisanAssistant,
  deploymentPlan,
  testGenerator,
  optimizeHints,
  screenshotToCodePlan,
  // helpers (server/UI ke kaam ke)
  isSecretFile,
  requireApproval,
};
