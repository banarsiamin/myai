'use strict';
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..', '..');
const DATA_FILE = path.join(ROOT, 'data', 'store.json');

function load() {
  try {
    const raw = fs.readFileSync(DATA_FILE, 'utf8');
    const data = JSON.parse(raw);
    return { queue: data.queue || [], assets: data.assets || [], history: data.history || [], tasks: data.tasks || [] };
  } catch (_) {
    return { queue: [], assets: [], history: [], tasks: [] };
  }
}
function save(data) {
  fs.mkdirSync(path.dirname(DATA_FILE), { recursive: true });
  const tmp = DATA_FILE + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2));
  fs.renameSync(tmp, DATA_FILE);
}
function nextQueueSlot(queue, now = new Date()) {
  // 1-hour gap rule: har item pichhle scheduled item se kam se kam 1 ghanta baad.
  const active = queue.filter(q => ['queued', 'scheduled', 'batch-queued'].includes(q.status) && q.scheduledAt);
  if (!active.length) return now;
  const last = active.map(q => new Date(q.scheduledAt).getTime()).sort((a, b) => b - a)[0];
  return new Date(Math.max(now.getTime(), last + 60 * 60 * 1000));
}
module.exports = { ROOT, DATA_FILE, load, save, nextQueueSlot };
