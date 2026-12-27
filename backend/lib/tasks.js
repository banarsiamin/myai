'use strict';
/**
 * myai Task mode — bina VS Code ke kaam karwana.
 * Ollama plan banata hai; file likhna / command chalana sirf Amin ki
 * explicit approval ke baad, workspace/ folder ke andar hi. Kabhi auto-run nahi.
 */
const fs = require('fs');
const path = require('path');
const { exec } = require('child_process');
const { ROOT, load, save } = require('./store');
const ollama = require('./ollama');

const WORKSPACE = path.join(ROOT, 'workspace');

function ensureStore(store) {
  if (!Array.isArray(store.tasks)) store.tasks = [];
  return store;
}

function fallbackPlan(task) {
  return {
    summary: 'Ollama band hai, isliye basic plan banaya hai. Model chalu karke dobara try karo to behtar plan milega.',
    steps: [
      { title: 'Task samjho', detail: task },
      { title: 'Note banao', detail: 'workspace/ me task ki note file banao (approval ke baad)' },
      { title: 'Kaam karo', detail: 'Steps ek-ek karke karo, har file/command pehle approve karo' }
    ],
    files: [{ path: 'task-note.md', content: `# Task\n\n${task}\n\n## Plan\n- [ ] Pehla step\n- [ ] Dusra step\n` }],
    commands: []
  };
}

async function planTask(task, model) {
  const health = await ollama.health();
  let plan;
  if (health.reachable) {
    const prompt = `Task: ${task}\n\nSirf JSON do, koi extra text nahi, is format me:\n{"summary":"...","steps":[{"title":"...","detail":"..."}],"files":[{"path":"relative/path.ext","content":"..."}],"commands":["..."]}\nRules: files sirf workspace ke andar relative path, commands sirf zaroori aur safe, koi delete/sudo/network command nahi. Jawab Hindi/Hinglish me.`;
    try {
      const raw = await ollama.chat(prompt, model || ollama.DEFAULT_MODEL);
      const match = raw.match(/\{[\s\S]*\}/);
      plan = JSON.parse(match ? match[0] : raw);
    } catch (_) { plan = fallbackPlan(task); }
  } else {
    plan = fallbackPlan(task);
  }
  plan.steps = Array.isArray(plan.steps) ? plan.steps : [];
  plan.files = (Array.isArray(plan.files) ? plan.files : []).filter(f => f && f.path);
  plan.commands = (Array.isArray(plan.commands) ? plan.commands : []).filter(c => typeof c === 'string');
  const store = ensureStore(load());
  const item = { id: Date.now().toString(36), task, plan, status: 'planned',
    createdAt: new Date().toISOString(), actions: [] };
  store.tasks.unshift(item); save(store);
  return item;
}

function safeWorkspacePath(rel) {
  const target = path.resolve(WORKSPACE, String(rel || ''));
  if (!target.startsWith(WORKSPACE + path.sep) && target !== WORKSPACE) {
    throw new Error('File workspace/ ke bahar nahi likh sakte: ' + rel);
  }
  return target;
}

/** Sirf approval ke baad bulaya jata hai (approved:true zaroori). */
async function applyTask(id, { approved, fileIndexes, commandIndexes } = {}) {
  if (approved !== true) throw new Error('Approval zaroori hai — bina approval file/command nahi chalega');
  const store = ensureStore(load());
  const item = store.tasks.find(t => t.id === id);
  if (!item) throw new Error('Task nahi mila');
  fs.mkdirSync(WORKSPACE, { recursive: true });
  const results = [];
  const files = fileIndexes ? fileIndexes.map(i => item.plan.files[i]).filter(Boolean) : item.plan.files;
  for (const f of files) {
    const target = safeWorkspacePath(f.path);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, String(f.content || ''));
    results.push({ type: 'file', path: path.relative(ROOT, target), ok: true });
  }
  const commands = commandIndexes ? commandIndexes.map(i => item.plan.commands[i]).filter(Boolean) : [];
  for (const cmd of commands) {
    if (/\brm\s+-rf\b|\bsudo\b|\bmkfs\b|>\s*\/dev\//.test(cmd)) {
      results.push({ type: 'command', command: cmd, ok: false, error: 'Dangerous command block kiya' });
      continue;
    }
    const out = await new Promise(resolve => {
      exec(cmd, { cwd: WORKSPACE, timeout: 120000, maxBuffer: 5 * 1024 * 1024 },
        (err, stdout, stderr) => resolve({ ok: !err, stdout: String(stdout).slice(-4000),
          stderr: String(stderr).slice(-2000), error: err ? String(err.message) : null }));
    });
    results.push({ type: 'command', command: cmd, ...out });
  }
  item.actions.push({ at: new Date().toISOString(), results });
  item.status = 'applied';
  save(store);
  return { item, results };
}

function listTasks() { return ensureStore(load()).tasks; }

module.exports = { planTask, applyTask, listTasks, WORKSPACE };
