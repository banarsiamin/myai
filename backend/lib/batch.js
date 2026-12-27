'use strict';
/** myai batch/templates — daily Shorts, Dewas series, wildlife series.
 *  Batch = topics ki list -> har topic queue me 1-hour gap ke saath job.
 *  Asli generation approval ke baad /short ya /video se hoti hai; ye sirf plan+queue hai. */
const { load, save, nextQueueSlot } = require('./store');

const TEMPLATES = {
  'daily-shorts': { name: 'Daily Shorts batch', description: 'Roz ke 4 Shorts, 1-1 ghante gap',
    topics: ['Aaj ka wildlife fact', 'Dewas ki ek jagah', 'Moral kahani', 'Motivation line'] },
  'dewas-series': { name: 'Dewas Top 100 series', description: 'Simple info, hook, Hindi script, no devotional framing',
    topics: ['SP Office Dewas', 'Nagar Nigam Dewas', 'RTO Dewas', 'Tehsil Office Dewas',
      'Dewas Bus Stand', 'Bank Note Press Dewas', 'AB Road Dewas', 'Industrial Area Dewas'] },
  'wildlife-series': { name: 'Wildlife Shorts series', description: 'Suspense -> payoff, original AI visual, AI label',
    topics: ['Kingfisher dive', 'Baby elephant rescue', 'Chameleon tongue', 'Deer mother vs jackal',
      'Peacock dance', 'Owl night hunt', 'Monkey baby care', 'Frog rain jump'] }
};

function listTemplates() { return TEMPLATES; }

/** topics array ya template id se batch queue jobs banao (status: batch-queued). */
function createBatch({ templateId, topics, format = '9:16', kind = 'short' } = {}) {
  const list = (topics && topics.length) ? topics
    : (TEMPLATES[templateId] ? TEMPLATES[templateId].topics : null);
  if (!list || !list.length) throw new Error('templateId ya topics zaroori hain. Templates: ' + Object.keys(TEMPLATES).join(', '));
  const store = load();
  if (!Array.isArray(store.batches)) store.batches = [];
  const batch = { id: Date.now().toString(36), templateId: templateId || 'custom', kind, format,
    status: 'queued', createdAt: new Date().toISOString(), items: [] };
  for (const topic of list) {
    const slot = nextQueueSlot([...store.queue, ...batch.items.map(i => ({ status: 'queued', scheduledAt: i.scheduledAt }))]);
    const item = { id: Date.now().toString(36) + Math.random().toString(36).slice(2, 6),
      title: topic, topic, file: null, kind, format, status: 'batch-queued',
      scheduledAt: slot.toISOString(), createdAt: new Date().toISOString(), retries: 0, batchId: batch.id };
    batch.items.push(item); store.queue.push(item);
  }
  store.batches.unshift(batch); save(store);
  return batch;
}

function retryItem(id) {
  const store = load();
  const item = store.queue.find(q => q.id === id);
  if (!item) throw new Error('Queue item nahi mila');
  item.retries = (item.retries || 0) + 1;
  item.status = item.file ? 'queued' : 'batch-queued';
  item.scheduledAt = nextQueueSlot(store.queue.filter(q => q.id !== id)).toISOString();
  item.lastError = null; save(store);
  return item;
}

module.exports = { TEMPLATES, listTemplates, createBatch, retryItem };
