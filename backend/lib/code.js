'use strict';
/**
 * Cursor-like code features — sab local Ollama coder model se, koi paid API nahi.
 * Backend sirf suggestion deta hai; file badalna/terminal chalana extension me
 * user ke Apply/Approve ke baad hi hota hai. Yahan kuch auto-apply nahi hota.
 */
const ollama = require('./ollama');
const CODER_MODEL = process.env.OLLAMA_CODER_MODEL || 'qwen2.5-coder:7b';

function stripFences(text) {
  const m = String(text).match(/```(?:\w+)?\n([\s\S]*?)```/);
  return (m ? m[1] : String(text)).trim();
}
async function requireOllama() {
  const h = await ollama.health();
  if (!h.reachable) {
    const err = new Error('Ollama chal nahi raha. ' + h.setup);
    err.statusCode = 503;
    throw err;
  }
}
async function ask(prompt, model) {
  await requireOllama();
  return ollama.chat(prompt, model || CODER_MODEL);
}

async function codeChat({ question, fileName, code, selection, workspaceFiles, model }) {
  const context = [
    fileName ? `Current file: ${fileName}` : '',
    selection ? `Selected code:\n${String(selection).slice(0, 6000)}` : '',
    code ? `File content (truncated):\n${String(code).slice(0, 12000)}` : '',
    workspaceFiles && workspaceFiles.length ? `Workspace files:\n${workspaceFiles.slice(0, 200).join('\n')}` : ''
  ].filter(Boolean).join('\n\n');
  const reply = await ask(
    `Tum ek senior coding assistant ho (React, Node, PHP, Python, MySQL expert). Hindi/Hinglish me saaf jawab do, code jahan zaroori ho wahan do.\n\n${context}\n\nSawaal: ${question}`, model);
  return { reply, model: model || CODER_MODEL };
}

async function editCode({ instruction, fileName, code, selection, model }) {
  const target = selection || code || '';
  const reply = await ask(
    `File: ${fileName || 'unknown'}\nInstruction: ${instruction}\n\n` +
    `Neeche diye code ko instruction ke hisaab se badlo. SIRF badla hua poora code do, ` +
    `koi explanation nahi, koi markdown fence nahi.\n\n${String(target).slice(0, 16000)}`, model);
  return { proposed: stripFences(reply), model: model || CODER_MODEL };
}

async function completeCode({ prefix, suffix, fileName, model }) {
  const reply = await ask(
    `File: ${fileName || 'unknown'}. Cursor par code complete karo. SIRF completion text do, ` +
    `koi explanation/fence nahi, zyada se zyada 8 lines.\n\n` +
    `--- cursor se pehle ---\n${String(prefix || '').slice(-3000)}\n--- cursor ke baad ---\n${String(suffix || '').slice(0, 1000)}`, model);
  return { completion: stripFences(reply).split('\n').slice(0, 8).join('\n'), model: model || CODER_MODEL };
}

async function agentPlan({ task, workspaceFiles, model }) {
  const reply = await ask(
    `Task: ${task}\nWorkspace files:\n${(workspaceFiles || []).slice(0, 200).join('\n')}\n\n` +
    `Sirf JSON do: {"steps":["step1"],"edits":[{"file":"relative/path","instruction":"kya badalna hai"}],` +
    `"commands":[{"command":"npm test","why":"kyun chalana hai"}]}. Koi extra text nahi.`, model);
  const match = reply.match(/\{[\s\S]*\}/);
  if (!match) throw new Error('Model ne agent plan JSON nahi diya');
  const plan = JSON.parse(match[0]);
  return { plan: { steps: plan.steps || [], edits: plan.edits || [], commands: plan.commands || [] },
    model: model || CODER_MODEL,
    note: 'Har edit diff approval ke baad lagega, har command explicit approval ke baad chalega. Kuch auto nahi hoga.' };
}
module.exports = { CODER_MODEL, codeChat, editCode, completeCode, agentPlan };
