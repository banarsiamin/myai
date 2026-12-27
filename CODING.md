# myai Coding Agent (v1.3) — jo bolo, vo karega

Cursor-jaisa coding agent, **poora offline** local coder model (`qwen2.5-coder:7b`) se.
Koi paid API nahi. Hindi / Hinglish / English — jis me bolo, usi me samjhega,
samjhaya Hinglish me karega (setting se English bhi).

## Kahan milega

- **Web app** (bina VS Code): `bash start.sh` → http://127.0.0.1:3877/ → **💻 Code Agent tab**
- **VS Code / Antigravity**: `Cmd+Shift+P` → `myai: Coding Agent — Jo Bolo Vo Karo` (`Cmd+Alt+G`)

Saara kaam `workspace/projects/<project-naam>/` ke andar hota hai.

## 1. Agent — jo karne ko bolo

Bolo jaise: *"login form banao validation ke saath"*, *"is project me search feature jodo"*,
*"Dewas coaching ka landing page design karo"*.

Flow har baar yahi hai:

1. **Plan + diff** — myai steps aur har file ka unified diff dikhayega. Abhi kuch likha nahi gaya.
2. **Approve** — tum tick karke approve karo, tabhi files lagengi.
3. **Commands/tests** — sirf tick kiye commands, batch approval ke baad chalenge.
4. **Error aaye to fix loop** — myai error padhega, root cause Hinglish me batayega,
   fix ka diff layega → tum approve karo → wahi command dobara chalega (regression check).
   Ye loop default **3 baar** (1–10 setting: `offlineAi.maxFixIterations` / web tab me "Fix try"),
   ya tum **Stop** dabao. Phir bhi na sudhre to myai ruk kar bolega — andha loop nahi chalega.

**Safety:** dangerous command (`rm -rf`, `sudo`, `curl | sh`, force-push, `DROP TABLE`…) hamesha
block. Agent project folder ke bahar nahi likhta, `.env`/secret/token file kabhi nahi likhta
(`.env.example` chalega). Bina approval na file lagti hai, na command chalta hai.

## 2. Error / wrong code fix

- Error ya stack trace **paste** karo, ya error ka **screenshot** do (vision model padhega —
  `gemma3:4b` pehle se hai).
- myai stack trace parse karke relevant files dhoondhega (workspace search), root cause
  Hinglish me samjhayega, fix diff dega, approve ke baad regression command chalega.
- JS / PHP / Python teeno ke common errors pehchanta hai (undefined, module not found,
  SQL error, CORS, port busy, class not found…).

## 3. Naya layout / design

Preset chuno: **Landing, Modern SaaS, Admin dashboard, E-commerce, Portfolio,
School/coaching, YouTube channel page, Mobile app UI**.
Stack: HTML/CSS/JS ya React. Hindi content ka option hai. Responsive hai,
dark/light toggle hai, koi CDN nahi — preview offline chalega.

Approve karte hi web tab me **live preview** dikhega. Badlav bolkar karo:
*"header bada karo"*, *"colour neela karo"*, *"dark mode"*, *"font bada karo"*,
*"rounded zyada karo"* — har badlav ka diff pehle dikhega.

## 4. Naya project scaffold

**PHP+MySQL (XAMPP), Laravel, Node+Express, React (Vite), MERN, Python FastAPI** —
poora folder structure, chalta hua starter code, CRUD example, `.env.example`,
README me run commands. Security default: PDO prepared statements / parameterized
queries, password hashing, input validation. Laravel me framework vendor nahi aata —
README me `composer create-project` / artisan steps diye hain.

## 5. Code review / refactor salah

Project ya paste kiya code: **SQL injection, XSS, hardcoded secret, md5 password,
CORS wildcard, eval, N+1, SELECT \*** jaise wrong-code/security issues file:line ke
saath, score ke saath. Ollama chalu ho to model ka gehara review bhi judta hai.

## 6. Nayi library / package — download + install (approval ke baad)

Haan — coding me nayi NPM library, Python package ya PHP composer package
lage to myai khud pehchan kar **download aur install kar dega**, par
**kabhi chupke se nahi**. Har package ke liye pehle proposal dikhega:

- **Package naam + version, kyun chahiye, size approx, licence**
- **Alternative** — pehle se installed package ya built-in tareeka
  (jaise axios ki jagah built-in `fetch`, uuid ki jagah `crypto.randomUUID()`)
- **Exact command** jo chalega, aur **rollback command** (`npm uninstall …`)

Phir tum **✅ Approve install** ya **❌ Reject** dabao. Approve par:

- Install sirf `workspace/projects/<project>/` ke andar hoga
  (`npm install` / `npm install -D`, pip project ke `.venv` me,
  `composer require`), `package.json`/lockfile khud update hoga
- Live log dikhega, phir **import verify** hoga ki library asal me chalti hai
- **npm audit** chalega (vulnerability mili to batayega)
- Install **history** save rahegi; pasand na aaye to **Remove (rollback)**

**Pehchanta kaise hai:** code ke `import`/`require`/`use` se, error se
(`Cannot find module`, `ModuleNotFoundError`, `Class … not found`), plan se,
aur tumhari boli se ("axios install karo"). Web app ke Code Agent tab me
**📦 Nayi library** section hai (scan / naam batao / history), VS Code me
`myai: Library Install Karo`.

**Offline:** pehle npm cache / pnpm store / pip wheelhouse
(`cache/wheelhouse/` me `.whl` rakho) se try hoga. Internet chahiye aur
offline ho to install **queue** me chala jayega — net aane par
"Ab install karo" dabana.

**Security:** mashhoor package se milta-julta naam (typosquat, jaise
`expres`) par ⚠️ warning + extra approval lagega. `sudo` hamesha block,
global install bina extra approval block, `curl | sh` kabhi nahi.
Install-scripts chal sakte hain, isliye sirf bharosemand package approve karo.

## Sachchai — limits

- Local 7B coder model cloud Cursor/Claude jaisa taqatwar nahi hai. Chhote-medium
  feature, layout, scaffold, common error fix me badhiya hai; bahut bade codebase ke
  mushkil refactor me galti kar sakta hai — isiliye har diff tum approve karte ho.
- Ollama band ho to design/scaffold/review ke template/static hisse phir bhi chalte
  hain, par free-form coding ke liye model chahiye: `ollama pull qwen2.5-coder:7b`.
- Ek time par ek heavy kaam rakho (M4 16GB): coding agent chal raha ho to video
  render rok do.
- Commands tumhare Mac par chalte hain — jo command samajh na aaye, tick mat karo.
- Package ka size/licence myai ki known list se approx hai; anjaan package ka
  licence/author registry (npmjs.com / pypi.org / packagist.org) par khud
  check kar lena. PHP class ka package pakka na pata ho to myai guess nahi
  karega — naam tumse maangega.
