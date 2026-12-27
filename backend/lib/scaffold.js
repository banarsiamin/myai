'use strict';
/**
 * Project scaffold generator — offline-first, zero dependencies, koi paid API nahi.
 * Amin ke stack ke liye runnable starters: PHP/MySQL (XAMPP), Laravel,
 * Node/Express, React/Vite, MERN aur Python/FastAPI.
 *
 * Sirf file contents banata hai; disk par likhna / command chalana caller ka kaam hai
 * (user approval ke baad). Generated code me koi real secret nahi hota —
 * .env.example me sirf khaali/placeholder values hain.
 */

const TYPES = [
  { id: 'php-mysql', label: 'PHP + MySQL (XAMPP)', description: 'Plain PHP 8 + PDO prepared statements + MySQL. XAMPP par Mac me seedha chalega, koi Composer dependency nahi.' },
  { id: 'laravel', label: 'Laravel (PHP)', description: 'Laravel 11 starter files: routes, controller, model, migration, Blade view aur feature test. Full framework vendor included nahi hai — README me create-project wala sahi tareeka diya hai.' },
  { id: 'node-express', label: 'Node.js + Express', description: 'Express API + hello page, helmet/cors, mysql2 parameterized queries ka example, aur node --test se dependency-light tests.' },
  { id: 'react-vite', label: 'React + Vite', description: 'Vite React frontend, local items CRUD (localStorage), optional backend health check. Koi paid API nahi.' },
  { id: 'mern', label: 'MERN (MongoDB, Express, React, Node)', description: 'server/ (Express + Mongoose) aur client/ (Vite React) ek saath, concurrently se dono dev servers ek command me.' },
  { id: 'python-fastapi', label: 'Python + FastAPI', description: 'FastAPI + Pydantic validation, SQLAlchemy parameterized queries (PostgreSQL/psycopg ya XAMPP MySQL), pytest tests.' }
];

/* ---------------- helpers ---------------- */

function slugify(value) {
  const slug = String(value || '')
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 50)
    .replace(/-+$/, '');
  if (!slug) return 'my-app';
  return /^[0-9]/.test(slug) ? 'app-' + slug : slug;
}

function cleanText(value, max) {
  return String(value || '')
    .replace(/[\u0000-\u001f\u007f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, max || 300);
}

function escapeHtml(value) {
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/* README/title me description safe rahe: HTML + Markdown ke khaas characters escape. */
function escapeMd(value) {
  return escapeHtml(value).replace(/([\\`*_[\]()#])/g, '\\$1');
}

function phpString(value) {
  return "'" + String(value).replace(/\\/g, '\\\\').replace(/'/g, "\\'") + "'";
}

function titleFromSlug(slug) {
  return slug.split('-').map((w) => w.charAt(0).toUpperCase() + w.slice(1)).join(' ');
}

function file(path, content) {
  const text = String(content);
  return { path, content: text.endsWith('\n') ? text : text + '\n' };
}

function makeContext(type, name, description) {
  const slug = slugify(name);
  const rawTitle = cleanText(name, 80);
  const title = rawTitle && /[a-zA-Z0-9]/.test(rawTitle) ? rawTitle : titleFromSlug(slug);
  const desc = cleanText(description, 300) || (title + ' — offline-first starter project.');
  return {
    type,
    slug,
    title,
    titleHtml: escapeHtml(title),
    titleMd: escapeMd(title),
    /* Blade me {{ }} code ban jata hai, isliye braces bhi entity bana do. */
    titleBlade: escapeHtml(title).replace(/\{/g, '&#123;').replace(/\}/g, '&#125;'),
    desc,
    descHtml: escapeHtml(desc),
    descBlade: escapeHtml(desc).replace(/\{/g, '&#123;').replace(/\}/g, '&#125;'),
    descMd: escapeMd(desc),
    dbName: slug.replace(/-/g, '_')
  };
}

const FENCE = '```';

function readme(ctx, opts) {
  const lines = [
    '# ' + ctx.titleMd,
    '',
    ctx.descMd,
    '',
    '> Hinglish + English guide. Offline-first starter hai — koi paid API nahi chahiye.',
    '> Pehli baar dependencies install karne ke liye internet (ya local package cache) lagega;',
    '> uske baad project bina internet ke chal sakta hai.',
    '',
    '## Stack',
    '',
    opts.stack,
    '',
    '## Setup (pehli baar / first time)',
    '',
    FENCE + 'bash',
    ...opts.setup,
    FENCE,
    '',
    '## Run (chalao)',
    '',
    FENCE + 'bash',
    ...opts.run,
    FENCE,
    '',
    '## Test',
    '',
    FENCE + 'bash',
    ...opts.test,
    FENCE,
    '',
    '## Folder structure',
    '',
    FENCE,
    ...opts.structure,
    FENCE,
    '',
    '## Security notes (zaroor padho)',
    '',
    '- `.env` file kabhi Git me commit mat karo. `.env.example` me sirf placeholder hain, real password apni `.env` me rakho.',
    '- Database queries hamesha prepared / parameterized rakho — user input kabhi SQL string me mat jodo.',
    '- User ka text page par dikhate waqt escape karo (PHP `htmlspecialchars`, Blade `{{ }}`, React default escaping, JS `textContent`).',
    '- Password kabhi plain text me mat rakho — hash karo (PHP `password_hash`, Node scrypt/bcrypt, Python pbkdf2/argon2).',
    ''
  ];
  if (opts.extra && opts.extra.length) lines.push(...opts.extra, '');
  return lines.join('\n');
}

const GITIGNORE_COMMON = ['.env', '.env.local', '.DS_Store', '*.log', ''];
const gitignorePhp = [...GITIGNORE_COMMON, 'vendor/', 'storage/logs/*', 'bootstrap/cache/*', ''].join('\n');
const gitignoreNode = [...GITIGNORE_COMMON, 'node_modules/', 'dist/', 'coverage/', ''].join('\n');
const gitignorePython = [...GITIGNORE_COMMON, '__pycache__/', '*.pyc', '.venv/', '.pytest_cache/', '*.db', ''].join('\n');

/* Shared pure-logic JS (Node + MERN server): bina DB/Express ke test ho sakta hai. */
const NODE_ITEMS_JS = `'use strict';
/* Items ki pure logic — validation + in-memory store.
   DB lagane par isi validation ko route me rakho, store ki jagah
   parameterized DB queries use karo (src/db.js dekho). */

function validateItem(input) {
  const data = input && typeof input === 'object' ? input : {};
  const errors = [];
  const name = typeof data.name === 'string' ? data.name.trim() : '';
  const description = typeof data.description === 'string' ? data.description.trim() : '';
  const price = data.price === undefined || data.price === '' ? 0 : Number(data.price);

  if (name.length < 2 || name.length > 100) errors.push('name 2-100 characters ka hona chahiye');
  if (description.length > 500) errors.push('description zyada se zyada 500 characters');
  if (!Number.isFinite(price) || price < 0) errors.push('price 0 ya usse zyada number hona chahiye');

  return { value: { name, description, price }, errors };
}

function createStore(seed) {
  const items = new Map();
  let nextId = 1;
  (seed || []).forEach((item) => {
    const row = Object.assign({ id: nextId++ }, item);
    items.set(row.id, row);
  });
  return {
    list() { return Array.from(items.values()).map((row) => Object.assign({}, row)); },
    get(id) {
      const row = items.get(Number(id));
      return row ? Object.assign({}, row) : null;
    },
    create(value) {
      const row = Object.assign({ id: nextId++ }, value);
      items.set(row.id, row);
      return Object.assign({}, row);
    },
    update(id, value) {
      const key = Number(id);
      if (!items.has(key)) return null;
      const row = Object.assign({ id: key }, value);
      items.set(key, row);
      return Object.assign({}, row);
    },
    remove(id) { return items.delete(Number(id)); }
  };
}

module.exports = { validateItem, createStore };
`;

const NODE_PASSWORD_JS = `'use strict';
/* Password hashing bina extra dependency ke: Node crypto scrypt + random salt.
   Production me bcrypt ya argon2 bhi use kar sakte ho — plain text kabhi nahi. */
const crypto = require('node:crypto');

function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(String(password), salt, 64).toString('hex');
  return salt + ':' + hash;
}

function verifyPassword(password, stored) {
  const parts = String(stored || '').split(':');
  if (parts.length !== 2) return false;
  const expected = Buffer.from(parts[1], 'hex');
  const actual = crypto.scryptSync(String(password), parts[0], 64);
  return expected.length === actual.length && crypto.timingSafeEqual(expected, actual);
}

module.exports = { hashPassword, verifyPassword };
`;

const NODE_ITEMS_TEST = `'use strict';
/* Chalao: npm test   (node --test, Express/DB install kiye bina bhi chalta hai) */
const test = require('node:test');
const assert = require('node:assert/strict');
const { validateItem, createStore } = require('../src/items');
const { hashPassword, verifyPassword } = require('../src/password');

test('validateItem sahi input accept karta hai', () => {
  const { value, errors } = validateItem({ name: ' Chai ', price: '20' });
  assert.deepEqual(errors, []);
  assert.equal(value.name, 'Chai');
  assert.equal(value.price, 20);
});

test('validateItem galat input reject karta hai', () => {
  const { errors } = validateItem({ name: 'x', price: -5 });
  assert.equal(errors.length, 2);
});

test('store CRUD kaam karta hai', () => {
  const store = createStore([{ name: 'Seed', description: '', price: 1 }]);
  const created = store.create({ name: 'Naya', description: '', price: 2 });
  assert.equal(store.list().length, 2);
  assert.equal(store.get(created.id).name, 'Naya');
  assert.equal(store.update(created.id, { name: 'Badla', description: '', price: 3 }).price, 3);
  assert.equal(store.remove(created.id), true);
  assert.equal(store.get(created.id), null);
});

test('password hash verify hota hai, plain text store nahi hota', () => {
  const stored = hashPassword('meri-secret-value');
  assert.ok(!stored.includes('meri-secret-value'));
  assert.equal(verifyPassword('meri-secret-value', stored), true);
  assert.equal(verifyPassword('galat', stored), false);
});
`;

const NODE_LOAD_ENV = `/* Chhota .env loader (dotenv dependency ke bina). Real secrets sirf .env me. */
const fs = require('node:fs');
const path = require('node:path');
try {
  const envPath = path.join(__dirname, '..', '.env');
  fs.readFileSync(envPath, 'utf8').split(/\\r?\\n/).forEach((line) => {
    const match = line.match(/^\\s*([A-Za-z_][A-Za-z0-9_]*)\\s*=\\s*(.*)\\s*$/);
    if (match && process.env[match[1]] === undefined) {
      process.env[match[1]] = match[2].replace(/^["']|["']$/g, '');
    }
  });
} catch (err) { /* .env nahi hai to defaults chalenge */ }
`;

/* ---------------- PHP + MySQL (XAMPP) ---------------- */

function phpMysql(ctx) {
  const files = [
    file('README.md', readme(ctx, {
      stack: 'PHP 8 (plain, koi framework nahi) + MySQL + PDO prepared statements. Mac par XAMPP ke saath, ya PHP ke built-in server se.',
      setup: [
        'cp .env.example .env        # apni DB details .env me daalo (commit mat karo)',
        '# XAMPP me Apache + MySQL start karo, phir schema import karo:',
        'mysql -u root < database/schema.sql',
        '# XAMPP wala mysql PATH me nahi hai to: /Applications/XAMPP/xamppfiles/bin/mysql -u root < database/schema.sql'
      ],
      run: [
        'php -S localhost:8000 -t public',
        '# Browser: http://localhost:8000/  aur  http://localhost:8000/?health=1',
        '# XAMPP se chalana hai to project ko htdocs me rakho/symlink karo aur public/ ko document root rakho'
      ],
      test: ['php tests/run.php'],
      structure: [
        'public/index.php       hello page + ?health=1 JSON health check',
        'public/api/items.php   items CRUD API (GET/POST/PUT/DELETE)',
        'src/config.php         .env loader',
        'src/db.php             PDO connection (prepared statements, emulate off)',
        'src/ItemRepository.php saari DB queries, sirf prepared statements',
        'src/helpers.php        escaping, validation, password_hash helpers',
        'database/schema.sql    items + users tables',
        'tests/run.php          bina DB ke chalne wale plain PHP tests'
      ],
      extra: [
        '## API example',
        '',
        FENCE + 'bash',
        'curl http://localhost:8000/api/items.php',
        'curl -X POST http://localhost:8000/api/items.php -H "Content-Type: application/json" -d \'{"name":"Chai","price":20}\'',
        FENCE
      ]
    })),
    file('.gitignore', gitignorePhp),
    file('.env.example', [
      '# Copy karke .env banao: cp .env.example .env',
      '# Real password sirf .env me rakho, kabhi commit mat karo.',
      'APP_NAME=' + ctx.slug,
      'DB_HOST=127.0.0.1',
      'DB_PORT=3306',
      'DB_NAME=' + ctx.dbName,
      'DB_USER=root',
      '# XAMPP local me root ka password aksar khaali hota hai.',
      '# Production me strong password yahan nahi, apni .env me daalo.',
      'DB_PASS=',
      ''
    ].join('\n')),
    file('public/index.php', `<?php
declare(strict_types=1);
require dirname(__DIR__) . '/src/helpers.php';

$appName = ${phpString(ctx.title)};
$description = ${phpString(ctx.desc)};

if (($_GET['health'] ?? '') === '1') {
    jsonResponse(['status' => 'ok', 'app' => $appName]);
}
?>
<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title><?= e($appName) ?></title>
</head>
<body>
  <h1><?= e($appName) ?></h1>
  <p><?= e($description) ?></p>
  <p>Hello! PHP chal raha hai. <a href="?health=1">Health check</a> · <a href="api/items.php">Items API</a></p>
</body>
</html>
`),
    file('public/api/items.php', `<?php
declare(strict_types=1);
require dirname(__DIR__, 2) . '/src/helpers.php';
require dirname(__DIR__, 2) . '/src/db.php';
require dirname(__DIR__, 2) . '/src/ItemRepository.php';

$method = $_SERVER['REQUEST_METHOD'] ?? 'GET';
$id = isset($_GET['id']) ? (int) $_GET['id'] : null;

function readInput(): array
{
    $raw = file_get_contents('php://input');
    $json = $raw ? json_decode($raw, true) : null;
    return is_array($json) ? $json : $_POST;
}

try {
    $repo = new ItemRepository(db());

    if ($method === 'GET' && $id === null) {
        jsonResponse(['items' => $repo->all()]);
    }
    if ($method === 'GET') {
        $item = $repo->find($id);
        $item ? jsonResponse(['item' => $item]) : jsonResponse(['error' => 'Item nahi mila'], 404);
    }
    if ($method === 'POST') {
        [$data, $errors] = validateItem(readInput());
        if ($errors) {
            jsonResponse(['errors' => $errors], 422);
        }
        jsonResponse(['item' => $repo->create($data)], 201);
    }
    if ($method === 'PUT' || $method === 'PATCH') {
        if ($id === null) {
            jsonResponse(['error' => 'id chahiye, jaise ?id=1'], 400);
        }
        [$data, $errors] = validateItem(readInput());
        if ($errors) {
            jsonResponse(['errors' => $errors], 422);
        }
        $item = $repo->update($id, $data);
        $item ? jsonResponse(['item' => $item]) : jsonResponse(['error' => 'Item nahi mila'], 404);
    }
    if ($method === 'DELETE') {
        if ($id === null) {
            jsonResponse(['error' => 'id chahiye, jaise ?id=1'], 400);
        }
        $repo->delete($id)
            ? jsonResponse(['deleted' => true])
            : jsonResponse(['error' => 'Item nahi mila'], 404);
    }
    jsonResponse(['error' => 'Method allowed nahi hai'], 405);
} catch (Throwable $e) {
    error_log((string) $e);
    jsonResponse(['error' => 'Database error. .env aur database/schema.sql check karo.'], 500);
}
`),
    file('src/config.php', `<?php
declare(strict_types=1);

/* Chhota .env loader — koi Composer dependency nahi. */
(function (): void {
    $path = dirname(__DIR__) . '/.env';
    if (!is_file($path)) {
        return;
    }
    foreach (file($path, FILE_IGNORE_NEW_LINES | FILE_SKIP_EMPTY_LINES) as $line) {
        $line = trim($line);
        if ($line === '' || $line[0] === '#' || !str_contains($line, '=')) {
            continue;
        }
        [$key, $value] = explode('=', $line, 2);
        $key = trim($key);
        $value = trim(trim($value), "\\"'");
        if (getenv($key) === false) {
            putenv($key . '=' . $value);
        }
    }
})();

function env(string $key, ?string $default = null): ?string
{
    $value = getenv($key);
    return $value === false ? $default : $value;
}
`),
    file('src/db.php', `<?php
declare(strict_types=1);
require_once __DIR__ . '/config.php';

/**
 * PDO connection. Hamesha prepared statements use karo:
 *   $stmt = db()->prepare('SELECT * FROM items WHERE id = :id');
 *   $stmt->execute(['id' => $id]);
 * User input kabhi SQL string me mat jodo — wahi SQL injection hai.
 */
function db(): PDO
{
    static $pdo = null;
    if ($pdo instanceof PDO) {
        return $pdo;
    }
    $dsn = 'mysql:host=' . env('DB_HOST', '127.0.0.1')
        . ';port=' . env('DB_PORT', '3306')
        . ';dbname=' . env('DB_NAME', ${phpString(ctx.dbName)})
        . ';charset=utf8mb4';
    $pdo = new PDO($dsn, env('DB_USER', 'root'), env('DB_PASS', ''), [
        PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION,
        PDO::ATTR_DEFAULT_FETCH_MODE => PDO::FETCH_ASSOC,
        PDO::ATTR_EMULATE_PREPARES => false, // asli prepared statements
    ]);
    return $pdo;
}
`),
    file('src/ItemRepository.php', `<?php
declare(strict_types=1);

/** Items ki saari queries — har query prepared statement hai. */
final class ItemRepository
{
    public function __construct(private PDO $pdo) {}

    public function all(): array
    {
        $stmt = $this->pdo->prepare('SELECT id, name, description, price, created_at FROM items ORDER BY id DESC');
        $stmt->execute();
        return $stmt->fetchAll();
    }

    public function find(int $id): ?array
    {
        $stmt = $this->pdo->prepare('SELECT id, name, description, price, created_at FROM items WHERE id = :id');
        $stmt->bindValue(':id', $id, PDO::PARAM_INT);
        $stmt->execute();
        $row = $stmt->fetch();
        return $row === false ? null : $row;
    }

    public function create(array $data): array
    {
        $stmt = $this->pdo->prepare(
            'INSERT INTO items (name, description, price) VALUES (:name, :description, :price)'
        );
        $stmt->execute([
            'name' => $data['name'],
            'description' => $data['description'],
            'price' => $data['price'],
        ]);
        return $this->find((int) $this->pdo->lastInsertId());
    }

    public function update(int $id, array $data): ?array
    {
        $stmt = $this->pdo->prepare(
            'UPDATE items SET name = :name, description = :description, price = :price WHERE id = :id'
        );
        $stmt->execute([
            'name' => $data['name'],
            'description' => $data['description'],
            'price' => $data['price'],
            'id' => $id,
        ]);
        return $this->find($id);
    }

    public function delete(int $id): bool
    {
        $stmt = $this->pdo->prepare('DELETE FROM items WHERE id = :id');
        $stmt->bindValue(':id', $id, PDO::PARAM_INT);
        $stmt->execute();
        return $stmt->rowCount() > 0;
    }
}
`),
    file('src/helpers.php', `<?php
declare(strict_types=1);

/** HTML escape — user ka text page par dikhane se pehle hamesha ye lagao. */
function e(?string $value): string
{
    return htmlspecialchars((string) $value, ENT_QUOTES, 'UTF-8');
}

function jsonResponse(array $data, int $status = 200): void
{
    http_response_code($status);
    header('Content-Type: application/json; charset=utf-8');
    echo json_encode($data, JSON_UNESCAPED_UNICODE);
    exit;
}

/** @return array{0: array, 1: string[]} [saaf data, errors] */
function validateItem(array $input): array
{
    $errors = [];
    $name = trim((string) ($input['name'] ?? ''));
    $description = trim((string) ($input['description'] ?? ''));
    $priceRaw = $input['price'] ?? 0;
    $price = is_numeric($priceRaw) ? (float) $priceRaw : -1.0;

    if (mb_strlen($name) < 2 || mb_strlen($name) > 100) {
        $errors[] = 'name 2-100 characters ka hona chahiye';
    }
    if (mb_strlen($description) > 500) {
        $errors[] = 'description zyada se zyada 500 characters';
    }
    if ($price < 0) {
        $errors[] = 'price 0 ya usse zyada number hona chahiye';
    }
    return [['name' => $name, 'description' => $description, 'price' => $price], $errors];
}

/** Password hamesha hash karke rakho — password_hash / password_verify. */
function hashPassword(string $password): string
{
    return password_hash($password, PASSWORD_DEFAULT);
}

function verifyPassword(string $password, string $hash): bool
{
    return password_verify($password, $hash);
}
`),
    file('database/schema.sql', `-- ${ctx.title.replace(/[\r\n]/g, ' ')} — schema
-- Chalao: mysql -u root < database/schema.sql
CREATE DATABASE IF NOT EXISTS \`${ctx.dbName}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
USE \`${ctx.dbName}\`;

CREATE TABLE IF NOT EXISTS items (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  name VARCHAR(100) NOT NULL,
  description VARCHAR(500) NOT NULL DEFAULT '',
  price DECIMAL(10,2) NOT NULL DEFAULT 0,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS users (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  name VARCHAR(100) NOT NULL,
  email VARCHAR(190) NOT NULL UNIQUE,
  password_hash VARCHAR(255) NOT NULL, -- password_hash() ka output, plain text kabhi nahi
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
) ENGINE=InnoDB;

INSERT INTO items (name, description, price) VALUES ('Sample item', 'Pehla item — badal sakte ho', 99.00);
`),
    file('tests/run.php', `<?php
declare(strict_types=1);
/* Plain PHP tests — DB nahi chahiye. Chalao: php tests/run.php */
require dirname(__DIR__) . '/src/helpers.php';

$failures = 0;
function check(bool $condition, string $label): void
{
    global $failures;
    echo ($condition ? 'PASS' : 'FAIL') . ': ' . $label . PHP_EOL;
    if (!$condition) {
        $failures++;
    }
}

[$data, $errors] = validateItem(['name' => ' Chai ', 'price' => '20']);
check($errors === [] && $data['name'] === 'Chai' && $data['price'] === 20.0, 'sahi item accept hota hai');

[, $errors] = validateItem(['name' => 'x', 'price' => -5]);
check(count($errors) === 2, 'galat item reject hota hai');

check(e('<script>alert(1)</script>') === '&lt;script&gt;alert(1)&lt;/script&gt;', 'htmlspecialchars escaping kaam karti hai');

$hash = hashPassword('meri-secret-value');
check($hash !== 'meri-secret-value' && verifyPassword('meri-secret-value', $hash), 'password_hash + password_verify');
check(!verifyPassword('galat', $hash), 'galat password reject hota hai');

exit($failures === 0 ? 0 : 1);
`)
  ];
  return {
    files,
    runCommands: [
      { command: 'cp .env.example .env', why: 'Apni DB settings ke liye .env banao (real password sirf isme, commit mat karo)' },
      { command: 'mysql -u root < database/schema.sql', why: 'XAMPP MySQL me database aur items/users tables banao (XAMPP MySQL pehle start karo)' },
      { command: 'php -S localhost:8000 -t public', why: 'Local server chalao — http://localhost:8000/ aur ?health=1 kholo' },
      { command: 'php tests/run.php', why: 'Bina DB ke validation/escaping/password tests chalao' }
    ],
    notes: [
      'XAMPP (Mac): Apache + MySQL start karo; mysql command PATH me na ho to /Applications/XAMPP/xamppfiles/bin/mysql use karo.',
      'Koi Composer dependency nahi hai, isliye ye starter poori tarah offline chalta hai.',
      'Saari DB queries PDO prepared statements hain (ATTR_EMULATE_PREPARES off).'
    ]
  };
}

/* ---------------- Laravel ---------------- */

function laravel(ctx) {
  const composer = {
    name: 'local/' + ctx.slug,
    type: 'project',
    description: ctx.desc,
    require: { php: '^8.2', 'laravel/framework': '^11.0' },
    'require-dev': { 'phpunit/phpunit': '^11.0' },
    autoload: {
      'psr-4': {
        'App\\': 'app/',
        'Database\\Factories\\': 'database/factories/',
        'Database\\Seeders\\': 'database/seeders/'
      }
    },
    'autoload-dev': { 'psr-4': { 'Tests\\': 'tests/' } },
    scripts: { test: 'phpunit' },
    config: { 'optimize-autoloader': true, 'preferred-install': 'dist', 'sort-packages': true },
    'minimum-stability': 'stable',
    'prefer-stable': true
  };
  const files = [
    file('README.md', readme(ctx, {
      stack: 'Laravel 11 (PHP 8.2+) + MySQL. Items CRUD API, Blade welcome page, feature tests.',
      setup: [
        '# SACH YE HAI: is scaffold me full Laravel framework (vendor/, artisan,',
        '# bootstrap/, config/) included NAHI hai. Pehle asli Laravel banao,',
        '# phir is scaffold ki files usme copy/overlay karo:',
        'composer create-project laravel/laravel ' + ctx.slug,
        '# phir is folder ki app/, routes/, database/, resources/, tests/ files',
        '# naye project me copy karo (routes/web.php aur routes/api.php merge karo),',
        '# uske baad naye project ke andar:',
        'cp .env.example .env',
        'php artisan key:generate',
        'php artisan migrate'
      ],
      run: [
        'php artisan serve',
        '# Browser: http://127.0.0.1:8000/  aur  http://127.0.0.1:8000/health',
        '# API:     http://127.0.0.1:8000/api/items'
      ],
      test: ['php artisan test'],
      structure: [
        'routes/web.php                              welcome page + /health',
        'routes/api.php                              items API (apiResource)',
        'app/Http/Controllers/ItemController.php     CRUD + validation',
        'app/Models/Item.php                         Eloquent model (fillable guard)',
        'app/Support/PasswordExample.php             Hash::make (password_hash) example',
        'database/migrations/..._create_items_table.php',
        'resources/views/welcome.blade.php           Blade page ({{ }} auto-escape)',
        'tests/Feature/ItemTest.php                  feature tests'
      ],
      extra: [
        '## Offline note',
        '',
        '`composer create-project` ko pehli baar internet chahiye (ya Composer cache).',
        'Ek baar vendor/ aa jaye to `php artisan serve` aur tests offline chalte hain.',
        'XAMPP MySQL use karna hai to `.env` me `DB_CONNECTION=mysql`, `DB_DATABASE=' + ctx.dbName + '` rakho aur XAMPP MySQL start rakho.'
      ]
    })),
    file('.gitignore', gitignorePhp),
    file('.env.example', [
      '# Copy karke .env banao, phir: php artisan key:generate',
      'APP_NAME="' + ctx.title.replace(/"/g, '') + '"',
      'APP_ENV=local',
      'APP_KEY=',
      'APP_DEBUG=true',
      'APP_URL=http://127.0.0.1:8000',
      '',
      'DB_CONNECTION=mysql',
      'DB_HOST=127.0.0.1',
      'DB_PORT=3306',
      'DB_DATABASE=' + ctx.dbName,
      'DB_USERNAME=root',
      '# XAMPP local me aksar khaali; real password sirf apni .env me.',
      'DB_PASSWORD=',
      ''
    ].join('\n')),
    file('composer.json', JSON.stringify(composer, null, 2)),
    file('routes/web.php', `<?php

use Illuminate\\Support\\Facades\\Route;

Route::get('/', function () {
    return view('welcome');
});

Route::get('/health', function () {
    return response()->json(['status' => 'ok', 'app' => config('app.name')]);
});
`),
    file('routes/api.php', `<?php

use App\\Http\\Controllers\\ItemController;
use Illuminate\\Support\\Facades\\Route;

Route::get('/health', fn () => response()->json(['status' => 'ok']));

// GET/POST /api/items, GET/PUT/PATCH/DELETE /api/items/{item}
Route::apiResource('items', ItemController::class);
`),
    file('app/Http/Controllers/ItemController.php', `<?php

namespace App\\Http\\Controllers;

use App\\Models\\Item;
use Illuminate\\Http\\JsonResponse;
use Illuminate\\Http\\Request;

class ItemController extends Controller
{
    public function index(): JsonResponse
    {
        return response()->json(['items' => Item::latest()->paginate(20)]);
    }

    public function store(Request $request): JsonResponse
    {
        $data = $this->validated($request);
        $item = Item::create($data);
        return response()->json(['item' => $item], 201);
    }

    public function show(Item $item): JsonResponse
    {
        return response()->json(['item' => $item]);
    }

    public function update(Request $request, Item $item): JsonResponse
    {
        $item->update($this->validated($request));
        return response()->json(['item' => $item->fresh()]);
    }

    public function destroy(Item $item): JsonResponse
    {
        $item->delete();
        return response()->json(['deleted' => true]);
    }

    /** Input validation — galat data DB tak pahuncha hi nahi. */
    private function validated(Request $request): array
    {
        return $request->validate([
            'name' => ['required', 'string', 'min:2', 'max:100'],
            'description' => ['nullable', 'string', 'max:500'],
            'price' => ['nullable', 'numeric', 'min:0'],
        ]);
    }
}
`),
    file('app/Models/Item.php', `<?php

namespace App\\Models;

use Illuminate\\Database\\Eloquent\\Model;

class Item extends Model
{
    /** Sirf ye fields mass-assign ho sakte hain (suraksha ke liye). */
    protected $fillable = ['name', 'description', 'price'];

    protected $casts = [
        'price' => 'decimal:2',
    ];
}
`),
    file('app/Support/PasswordExample.php', `<?php

namespace App\\Support;

use Illuminate\\Support\\Facades\\Hash;

/**
 * Password hamesha hash karke rakho. Hash::make andar se password_hash
 * (bcrypt) use karta hai; plain text kabhi DB me mat rakho.
 */
class PasswordExample
{
    public static function hash(string $password): string
    {
        return Hash::make($password);
    }

    public static function verify(string $password, string $hash): bool
    {
        return Hash::check($password, $hash);
    }
}
`),
    file('database/migrations/2025_01_01_000000_create_items_table.php', `<?php

use Illuminate\\Database\\Migrations\\Migration;
use Illuminate\\Database\\Schema\\Blueprint;
use Illuminate\\Support\\Facades\\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::create('items', function (Blueprint $table) {
            $table->id();
            $table->string('name', 100);
            $table->string('description', 500)->default('');
            $table->decimal('price', 10, 2)->default(0);
            $table->timestamps();
        });
    }

    public function down(): void
    {
        Schema::dropIfExists('items');
    }
};
`),
    file('resources/views/welcome.blade.php', `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${ctx.titleBlade}</title>
</head>
<body>
  <h1>${ctx.titleBlade}</h1>
  <p>${ctx.descBlade}</p>
  <p>Hello! Laravel chal raha hai. <a href="/health">Health check</a> · <a href="/api/items">Items API</a></p>
  {{-- Blade me {{ $value }} hamesha auto-escape hota hai (htmlspecialchars jaisa).
       User ka text {!! !!} se kabhi mat dikhao — XSS ho sakta hai. --}}
  <p>App name (escaped): {{ config('app.name') }}</p>
</body>
</html>
`),
    file('tests/Feature/ItemTest.php', `<?php

namespace Tests\\Feature;

use Illuminate\\Foundation\\Testing\\RefreshDatabase;
use Tests\\TestCase;

class ItemTest extends TestCase
{
    use RefreshDatabase;

    public function test_health_ok_hai(): void
    {
        $this->getJson('/api/health')->assertOk()->assertJson(['status' => 'ok']);
    }

    public function test_item_create_hota_hai(): void
    {
        $this->postJson('/api/items', ['name' => 'Chai', 'price' => 20])
            ->assertCreated()
            ->assertJsonPath('item.name', 'Chai');
        $this->assertDatabaseHas('items', ['name' => 'Chai']);
    }

    public function test_galat_input_422_deta_hai(): void
    {
        $this->postJson('/api/items', ['name' => 'x', 'price' => -5])
            ->assertStatus(422);
    }
}
`),
    file('phpunit.xml', `<?xml version="1.0" encoding="UTF-8"?>
<phpunit xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"
         xsi:noNamespaceSchemaLocation="vendor/phpunit/phpunit/phpunit.xsd"
         bootstrap="vendor/autoload.php" colors="true">
  <testsuites>
    <testsuite name="Feature">
      <directory>tests/Feature</directory>
    </testsuite>
  </testsuites>
  <php>
    <env name="APP_ENV" value="testing"/>
    <env name="DB_CONNECTION" value="sqlite"/>
    <env name="DB_DATABASE" value=":memory:"/>
  </php>
</phpunit>
`)
  ];
  return {
    files,
    runCommands: [
      { command: 'composer create-project laravel/laravel ' + ctx.slug, why: 'Full Laravel framework lao (vendor/artisan is scaffold me included nahi hai; pehli baar internet ya Composer cache chahiye)' },
      { command: 'cp .env.example .env && php artisan key:generate', why: 'Naye Laravel project me ye scaffold overlay karne ke baad .env banao aur APP_KEY generate karo' },
      { command: 'php artisan migrate', why: 'items table banao (XAMPP MySQL chal raha ho to wahi use hoga)' },
      { command: 'php artisan serve', why: 'Local server — http://127.0.0.1:8000/ aur /api/items' },
      { command: 'php artisan test', why: 'Feature tests chalao (sqlite in-memory, asli DB safe rehta hai)' }
    ],
    notes: [
      'Honest note: full framework vendor/, artisan aur bootstrap/ is scaffold me nahi hai — composer create-project se bana kar ye files overlay karo, sirf composer install is folder me kaafi nahi hoga.',
      'Eloquent queries andar se prepared statements use karti hain; raw SQL likho to bindings (?) hi use karo, string jodna nahi.',
      'Password ke liye Hash::make (password_hash/bcrypt) ka example app/Support/PasswordExample.php me hai.'
    ]
  };
}

/* ---------------- Node + Express ---------------- */

function nodeExpress(ctx) {
  const pkg = {
    name: ctx.slug,
    version: '1.0.0',
    private: true,
    description: ctx.desc,
    main: 'src/server.js',
    engines: { node: '>=18' },
    scripts: {
      start: 'node src/server.js',
      dev: 'node --watch src/server.js',
      test: 'node --test tests/*.test.js'
    },
    dependencies: {
      cors: '^2.8.5',
      express: '^4.19.2',
      helmet: '^7.1.0',
      mysql2: '^3.11.0'
    }
  };
  const files = [
    file('README.md', readme(ctx, {
      stack: 'Node.js 18+ + Express + helmet + cors. Items CRUD in-memory store se turant chalta hai; MySQL ke liye mysql2 parameterized example `src/db.js` me hai.',
      setup: [
        'npm install                 # pehli baar internet ya npm cache chahiye',
        'cp .env.example .env'
      ],
      run: [
        'npm run dev                 # node --watch, file badalte hi restart',
        '# Browser: http://localhost:3000/  aur  http://localhost:3000/api/health'
      ],
      test: [
        'npm test                    # node --test — Express/DB ke bina bhi pure logic test hoti hai'
      ],
      structure: [
        'src/server.js     entry point (.env loader + listen)',
        'src/app.js        Express app: helmet, cors, health, items CRUD',
        'src/items.js      validation + in-memory store (pure logic)',
        'src/db.js         mysql2 pool + parameterized queries ka example',
        'src/password.js   scrypt password hashing (bcrypt ka offline alternative)',
        'public/index.html hello page, API se items dikhata hai',
        'tests/items.test.js  node --test tests'
      ],
      extra: [
        '## API',
        '',
        '- `GET /api/health` · `GET /api/items` · `POST /api/items` · `GET/PUT/DELETE /api/items/:id`',
        '- MySQL lagana hai to `.env` me DB settings daalo aur `src/app.js` me store ki jagah `src/db.js` ke functions use karo. Queries hamesha `?` placeholders ke saath hain — user input SQL me kabhi mat jodo.',
        '- PostgreSQL use karo to `pg` package ke saath `$1, $2` placeholders hote hain (example `src/db.js` comment me hai).'
      ]
    })),
    file('.gitignore', gitignoreNode),
    file('.env.example', [
      '# Copy karke .env banao: cp .env.example .env',
      'PORT=3000',
      'CORS_ORIGIN=http://localhost:5173',
      '# MySQL (XAMPP) — sirf tab chahiye jab src/db.js use karo',
      'DB_HOST=127.0.0.1',
      'DB_PORT=3306',
      'DB_NAME=' + ctx.dbName,
      'DB_USER=root',
      '# Real password sirf apni .env me, yahan kabhi nahi.',
      'DB_PASS=',
      ''
    ].join('\n')),
    file('package.json', JSON.stringify(pkg, null, 2)),
    file('src/server.js', `'use strict';
${NODE_LOAD_ENV}
const app = require('./app');

const port = Number(process.env.PORT || 3000);
app.listen(port, () => {
  console.log('${ctx.slug} chal raha hai: http://localhost:' + port + '/');
});
`),
    file('src/app.js', `'use strict';
const path = require('node:path');
const express = require('express');
const helmet = require('helmet');
const cors = require('cors');
const { validateItem, createStore } = require('./items');

const app = express();
const store = createStore([
  { name: 'Sample item', description: 'Pehla item — badal sakte ho', price: 99 }
]);

/* Security defaults: helmet (safe headers) + cors sirf apne frontend ke liye. */
app.use(helmet());
app.use(cors({ origin: process.env.CORS_ORIGIN || 'http://localhost:5173' }));
app.use(express.json({ limit: '100kb' }));
app.use(express.static(path.join(__dirname, '..', 'public')));

app.get('/api/health', (req, res) => {
  res.json({ status: 'ok', app: ${JSON.stringify(ctx.slug)} });
});

app.get('/api/items', (req, res) => {
  res.json({ items: store.list() });
});

app.post('/api/items', (req, res) => {
  const { value, errors } = validateItem(req.body);
  if (errors.length) return res.status(422).json({ errors });
  return res.status(201).json({ item: store.create(value) });
});

app.get('/api/items/:id', (req, res) => {
  const item = store.get(req.params.id);
  if (!item) return res.status(404).json({ error: 'Item nahi mila' });
  return res.json({ item });
});

app.put('/api/items/:id', (req, res) => {
  const { value, errors } = validateItem(req.body);
  if (errors.length) return res.status(422).json({ errors });
  const item = store.update(req.params.id, value);
  if (!item) return res.status(404).json({ error: 'Item nahi mila' });
  return res.json({ item });
});

app.delete('/api/items/:id', (req, res) => {
  if (!store.remove(req.params.id)) return res.status(404).json({ error: 'Item nahi mila' });
  return res.json({ deleted: true });
});

app.use('/api', (req, res) => res.status(404).json({ error: 'Route nahi mila' }));

/* Error handler: stack trace user ko mat dikhao. */
// eslint-disable-next-line no-unused-vars
app.use((err, req, res, next) => {
  console.error(err);
  res.status(500).json({ error: 'Server error' });
});

module.exports = app;
`),
    file('src/items.js', NODE_ITEMS_JS),
    file('src/password.js', NODE_PASSWORD_JS),
    file('src/db.js', `'use strict';
/* MySQL layer example (mysql2) — PARAMETERIZED queries hamesha.
   Sahi:  pool.execute('SELECT * FROM items WHERE id = ?', [id])
   Galat: pool.query('SELECT * FROM items WHERE id = ' + id)  <- SQL injection!

   PostgreSQL (pg package) me placeholders $1, $2 hote hain:
     await pool.query('SELECT * FROM items WHERE id = $1', [id]);

   Ye file app.js me default se use nahi hoti (in-memory store chalta hai),
   taaki bina DB ke bhi starter chal jaye. MySQL lagane par routes me
   store ki jagah neeche wale functions bulao. */
const mysql = require('mysql2/promise');

const pool = mysql.createPool({
  host: process.env.DB_HOST || '127.0.0.1',
  port: Number(process.env.DB_PORT || 3306),
  database: process.env.DB_NAME || ${JSON.stringify(ctx.dbName)},
  user: process.env.DB_USER || 'root',
  password: process.env.DB_PASS || '',
  waitForConnections: true,
  connectionLimit: 10
});

async function listItemsFromDb(search) {
  const q = '%' + String(search || '') + '%';
  const [rows] = await pool.execute(
    'SELECT id, name, description, price FROM items WHERE name LIKE ? ORDER BY id DESC',
    [q]
  );
  return rows;
}

async function createItemInDb(value) {
  const [result] = await pool.execute(
    'INSERT INTO items (name, description, price) VALUES (?, ?, ?)',
    [value.name, value.description, value.price]
  );
  const [rows] = await pool.execute(
    'SELECT id, name, description, price FROM items WHERE id = ?',
    [result.insertId]
  );
  return rows[0];
}

module.exports = { pool, listItemsFromDb, createItemInDb };
`),
    file('public/index.html', `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${ctx.titleHtml}</title>
</head>
<body>
  <h1>${ctx.titleHtml}</h1>
  <p>${ctx.descHtml}</p>
  <p id="health">Health check ho raha hai…</p>
  <h2>Items</h2>
  <ul id="items"></ul>
  <form id="add-form">
    <input name="name" placeholder="Item ka naam" required minlength="2" maxlength="100">
    <input name="price" type="number" min="0" step="0.01" placeholder="Price">
    <button type="submit">Add karo</button>
  </form>
  <script>
    // textContent use karo, innerHTML nahi — user ka text XSS nahi banega.
    async function load() {
      const health = await fetch('/api/health').then((r) => r.json());
      document.getElementById('health').textContent = 'API status: ' + health.status;
      const data = await fetch('/api/items').then((r) => r.json());
      const list = document.getElementById('items');
      list.textContent = '';
      data.items.forEach((item) => {
        const li = document.createElement('li');
        li.textContent = item.name + ' — Rs. ' + item.price;
        list.appendChild(li);
      });
    }
    document.getElementById('add-form').addEventListener('submit', async (event) => {
      event.preventDefault();
      const form = new FormData(event.target);
      await fetch('/api/items', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: form.get('name'), price: form.get('price') })
      });
      event.target.reset();
      load();
    });
    load().catch(() => {
      document.getElementById('health').textContent = 'API se connect nahi hua — server chal raha hai?';
    });
  </script>
</body>
</html>
`),
    file('tests/items.test.js', NODE_ITEMS_TEST)
  ];
  return {
    files,
    runCommands: [
      { command: 'npm install', why: 'Express/helmet/cors/mysql2 install karo (pehli baar internet ya npm cache; phir offline chalega)' },
      { command: 'cp .env.example .env', why: 'Port/CORS/DB settings ke liye .env banao' },
      { command: 'npm run dev', why: 'Server chalao (node --watch) — http://localhost:3000/' },
      { command: 'npm test', why: 'node --test se validation/store/password tests chalao' }
    ],
    notes: [
      'CRUD default me in-memory store par hai taaki bina DB ke turant chale; MySQL ke liye src/db.js me mysql2 parameterized example ready hai.',
      'helmet + cors (sirf CORS_ORIGIN) + JSON size limit security defaults hain.',
      'Tests pure logic par hain, isliye npm install se pehle bhi node --test chal sakta hai.'
    ]
  };
}

/* ---------------- React + Vite (shared bits MERN client ke saath) ---------------- */

const VITE_MAIN_JSX = `import React from 'react';
import { createRoot } from 'react-dom/client';
import App from './App.jsx';
import './styles.css';

createRoot(document.getElementById('root')).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
);
`;

const VITE_STYLES = `:root { font-family: system-ui, -apple-system, sans-serif; color: #1c2430; }
body { margin: 0; background: #f6f7f9; }
main { max-width: 720px; margin: 0 auto; padding: 32px 20px; }
form { display: flex; gap: 8px; flex-wrap: wrap; margin: 16px 0; }
input { padding: 8px 10px; border: 1px solid #c9d1d9; border-radius: 8px; }
button { padding: 8px 14px; border: 0; border-radius: 8px; background: #175ddc; color: #fff; cursor: pointer; }
button.secondary { background: #e8ecf1; color: #1c2430; }
li { margin: 6px 0; }
.error { color: #b3261e; }
`;

function viteConfig(proxyTarget) {
  const proxy = proxyTarget
    ? `
    proxy: {
      // /api wali requests backend ko jayengi, CORS ki tension nahi.
      '/api': '${proxyTarget}'
    }`
    : '';
  return `import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// https://vite.dev/config/
export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173${proxy ? ',' : ''}${proxy}
  }
});
`;
}

function viteIndexHtml(ctx) {
  return `<!doctype html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <title>${ctx.titleHtml}</title>
  </head>
  <body>
    <div id="root"></div>
    <script type="module" src="/src/main.jsx"></script>
  </body>
</html>
`;
}

function reactPackage(ctx, name) {
  return JSON.stringify({
    name,
    private: true,
    version: '1.0.0',
    description: ctx.desc,
    type: 'module',
    scripts: {
      dev: 'vite',
      build: 'vite build',
      preview: 'vite preview',
      test: 'node --test tests/*.test.js'
    },
    dependencies: { react: '^18.3.1', 'react-dom': '^18.3.1' },
    devDependencies: { '@vitejs/plugin-react': '^4.3.1', vite: '^5.4.0' }
  }, null, 2);
}

const REACT_ITEMS_JS = `/* Items ki pure logic — React se alag, isliye node --test se test hoti hai. */

export function validateItem(input) {
  const data = input && typeof input === 'object' ? input : {};
  const errors = [];
  const name = typeof data.name === 'string' ? data.name.trim() : '';
  const price = data.price === undefined || data.price === '' ? 0 : Number(data.price);
  if (name.length < 2 || name.length > 100) errors.push('name 2-100 characters ka hona chahiye');
  if (!Number.isFinite(price) || price < 0) errors.push('price 0 ya usse zyada number hona chahiye');
  return { value: { name, price }, errors };
}

export function addItem(items, input) {
  const { value, errors } = validateItem(input);
  if (errors.length) return { items, errors };
  const id = items.reduce((max, item) => Math.max(max, item.id || 0), 0) + 1;
  return { items: [...items, { id, ...value }], errors: [] };
}

export function removeItem(items, id) {
  return items.filter((item) => item.id !== id);
}
`;

const REACT_ITEMS_TEST = `/* Chalao: npm test (node --test, Vite install kiye bina bhi chalta hai) */
import test from 'node:test';
import assert from 'node:assert/strict';
import { validateItem, addItem, removeItem } from '../src/items.js';

test('validateItem sahi/galat input pehchanta hai', () => {
  assert.deepEqual(validateItem({ name: 'Chai', price: 20 }).errors, []);
  assert.equal(validateItem({ name: 'x', price: -1 }).errors.length, 2);
});

test('addItem aur removeItem kaam karte hain', () => {
  const { items, errors } = addItem([], { name: 'Chai', price: '20' });
  assert.deepEqual(errors, []);
  assert.equal(items.length, 1);
  assert.equal(items[0].price, 20);
  assert.equal(removeItem(items, items[0].id).length, 0);
});
`;

function reactVite(ctx) {
  const files = [
    file('README.md', readme(ctx, {
      stack: 'React 18 + Vite 5. Items CRUD browser ke localStorage me, optional backend health check. Koi paid API nahi.',
      setup: [
        'npm install                 # pehli baar internet ya npm cache chahiye',
        'cp .env.example .env        # backend URL chahiye to yahan badlo'
      ],
      run: [
        'npm run dev                 # http://localhost:5173/',
        'npm run build               # production build dist/ me',
        'npm run preview             # build ko local preview karo'
      ],
      test: ['npm test                    # node --test, pure logic tests'],
      structure: [
        'index.html        entry page (title yahan hai)',
        'src/main.jsx      React root',
        'src/App.jsx       hello page + items CRUD + health check button',
        'src/items.js      validation + add/remove pure logic',
        'src/styles.css    simple styling',
        'tests/items.test.js'
      ],
      extra: [
        '## Notes',
        '',
        '- `VITE_` se shuru hone wale env variables browser me dikhte hain — inme secret kabhi mat rakho.',
        '- Backend jodna hai to node-express ya python-fastapi scaffold banao aur `.env` me `VITE_API_URL` set karo.',
        '- React user ka text by default escape karta hai; `dangerouslySetInnerHTML` bina soche mat use karo.'
      ]
    })),
    file('.gitignore', gitignoreNode),
    file('.env.example', [
      '# Copy karke .env banao. Dhyaan do: VITE_ wale variables browser me',
      '# dikhai dete hain, isliye inme password/secret kabhi mat rakho.',
      'VITE_API_URL=http://localhost:3000',
      ''
    ].join('\n')),
    file('package.json', reactPackage(ctx, ctx.slug)),
    file('vite.config.js', viteConfig('')),
    file('index.html', viteIndexHtml(ctx)),
    file('src/main.jsx', VITE_MAIN_JSX),
    file('src/items.js', REACT_ITEMS_JS),
    file('src/styles.css', VITE_STYLES),
    file('src/App.jsx', `import { useEffect, useState } from 'react';
import { addItem, removeItem } from './items.js';

const APP_TITLE = ${JSON.stringify(ctx.title)};
const APP_DESCRIPTION = ${JSON.stringify(ctx.desc)};
const API_URL = import.meta.env.VITE_API_URL || '';
const STORAGE_KEY = ${JSON.stringify(ctx.slug + '-items')};

function loadItems() {
  try {
    const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) || '[]');
    return Array.isArray(saved) ? saved : [];
  } catch {
    return [];
  }
}

export default function App() {
  const [items, setItems] = useState(loadItems);
  const [name, setName] = useState('');
  const [price, setPrice] = useState('');
  const [errors, setErrors] = useState([]);
  const [health, setHealth] = useState('');

  useEffect(() => {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(items));
  }, [items]);

  function onAdd(event) {
    event.preventDefault();
    const result = addItem(items, { name, price });
    setErrors(result.errors);
    if (!result.errors.length) {
      setItems(result.items);
      setName('');
      setPrice('');
    }
  }

  async function checkHealth() {
    try {
      const res = await fetch(API_URL + '/api/health');
      const data = await res.json();
      setHealth('Backend status: ' + data.status);
    } catch {
      setHealth('Backend se connect nahi hua (offline ho sakta hai, ya server band hai).');
    }
  }

  return (
    <main>
      <h1>{APP_TITLE}</h1>
      <p>{APP_DESCRIPTION}</p>
      <p>Hello! React + Vite chal raha hai.</p>
      <button type="button" className="secondary" onClick={checkHealth}>Backend health check</button>
      {health ? <p>{health}</p> : null}

      <h2>Items (localStorage)</h2>
      <form onSubmit={onAdd}>
        <input value={name} onChange={(e) => setName(e.target.value)} placeholder="Item ka naam" />
        <input value={price} onChange={(e) => setPrice(e.target.value)} type="number" min="0" step="0.01" placeholder="Price" />
        <button type="submit">Add karo</button>
      </form>
      {errors.map((error) => <p key={error} className="error">{error}</p>)}
      <ul>
        {items.map((item) => (
          <li key={item.id}>
            {item.name} — Rs. {item.price}{' '}
            <button type="button" className="secondary" onClick={() => setItems(removeItem(items, item.id))}>Delete</button>
          </li>
        ))}
      </ul>
    </main>
  );
}
`),
    file('tests/items.test.js', REACT_ITEMS_TEST)
  ];
  return {
    files,
    runCommands: [
      { command: 'npm install', why: 'React/Vite install karo (pehli baar internet ya npm cache; phir offline dev chalega)' },
      { command: 'cp .env.example .env', why: 'Backend URL (VITE_API_URL) ke liye .env banao — isme secret mat rakho' },
      { command: 'npm run dev', why: 'Dev server — http://localhost:5173/' },
      { command: 'npm test', why: 'node --test se items logic test karo' },
      { command: 'npm run build', why: 'Production build dist/ me banao' }
    ],
    notes: [
      'Items localStorage me rehte hain, isliye bina backend ke bhi poora CRUD demo chalta hai.',
      'VITE_ env variables browser me expose hote hain — secret kabhi mat rakho.',
      'Backend ke liye node-express / python-fastapi scaffold ke saath jodo.'
    ]
  };
}

/* ---------------- MERN ---------------- */

function mern(ctx) {
  const rootPkg = {
    name: ctx.slug,
    private: true,
    version: '1.0.0',
    description: ctx.desc,
    scripts: {
      'install:all': 'npm install && npm install --prefix server && npm install --prefix client',
      dev: 'concurrently "npm run dev --prefix server" "npm run dev --prefix client"',
      server: 'npm run dev --prefix server',
      client: 'npm run dev --prefix client',
      test: 'npm test --prefix server && npm test --prefix client',
      build: 'npm run build --prefix client'
    },
    devDependencies: { concurrently: '^8.2.2' }
  };
  const serverPkg = {
    name: ctx.slug + '-server',
    private: true,
    version: '1.0.0',
    main: 'src/server.js',
    engines: { node: '>=18' },
    scripts: {
      start: 'node src/server.js',
      dev: 'node --watch src/server.js',
      test: 'node --test tests/*.test.js'
    },
    dependencies: {
      cors: '^2.8.5',
      express: '^4.19.2',
      helmet: '^7.1.0',
      mongoose: '^8.5.0'
    }
  };
  const files = [
    file('README.md', readme(ctx, {
      stack: 'MERN: MongoDB (Mongoose) + Express + React (Vite) + Node. Root se `concurrently` dono dev servers ek saath chalata hai.',
      setup: [
        'npm run install:all         # root + server + client dependencies',
        'cp server/.env.example server/.env',
        '# MongoDB local chahiye to start karo (brew services start mongodb-community),',
        '# nahi hai to bhi server chalega — items in-memory rahenge, health me db: disconnected dikhega'
      ],
      run: [
        'npm run dev                 # server :5000 + client :5173, concurrently se ek saath',
        '# Browser: http://localhost:5173/   API: http://localhost:5000/api/health'
      ],
      test: ['npm test                    # server + client dono ke node --test tests'],
      structure: [
        'package.json          root scripts (concurrently dev, install:all)',
        'server/src/server.js  entry point',
        'server/src/app.js     Express: helmet, cors, health, items CRUD',
        'server/src/db.js      Mongoose connect (optional, fail ho to warning)',
        'server/src/models/Item.js  Mongoose schema',
        'server/src/items.js   validation + in-memory store (pure logic)',
        'client/src/App.jsx    React UI, /api proxy se backend se baat karta hai',
        'client/vite.config.js /api -> http://localhost:5000 proxy'
      ],
      extra: [
        '## MongoDB par switch karna',
        '',
        'Abhi CRUD in-memory store par hai taaki bina MongoDB ke bhi starter chale.',
        '`server/.env` me `MONGODB_URI` set karke Mongo start karo, phir `server/src/app.js`',
        'ke routes me store ki jagah `Item` model use karo, jaise `await Item.find().sort({ createdAt: -1 })`',
        'aur `await new Item(value).save()`. Mongoose queries parameterized hoti hain —',
        'user input ko query object me seedha mat daalo, pehle `validateItem` se saaf karo.',
        '',
        '## concurrently note',
        '',
        '`npm run dev` root `package.json` me `concurrently` use karta hai taaki server aur',
        'client ek hi terminal me chalein. Alag chalana hai to `npm run server` / `npm run client`.'
      ]
    })),
    file('.gitignore', gitignoreNode),
    file('.env.example', [
      '# Ye sirf reference hai — asli files server/.env aur client/.env hain.',
      '# Server:  cp server/.env.example server/.env',
      '# Client:  cp client/.env.example client/.env',
      'PORT=5000',
      'MONGODB_URI=mongodb://127.0.0.1:27017/' + ctx.dbName,
      'CORS_ORIGIN=http://localhost:5173',
      ''
    ].join('\n')),
    file('package.json', JSON.stringify(rootPkg, null, 2)),
    file('server/package.json', JSON.stringify(serverPkg, null, 2)),
    file('server/.env.example', [
      '# Copy karke server/.env banao: cp server/.env.example server/.env',
      'PORT=5000',
      'CORS_ORIGIN=http://localhost:5173',
      '# Local MongoDB. Cloud URI use karo to password sirf server/.env me rakho.',
      'MONGODB_URI=mongodb://127.0.0.1:27017/' + ctx.dbName,
      ''
    ].join('\n')),
    file('server/src/server.js', `'use strict';
${NODE_LOAD_ENV}
const app = require('./app');
const { connectDb } = require('./db');

const port = Number(process.env.PORT || 5000);
connectDb(process.env.MONGODB_URI).then(() => {
  app.listen(port, () => {
    console.log('${ctx.slug} server: http://localhost:' + port + '/api/health');
  });
});
`),
    file('server/src/db.js', `'use strict';
/* Mongoose connection — optional hai. Mongo band ho to server phir bhi
   chalta hai (in-memory items), sirf warning aati hai. */
const mongoose = require('mongoose');

let connected = false;

async function connectDb(uri) {
  if (!uri) {
    console.warn('MONGODB_URI set nahi hai — in-memory mode me chal raha hai.');
    return false;
  }
  try {
    await mongoose.connect(uri, { serverSelectionTimeoutMS: 2000 });
    connected = true;
    console.log('MongoDB connect ho gaya.');
  } catch (err) {
    connected = false;
    console.warn('MongoDB connect nahi hua (' + err.message + ') — in-memory mode me chal raha hai.');
  }
  return connected;
}

function isConnected() {
  return connected && mongoose.connection.readyState === 1;
}

module.exports = { connectDb, isConnected };
`),
    file('server/src/models/Item.js', `'use strict';
const mongoose = require('mongoose');

const itemSchema = new mongoose.Schema(
  {
    name: { type: String, required: true, trim: true, minlength: 2, maxlength: 100 },
    description: { type: String, default: '', maxlength: 500 },
    price: { type: Number, default: 0, min: 0 }
  },
  { timestamps: true }
);

module.exports = mongoose.models.Item || mongoose.model('Item', itemSchema);
`),
    file('server/src/app.js', `'use strict';
const express = require('express');
const helmet = require('helmet');
const cors = require('cors');
const { validateItem, createStore } = require('./items');
const { isConnected } = require('./db');
// Mongo par switch karne ke liye: const Item = require('./models/Item');

const app = express();
const store = createStore([
  { name: 'Sample item', description: 'Pehla item — badal sakte ho', price: 99 }
]);

/* Security defaults: helmet headers + cors sirf apne client ke liye. */
app.use(helmet());
app.use(cors({ origin: process.env.CORS_ORIGIN || 'http://localhost:5173' }));
app.use(express.json({ limit: '100kb' }));

app.get('/api/health', (req, res) => {
  res.json({
    status: 'ok',
    app: ${JSON.stringify(ctx.slug)},
    db: isConnected() ? 'connected' : 'disconnected (in-memory mode)'
  });
});

app.get('/api/items', (req, res) => res.json({ items: store.list() }));

app.post('/api/items', (req, res) => {
  const { value, errors } = validateItem(req.body);
  if (errors.length) return res.status(422).json({ errors });
  return res.status(201).json({ item: store.create(value) });
});

app.get('/api/items/:id', (req, res) => {
  const item = store.get(req.params.id);
  if (!item) return res.status(404).json({ error: 'Item nahi mila' });
  return res.json({ item });
});

app.put('/api/items/:id', (req, res) => {
  const { value, errors } = validateItem(req.body);
  if (errors.length) return res.status(422).json({ errors });
  const item = store.update(req.params.id, value);
  if (!item) return res.status(404).json({ error: 'Item nahi mila' });
  return res.json({ item });
});

app.delete('/api/items/:id', (req, res) => {
  if (!store.remove(req.params.id)) return res.status(404).json({ error: 'Item nahi mila' });
  return res.json({ deleted: true });
});

app.use('/api', (req, res) => res.status(404).json({ error: 'Route nahi mila' }));

// eslint-disable-next-line no-unused-vars
app.use((err, req, res, next) => {
  console.error(err);
  res.status(500).json({ error: 'Server error' });
});

module.exports = app;
`),
    file('server/src/items.js', NODE_ITEMS_JS),
    file('server/src/password.js', NODE_PASSWORD_JS),
    file('server/tests/items.test.js', NODE_ITEMS_TEST),
    file('client/package.json', reactPackage(ctx, ctx.slug + '-client')),
    file('client/.env.example', [
      '# Dev me Vite proxy /api ko server (5000) par bhejta hai, isliye ye khaali chalega.',
      '# Alag backend URL ho to yahan daalo. VITE_ variables browser me dikhte hain — secret mat rakho.',
      'VITE_API_URL=',
      ''
    ].join('\n')),
    file('client/vite.config.js', viteConfig('http://localhost:5000')),
    file('client/index.html', viteIndexHtml(ctx)),
    file('client/src/main.jsx', VITE_MAIN_JSX),
    file('client/src/items.js', REACT_ITEMS_JS),
    file('client/src/styles.css', VITE_STYLES),
    file('client/src/App.jsx', `import { useEffect, useState } from 'react';
import { validateItem } from './items.js';

const APP_TITLE = ${JSON.stringify(ctx.title)};
const APP_DESCRIPTION = ${JSON.stringify(ctx.desc)};
const API_URL = import.meta.env.VITE_API_URL || '';

export default function App() {
  const [items, setItems] = useState([]);
  const [name, setName] = useState('');
  const [price, setPrice] = useState('');
  const [errors, setErrors] = useState([]);
  const [health, setHealth] = useState('');

  async function load() {
    const healthRes = await fetch(API_URL + '/api/health');
    const healthData = await healthRes.json();
    setHealth('API: ' + healthData.status + ' · DB: ' + healthData.db);
    const res = await fetch(API_URL + '/api/items');
    const data = await res.json();
    setItems(data.items || []);
  }

  useEffect(() => {
    load().catch(() => setHealth('Server se connect nahi hua — npm run dev chal raha hai?'));
  }, []);

  async function onAdd(event) {
    event.preventDefault();
    const { value, errors: validationErrors } = validateItem({ name, price });
    setErrors(validationErrors);
    if (validationErrors.length) return;
    await fetch(API_URL + '/api/items', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(value)
    });
    setName('');
    setPrice('');
    load();
  }

  async function onDelete(id) {
    await fetch(API_URL + '/api/items/' + id, { method: 'DELETE' });
    load();
  }

  return (
    <main>
      <h1>{APP_TITLE}</h1>
      <p>{APP_DESCRIPTION}</p>
      <p>Hello! MERN chal raha hai.</p>
      {health ? <p>{health}</p> : null}
      <h2>Items</h2>
      <form onSubmit={onAdd}>
        <input value={name} onChange={(e) => setName(e.target.value)} placeholder="Item ka naam" />
        <input value={price} onChange={(e) => setPrice(e.target.value)} type="number" min="0" step="0.01" placeholder="Price" />
        <button type="submit">Add karo</button>
      </form>
      {errors.map((error) => <p key={error} className="error">{error}</p>)}
      <ul>
        {items.map((item) => (
          <li key={item.id}>
            {item.name} — Rs. {item.price}{' '}
            <button type="button" className="secondary" onClick={() => onDelete(item.id)}>Delete</button>
          </li>
        ))}
      </ul>
    </main>
  );
}
`),
    file('client/tests/items.test.js', REACT_ITEMS_TEST)
  ];
  return {
    files,
    runCommands: [
      { command: 'npm run install:all', why: 'Root (concurrently) + server + client ki dependencies install karo (pehli baar internet ya npm cache)' },
      { command: 'cp server/.env.example server/.env', why: 'Server ki .env banao (Mongo URI yahin badlo; cloud password sirf .env me)' },
      { command: 'npm run dev', why: 'concurrently se server (:5000) aur client (:5173) ek saath chalao' },
      { command: 'npm test', why: 'Server aur client dono ke node --test tests chalao' }
    ],
    notes: [
      'MongoDB band ho tab bhi server in-memory mode me chalta hai; /api/health me db status dikhta hai. Model ready hai, routes ko Item model par switch karna README me samjhaya hai.',
      'Root npm run dev concurrently use karta hai; server/client alag chalane ke scripts bhi hain.',
      'Client dev me Vite proxy se /api server ko jata hai, isliye CORS ki dikkat nahi aati.'
    ]
  };
}

/* ---------------- Python + FastAPI ---------------- */

function pythonFastapi(ctx) {
  const files = [
    file('README.md', readme(ctx, {
      stack: 'Python 3.10+ + FastAPI + Pydantic + SQLAlchemy. Default DB SQLite (offline), PostgreSQL (psycopg) ya XAMPP MySQL (PyMySQL) par switch kar sakte ho.',
      setup: [
        'python3 -m venv .venv',
        'source .venv/bin/activate',
        'pip install -r requirements.txt   # pehli baar internet ya pip cache chahiye',
        'cp .env.example .env'
      ],
      run: [
        'uvicorn app.main:app --reload --port 8000',
        '# Browser: http://127.0.0.1:8000/  health: /health  docs: /docs'
      ],
      test: ['pytest -q'],
      structure: [
        'app/main.py      FastAPI app: hello, /health, items CRUD, CORS',
        'app/schemas.py   Pydantic validation (ItemCreate / ItemOut)',
        'app/store.py     in-memory store (bina DB ke CRUD chalta hai)',
        'app/db.py        SQLAlchemy engine + parameterized query example',
        'app/models.py    SQLAlchemy Item model',
        'app/security.py  pbkdf2 password hashing (stdlib, koi extra dep nahi)',
        'tests/test_items.py  pytest: store, hashing, API health/CRUD'
      ],
      extra: [
        '## Database switch karna',
        '',
        '`.env` me `DATABASE_URL` badlo:',
        '',
        '- PostgreSQL: `postgresql+psycopg://app_user@localhost:5432/' + ctx.dbName + '` (password apni `.env` me hi jodo)',
        '- XAMPP MySQL: `mysql+pymysql://root@localhost:3306/' + ctx.dbName + '` (XAMPP MySQL start rakho)',
        '',
        'Queries hamesha parameterized rakho — SQLAlchemy `text()` ke saath bind params,',
        'ya psycopg ke saath `%s` placeholders. f-string se SQL kabhi mat banao (SQL injection).',
        'Example `app/db.py` me hai. Flask chahiye to structure wahi rahega, sirf `app/main.py` badlega.'
      ]
    })),
    file('.gitignore', gitignorePython),
    file('.env.example', [
      '# Copy karke .env banao: cp .env.example .env',
      'APP_ENV=local',
      'CORS_ORIGINS=http://localhost:5173',
      '# Default SQLite — bina kisi server ke offline chalta hai.',
      'DATABASE_URL=sqlite:///./app.db',
      '# PostgreSQL (password sirf apni .env me jodo, yahan kabhi nahi):',
      '# DATABASE_URL=postgresql+psycopg://app_user@localhost:5432/' + ctx.dbName,
      '# XAMPP MySQL:',
      '# DATABASE_URL=mysql+pymysql://root@localhost:3306/' + ctx.dbName,
      ''
    ].join('\n')),
    file('requirements.txt', [
      'fastapi>=0.110',
      'uvicorn[standard]>=0.29',
      'sqlalchemy>=2.0',
      'psycopg[binary]>=3.1',
      'pymysql>=1.1',
      'python-dotenv>=1.0',
      'pytest>=8.0',
      'httpx>=0.27',
      ''
    ].join('\n')),
    file('app/__init__.py', ''),
    file('app/main.py', `"""${ctx.slug} — FastAPI entry point.

Chalao: uvicorn app.main:app --reload --port 8000
"""
import os

from dotenv import load_dotenv
from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware

from .schemas import ItemCreate, ItemOut
from .store import MemoryStore

load_dotenv()

app = FastAPI(title=${JSON.stringify(ctx.title)}, description=${JSON.stringify(ctx.desc)})

# CORS sirf apne frontend ke liye — production me * kabhi mat rakho.
origins = [o.strip() for o in os.getenv("CORS_ORIGINS", "http://localhost:5173").split(",") if o.strip()]
app.add_middleware(
    CORSMiddleware,
    allow_origins=origins,
    allow_methods=["GET", "POST", "PUT", "DELETE"],
    allow_headers=["Content-Type", "Authorization"],
)

store = MemoryStore(seed=[{"name": "Sample item", "description": "Pehla item", "price": 99.0}])


@app.get("/")
def hello():
    return {"message": "Hello! FastAPI chal raha hai.", "app": ${JSON.stringify(ctx.slug)}}


@app.get("/health")
def health():
    return {"status": "ok", "app": ${JSON.stringify(ctx.slug)}}


@app.get("/items", response_model=list[ItemOut])
def list_items():
    return store.list()


@app.post("/items", response_model=ItemOut, status_code=201)
def create_item(payload: ItemCreate):
    return store.create(payload.model_dump())


@app.get("/items/{item_id}", response_model=ItemOut)
def get_item(item_id: int):
    item = store.get(item_id)
    if item is None:
        raise HTTPException(status_code=404, detail="Item nahi mila")
    return item


@app.put("/items/{item_id}", response_model=ItemOut)
def update_item(item_id: int, payload: ItemCreate):
    item = store.update(item_id, payload.model_dump())
    if item is None:
        raise HTTPException(status_code=404, detail="Item nahi mila")
    return item


@app.delete("/items/{item_id}", status_code=204)
def delete_item(item_id: int):
    if not store.remove(item_id):
        raise HTTPException(status_code=404, detail="Item nahi mila")
    return None
`),
    file('app/schemas.py', `"""Pydantic schemas — input validation yahin hoti hai, galat data aage nahi jata."""
from pydantic import BaseModel, Field


class ItemCreate(BaseModel):
    name: str = Field(min_length=2, max_length=100)
    description: str = Field(default="", max_length=500)
    price: float = Field(default=0, ge=0)


class ItemOut(ItemCreate):
    id: int
`),
    file('app/store.py', `"""In-memory items store — bina DB ke CRUD chalane ke liye.
DB lagane par routes me iski jagah app/db.py + app/models.py use karo."""


class MemoryStore:
    def __init__(self, seed=None):
        self._items = {}
        self._next_id = 1
        for item in seed or []:
            self.create(item)

    def list(self):
        return [dict(row) for row in self._items.values()]

    def get(self, item_id):
        row = self._items.get(int(item_id))
        return dict(row) if row else None

    def create(self, value):
        row = {"id": self._next_id, **value}
        self._items[self._next_id] = row
        self._next_id += 1
        return dict(row)

    def update(self, item_id, value):
        key = int(item_id)
        if key not in self._items:
            return None
        row = {"id": key, **value}
        self._items[key] = row
        return dict(row)

    def remove(self, item_id):
        return self._items.pop(int(item_id), None) is not None
`),
    file('app/db.py', `"""Database layer — SQLAlchemy, hamesha PARAMETERIZED queries.

Sahi (bind params):
    conn.execute(text("SELECT * FROM items WHERE name LIKE :q"), {"q": "%" + q + "%"})

Galat (SQL injection):
    conn.execute(text(f"SELECT * FROM items WHERE name LIKE '%{q}%'"))

psycopg seedha use karo to placeholders %s hote hain:
    cursor.execute("SELECT * FROM items WHERE id = %s", (item_id,))
"""
import os

from sqlalchemy import create_engine, text
from sqlalchemy.orm import sessionmaker

DATABASE_URL = os.getenv("DATABASE_URL", "sqlite:///./app.db")

connect_args = {"check_same_thread": False} if DATABASE_URL.startswith("sqlite") else {}
engine = create_engine(DATABASE_URL, connect_args=connect_args, pool_pre_ping=True)
SessionLocal = sessionmaker(bind=engine, autoflush=False, autocommit=False)


def list_items_from_db(search=""):
    """Parameterized SELECT ka example — value bind param se jati hai."""
    with engine.connect() as conn:
        rows = conn.execute(
            text("SELECT id, name, description, price FROM items WHERE name LIKE :q ORDER BY id DESC"),
            {"q": "%" + str(search) + "%"},
        )
        return [dict(row._mapping) for row in rows]


def create_item_in_db(value):
    with engine.begin() as conn:
        result = conn.execute(
            text("INSERT INTO items (name, description, price) VALUES (:name, :description, :price)"),
            {"name": value["name"], "description": value["description"], "price": value["price"]},
        )
        return result.lastrowid
`),
    file('app/models.py', `"""SQLAlchemy models. Tables banane ke liye:
    python -c "from app.db import engine; from app.models import Base; Base.metadata.create_all(engine)"
"""
from sqlalchemy import Float, Integer, String
from sqlalchemy.orm import DeclarativeBase, Mapped, mapped_column


class Base(DeclarativeBase):
    pass


class Item(Base):
    __tablename__ = "items"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    name: Mapped[str] = mapped_column(String(100), nullable=False)
    description: Mapped[str] = mapped_column(String(500), default="")
    price: Mapped[float] = mapped_column(Float, default=0)


class User(Base):
    __tablename__ = "users"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    email: Mapped[str] = mapped_column(String(190), unique=True, nullable=False)
    # app/security.py ke hash_password() ka output — plain text kabhi nahi.
    password_hash: Mapped[str] = mapped_column(String(255), nullable=False)
`),
    file('app/security.py', `"""Password hashing — stdlib pbkdf2_hmac + random salt, koi extra dependency nahi.
Production me argon2/bcrypt bhi chalega; plain text kabhi store mat karo."""
import hashlib
import hmac
import os

ITERATIONS = 260_000


def hash_password(password):
    salt = os.urandom(16)
    digest = hashlib.pbkdf2_hmac("sha256", str(password).encode(), salt, ITERATIONS)
    return salt.hex() + ":" + digest.hex()


def verify_password(password, stored):
    try:
        salt_hex, digest_hex = str(stored).split(":", 1)
        salt = bytes.fromhex(salt_hex)
        expected = bytes.fromhex(digest_hex)
    except (ValueError, AttributeError):
        return False
    actual = hashlib.pbkdf2_hmac("sha256", str(password).encode(), salt, ITERATIONS)
    return hmac.compare_digest(actual, expected)
`),
    file('tests/test_items.py', `"""pytest tests — chalao: pytest -q"""
from fastapi.testclient import TestClient

from app.main import app
from app.security import hash_password, verify_password
from app.store import MemoryStore

client = TestClient(app)


def test_health():
    res = client.get("/health")
    assert res.status_code == 200
    assert res.json()["status"] == "ok"


def test_create_and_list_item():
    res = client.post("/items", json={"name": "Chai", "price": 20})
    assert res.status_code == 201
    assert res.json()["name"] == "Chai"
    names = [item["name"] for item in client.get("/items").json()]
    assert "Chai" in names


def test_invalid_item_422():
    res = client.post("/items", json={"name": "x", "price": -5})
    assert res.status_code == 422


def test_store_crud():
    store = MemoryStore()
    created = store.create({"name": "Naya", "description": "", "price": 2})
    assert store.get(created["id"])["name"] == "Naya"
    assert store.update(created["id"], {"name": "Badla", "description": "", "price": 3})["price"] == 3
    assert store.remove(created["id"]) is True
    assert store.get(created["id"]) is None


def test_password_hashing():
    stored = hash_password("meri-secret-value")
    assert "meri-secret-value" not in stored
    assert verify_password("meri-secret-value", stored) is True
    assert verify_password("galat", stored) is False
`)
  ];
  return {
    files,
    runCommands: [
      { command: 'python3 -m venv .venv && source .venv/bin/activate', why: 'Alag Python environment banao taaki system Python saaf rahe' },
      { command: 'pip install -r requirements.txt', why: 'FastAPI/SQLAlchemy/pytest install karo (pehli baar internet ya pip cache; phir offline chalega)' },
      { command: 'cp .env.example .env', why: 'DATABASE_URL aur CORS settings ke liye .env banao' },
      { command: 'uvicorn app.main:app --reload --port 8000', why: 'Server chalao — http://127.0.0.1:8000/ , /health aur /docs' },
      { command: 'pytest -q', why: 'Store, password hashing aur API tests chalao' }
    ],
    notes: [
      'CRUD default me in-memory store par hai; SQLAlchemy layer (app/db.py, app/models.py) parameterized queries ke saath ready hai, DATABASE_URL badal kar PostgreSQL/psycopg ya XAMPP MySQL par ja sakte ho.',
      'Password hashing stdlib pbkdf2 se hai — koi paid API ya extra service nahi chahiye.',
      'CORS sirf CORS_ORIGINS wale frontend ke liye khula hai, * nahi.'
    ]
  };
}

/* ---------------- public API ---------------- */

const GENERATORS = {
  'php-mysql': phpMysql,
  laravel,
  'node-express': nodeExpress,
  'react-vite': reactVite,
  mern,
  'python-fastapi': pythonFastapi
};

/**
 * @param {{type: string, name?: string, description?: string}} input
 * @returns {{type: string, name: string, files: Array<{path: string, content: string}>,
 *            runCommands: Array<{command: string, why: string}>, notes: string[]}}
 * name slugified hokar wapas aata hai (folder/package/DB naam ke liye safe).
 */
function generateScaffold(input) {
  const opts = input && typeof input === 'object' ? input : {};
  const type = String(opts.type || '');
  const generator = GENERATORS[type];
  if (!generator) {
    const err = new Error(
      'Unknown scaffold type: ' + (type || '(khaali)') +
      '. Valid types: ' + TYPES.map((t) => t.id).join(', ')
    );
    err.statusCode = 400;
    throw err;
  }
  const ctx = makeContext(type, opts.name, opts.description);
  const { files, runCommands, notes } = generator(ctx);
  return { type, name: ctx.slug, files, runCommands, notes };
}

module.exports = { TYPES, generateScaffold };
