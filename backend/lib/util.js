'use strict';
/** Common helpers — pehle har module me dohre bane the, ab ek jagah. */
function slugify(s, fallback = 'my-project', max = 48) {
  const slug = String(s || '').toLowerCase().normalize('NFKD')
    .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, max);
  return slug || fallback;
}
function clamp(n, lo, hi, dflt) {
  const v = Number(n);
  return Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : dflt;
}
module.exports = { slugify, clamp };
