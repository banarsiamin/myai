'use strict';
/**
 * myai YouTube upload — YouTube Data API v3, OAuth2, free quota (paid API nahi).
 * Password kabhi nahi manga/jata nahi: browser me Google login, code exchange,
 * refresh token data/youtube-token.json me (data/ .gitignore me hai, file 0600).
 * Setup: YOUTUBE-OAUTH.md (repo root) — Google Cloud free project + Desktop/
 * Web OAuth client. Env: YOUTUBE_CLIENT_ID, YOUTUBE_CLIENT_SECRET,
 * YOUTUBE_REDIRECT_URI (default http://127.0.0.1:3877/oauth/youtube/callback).
 * Upload resumable hai (8MB chunks, 308 par resume). publishAt schedule ke
 * liye YouTube rule: privacyStatus private hona chahiye, time par auto-public.
 * Quota sachchai: default 10,000 units/day, ek upload ~1,600 units —
 * matlab din me ~6 upload. 1-ghante gap queue isse aaram se neeche rehti hai.
 */
const fs = require('fs');
const path = require('path');
const { ROOT } = require('./store');

const TOKEN_FILE = path.join(ROOT, 'data', 'youtube-token.json');
const SCOPES = [
  'https://www.googleapis.com/auth/youtube.upload',
  'https://www.googleapis.com/auth/youtube.readonly'
];
const SETUP = [
  'YouTube upload setup (free hai, paid API nahi) — poori guide: YOUTUBE-OAUTH.md',
  '1. console.cloud.google.com par free project banao, "YouTube Data API v3" enable karo',
  '2. OAuth consent screen banao (External, apna email test user me dalo)',
  '3. Credentials > OAuth client ID > Desktop app banao (behtar), ya Web application',
  '   ho to Authorized redirect URI me ye dalo:',
  '   http://127.0.0.1:3877/oauth/youtube/callback',
  '4. Client ID/Secret env me dalo: YOUTUBE_CLIENT_ID, YOUTUBE_CLIENT_SECRET',
  '5. Backend restart karke /youtube/auth-url kholo, browser me apne channel',
  '   account se login karo (password sirf Google ko jata hai, myai ko kabhi nahi)',
  '6. Token data/youtube-token.json me save hoga; phir queue-worker upload karega'
];

function config() {
  return {
    clientId: process.env.YOUTUBE_CLIENT_ID || null,
    clientSecret: process.env.YOUTUBE_CLIENT_SECRET || null,
    redirectUri: process.env.YOUTUBE_REDIRECT_URI || 'http://127.0.0.1:3877/oauth/youtube/callback'
  };
}

function setupError(message, code = 'YOUTUBE_NOT_CONFIGURED') {
  const err = new Error(message);
  err.code = code; err.status = 503; err.setup = SETUP;
  return err;
}

function requireConfig() {
  const c = config();
  if (!c.clientId || !c.clientSecret) {
    throw setupError('YouTube OAuth client set nahi hai (YOUTUBE_CLIENT_ID / YOUTUBE_CLIENT_SECRET env khali hain).');
  }
  return c;
}

function loadToken() {
  try { return JSON.parse(fs.readFileSync(TOKEN_FILE, 'utf8')); } catch (_) { return null; }
}

function saveToken(token) {
  fs.mkdirSync(path.dirname(TOKEN_FILE), { recursive: true });
  const tmp = TOKEN_FILE + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(token, null, 2), { mode: 0o600 });
  fs.renameSync(tmp, TOKEN_FILE);
  try { fs.chmodSync(TOKEN_FILE, 0o600); } catch (_) { /* Windows par ignore */ }
}

function status() {
  const c = config();
  const token = loadToken();
  return {
    configured: Boolean(c.clientId && c.clientSecret),
    authorized: Boolean(token && token.refresh_token),
    redirectUri: c.redirectUri,
    tokenFile: path.relative(ROOT, TOKEN_FILE),
    tokenExpiresAt: token && token.expiry_date ? new Date(token.expiry_date).toISOString() : null,
    setup: c.clientId && c.clientSecret && token && token.refresh_token ? null : SETUP,
    note: 'Password kabhi nahi manga jata — sirf Google OAuth. Token file git me nahi jati (data/ ignored hai).'
  };
}

/** Browser me kholne wala Google login URL. state CSRF ke liye caller de sakta hai. */
function buildAuthUrl(state) {
  const c = requireConfig();
  const params = new URLSearchParams({
    client_id: c.clientId,
    redirect_uri: c.redirectUri,
    response_type: 'code',
    scope: SCOPES.join(' '),
    access_type: 'offline',   // refresh token ke liye zaroori
    prompt: 'consent',        // har baar refresh token mile
    include_granted_scopes: 'true'
  });
  if (state) params.set('state', String(state));
  return `https://accounts.google.com/o/oauth2/v2/auth?${params}`;
}

async function tokenRequest(body) {
  const res = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams(body).toString()
  });
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch (_) { /* plain */ }
  if (!res.ok) {
    throw setupError(
      `Google token request fail (HTTP ${res.status}): ${(json && (json.error_description || json.error)) || text.slice(0, 200)}. ` +
      'Client ID/Secret aur redirect URI check karo (YOUTUBE-OAUTH.md).',
      'YOUTUBE_OAUTH_FAILED');
  }
  return json;
}

/** OAuth callback se mila ?code=... exchange karke token save karo. */
async function exchangeCode(code) {
  if (!code) throw new Error('OAuth code zaroori hai (?code=... callback se)');
  const c = requireConfig();
  const data = await tokenRequest({
    code: String(code), client_id: c.clientId, client_secret: c.clientSecret,
    redirect_uri: c.redirectUri, grant_type: 'authorization_code'
  });
  if (!data.refresh_token) {
    throw setupError(
      'Google ne refresh token nahi diya. myaccount.google.com/permissions se myai access hatao, ' +
      'phir dobara /youtube/auth-url se login karo (prompt=consent already set hai).',
      'YOUTUBE_NO_REFRESH_TOKEN');
  }
  const token = { ...data, expiry_date: Date.now() + (data.expires_in || 3600) * 1000, savedAt: new Date().toISOString() };
  saveToken(token);
  return { authorized: true, tokenFile: path.relative(ROOT, TOKEN_FILE), scope: data.scope || SCOPES.join(' ') };
}

async function refreshAccessToken() {
  const c = requireConfig();
  const token = loadToken();
  if (!token || !token.refresh_token) {
    throw setupError('YouTube login abhi nahi hua hai — pehle /youtube/auth-url se browser me login karo.', 'YOUTUBE_NOT_AUTHORIZED');
  }
  const data = await tokenRequest({
    refresh_token: token.refresh_token, client_id: c.clientId,
    client_secret: c.clientSecret, grant_type: 'refresh_token'
  });
  const merged = {
    ...token, ...data,
    refresh_token: data.refresh_token || token.refresh_token,
    expiry_date: Date.now() + (data.expires_in || 3600) * 1000
  };
  saveToken(merged);
  return merged.access_token;
}

async function getAccessToken() {
  requireConfig();
  const token = loadToken();
  if (!token || !token.refresh_token) {
    throw setupError('YouTube login abhi nahi hua hai — pehle /youtube/auth-url se browser me login karo.', 'YOUTUBE_NOT_AUTHORIZED');
  }
  if (token.access_token && token.expiry_date && token.expiry_date > Date.now() + 60000) {
    return token.access_token;
  }
  return refreshAccessToken();
}

function mimeFor(file) {
  const ext = path.extname(file).toLowerCase();
  return { '.mp4': 'video/mp4', '.mov': 'video/quicktime', '.webm': 'video/webm', '.mkv': 'video/x-matroska' }[ext] || 'video/mp4';
}

async function ytError(res, what) {
  const text = await res.text().catch(() => '');
  let msg = text.slice(0, 300);
  try {
    const j = JSON.parse(text);
    if (j.error && j.error.message) msg = j.error.message;
    const reason = j.error && j.error.errors && j.error.errors[0] && j.error.errors[0].reason;
    if (reason === 'quotaExceeded' || reason === 'dailyLimitExceeded') {
      msg += ' — Aaj ka free quota khatam (upload ~1,600 units, limit 10,000/day). Kal dobara try hoga; queue retry karegi.';
    }
    if (res.status === 401) msg += ' — Token expire/revoke ho gaya; /youtube/auth-url se dobara login karo.';
  } catch (_) { /* plain text hi rakho */ }
  const err = new Error(`${what} fail (HTTP ${res.status}): ${msg}`);
  err.code = res.status === 401 ? 'YOUTUBE_NOT_AUTHORIZED' : 'YOUTUBE_API_ERROR';
  err.status = res.status;
  if (err.code === 'YOUTUBE_NOT_AUTHORIZED') err.setup = SETUP;
  return err;
}

/**
 * uploadVideo({file, title, description, tags, privacyStatus, publishAt,
 *              categoryId, madeForKids, onProgress})
 * Resumable session + 8MB chunks. publishAt future ho to privacy private
 * force hota hai (YouTube ka rule) aur time par video auto-public hogi.
 * Return: {videoId, url, privacyStatus, publishAt}
 */
async function uploadVideo(opts = {}) {
  const file = opts.file && path.isAbsolute(opts.file) ? opts.file : path.join(ROOT, String(opts.file || ''));
  if (!opts.file || !fs.existsSync(file)) throw new Error(`Upload file nahi mili: ${opts.file || '(khali)'}`);
  if (!opts.title || !String(opts.title).trim()) throw new Error('title zaroori hai');
  const size = fs.statSync(file).size;
  if (!size) throw new Error('Upload file khali hai: ' + file);
  const publishAt = opts.publishAt ? new Date(opts.publishAt) : null;
  if (publishAt && Number.isNaN(publishAt.getTime())) throw new Error('publishAt galat date hai: ' + opts.publishAt);
  let privacyStatus = opts.privacyStatus || 'private';
  if (!['public', 'private', 'unlisted'].includes(privacyStatus)) throw new Error('privacyStatus public/private/unlisted me se ho');
  const notes = [];
  if (publishAt && publishAt.getTime() > Date.now() && privacyStatus !== 'private') {
    privacyStatus = 'private';
    notes.push('Scheduled publish ke liye YouTube privacy private mangta hai — publishAt par video auto-public ho jayegi.');
  }
  const accessToken = await getAccessToken();
  const metadata = {
    snippet: {
      title: String(opts.title).slice(0, 100),
      description: String(opts.description || '').slice(0, 5000),
      tags: (opts.tags || []).map(String).slice(0, 30),
      categoryId: String(opts.categoryId || '22') // 22 = People & Blogs
    },
    status: {
      privacyStatus,
      selfDeclaredMadeForKids: Boolean(opts.madeForKids),
      ...(publishAt && publishAt.getTime() > Date.now() ? { publishAt: publishAt.toISOString() } : {})
    }
  };
  // 1) Resumable session shuru karo
  const initRes = await fetch(
    'https://www.googleapis.com/upload/youtube/v3/videos?uploadType=resumable&part=snippet,status',
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json; charset=UTF-8',
        'X-Upload-Content-Length': String(size),
        'X-Upload-Content-Type': mimeFor(file)
      },
      body: JSON.stringify(metadata)
    });
  if (!initRes.ok) throw await ytError(initRes, 'YouTube upload session');
  const sessionUrl = initRes.headers.get('location');
  if (!sessionUrl) throw new Error('YouTube ne resumable session URL nahi diya');
  // 2) 8MB chunks me PUT; 308 = aur bhejo, Range header batata hai kahan tak pahuncha
  const CHUNK = 8 * 1024 * 1024;
  const fd = fs.openSync(file, 'r');
  let offset = 0;
  let video = null;
  try {
    while (offset < size) {
      const end = Math.min(size, offset + CHUNK);
      const buf = Buffer.alloc(end - offset);
      fs.readSync(fd, buf, 0, buf.length, offset);
      const res = await fetch(sessionUrl, {
        method: 'PUT',
        headers: {
          'Content-Length': String(buf.length),
          'Content-Range': `bytes ${offset}-${end - 1}/${size}`
        },
        body: buf
      });
      if (res.status === 308) {
        const range = res.headers.get('range'); // e.g. bytes=0-8388607
        const m = range && /bytes=0-(\d+)/.exec(range);
        offset = m ? Number(m[1]) + 1 : end;
        if (opts.onProgress) opts.onProgress({ sent: offset, total: size });
        continue;
      }
      if (!res.ok) throw await ytError(res, 'YouTube upload chunk');
      video = await res.json().catch(() => null);
      offset = size;
      if (opts.onProgress) opts.onProgress({ sent: size, total: size });
    }
  } finally { fs.closeSync(fd); }
  if (!video || !video.id) throw new Error('Upload pura hua par YouTube ne video id nahi di — YouTube Studio me check karo, dobara upload se pehle duplicate dekho');
  return {
    videoId: video.id,
    url: `https://youtu.be/${video.id}`,
    privacyStatus,
    publishAt: metadata.status.publishAt || null,
    notes
  };
}

/** Upload ke baad processing/privacy status. */
async function getVideoStatus(videoId) {
  if (!videoId) throw new Error('videoId zaroori hai');
  const accessToken = await getAccessToken();
  const res = await fetch(
    `https://www.googleapis.com/youtube/v3/videos?part=status,snippet,processingDetails&id=${encodeURIComponent(videoId)}`,
    { headers: { Authorization: `Bearer ${accessToken}` } });
  if (!res.ok) throw await ytError(res, 'YouTube status check');
  const data = await res.json();
  const item = (data.items || [])[0];
  if (!item) throw new Error('Video nahi mili (galat id ya dusra channel): ' + videoId);
  return {
    videoId, url: `https://youtu.be/${videoId}`,
    title: item.snippet && item.snippet.title,
    privacyStatus: item.status && item.status.privacyStatus,
    uploadStatus: item.status && item.status.uploadStatus,
    publishAt: (item.status && item.status.publishAt) || null,
    processingStatus: (item.processingDetails && item.processingDetails.processingStatus) || null
  };
}

module.exports = {
  TOKEN_FILE, SCOPES, SETUP, status, buildAuthUrl, exchangeCode,
  refreshAccessToken, getAccessToken, uploadVideo, getVideoStatus
};

// Standalone test: node backend/lib/youtube.js status | auth-url
if (require.main === module) {
  const cmd = process.argv[2] || 'status';
  try {
    if (cmd === 'auth-url') console.log(buildAuthUrl());
    else console.log(JSON.stringify(status(), null, 2));
  } catch (e) {
    console.error(e.message);
    (e.setup || []).forEach(s => console.error(s));
    process.exitCode = 1;
  }
}
