'use strict';
/**
 * myai Meta publish — Facebook Page + Instagram Reels, Meta Graph API.
 * Zero-dep (Node 18+ ka global fetch/FormData/Blob). social.js ka bada bhai:
 * wahan basic container/multipart tha, yahan poora protocol hai —
 * FB resumable upload (start/transfer/finish, 4MB chunks), scheduling,
 * thumbnail attempt, permalink; IG Reels container + poll + publish;
 * long-lived token exchange, Page token, account discovery.
 *
 * SACHCHAI PEHLE (Meta ke rules, myai ke nahi — detail META-SETUP.md me):
 * - IG account Business/Creator ho aur Facebook Page se linked ho.
 * - developers.facebook.com par Meta app chahiye. Dev mode me sirf app
 *   roles wale (admin/developer/tester) accounts par chalega; doosron ke
 *   accounts ke liye App Review (Advanced Access) lagega.
 * - Instagram container ko video ka PUBLIC HTTPS URL chahiye — Graph API
 *   local file upload nahi leti. Facebook Page par local file ja sakti hai.
 * - IG Reels scheduling Graph API support nahi karti. scheduleAt future ka
 *   ho to container abhi NAHI banta (24 ghante me expire ho jata hai);
 *   publishMeta result me {queued:true} deta hai — queue worker ko job hold
 *   karke us time par dobara publish karna hai (Mac/backend ON rehna chahiye).
 *   Facebook scheduling server-side hai (10 min – 30 din), Mac band ho tab
 *   bhi Meta time par publish kar dega.
 * - 9:16 vertical Page video Facebook par Reel surface par bhi dikhta hai;
 *   alag "Reels upload" endpoint Page ke liye nahi hai, yahi video hai.
 *
 * Config env se (kabhi code/log me token mat dalo):
 *   META_APP_ID, META_APP_SECRET, META_ACCESS_TOKEN (long-lived user token),
 *   FACEBOOK_PAGE_ID, FACEBOOK_PAGE_ACCESS_TOKEN, INSTAGRAM_USER_ID,
 *   META_GRAPH_VERSION (default v21.0), META_PUBLIC_VIDEO_BASE_URL (optional).
 * Exchange/discover se mile token data/meta-tokens.json me save hote hain
 * (gitignored, chmod 600). Load order: saved file pehle, env fallback —
 * kyunki file me refreshed token hota hai. .env me purana token pada ho aur
 * file me naya, to naya chalega; file hatani ho to clearSavedTokens().
 * status() kabhi token value return nahi karta — sirf set/source/expiry.
 * Password kabhi nahi manga jata, kahin nahi.
 */
const fs = require('fs');
const path = require('path');
const { ROOT } = require('./store');
const { exportCaptionPack } = require('./social');

const TOKEN_FILE = path.join(ROOT, 'data', 'meta-tokens.json');
const TOKEN_FILE_LABEL = 'data/meta-tokens.json';
const CHUNK_BYTES = 4 * 1024 * 1024; // FB resumable transfer chunk: 4MB
const IG_CAPTION_MAX = 2200;
const FB_SCHEDULE_MIN_MS = 10 * 60 * 1000; // 10 minute
const FB_SCHEDULE_MAX_MS = 30 * 24 * 60 * 60 * 1000; // 30 din

const META_ENV_VARS = [
  'META_APP_ID', 'META_APP_SECRET', 'META_ACCESS_TOKEN',
  'FACEBOOK_PAGE_ID', 'FACEBOOK_PAGE_ACCESS_TOKEN', 'INSTAGRAM_USER_ID',
  'META_GRAPH_VERSION', 'META_PUBLIC_VIDEO_BASE_URL'
];

const SETUP_STEPS = [
  'Meta setup (poora guide: META-SETUP.md):',
  '1. Instagram account Business/Creator karo aur Facebook Page se link karo',
  '   (personal IG account par Graph API publish nahi hota).',
  '2. developers.facebook.com par free Meta app banao; permissions:',
  '   pages_show_list, pages_read_engagement, pages_manage_posts,',
  '   instagram_basic, instagram_content_publish, business_management.',
  '   Dev mode me sirf apne/test accounts chalenge; doosron ke liye App Review.',
  '3. Graph API Explorer se short-lived user token lo, phir',
  '   exchangeLongLivedToken() se ~60 din wala long-lived token banao.',
  '4. discoverAccounts() se Page + Instagram ID dekho,',
  '   getPageAccessToken(pageId) se Page token save karo.',
  '5. .env me META_APP_ID, META_APP_SECRET, META_ACCESS_TOKEN,',
  '   FACEBOOK_PAGE_ID, FACEBOOK_PAGE_ACCESS_TOKEN, INSTAGRAM_USER_ID daalo',
  '   (ya token data/meta-tokens.json me save rehne do — dono gitignored hain).',
  '6. Instagram ke liye video public HTTPS URL par hona chahiye',
  '   (META_PUBLIC_VIDEO_BASE_URL ya per-video videoUrl). Local file nahi chalegi.',
  'Tab tak caption pack (exportCaptionPack) hamesha kaam karega — koi approval nahi.'
];

/* ---------------- config / token file ---------------- */

function graphVersion() {
  return process.env.META_GRAPH_VERSION || 'v21.0';
}

function loadSavedTokens() {
  try {
    const data = JSON.parse(fs.readFileSync(TOKEN_FILE, 'utf8'));
    return data && typeof data === 'object' ? data : {};
  } catch (_) { return {}; }
}

/**
 * saveTokens({userAccessToken, pageAccessToken, pageId, instagramUserId,
 *             userTokenExpiresAt}) — data/meta-tokens.json, chmod 600.
 * Return me token value kabhi nahi, sirf kaunsi keys save huin.
 */
function saveTokens(partial = {}) {
  const allowed = ['userAccessToken', 'pageAccessToken', 'pageId',
    'instagramUserId', 'instagramUsername', 'pageName', 'userTokenExpiresAt'];
  const current = loadSavedTokens();
  const savedKeys = [];
  for (const key of allowed) {
    if (partial[key] !== undefined && partial[key] !== null && partial[key] !== '') {
      current[key] = String(partial[key]);
      savedKeys.push(key);
    }
  }
  current.savedAt = new Date().toISOString();
  fs.mkdirSync(path.dirname(TOKEN_FILE), { recursive: true });
  const tmp = TOKEN_FILE + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(current, null, 2), { mode: 0o600 });
  fs.renameSync(tmp, TOKEN_FILE);
  try { fs.chmodSync(TOKEN_FILE, 0o600); } catch (_) { /* Windows par ignore */ }
  return { ok: true, savedTo: TOKEN_FILE_LABEL, savedKeys };
}

function clearSavedTokens() {
  try { fs.unlinkSync(TOKEN_FILE); return { ok: true, cleared: true }; }
  catch (_) { return { ok: true, cleared: false, note: 'Saved token file thi hi nahi.' }; }
}

/** Internal config — secrets ke saath. Export NAHI hota, status() use karo. */
function config() {
  const saved = loadSavedTokens();
  const pick = (savedVal, envVal) => savedVal
    ? { value: savedVal, source: 'file' }
    : envVal ? { value: envVal, source: 'env' } : { value: null, source: null };
  const userToken = pick(saved.userAccessToken, process.env.META_ACCESS_TOKEN);
  const pageToken = pick(saved.pageAccessToken, process.env.FACEBOOK_PAGE_ACCESS_TOKEN);
  const pageId = pick(saved.pageId, (process.env.FACEBOOK_PAGE_ID || process.env.META_PAGE_ID));
  const igId = pick(saved.instagramUserId, (process.env.INSTAGRAM_USER_ID || process.env.META_IG_USER_ID));
  return {
    appId: process.env.META_APP_ID || null,
    appSecret: process.env.META_APP_SECRET || null,
    userToken: userToken.value, userTokenSource: userToken.source,
    pageToken: pageToken.value, pageTokenSource: pageToken.source,
    pageId: pageId.value, pageIdSource: pageId.source,
    instagramUserId: igId.value, instagramUserIdSource: igId.source,
    instagramUsername: saved.instagramUsername || null,
    pageName: saved.pageName || null,
    userTokenExpiresAt: saved.userTokenExpiresAt || null,
    publicVideoBaseUrl: process.env.META_PUBLIC_VIDEO_BASE_URL || null,
    graphVersion: graphVersion()
  };
}

/* ---------------- errors / graph request ---------------- */

function metaError(message, code = 'META_ERROR', status = 400) {
  const err = new Error(message);
  err.code = code;
  err.status = status;
  err.setup = SETUP_STEPS;
  err.fallback = 'Caption pack se manual upload karo (exportCaptionPack).';
  return err;
}

function scrubSecrets(text, extra = []) {
  let out = String(text || '');
  const c = config();
  const secrets = [c.appSecret, c.userToken, c.pageToken, ...extra]
    .filter(s => s && String(s).length >= 8);
  for (const s of secrets) out = out.split(String(s)).join('[token-hidden]');
  return out;
}

function graphHint(code) {
  if (code === 190) return ' Token expire/invalid hai — naya long-lived token banao (META-SETUP.md).';
  if (code === 200 || code === 10 || code === 3) {
    return ' Permission issue: permission approve nahi hai, ya dev mode me ye account app role me nahi hai (App Review / META-SETUP.md dekho).';
  }
  if (code === 4 || code === 17 || code === 32 || code === 613) {
    return ' Rate limit hit hua — kuch der ruko, 1-ghante gap rule rakho.';
  }
  if (code === 100) return ' Parameter galat hai — ID, schedule time ya video_url (public, bina login) check karo.';
  if (code === 368) return ' Account temporarily blocked hai Meta ki taraf se — app se login karke check karo.';
  return '';
}

/**
 * graphRequest({host:'graph'|'graph-video', path, method, fields, formData, token})
 * fields = plain object (GET me query, POST me form body). formData = ready
 * FormData (multipart, caller access_token set kare). Error hamesha metaError
 * shape me, token scrub karke.
 */
async function graphRequest({ host = 'graph', path: p, method = 'GET', fields, formData, token }) {
  const base = `https://${host}.facebook.com/${graphVersion()}${p}`;
  let url = base;
  const init = { method };
  if (method === 'GET') {
    const q = new URLSearchParams();
    for (const [k, v] of Object.entries(fields || {})) {
      if (v !== undefined && v !== null && v !== '') q.set(k, String(v));
    }
    if (token) q.set('access_token', token);
    const qs = q.toString();
    if (qs) url = `${base}?${qs}`;
  } else if (formData) {
    init.body = formData;
  } else {
    const body = new URLSearchParams();
    for (const [k, v] of Object.entries(fields || {})) {
      if (v !== undefined && v !== null && v !== '') body.set(k, String(v));
    }
    if (token) body.set('access_token', token);
    init.body = body;
  }
  let res;
  try {
    res = await fetch(url, init);
  } catch (e) {
    throw metaError(
      `Meta Graph API tak pahuncha nahi (internet?): ${scrubSecrets(e.message, [token])}`,
      'META_NETWORK', 503);
  }
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch (_) { /* plain text */ }
  if (!res.ok || (json && json.error)) {
    const g = json && json.error;
    const msg = g
      ? `Meta Graph API fail (HTTP ${res.status}): ${g.message} (code ${g.code}${g.error_subcode ? '/' + g.error_subcode : ''})${graphHint(g.code)}`
      : `Meta Graph API fail (HTTP ${res.status}): ${text.slice(0, 300)}`;
    const err = metaError(scrubSecrets(msg, [token]), 'META_API_ERROR', res.status);
    err.graphCode = g ? g.code : null;
    throw err;
  }
  return json;
}

/* ---------------- status / token check ---------------- */

function missingSetup(c) {
  const missing = [];
  if (!c.appId || !c.appSecret) {
    missing.push('META_APP_ID / META_APP_SECRET .env me nahi hai — developers.facebook.com par app banao (META-SETUP.md Step 2). Long-lived token exchange aur token expiry check inke bina nahi hoga.');
  }
  if (!c.userToken) {
    missing.push('META_ACCESS_TOKEN (long-lived user token) nahi hai — Graph API Explorer se short token lo, exchangeLongLivedToken() chalao.');
  }
  if (!c.pageId) {
    missing.push('FACEBOOK_PAGE_ID nahi hai — discoverAccounts() se apne Page ki ID dekho.');
  }
  if (!c.pageToken) {
    missing.push('FACEBOOK_PAGE_ACCESS_TOKEN nahi hai — getPageAccessToken(pageId) chalao (user token se Page par video nahi jata, Page token chahiye).');
  }
  if (!c.instagramUserId) {
    missing.push('INSTAGRAM_USER_ID nahi hai — discoverAccounts() me Page ke saath instagram_business_account ki numeric ID milegi (username nahi). IG Business/Creator + Page se linked hona chahiye.');
  }
  return missing;
}

/**
 * status() — sync, koi network nahi, token value kabhi nahi.
 * Live expiry ke liye checkToken() (async) alag hai.
 */
function status() {
  const c = config();
  const fbConfigured = Boolean(c.pageId && c.pageToken);
  const igConfigured = Boolean(c.instagramUserId && c.userToken);
  let expiresInDays = null;
  if (c.userTokenExpiresAt) {
    const ms = new Date(c.userTokenExpiresAt).getTime() - Date.now();
    if (!Number.isNaN(ms)) expiresInDays = Math.floor(ms / 86400000);
  }
  const igWarnings = [];
  if (!c.publicVideoBaseUrl) {
    igWarnings.push('META_PUBLIC_VIDEO_BASE_URL set nahi hai — har IG publish par public HTTPS videoUrl dena padega, warna caption pack fallback hoga.');
  }
  if (expiresInDays !== null && expiresInDays < 7) {
    igWarnings.push(`User token ${expiresInDays < 0 ? 'expire ho chuka hai' : expiresInDays + ' din me expire hoga'} — exchangeLongLivedToken() se refresh karo (expire hone se pehle).`);
  }
  return {
    ok: fbConfigured || igConfigured,
    graphVersion: c.graphVersion,
    setupDoc: 'META-SETUP.md',
    app: { configured: Boolean(c.appId && c.appSecret), appIdSet: Boolean(c.appId), appSecretSet: Boolean(c.appSecret) },
    userToken: {
      set: Boolean(c.userToken), source: c.userTokenSource,
      expiresAt: c.userTokenExpiresAt, expiresInDays
    },
    facebook: {
      configured: fbConfigured,
      pageId: c.pageId, pageIdSource: c.pageIdSource, pageName: c.pageName,
      pageTokenSet: Boolean(c.pageToken), pageTokenSource: c.pageTokenSource,
      localFileUpload: true, resumableUpload: true,
      scheduling: 'server-side, 10 minute – 30 din pehle tak',
      reelsNote: '9:16 vertical Page video Reel surface par bhi dikhta hai.'
    },
    instagram: {
      configured: igConfigured,
      instagramUserId: c.instagramUserId, instagramUserIdSource: c.instagramUserIdSource,
      instagramUsername: c.instagramUsername,
      needsPublicVideoUrl: true,
      publicVideoBaseUrlSet: Boolean(c.publicVideoBaseUrl),
      schedulingViaApi: false,
      schedulingNote: 'IG API scheduling nahi deti — queue worker time par publish karega, backend ON rehna chahiye.',
      warnings: igWarnings
    },
    missingSetup: missingSetup(c),
    setup: SETUP_STEPS,
    fallback: 'Caption pack export hamesha available hai (video + caption.txt + hashtags.txt + schedule.txt).'
  };
}

/**
 * checkToken({token}?) — live check. App ID/secret ho to debug_token
 * (expiry + scopes milte hain), warna /me (sirf valid hai ya nahi).
 * Throw nahi karta — {ok:false, error, setup} return karta hai.
 */
async function checkToken(opts = {}) {
  const c = config();
  const token = (typeof opts === 'string' ? opts : opts.token) || c.userToken;
  if (!token) {
    return { ok: false, error: 'Check karne ke liye token hi nahi hai (META_ACCESS_TOKEN khali).', setup: SETUP_STEPS };
  }
  try {
    if (c.appId && c.appSecret) {
      const data = await graphRequest({
        path: '/debug_token', method: 'GET',
        fields: { input_token: token },
        token: `${c.appId}|${c.appSecret}`
      });
      const d = (data && data.data) || {};
      const expiresAt = d.expires_at ? new Date(d.expires_at * 1000).toISOString() : null;
      return {
        ok: Boolean(d.is_valid), method: 'debug_token', isValid: Boolean(d.is_valid),
        type: d.type || null, appIdMatches: d.app_id ? String(d.app_id) === String(c.appId) : null,
        scopes: d.scopes || [],
        expiresAt, neverExpires: d.expires_at === 0,
        expiresInDays: expiresAt ? Math.floor((new Date(expiresAt).getTime() - Date.now()) / 86400000) : null,
        note: d.expires_at === 0
          ? 'Ye token expire nahi hota (aam taur par Page token, long-lived user token se bana). Password/security change par phir bhi invalid ho sakta hai.'
          : 'Long-lived user token ~60 din chalta hai; expire hone se pehle exchangeLongLivedToken() se refresh karo.'
      };
    }
    const me = await graphRequest({ path: '/me', fields: { fields: 'id,name' }, token });
    return {
      ok: true, method: 'me', id: me.id, name: me.name || null,
      expiryUnknown: true,
      note: 'META_APP_ID/SECRET nahi hai, isliye sirf /me se valid check hua — expiry pata nahi. App ID/secret daalo to debug_token se expiry + scopes milenge.'
    };
  } catch (e) {
    return { ok: false, error: e.message, code: e.code, setup: e.setup || SETUP_STEPS };
  }
}

/* ---------------- token exchange / discovery ---------------- */

/**
 * exchangeLongLivedToken(shortToken) — Graph API Explorer wala short-lived
 * (~1-2 ghante) user token ~60 din wale long-lived me badlo.
 * Token data/meta-tokens.json me save hota hai; return me value nahi aati.
 */
async function exchangeLongLivedToken(shortToken) {
  const c = config();
  if (!c.appId || !c.appSecret) {
    throw metaError('Long-lived exchange ke liye META_APP_ID aur META_APP_SECRET .env me chahiye (META-SETUP.md Step 2).', 'META_NOT_CONFIGURED', 503);
  }
  if (!shortToken || typeof shortToken !== 'string') {
    throw metaError('Short-lived token do — Graph API Explorer (developers.facebook.com/tools/explorer) se "Get User Access Token" karke milega.', 'META_NOT_CONFIGURED', 400);
  }
  const data = await graphRequest({
    path: '/oauth/access_token', method: 'GET',
    fields: {
      grant_type: 'fb_exchange_token',
      client_id: c.appId, client_secret: c.appSecret,
      fb_exchange_token: shortToken
    }
  });
  if (!data || !data.access_token) {
    throw metaError('Exchange response me access_token nahi aaya — short token expire to nahi ho gaya? Explorer se naya lo.', 'META_API_ERROR', 502);
  }
  const expiresIn = Number(data.expires_in) || null;
  const expiresAt = expiresIn ? new Date(Date.now() + expiresIn * 1000).toISOString() : null;
  saveTokens({ userAccessToken: data.access_token, userTokenExpiresAt: expiresAt });
  return {
    ok: true, savedTo: TOKEN_FILE_LABEL, expiresIn, expiresAt,
    note: 'Long-lived user token save ho gaya (~60 din). Ab discoverAccounts() -> getPageAccessToken(pageId) chalao. Expire hone se pehle isi function se refresh kar sakte ho (tab current long-lived token hi shortToken ki jagah do).'
  };
}

function normalizeOpts(arg, extra) {
  if (typeof arg === 'string') return { userToken: arg, ...(extra || {}) };
  return { ...(arg || {}), ...(extra || {}) };
}

/**
 * discoverAccounts({userToken?, savePageId?}?) — /me/accounts se saare Pages
 * + har Page ka linked Instagram Business account. Page token return me
 * NAHI aata (sirf hasPageToken). savePageId do to us Page ka token + IDs
 * save ho jate hain.
 */
async function discoverAccounts(arg, extra) {
  const opts = normalizeOpts(arg, extra);
  const c = config();
  const token = opts.userToken || c.userToken;
  if (!token) {
    throw metaError('discoverAccounts ke liye user token chahiye (META_ACCESS_TOKEN / exchangeLongLivedToken pehle).', 'META_NOT_CONFIGURED', 503);
  }
  const data = await graphRequest({
    path: '/me/accounts', method: 'GET', token,
    fields: {
      fields: 'id,name,access_token,tasks,instagram_business_account{id,username,name}',
      limit: 100
    }
  });
  const pages = ((data && data.data) || []).map(p => ({
    id: p.id, name: p.name || null,
    hasPageToken: Boolean(p.access_token),
    canCreateContent: Array.isArray(p.tasks) ? p.tasks.includes('CREATE_CONTENT') : null,
    instagram: p.instagram_business_account
      ? { id: p.instagram_business_account.id, username: p.instagram_business_account.username || null }
      : null,
    _pageToken: p.access_token || null // internal, neeche strip hota hai
  }));
  let saved = null;
  if (opts.savePageId) {
    const chosen = pages.find(p => String(p.id) === String(opts.savePageId));
    if (!chosen) throw metaError(`savePageId ${opts.savePageId} tumhare Pages me nahi mila — discoverAccounts() ki list dekho.`, 'META_NOT_FOUND', 404);
    if (!chosen._pageToken) throw metaError('Is Page ka token response me nahi aaya — pages_show_list permission aur Page admin role check karo.', 'META_API_ERROR', 502);
    saved = saveTokens({
      pageAccessToken: chosen._pageToken, pageId: chosen.id, pageName: chosen.name,
      instagramUserId: chosen.instagram ? chosen.instagram.id : undefined,
      instagramUsername: chosen.instagram ? chosen.instagram.username : undefined
    });
  }
  return {
    ok: true,
    pages: pages.map(({ _pageToken, ...rest }) => rest),
    saved,
    note: pages.length
      ? 'Page chuno, phir getPageAccessToken(pageId) chalao (ya discoverAccounts({savePageId})). Instagram null aaye to IG Business/Creator karke Page se link karo.'
      : 'Koi Page nahi mila — token wale account ke paas Page admin access hai? pages_show_list permission tick ki thi?'
  };
}

/**
 * getPageAccessToken(pageId, {userToken?}?) — Page token + linked IG ID
 * save karta hai. Long-lived user token se bana Page token aam taur par
 * expire nahi hota (password/security change par invalid ho sakta hai).
 */
async function getPageAccessToken(pageId, arg) {
  const opts = normalizeOpts(arg);
  const c = config();
  const token = opts.userToken || c.userToken;
  const id = pageId || c.pageId;
  if (!token) throw metaError('Page token ke liye user token chahiye (META_ACCESS_TOKEN pehle set karo).', 'META_NOT_CONFIGURED', 503);
  if (!id) throw metaError('pageId do — discoverAccounts() se milega.', 'META_NOT_CONFIGURED', 400);
  const data = await graphRequest({
    path: `/${encodeURIComponent(id)}`, method: 'GET', token,
    fields: { fields: 'access_token,name,instagram_business_account{id,username}' }
  });
  if (!data || !data.access_token) {
    throw metaError('Page token nahi mila — tum is Page ke admin ho? pages_show_list / pages_read_engagement permissions approve hain?', 'META_API_ERROR', 502);
  }
  const ig = data.instagram_business_account || null;
  saveTokens({
    pageAccessToken: data.access_token, pageId: id, pageName: data.name,
    instagramUserId: ig ? ig.id : undefined,
    instagramUsername: ig ? ig.username : undefined
  });
  return {
    ok: true, savedTo: TOKEN_FILE_LABEL, pageId: String(id), pageName: data.name || null,
    instagramUserId: ig ? ig.id : null, instagramUsername: ig ? ig.username || null : null,
    note: ig
      ? 'Page token + Instagram ID save ho gaye. Ab publishMeta chal sakta hai (IG ke liye public video URL phir bhi lagega).'
      : 'Page token save ho gaya, par is Page se koi Instagram Business account linked nahi mila — IG ko Business/Creator karke Page se link karo (META-SETUP.md Step 1).'
  };
}

/* ---------------- schedule / public URL helpers ---------------- */

/** Facebook schedule validation: 10 minute – 30 din aage. */
function validateSchedule(scheduleAt) {
  if (!scheduleAt) return { ok: true, scheduled: false, date: null, unix: null };
  const date = new Date(scheduleAt);
  if (Number.isNaN(date.getTime())) {
    return { ok: false, scheduled: false, error: `scheduleAt samajh nahi aaya: ${scheduleAt} (ISO time do, jaise 2026-12-25T09:00:00+05:30).` };
  }
  const delta = date.getTime() - Date.now();
  if (delta < FB_SCHEDULE_MIN_MS) {
    return { ok: false, scheduled: true, date, error: 'Facebook scheduled_publish_time kam se kam 10 minute aage hona chahiye. Abhi publish karna hai to scheduleAt hata do.' };
  }
  if (delta > FB_SCHEDULE_MAX_MS) {
    return { ok: false, scheduled: true, date, error: 'Facebook scheduled_publish_time zyada se zyada 30 din aage ho sakta hai.' };
  }
  return { ok: true, scheduled: true, date, unix: Math.floor(date.getTime() / 1000) };
}

function isPublicHttpsUrl(u) {
  let url;
  try { url = new URL(u); } catch (_) { return false; }
  if (url.protocol !== 'https:') return false;
  const host = url.hostname.toLowerCase();
  if (host === 'localhost' || host.endsWith('.local') || host === '::1') return false;
  if (/^127\./.test(host) || /^10\./.test(host) || /^192\.168\./.test(host)) return false;
  const m = host.match(/^172\.(\d+)\./);
  if (m && Number(m[1]) >= 16 && Number(m[1]) <= 31) return false;
  return true;
}

/**
 * buildPublicVideoUrl(file) — META_PUBLIC_VIDEO_BASE_URL + file ka naam.
 * Dhyaan: file us host par pehle se upload honi chahiye; myai wahan upload
 * nahi karta. Base set na ho to null.
 */
function buildPublicVideoUrl(file) {
  const base = process.env.META_PUBLIC_VIDEO_BASE_URL;
  if (!base || !file) return null;
  return base.replace(/\/+$/, '') + '/' + encodeURIComponent(path.basename(String(file)));
}

function resolveFile(file) {
  if (!file) return null;
  return path.isAbsolute(String(file)) ? String(file) : path.join(ROOT, String(file));
}

/* ---------------- Facebook Page video (resumable) ---------------- */

async function fetchFacebookPermalink(videoId, pageToken) {
  try {
    const data = await graphRequest({
      path: `/${encodeURIComponent(videoId)}`, method: 'GET', token: pageToken,
      fields: { fields: 'permalink_url,status' }
    });
    const permalink = data && data.permalink_url
      ? (data.permalink_url.startsWith('http') ? data.permalink_url : 'https://www.facebook.com' + data.permalink_url)
      : null;
    return { permalink, videoStatus: (data && data.status && data.status.video_status) || null };
  } catch (_) {
    return { permalink: null, videoStatus: null }; // permalink na mile to publish fail nahi
  }
}

async function uploadFacebookThumbnail(videoId, coverFile, pageToken) {
  const file = resolveFile(coverFile);
  if (!file || !fs.existsSync(file)) {
    return { ok: false, error: `Cover file nahi mili: ${coverFile}` };
  }
  try {
    const ext = path.extname(file).toLowerCase();
    const type = ext === '.png' ? 'image/png' : 'image/jpeg';
    const form = new FormData();
    form.set('access_token', pageToken);
    form.set('is_preferred', 'true');
    form.set('source', new Blob([fs.readFileSync(file)], { type }), path.basename(file));
    await graphRequest({
      path: `/${encodeURIComponent(videoId)}/thumbnails`, method: 'POST', formData: form
    });
    return { ok: true };
  } catch (e) {
    // Custom thumbnail aksar video process hone ke baad / permission par
    // atakta hai — publish rokna nahi hai, sirf note karna hai.
    return { ok: false, error: e.message, note: 'Thumbnail Meta Business Suite se manually laga sakte ho.' };
  }
}

/**
 * publishFacebookVideo({file | videoUrl, title, description, scheduleAt,
 *                       coverFile, onProgress})
 * Local file: resumable protocol — start (file_size) -> 4MB transfer chunks
 * -> finish (title/description/published/scheduled_publish_time).
 * Sirf videoUrl ho to file_url se Meta khud fetch karta hai.
 * 9:16 vertical video Page par Reel surface par bhi dikhega.
 */
async function publishFacebookVideo(opts = {}) {
  const c = config();
  if (!c.pageId || !c.pageToken) {
    throw metaError(
      'Facebook Page set nahi hai (FACEBOOK_PAGE_ID / FACEBOOK_PAGE_ACCESS_TOKEN khali). ' +
      'discoverAccounts() -> getPageAccessToken(pageId) chalao; user token se Page video nahi jata.',
      'META_NOT_CONFIGURED', 503);
  }
  const sched = validateSchedule(opts.scheduleAt);
  if (!sched.ok) throw metaError(sched.error, 'META_BAD_SCHEDULE', 400);
  const finishFields = {
    title: opts.title, description: opts.description,
    published: sched.scheduled ? 'false' : 'true',
    scheduled_publish_time: sched.scheduled ? sched.unix : undefined
  };

  let videoId;
  if (!opts.file && opts.videoUrl) {
    if (!isPublicHttpsUrl(opts.videoUrl)) {
      throw metaError('Facebook file_url bhi public HTTPS hona chahiye (Meta server fetch karega) — ya local file do, wo seedha upload ho jayegi.', 'META_BAD_VIDEO_URL', 400);
    }
    const data = await graphRequest({
      host: 'graph-video', path: `/${c.pageId}/videos`, method: 'POST', token: c.pageToken,
      fields: { file_url: opts.videoUrl, ...finishFields }
    });
    videoId = data.id;
  } else {
    const file = resolveFile(opts.file);
    if (!opts.file || !fs.existsSync(file)) {
      throw metaError('Facebook upload file nahi mili: ' + (opts.file || '(khali)'), 'META_FILE_NOT_FOUND', 400);
    }
    const fileSize = fs.statSync(file).size;
    if (!fileSize) throw metaError('Video file khali hai (0 byte): ' + opts.file, 'META_FILE_NOT_FOUND', 400);

    // Phase 1: start
    const start = await graphRequest({
      host: 'graph-video', path: `/${c.pageId}/videos`, method: 'POST', token: c.pageToken,
      fields: { upload_phase: 'start', file_size: fileSize }
    });
    const sessionId = start.upload_session_id;
    videoId = start.video_id;
    if (!sessionId || !videoId) {
      throw metaError('Resumable upload start response adhoora hai (upload_session_id/video_id nahi aaya).', 'META_API_ERROR', 502);
    }

    // Phase 2: transfer, 4MB chunks. Server start_offset batata hai;
    // wahi sach hai (resume bhi isi se hota hai).
    let offset = Number(start.start_offset) || 0;
    const fd = fs.openSync(file, 'r');
    try {
      while (offset < fileSize) {
        const len = Math.min(CHUNK_BYTES, fileSize - offset);
        const buf = Buffer.alloc(len);
        const read = fs.readSync(fd, buf, 0, len, offset);
        if (read <= 0) throw metaError('File padhne me dikkat aayi offset ' + offset + ' par.', 'META_FILE_NOT_FOUND', 500);
        const form = new FormData();
        form.set('access_token', c.pageToken);
        form.set('upload_phase', 'transfer');
        form.set('upload_session_id', sessionId);
        form.set('start_offset', String(offset));
        form.set('video_file_chunk', new Blob([buf.subarray(0, read)], { type: 'video/mp4' }), path.basename(file));
        const resp = await graphRequest({
          host: 'graph-video', path: `/${c.pageId}/videos`, method: 'POST', formData: form
        });
        const next = Number(resp && resp.start_offset);
        if (!Number.isFinite(next) || next <= offset) {
          throw metaError(`Upload aage nahi badha (offset ${offset} par atka) — dobara try karo, resumable session ${sessionId} hai.`, 'META_API_ERROR', 502);
        }
        offset = next;
        if (typeof opts.onProgress === 'function') {
          try { opts.onProgress({ platform: 'facebook', uploadedBytes: Math.min(offset, fileSize), totalBytes: fileSize, percent: Math.round(100 * Math.min(offset, fileSize) / fileSize) }); } catch (_) { /* progress callback fail = upload fail nahi */ }
        }
      }
    } finally { fs.closeSync(fd); }

    // Phase 3: finish — yahi publish/schedule karta hai.
    const finish = await graphRequest({
      host: 'graph-video', path: `/${c.pageId}/videos`, method: 'POST', token: c.pageToken,
      fields: { upload_phase: 'finish', upload_session_id: sessionId, ...finishFields }
    });
    if (finish && finish.success === false) {
      throw metaError('Facebook finish phase ne success:false diya — video Page ke drafts/videos me check karo.', 'META_API_ERROR', 502);
    }
  }

  const thumbnail = opts.coverFile
    ? await uploadFacebookThumbnail(videoId, opts.coverFile, c.pageToken)
    : null;
  const { permalink, videoStatus } = await fetchFacebookPermalink(videoId, c.pageToken);
  return {
    platform: 'facebook', ok: true, videoId, permalink, videoStatus,
    scheduled: sched.scheduled,
    scheduleAt: sched.scheduled ? sched.date.toISOString() : null,
    thumbnail,
    note: sched.scheduled
      ? 'Facebook par schedule ho gaya — time par Meta khud publish karega, Mac band ho tab bhi.'
      : 'Publish ho gaya (processing me kuch minute lag sakte hain). 9:16 vertical hai to Reel surface par bhi dikhega.'
  };
}

/* ---------------- Instagram Reels ---------------- */

async function fetchInstagramPermalink(mediaId, token) {
  try {
    const data = await graphRequest({
      path: `/${encodeURIComponent(mediaId)}`, method: 'GET', token,
      fields: { fields: 'permalink,media_type,timestamp' }
    });
    return (data && data.permalink) || null;
  } catch (_) { return null; }
}

/** Container status poll -> media_publish. Timeout ke baad resume ke liye bhi yahi. */
async function publishInstagramContainer(containerId, opts = {}) {
  const c = config();
  const token = opts.token || c.userToken;
  const igId = opts.instagramUserId || c.instagramUserId;
  if (!token || !igId) {
    throw metaError('Instagram set nahi hai (META_ACCESS_TOKEN / INSTAGRAM_USER_ID khali).', 'META_NOT_CONFIGURED', 503);
  }
  if (!containerId) throw metaError('containerId do.', 'META_BAD_REQUEST', 400);
  const deadline = Date.now() + (Number(opts.timeoutMs) || 10 * 60 * 1000);
  const pollMs = Number(opts.pollMs) || 5000;
  for (;;) {
    const st = await graphRequest({
      path: `/${encodeURIComponent(containerId)}`, method: 'GET', token,
      fields: { fields: 'status_code,status' }
    });
    if (st.status_code === 'FINISHED') break;
    if (st.status_code === 'PUBLISHED') {
      return { platform: 'instagram', ok: true, containerId, alreadyPublished: true, note: 'Container pehle hi publish ho chuka hai.' };
    }
    if (st.status_code === 'ERROR' || st.status_code === 'EXPIRED') {
      throw metaError(
        `Instagram container ${st.status_code}: ${st.status || ''} — ` +
        (st.status_code === 'EXPIRED'
          ? 'container 24 ghante me expire ho jata hai, naya container banao (publish dobara chalao).'
          : 'video check karo: MP4 (H.264), public URL Meta bina login fetch kar sake, Reel specs (9:16 best, 3s–15min).'),
        'META_CONTAINER_' + st.status_code, 502);
    }
    if (Date.now() > deadline) {
      const err = metaError(
        `Instagram container abhi process ho raha hai (id ${containerId}). ` +
        'Thodi der baad publishInstagramContainer(containerId) se resume karo — 24 ghante ke andar, warna container expire ho jayega.',
        'META_PROCESSING', 202);
      err.containerId = containerId;
      throw err;
    }
    await new Promise(r => setTimeout(r, pollMs));
  }
  const published = await graphRequest({
    path: `/${igId}/media_publish`, method: 'POST', token,
    fields: { creation_id: containerId }
  });
  const permalink = await fetchInstagramPermalink(published.id, token);
  return { platform: 'instagram', ok: true, mediaId: published.id, containerId, permalink };
}

/**
 * publishInstagramReel({videoUrl | file, caption, coverUrl, shareToFeed,
 *                       scheduleAt, pollMs, timeoutMs})
 * videoUrl public HTTPS zaroori hai; file di ho aur META_PUBLIC_VIDEO_BASE_URL
 * set ho to URL wahan se banta hai (file host par pehle upload honi chahiye).
 * scheduleAt future ka ho to META_SCHEDULE_HOLD error — container abhi nahi
 * banta, queue worker time par dobara call kare (publishMeta ise queued
 * result me badal deta hai).
 */
async function publishInstagramReel(opts = {}) {
  const c = config();
  if (!c.userToken || !c.instagramUserId) {
    throw metaError(
      'Instagram set nahi hai (META_ACCESS_TOKEN / INSTAGRAM_USER_ID khali). ' +
      'IG Business/Creator + Page link + discoverAccounts() se ID lo (META-SETUP.md).',
      'META_NOT_CONFIGURED', 503);
  }
  if (opts.scheduleAt) {
    const when = new Date(opts.scheduleAt);
    if (Number.isNaN(when.getTime())) throw metaError(`scheduleAt samajh nahi aaya: ${opts.scheduleAt}`, 'META_BAD_SCHEDULE', 400);
    if (when.getTime() > Date.now() + 60 * 1000) {
      const err = metaError(
        'Instagram Graph API Reels scheduling support nahi karti — container abhi banaya to 24 ghante me expire ho jayega. ' +
        'Queue worker ko ye job hold karke schedule time par publish karna hai (backend us time ON + online chahiye).',
        'META_SCHEDULE_HOLD', 202);
      err.scheduleAt = when.toISOString();
      throw err;
    }
  }
  const videoUrl = opts.videoUrl || buildPublicVideoUrl(opts.file);
  if (!videoUrl || !isPublicHttpsUrl(videoUrl)) {
    throw metaError(
      'Instagram Graph API ko video ka PUBLIC HTTPS URL chahiye — local file / localhost / LAN IP nahi chalega, ' +
      'kyunki Meta ka server internet se video fetch karta hai. Video apni hosting par daal kar videoUrl do, ' +
      'ya META_PUBLIC_VIDEO_BASE_URL set karo, ya caption pack se manual upload karo.',
      'META_BAD_VIDEO_URL', 400);
  }
  let caption = String(opts.caption || '');
  let captionTruncated = false;
  if (caption.length > IG_CAPTION_MAX) {
    caption = caption.slice(0, IG_CAPTION_MAX - 1) + '…';
    captionTruncated = true;
  }
  const coverUrl = opts.coverUrl && isPublicHttpsUrl(opts.coverUrl) ? opts.coverUrl : undefined;
  const container = await graphRequest({
    path: `/${c.instagramUserId}/media`, method: 'POST', token: c.userToken,
    fields: {
      media_type: 'REELS',
      video_url: videoUrl,
      caption,
      cover_url: coverUrl,
      share_to_feed: opts.shareToFeed === false ? 'false' : 'true'
    }
  });
  if (!container || !container.id) {
    throw metaError('Instagram container response me id nahi aaya.', 'META_API_ERROR', 502);
  }
  const result = await publishInstagramContainer(container.id, opts);
  return {
    ...result,
    captionTruncated,
    coverIgnored: Boolean(opts.coverUrl && !coverUrl),
    note: 'Reel publish ho gayi.' + (captionTruncated ? ' Caption 2200 character par kaat di gayi (IG limit).' : '')
  };
}

/** IG API publishing quota: 100 posts / 24h rolling. Graceful, throw nahi. */
async function checkInstagramPublishingLimit() {
  const c = config();
  if (!c.userToken || !c.instagramUserId) {
    return { ok: false, error: 'Instagram set nahi hai (META_ACCESS_TOKEN / INSTAGRAM_USER_ID khali).', setup: SETUP_STEPS };
  }
  try {
    const data = await graphRequest({
      path: `/${c.instagramUserId}/content_publishing_limit`, method: 'GET', token: c.userToken,
      fields: { fields: 'quota_usage,config' }
    });
    const row = (data && data.data && data.data[0]) || {};
    return {
      ok: true, quotaUsage: row.quota_usage ?? null,
      quotaTotal: row.config ? row.config.quota_total ?? null : null,
      quotaDurationSeconds: row.config ? row.config.quota_duration ?? null : null,
      note: 'Instagram API se 24 ghante me max 100 posts (rolling). 1-ghante gap rule waise bhi rakho.'
    };
  } catch (e) {
    return { ok: false, error: e.message, code: e.code, setup: e.setup || SETUP_STEPS };
  }
}

/* ---------------- publishMeta (dono platform + fallback) ---------------- */

function buildCaption(opts) {
  const hashtags = (opts.hashtags || [])
    .map(h => String(h).startsWith('#') ? String(h) : '#' + String(h).replace(/\s+/g, ''));
  return [opts.caption || opts.title || '', opts.description || '', hashtags.join(' ')]
    .filter(Boolean).join('\n\n');
}

/**
 * publishMeta({platforms:['facebook','instagram'], file, videoUrl, title,
 *              caption, description, hashtags, scheduleAt,
 *              coverFile, coverUrl, shareToFeed, exportFallback, onProgress})
 * Har platform alag try hota hai; ek fail ho to doosra rukta nahi.
 * Fail par (default) caption pack ban jata hai — kaam kabhi atakta nahi.
 * IG schedule future ka ho to result {queued:true} (pack nahi banta;
 * queue worker ko hold karna hai). Return {ok, anyOk, results:[...]}.
 */
async function publishMeta(opts = {}) {
  const platforms = (opts.platforms && opts.platforms.length ? opts.platforms : ['facebook', 'instagram'])
    .map(p => String(p).toLowerCase());
  const caption = buildCaption(opts);
  const results = [];
  for (const platform of platforms) {
    try {
      let r;
      if (platform === 'facebook') {
        r = await publishFacebookVideo({
          file: opts.file, videoUrl: opts.videoUrl, title: opts.title,
          description: caption, scheduleAt: opts.scheduleAt,
          coverFile: opts.coverFile, onProgress: opts.onProgress
        });
      } else if (platform === 'instagram') {
        r = await publishInstagramReel({
          file: opts.file, videoUrl: opts.videoUrl, caption,
          coverUrl: opts.coverUrl, shareToFeed: opts.shareToFeed,
          scheduleAt: opts.scheduleAt, pollMs: opts.pollMs, timeoutMs: opts.timeoutMs
        });
      } else {
        throw metaError('Platform nahi pehchana: ' + platform + ' (facebook/instagram)', 'META_BAD_PLATFORM', 400);
      }
      results.push({ platform, ok: true, ...r });
    } catch (e) {
      if (e.code === 'META_SCHEDULE_HOLD') {
        results.push({
          platform, ok: false, queued: true, scheduled: true,
          scheduleAt: e.scheduleAt || opts.scheduleAt || null,
          note: e.message + ' Caption pack nahi banaya — queue worker hold karega.'
        });
        continue;
      }
      const entry = {
        platform, ok: false, error: e.message, code: e.code || 'META_ERROR',
        setup: e.setup || SETUP_STEPS
      };
      if (e.containerId) entry.containerId = e.containerId;
      if (opts.exportFallback !== false && opts.file) {
        try {
          entry.pack = exportCaptionPack({ ...opts, caption, platform });
          entry.note = 'API se nahi gaya — caption pack bana diya, phone/app se manual upload karo.';
        } catch (packErr) { entry.packError = packErr.message; }
      }
      results.push(entry);
    }
  }
  return {
    ok: results.every(r => r.ok || r.queued),
    anyOk: results.some(r => r.ok),
    results
  };
}

module.exports = {
  SETUP_STEPS, META_ENV_VARS, TOKEN_FILE_LABEL,
  status, checkToken,
  exchangeLongLivedToken, discoverAccounts, getPageAccessToken,
  saveTokens, clearSavedTokens,
  publishFacebookVideo, publishInstagramReel, publishInstagramContainer,
  checkInstagramPublishingLimit,
  publishMeta, buildPublicVideoUrl, validateSchedule, isPublicHttpsUrl
};
