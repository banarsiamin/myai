'use strict';
const OLLAMA_URL = process.env.OLLAMA_URL || 'http://127.0.0.1:11434';
const DEFAULT_MODEL = process.env.OLLAMA_MODEL || 'qwen3:8b';

async function fetchJson(url, options = {}, timeoutMs = 120000) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(url, { ...options, signal: ctrl.signal });
    const text = await res.text();
    let json = null;
    try { json = JSON.parse(text); } catch (_) { /* plain text */ }
    if (!res.ok) throw new Error(`HTTP ${res.status}: ${text.slice(0, 300)}`);
    return json;
  } finally { clearTimeout(timer); }
}

async function health() {
  try {
    const data = await fetchJson(`${OLLAMA_URL}/api/tags`, {}, 3000);
    return { reachable: true, url: OLLAMA_URL, models: (data.models || []).map(m => m.name) };
  } catch (e) {
    return { reachable: false, url: OLLAMA_URL, models: [], error: String(e.message || e),
      setup: 'Ollama chal nahi raha. Mac par: brew install ollama (ya ollama.com se app), phir `ollama serve` aur `ollama pull qwen3:8b`. Setup ke baad sab offline chalega.' };
  }
}

async function chat(message, model = DEFAULT_MODEL) {
  const data = await fetchJson(`${OLLAMA_URL}/api/chat`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ model, stream: false, messages: [
      { role: 'system', content: 'Tum Amin ke offline AI assistant ho. Jawab Hindi/Hinglish me do, saaf aur kaam ka.' },
      { role: 'user', content: message }] })
  });
  return data.message && data.message.content ? data.message.content : '';
}
module.exports = { OLLAMA_URL, DEFAULT_MODEL, health, chat, fetchJson };
