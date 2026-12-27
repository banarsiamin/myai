'use strict';

/**
 * review.js — static code review + wrong-code detection (zero deps).
 * PHP / Node / React / Python / MySQL ke common galtiyon ko pakadta hai.
 * Explanations Hinglish mein hain taaki Amin ko fix turant samajh aaye.
 *
 * NOTE: Yeh heuristic (pattern-based) review hai, full parser nahi.
 * Findings ko "hint" samjho — final decision khud code padh ke lo.
 */

// ---------------------------------------------------------------- helpers

function isTestFile(file) {
  return /(^|[/\\._-])(test|tests|spec|__tests__|fixtures?|mocks?)([/\\._-]|$)/i.test(String(file || ''));
}

function isExampleFile(file) {
  return /\.env\.example$|\.env\.sample$|example\.(env|ya?ml|json)$/i.test(String(file || ''));
}

function extOf(file) {
  const m = String(file || '').toLowerCase().match(/\.([a-z0-9]+)$/);
  return m ? m[1] : '';
}

function isJsLike(file) {
  return ['js', 'jsx', 'ts', 'tsx', 'mjs', 'cjs', 'vue', 'html', 'htm'].includes(extOf(file));
}

function isCommentLine(line) {
  const t = line.trim();
  return (
    t.startsWith('//') ||
    t.startsWith('#') ||
    t.startsWith('*') ||
    t.startsWith('/*') ||
    t.startsWith('<!--') ||
    t.startsWith('--')
  );
}

const PLACEHOLDER_RE =
  /(your[_-]?\w*|xxxx+|placeholder|changeme|change[_-]?me|example|sample|dummy|fake|test[_-]?key|insert[_-]?here|<[^>]+>|\$\{[^}]+\}|\*{3,}|\.{3,})/i;

function looksLikePlaceholder(value) {
  return !value || PLACEHOLDER_RE.test(value) || value.length < 4;
}

// Severity ko ek step neeche kar do (test files ke liye).
function downgrade(sev) {
  if (sev === 'high') return 'medium';
  if (sev === 'medium') return 'low';
  return 'low';
}

// ---------------------------------------------------------------- reviewCode

function reviewCode(input) {
  const files = (input && Array.isArray(input.files)) ? input.files : [];
  const findings = [];
  const seen = new Set();

  function add(file, line, severity, rule, message, fix) {
    const key = file + '|' + line + '|' + rule;
    if (seen.has(key)) return;
    seen.add(key);
    let sev = severity;
    if (isTestFile(file)) {
      // Test files mein secrets bilkul skip, baaki severity ek step kam.
      if (rule === 'hardcoded-secret') return;
      sev = downgrade(sev);
    }
    findings.push({ file, line, severity: sev, rule, message, fix });
  }

  for (const f of files) {
    if (!f || typeof f.content !== 'string') continue;
    const file = String(f.path || 'unknown');
    const content = f.content;
    const lines = content.split(/\r?\n/);
    const js = isJsLike(file);
    const example = isExampleFile(file);

    const hasCatch = /\.catch\s*\(/.test(content) || /\bcatch\s*\(/.test(content);
    const hasUploadTypeCheck =
      /(mime|mimetype|file[_-]?type|allowed[_-]?(types|ext)|pathinfo\s*\([^)]*PATHINFO_EXTENSION|in_array\s*\([^)]*(ext|type)|magic|fileinfo|finfo_)/i.test(content);

    // N+1 approx: loop shuru hone ke baad kuch lines tak "loop ke andar" maano.
    let loopLinesLeft = 0;
    let inBlockComment = false;

    lines.forEach((raw, idx) => {
      const lineNo = idx + 1;
      const line = raw;
      const trimmed = line.trim();
      if (!trimmed) return;

      // TODO/FIXME comments mein hi hote hain — pehle check karo.
      if (/\b(TODO|FIXME|XXX|HACK)\b/.test(line)) {
        add(file, lineNo, 'low', 'todo-fixme',
          'TODO/FIXME bacha hua hai — adhoora kaam production mein ja sakta hai.',
          'Kaam pura karke TODO hatao, ya issue/ticket bana ke uska number likho.');
      }

      // Baaki rules comments par mat chalao (galat alarm bachega) — block comments bhi.
      if (inBlockComment) { if (line.includes('*/')) inBlockComment = false; return; }
      if (/^\s*\/\*/.test(line)) { if (!line.includes('*/')) inBlockComment = true; return; }
      if (isCommentLine(line)) return;

      const inLoop = loopLinesLeft > 0;
      if (loopLinesLeft > 0) loopLinesLeft--;
      if (/\b(for|foreach|while)\s*\(/.test(line) || /^\s*for\s+\w+\s+in\b/.test(line) || /\.forEach\s*\(/.test(line)) {
        loopLinesLeft = 15;
      }

      // ---- SQL injection ---------------------------------------------
      const hasSqlKeyword = /\b(SELECT|INSERT\s+INTO|UPDATE|DELETE\s+FROM|WHERE|FROM)\b/i.test(line);
      const hasQueryCall = /\b(query|execute|exec|prepare|mysql_query|mysqli_query|pg_query|raw|knex\.raw)\s*\(/i.test(line);
      const hasUserInput = /\$_(GET|POST|REQUEST|COOKIE)\b/.test(line);
      const hasConcat =
        /(\.\s*\$[A-Za-z_])|(\$[A-Za-z_]\w*\s*\.)|(["'`]\s*\+)|(\+\s*[A-Za-z_$])|(\$\{[^}]+\})/.test(line);
      const hasPhpInterpolation = /"[^"]*\b(SELECT|INSERT|UPDATE|DELETE|WHERE)\b[^"]*\$[A-Za-z_{]/i.test(line);
      const hasPyFormat =
        /(f["'][^"']*\b(SELECT|INSERT|UPDATE|DELETE|WHERE)\b[^"']*\{)|(\.format\s*\()|(%\s*\(?\s*\w+\s*\)?\s*$)/i.test(line) && hasSqlKeyword;

      if ((hasSqlKeyword || hasQueryCall) && hasUserInput) {
        add(file, lineNo, 'high', 'sql-injection',
          '$_GET/$_POST seedha SQL mein ja raha hai — SQL injection ka pura chance hai, koi bhi database tod sakta hai.',
          'Prepared statement use karo: PDO/mysqli prepare + bind param, ya Node mein ? placeholder ke saath values alag bhejo.');
      } else if ((hasSqlKeyword && (hasConcat || hasPhpInterpolation || hasPyFormat)) ||
                 (hasQueryCall && hasConcat && /["'`]/.test(line))) {
        add(file, lineNo, 'high', 'sql-injection',
          'SQL query string jod-jod ke (concat/interpolation) ban rahi hai — variable mein kharab input aaya to injection ho jayega.',
          'Query mein ? ya :name placeholder rakho aur value alag se bind karo; string kabhi mat jodo.');
      }

      // ---- SELECT * / missing LIMIT -----------------------------------
      if (/\bSELECT\s+\*/i.test(line)) {
        add(file, lineNo, 'low', 'select-star',
          'SELECT * se saare column aa rahe hain — slow bhi hai aur schema badla to code toot sakta hai.',
          'Sirf wahi column naam se likho jo chahiye, jaise SELECT id, name, email.');
      }
      if (/\bSELECT\b/i.test(line) && /\bFROM\b/i.test(line) &&
          !/\bLIMIT\b/i.test(line) && !/COUNT\s*\(/i.test(line) &&
          !/\bWHERE\b[^=]*=\s*(\?|:\w+|\$\w+|\d+|['"`]\s*[.+])/i.test(line)) {
        add(file, lineNo, 'low', 'missing-limit',
          'SELECT mein LIMIT nahi hai — table bada hua to lakhon rows ek saath aa ke page slow/memory full kar dengi.',
          'List wali query mein LIMIT + pagination lagao (jaise LIMIT 50 OFFSET ?).');
      }

      // ---- N+1 query hint ----------------------------------------------
      if (inLoop && (hasQueryCall || (hasSqlKeyword && /["'`]/.test(line)))) {
        add(file, lineNo, 'medium', 'n-plus-one',
          'Loop ke andar query chal rahi lagti hai (N+1 problem) — 100 item matlab 101 query, page bahut slow hoga.',
          'Ek hi query mein JOIN ya WHERE id IN (...) se saara data pehle le aao, phir loop mein sirf use karo.');
      }

      // ---- XSS ----------------------------------------------------------
      if (/\b(echo|print|printf)\b[^;]*\$_(GET|POST|REQUEST|COOKIE)\b/.test(line) ||
          /<\?=\s*\$_(GET|POST|REQUEST|COOKIE)\b/.test(line)) {
        add(file, lineNo, 'high', 'xss',
          'User input bina escape kiye echo ho raha hai — koi <script> bhej ke dusre user ke browser mein chala sakta hai (XSS).',
          'echo se pehle htmlspecialchars($value, ENT_QUOTES, "UTF-8") lagao.');
      }
      if (/\.innerHTML\s*(\+)?=/.test(line)) {
        const rhs = line.split(/\.innerHTML\s*\+?=/)[1] || '';
        const rhsTrim = rhs.trim().replace(/;$/, '');
        const isStaticString = /^(['"`])[^$+]*\1$/.test(rhsTrim) && !rhsTrim.includes('${');
        if (!isStaticString && rhsTrim !== "''" && rhsTrim !== '""') {
          add(file, lineNo, 'high', 'xss',
            'innerHTML mein variable/template ja raha hai — usme user ka data hua to XSS pakka hai.',
            'textContent use karo, ya React mein {value} likho (React khud escape karta hai). HTML zaroori ho to DOMPurify se sanitize karo.');
        }
      }
      if (/\bdocument\.write\s*\(/.test(line)) {
        add(file, lineNo, 'high', 'xss',
          'document.write purana aur khatarnak hai — XSS bhi hota hai aur page render bhi rukta hai.',
          'DOM API (createElement/textContent) ya framework ka rendering use karo.');
      }
      if (/dangerouslySetInnerHTML/.test(line)) {
        add(file, lineNo, 'high', 'xss',
          'dangerouslySetInnerHTML matlab React ki safety band — data sanitize nahi hua to XSS hoga.',
          'Pehle DOMPurify.sanitize(html) karo, aur ho sake to plain text hi render karo.');
      }

      // ---- eval / Function ----------------------------------------------
      if (/\beval\s*\(/.test(line) || /\bnew\s+Function\s*\(/.test(line) || /(?<![\w.])Function\s*\(\s*['"`]/.test(line)) {
        add(file, lineNo, 'high', 'eval',
          'eval/Function string ko code bana ke chalata hai — user input pahuncha to pura server/browser kabze mein ja sakta hai.',
          'eval hatao: JSON.parse, lookup object, ya sahi parser use karo.');
      }

      // ---- hardcoded secret ----------------------------------------------
      if (!example) {
        const secretMatch = line.match(
          /\b(password|passwd|pwd|secret|api[_-]?key|apikey|access[_-]?token|auth[_-]?token|private[_-]?key|client[_-]?secret)\b\s*[:=]>?\s*(['"`])((?:(?!\2).){4,})\2/i
        );
        if (secretMatch && !looksLikePlaceholder(secretMatch[3]) &&
            !/(process\.env|getenv|\$_ENV|os\.environ|config\()/i.test(line)) {
          add(file, lineNo, 'high', 'hardcoded-secret',
            'Password/secret/api-key code mein seedha likha hai — code GitHub/leak hua to sab khatam.',
            'Secret ko .env mein rakho aur process.env / getenv() se padho; jo key leak ho chuki hai use turant badal (rotate) do.');
        }
      }

      // ---- md5/sha1 password ----------------------------------------------
      if (/\b(md5|sha1)\s*\([^)]*(pass|pwd|\$_POST|\$_GET|\$_REQUEST)/i.test(line) ||
          /\b(password|passwd)\b[^;\n]*\b(md5|sha1)\s*\(/i.test(line)) {
        add(file, lineNo, 'high', 'weak-password-hash',
          'md5/sha1 password ke liye bilkul kamzor hai — GPU se seconds mein crack ho jata hai.',
          'PHP mein password_hash()/password_verify(), Node/Python mein bcrypt ya argon2 use karo.');
      }

      // ---- CORS wildcard ---------------------------------------------------
      if (/Access-Control-Allow-Origin['"`]?\s*[:=,]\s*['"`]\*['"`]/i.test(line) ||
          /\borigin\s*:\s*['"`]\*['"`]/.test(line) ||
          /header\s*\(\s*['"]Access-Control-Allow-Origin:\s*\*/i.test(line)) {
        const withCreds = /credentials\s*:\s*true|Allow-Credentials['"`]?\s*[:=,]\s*['"`]?true/i.test(content);
        add(file, lineNo, withCreds ? 'high' : 'medium', 'cors-wildcard',
          withCreds
            ? 'CORS mein origin * ke saath credentials bhi ON hai — koi bhi site user ke cookie ke saath API call kar sakti hai, aur browser waise bhi is combo ko block karega.'
            : 'CORS origin * hai — duniya ki har website tumhari API browser se call kar sakti hai. Credentials (cookie) kabhi iske saath mat chalana.',
          'Sirf apni domain allow karo, jaise origin: "https://tumharisite.in", credentials sirf tab jab sach mein chahiye.');
      }

      // ---- missing input validation hint -----------------------------------
      if (/\$_REQUEST\b/.test(line) && !/isset\s*\(|empty\s*\(|filter_|intval|htmlspecialchars/.test(line)) {
        add(file, lineNo, 'medium', 'missing-validation',
          '$_REQUEST seedha use ho raha hai — pata hi nahi data GET se aaya ya POST/cookie se, aur validation bhi nahi dikh raha.',
          '$_GET ya $_POST mein se sahi wala chuno, isset check + filter_var/intval se validate karo, phir use karo.');
      }

      // ---- console.log / debugger ------------------------------------------
      if (/\bconsole\.(log|debug|trace)\s*\(/.test(line) || /^\s*debugger\s*;?\s*$/.test(line) ||
          /\b(var_dump|print_r)\s*\(/.test(line)) {
        add(file, lineNo, 'low', 'debug-left',
          'console.log/debugger/var_dump code mein bacha hai — production mein data leak aur slow dono hoga.',
          'Debug line hatao; zaroorat ho to proper logger use karo jo production mein band rahe.');
      }

      // ---- var / == (JS) -----------------------------------------------------
      if (js && /^\s*var\s+[A-Za-z_$]/.test(line)) {
        add(file, lineNo, 'low', 'var-usage',
          'var purana hai — function scope aur hoisting se ajeeb bug aate hain.',
          'let ya const use karo (jo badle nahi uske liye const).');
      }
      if (js && /(?<![=!<>+\-*/%&|^])==(?!=)/.test(line) && !/=>/.test(line.split('==')[0].slice(-3))) {
        add(file, lineNo, 'medium', 'loose-equality',
          '== type badal-badal ke compare karta hai ("0" == 0 true) — chhupa bug pakka.',
          'Hamesha === (aur !==) use karo, type bhi match hoga.');
      }

      // ---- unhandled promise --------------------------------------------------
      if (js && /\.then\s*\(/.test(line) && !hasCatch) {
        add(file, lineNo, 'medium', 'unhandled-promise',
          '.then hai par file mein .catch kahin nahi — error aaya to chup-chaap fail hoga, pata bhi nahi chalega.',
          '.catch(err => ...) lagao, ya async/await ke saath try/catch use karo.');
      }

      // ---- file upload without type check --------------------------------------
      if ((/\$_FILES\b/.test(line) || /multer\s*\(|upload\.(single|array|fields)\s*\(|move_uploaded_file\s*\(/.test(line)) &&
          !hasUploadTypeCheck) {
        add(file, lineNo, 'high', 'upload-no-type-check',
          'File upload ho raha hai par type/extension check kahin nahi dikha — koi .php/.exe shell upload karke server le sakta hai.',
          'Extension + MIME dono whitelist se check karo, file ka naam random banao, aur upload folder mein script chalana band rakho.');
      }

      // ---- shell exec with variable ----------------------------------------------
      const shellCall =
        /\b(shell_exec|passthru|popen|proc_open|system|exec)\s*\(/.test(line) ||
        /\bchild_process\b/.test(line) && /\b(exec|execSync|spawn)\s*\(/.test(line) ||
        /(?<![\w.])(exec|execSync)\s*\(\s*[`'"]/.test(line) ||
        /\bos\.system\s*\(/.test(line) ||
        /\bsubprocess\.(run|Popen|call|check_output)\s*\([^)]*shell\s*=\s*True/.test(line);
      const shellHasVar =
        /(\.\s*\$[A-Za-z_])|(\$[A-Za-z_]\w*\s*\.)|(["'`]\s*\+)|(\+\s*[A-Za-z_$])|(\$\{[^}]+\})|(f["'][^"']*\{)|(%\s*\w)|(\.format\s*\()/.test(line) ||
        /\$_(GET|POST|REQUEST)\b/.test(line);
      if (shellCall && shellHasVar) {
        add(file, lineNo, 'high', 'shell-exec-variable',
          'Shell command mein variable jud raha hai — input mein ; ya && aaya to attacker apna command chala lega.',
          'Command fixed rakho aur argument alag array mein bhejo (execFile/spawn bina shell ke); PHP mein escapeshellarg use karo.');
      }

      // ---- pickle / yaml ---------------------------------------------------------
      if (/\bpickle\.loads?\s*\(/.test(line) || /\b(_pickle|cPickle)\.loads?\s*\(/.test(line)) {
        add(file, lineNo, 'high', 'pickle-loads',
          'pickle.loads bahar ke data par chalaya to data ke andar chhupa code seedha execute ho jata hai.',
          'JSON use karo; pickle sirf apne bharosemand data par, kabhi user input par nahi.');
      }
      if (/\byaml\.load\s*\(/.test(line) && !/SafeLoader|safe_load/.test(line)) {
        add(file, lineNo, 'high', 'yaml-unsafe-load',
          'yaml.load bina SafeLoader ke khatarnak hai — kharab YAML se code execute ho sakta hai.',
          'yaml.safe_load(...) use karo, ya Loader=yaml.SafeLoader do.');
      }
    });
  }

  const order = { high: 0, medium: 1, low: 2 };
  findings.sort((a, b) =>
    order[a.severity] - order[b.severity] ||
    String(a.file).localeCompare(String(b.file)) ||
    a.line - b.line);

  const summary = { total: findings.length, high: 0, medium: 0, low: 0 };
  for (const f of findings) summary[f.severity]++;

  const score = Math.max(0, 100 - summary.high * 15 - summary.medium * 7 - summary.low * 2);

  return { findings, summary, score };
}

// ---------------------------------------------------------------- parseStackTrace

function parseStackTrace(text) {
  const raw = String(text || '');
  const lines = raw.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  const frames = [];
  let language = 'unknown';
  let message = '';

  const isPython = /Traceback \(most recent call last\)/.test(raw) || /^\s*File "[^"]+", line \d+/m.test(raw);
  const isPhp = /PHP (Fatal error|Parse error|Warning|Notice)|Stack trace:|#\d+\s+\S+\(\d+\):/.test(raw);
  const isJs = /^\s*at\s+.+\(.+:\d+:\d+\)/m.test(raw) || /^\s*at\s+\S+:\d+:\d+/m.test(raw) ||
    /\b(TypeError|ReferenceError|SyntaxError|RangeError):/.test(raw);

  if (isPython) language = 'python';
  else if (isPhp) language = 'php';
  else if (isJs) language = 'javascript';

  if (language === 'python') {
    const re = /File "([^"]+)", line (\d+)(?:, in (.+))?/g;
    let m;
    while ((m = re.exec(raw)) !== null) {
      frames.push({ file: m[1], line: Number(m[2]), column: null, function: (m[3] || '<module>').trim() });
    }
    // Message aakhri line hoti hai, jaise "KeyError: 'name'"
    const last = lines[lines.length - 1] || '';
    message = /^\w*(Error|Exception|Warning)\b/.test(last) ? last : (lines.find((l) => /Error|Exception/.test(l)) || last);
  } else if (language === 'php') {
    const re = /#\d+\s+(.+?)\((\d+)\):\s*([^\s(]+(?:->[^\s(]+|::[^\s(]+)?)?/g;
    let m;
    while ((m = re.exec(raw)) !== null) {
      frames.push({ file: m[1].trim(), line: Number(m[2]), column: null, function: (m[3] || '{main}').trim() });
    }
    const inMatch = raw.match(/(?:in|thrown in)\s+(\S+?\.php)\s+on line\s+(\d+)/);
    if (inMatch && !frames.some((f) => f.file === inMatch[1] && f.line === Number(inMatch[2]))) {
      frames.unshift({ file: inMatch[1], line: Number(inMatch[2]), column: null, function: '{main}' });
    }
    const msgLine = lines.find((l) => /PHP (Fatal error|Parse error|Warning|Notice)|Uncaught/.test(l)) || lines[0] || '';
    message = msgLine
      .replace(/^PHP (Fatal error|Parse error|Warning|Notice):\s*/, '')
      .replace(/\s+in\s+\S+\s+on line\s+\d+.*$/, '')
      .trim();
  } else if (language === 'javascript') {
    const reNamed = /^\s*at\s+(?:async\s+)?(.+?)\s+\((.+?):(\d+):(\d+)\)/;
    const reAnon = /^\s*at\s+(?:async\s+)?(.+?):(\d+):(\d+)\s*$/;
    for (const l of raw.split(/\r?\n/)) {
      let m = l.match(reNamed);
      if (m) {
        frames.push({ file: m[2], line: Number(m[3]), column: Number(m[4]), function: m[1].trim() });
        continue;
      }
      m = l.match(reAnon);
      if (m) frames.push({ file: m[1].trim(), line: Number(m[2]), column: Number(m[3]), function: '<anonymous>' });
    }
    message = lines.find((l) => !l.startsWith('at ')) || '';
  } else {
    message = lines[0] || '';
  }

  // hints: search karne layak symbols/files
  const hints = [];
  const pushHint = (h) => {
    if (h && !hints.includes(h) && hints.length < 12) hints.push(h);
  };
  for (const fr of frames) {
    if (fr.function && !/anonymous|^<?(module|main)>?$|^\{main\}$/.test(fr.function)) {
      pushHint(fr.function.replace(/^(Object|Module)\./, ''));
    }
    if (fr.file) pushHint(fr.file.split(/[\\/]/).pop());
  }
  const quoted = message.match(/['"`]([^'"`]{2,60})['"`]/g) || [];
  for (const q of quoted) pushHint(q.slice(1, -1));
  const ident = message.match(/\b([A-Za-z_$][\w$]*)\s+is not defined/);
  if (ident) pushHint(ident[1]);

  return { language, message, frames, hints };
}

// ---------------------------------------------------------------- explainError

const ERROR_RULES = [
  {
    test: /Cannot read propert(y|ies) of (undefined|null)/i,
    rootCause: 'Jis cheez ki property padh rahe ho wo undefined/null hai — matlab data aaya hi nahi, ya variable khaali hai, aur tum uspar .kuch padhne gaye.',
    steps: [
      'Stack trace ki pehli apni file wali line kholo, dekho kaunsi value undefined hai.',
      'console.log se us value ko print karke check karo data kahan se aa raha hai.',
      'API/DB response ka shape check karo — field ka naam galat to nahi?',
      'Optional chaining lagao: user?.name, aur default value do: (data || {}).',
      'Data load hone se pehle render ho raha ho to loading/null check lagao.',
    ],
    searchTerms: ['cannot read properties of undefined fix', 'optional chaining javascript'],
  },
  {
    test: /is not defined|ReferenceError/i,
    rootCause: 'Jo naam use kar rahe ho wo define hi nahi hua — ya spelling galat hai, ya import/require bhool gaye, ya variable dusre scope mein hai.',
    steps: [
      'Naam ki spelling har jagah match karo (case sensitive hai).',
      'Check karo variable/function declare hua hai ya nahi, aur use se pehle hai ya nahi.',
      'Dusri file se aa raha hai to import/require aur export dono check karo.',
      'let/const ka scope dekho — block ke bahar use to nahi kar rahe?',
    ],
    searchTerms: ['referenceerror is not defined javascript', 'variable scope let const'],
  },
  {
    test: /Cannot find module|MODULE_NOT_FOUND/i,
    rootCause: 'Node ko wo module/file mili hi nahi — ya package install nahi hai, ya path galat likha hai.',
    steps: [
      'Package hai to npm install <package-name> chalao, package.json mein naam check karo.',
      'Apni file hai to relative path check karo: ./ aur ../ sahi hai? Extension .js chahiye to lagao.',
      'File ka naam case-match karo — Linux server par User.js aur user.js alag hain.',
      'node_modules kharab lage to delete karke npm install dobara karo.',
    ],
    searchTerms: ['cannot find module node fix', 'module_not_found npm install'],
  },
  {
    test: /ModuleNotFoundError|No module named/i,
    rootCause: 'Python ko module mila nahi — package install nahi hai, ya galat virtualenv/ Python chal raha hai.',
    steps: [
      'pip install <module> chalao (sahi venv active karke).',
      'which python aur pip --version se check karo dono ek hi environment ke hain.',
      'Apni file hai to naam aur folder check karo, __init__.py chahiye to lagao.',
      'Module ka naam package se alag ho sakta hai, jaise import cv2 ke liye opencv-python.',
    ],
    searchTerms: ['modulenotfounderror python fix', 'pip install virtualenv'],
  },
  {
    test: /IndentationError|unexpected indent|unindent does not match/i,
    rootCause: 'Python mein indentation (space) gadbad hai — Python space se hi block samajhta hai, ek line idhar-udhar hui to error.',
    steps: [
      'Error wali line aur uske upar wali line ka indent milao.',
      'Tab aur space mix mat karo — pure file mein 4 space rakho.',
      'Editor mein "show whitespace" on karke chhupa tab dhoondo.',
      'if/for/def ke baad wali line andar (indent) honi chahiye, colon : bhoola to nahi?',
    ],
    searchTerms: ['indentationerror python fix', 'tabs vs spaces python'],
  },
  {
    test: /KeyError/i,
    rootCause: 'Dictionary mein wo key hai hi nahi jo tum maang rahe ho — key ka naam galat hai ya data mein wo field aaya hi nahi.',
    steps: [
      'print(data.keys()) karke asal keys dekho.',
      'data["key"] ki jagah data.get("key", default) use karo, crash nahi hoga.',
      'API/JSON response check karo field kabhi-kabhi gayab to nahi hota.',
    ],
    searchTerms: ['keyerror python dict get', 'python dictionary key check'],
  },
  {
    test: /TypeError/i,
    rootCause: 'Galat type ki value par operation ho raha hai — jaise number ki jagah string, ya function ki jagah kuch aur call ho gaya.',
    steps: [
      'Error line par har value ka type print karo (type() Python mein, typeof JS mein).',
      'Function hai to check karo wo sach mein function hai, undefined to nahi.',
      'String + number jodne se pehle int()/Number() se convert karo.',
      'Function ko diye gaye arguments ki ginti aur order match karo.',
    ],
    searchTerms: ['typeerror fix', 'python type conversion int str'],
  },
  {
    test: /SyntaxError|Parse error|unexpected token|unexpected end/i,
    rootCause: 'Code likhne mein hi galti hai — bracket, comma, quote ya semicolon kahin band nahi hua, isliye parser ruk gaya.',
    steps: [
      'Error wali line se 2-3 line upar tak dekho, asli galti aksar wahan hoti hai.',
      'Har ( { [ ka band hone wala joda gin lo.',
      'String ka quote band hua? Template literal ka backtick?',
      'Editor ka bracket matching / lint (ESLint, php -l) chalao, turant pakdega.',
    ],
    searchTerms: ['syntaxerror unexpected token fix', 'php parse error check'],
  },
  {
    test: /ECONNREFUSED/i,
    rootCause: 'Jis server/database se connect kar rahe ho wo chal hi nahi raha, ya port galat hai — connection mana kar diya gaya.',
    steps: [
      'MySQL/Redis/API server chalu hai ya nahi, pehle wo check karo.',
      'Host aur port sahi hai? MySQL 3306, Redis 6379, apni API ka port.',
      'Docker hai to container up hai aur port mapping sahi hai?',
      '.env mein DB_HOST/DB_PORT ki value dobara dekho.',
    ],
    searchTerms: ['econnrefused node mysql fix', 'connection refused port check'],
  },
  {
    test: /EADDRINUSE|port .* already in use|address already in use/i,
    rootCause: 'Wo port pehle se koi aur process use kar raha hai — aksar tumhara hi purana server band nahi hua hota.',
    steps: [
      'Purana server band karo (Ctrl+C), ya dusra port use karo.',
      'Kaun use kar raha hai dekho: lsof -i :3000 (Mac/Linux) ya netstat -ano (Windows).',
      'Zaroorat ho to us process ko kill karo: kill -9 <PID>.',
      'Port .env se lo taaki badalna asaan rahe.',
    ],
    searchTerms: ['eaddrinuse port already in use fix', 'lsof kill port process'],
  },
  {
    test: /CORS|Access-Control-Allow-Origin|cross-origin/i,
    rootCause: 'Browser ne dusri domain ki API call rok di — backend ne tumhari frontend domain ko allow hi nahi kiya (CORS policy).',
    steps: [
      'Backend mein cors middleware lagao aur apni frontend domain origin mein do.',
      'Cookie bhej rahe ho to credentials: true dono taraf (frontend + backend) chahiye, origin * nahi chalega.',
      'Preflight (OPTIONS) request bhi allow honi chahiye.',
      'Postman mein chal raha hai par browser mein nahi = pakka CORS hai, API sahi hai.',
    ],
    searchTerms: ['cors error fix express', 'access-control-allow-origin header'],
  },
  {
    test: /SQL syntax|You have an error in your SQL/i,
    rootCause: 'SQL query likhne mein galti hai — comma, quote ya keyword kahin galat hai, MySQL samajh nahi paya.',
    steps: [
      'Query ko print karke phpMyAdmin/MySQL mein seedha chala ke dekho.',
      'Table/column ke naam par backtick lagao agar reserved word hai (order, user, group).',
      'String value ke aas-paas single quote check karo.',
      'Prepared statement use karo, quote ki tension hi khatam.',
    ],
    searchTerms: ['mysql sql syntax error fix', 'mysql reserved words backtick'],
  },
  {
    test: /Unknown column/i,
    rootCause: 'Query mein jo column manga hai wo table mein hai hi nahi — naam galat hai ya column abhi banaya hi nahi.',
    steps: [
      'DESCRIBE table_name; chala ke asal column naam dekho.',
      'Spelling aur underscore check karo (created_at vs createdAt).',
      'JOIN hai to column kis table ka hai, table alias se saaf likho.',
      'Migration chalaya tha? Column add karne wala migration pending to nahi?',
    ],
    searchTerms: ['unknown column mysql fix', 'describe table mysql'],
  },
  {
    test: /Table .* doesn'?t exist|Base table or view not found/i,
    rootCause: 'Jo table maang rahe ho wo database mein hai hi nahi — naam galat hai, ya galat database se connect ho.',
    steps: [
      'SHOW TABLES; se dekho table hai ya nahi, naam ka case bhi match karo.',
      '.env mein DB_NAME sahi database ka hai?',
      'Migration/import chalana bhool to nahi gaye?',
    ],
    searchTerms: ['table doesnt exist mysql fix', 'show tables mysql'],
  },
  {
    test: /Call to undefined function/i,
    rootCause: 'PHP function mila hi nahi — ya naam galat hai, ya wo file include nahi hui jisme function hai, ya extension band hai.',
    steps: [
      'Function ki spelling check karo.',
      'Jis file mein function hai wo require/include hui hai?',
      'mysqli_/curl_ jaisa function hai to php.ini mein wo extension enable karo.',
      'Composer autoload hai to composer dump-autoload chalao.',
    ],
    searchTerms: ['php call to undefined function fix', 'php extension enable'],
  },
  {
    test: /Class .* not found|Class .* does not exist/i,
    rootCause: 'PHP class mili nahi — namespace galat hai, file include nahi hui, ya autoloader purana hai.',
    steps: [
      'use statement mein pura namespace sahi likha hai?',
      'File ka naam aur class ka naam ek jaisa hai? (PSR-4)',
      'composer dump-autoload chalao.',
      'Case check karo — Linux par file naam case-sensitive hai.',
    ],
    searchTerms: ['php class not found fix', 'composer dump-autoload psr-4'],
  },
  {
    test: /Fatal error/i,
    rootCause: 'PHP fatal error matlab script wahi ruk gayi — aksar undefined function/class, ya memory khatam, ya file nahi mili.',
    steps: [
      'Error ki pehli line padho, wahi asal wajah hai; file aur line number wahi milega.',
      'Us line ka code kholo aur dekho kya missing hai.',
      'Memory wala hai to memory_limit badhao ya loop/query halki karo.',
    ],
    searchTerms: ['php fatal error fix', 'php error log check'],
  },
  {
    test: /permission denied|EACCES|EPERM|Operation not permitted/i,
    rootCause: 'File/folder/port ki permission nahi mili — process ko wahan likhne ya us port par sunne ki ijazat nahi hai.',
    steps: [
      'File/folder ka owner aur permission dekho (ls -l), web server user ko likhne ki permission do.',
      'Uploads/cache folder par 755/775 rakho, 777 kabhi mat do.',
      '1024 se neeche ka port hai to admin/root chahiye — bada port (3000/8080) use karo.',
      'File kisi aur program mein khuli to nahi hai?',
    ],
    searchTerms: ['permission denied fix linux chmod', 'eacces node fix'],
  },
  {
    test: /\b404\b|Not Found/i,
    rootCause: 'Jo page/API route manga wo mila nahi — URL galat hai, ya route define hi nahi hua, ya server purana code chala raha hai.',
    steps: [
      'URL ki spelling aur method (GET/POST) dono check karo.',
      'Route file mein wo path hai? Prefix (/api) laga hai to URL mein bhi chahiye.',
      'Server restart karke dekho, naya route load hua?',
      '.htaccess / rewrite rule (PHP) ya SPA fallback check karo.',
    ],
    searchTerms: ['404 not found api route fix', 'express route not found'],
  },
  {
    test: /\b500\b|Internal Server Error/i,
    rootCause: 'Server ke andar kuch phata hai, par browser ko detail nahi milti — asal error server ke log mein hai.',
    steps: [
      'Server terminal / error log dekho, wahi asli stack trace milega.',
      'PHP hai to error_reporting on karke ya php_error.log dekho (sirf local par).',
      'Aakhri badla hua code check karo — aksar wahi culprit hota hai.',
      'DB connection aur .env values bhi ek baar verify karo.',
    ],
    searchTerms: ['500 internal server error debug', 'check server error log'],
  },
];

function explainError(input) {
  const errorText = typeof input === 'string'
    ? input
    : String((input && input.errorText) || '');
  const parsed = (input && input.parsed) || parseStackTrace(errorText);
  const haystack = errorText + '\n' + (parsed.message || '');

  for (const rule of ERROR_RULES) {
    if (rule.test.test(haystack)) {
      const terms = rule.searchTerms.slice();
      if (parsed.hints && parsed.hints.length) {
        terms.push(parsed.hints.slice(0, 2).join(' '));
      }
      return { rootCause: rule.rootCause, steps: rule.steps.slice(), searchTerms: terms };
    }
  }

  return {
    rootCause: 'Error ka pattern pehchana nahi gaya — par ghabrao mat, stack trace ki pehli line aur apni file wali pehli frame hi asal jagah batati hai.',
    steps: [
      'Error message ki pehli line dhyaan se padho, wahi wajah hai.',
      'Stack trace mein apni file ki sabse upar wali line kholo.',
      'Us line ke aas-paas ki values print karke dekho kya aa raha hai.',
      'Error message ko (apne path/naam hata ke) search karo.',
    ],
    searchTerms: [parsed.message || errorText.split(/\r?\n/)[0] || 'error fix'],
  };
}

module.exports = { reviewCode, parseStackTrace, explainError };
