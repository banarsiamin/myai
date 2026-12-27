'use strict';
/**
 * myai social publish — Instagram/Facebook Graph API + caption-pack fallback.
 *
 * Sachchai pehle (eligibility):
 * - Instagram API se Reel tabhi jayegi jab: IG account Business/Creator ho,
 *   Facebook Page se linked ho, Meta app bane, permissions
 *   (instagram_basic, instagram_content_publish, pages_read_engagement...)
 *   approve hon (App Review lag sakta hai), aur video ek PUBLIC URL par ho —
 *   Graph API local file upload nahi leti, container video_url mangta hai.
 * - Facebook Page video local file se ja sakta hai (page access token ke saath),
 *   par app permissions/App Review wahan bhi lag sakta hai.
 * - Isliye har haal me caption-pack fallback hai: folder me video copy +
 *   caption.txt + hashtags.txt + schedule.txt — phone/app se manual upload,
 *   1-ghante gap schedule ke saath. Ye hamesha kaam karta hai, koi approval nahi.
 * Env: META_ACCESS_TOKEN, INSTAGRAM_USER_ID, FACEBOOK_PAGE_ID,
 *      FACEBOOK_PAGE_ACCESS_TOKEN (na ho to META_ACCESS_TOKEN), META_GRAPH_VERSION.
 * Token kabhi code/log me mat dalo; sirf env se.
 */
const fs = require('fs');
const path = require('path');
const { ROOT } = require('./store');
const { slugify } = require('./assets');

const GRAPH_VERSION = process.env.META_GRAPH_VERSION || 'v21.0';
const GRAPH = `https://graph.facebook.com/${GRAPH_VERSION}`;
const GRAPH_VIDEO = `https://graph-video.facebook.com/${GRAPH_VERSION}`;

const ELIGIBILITY = [
  'Instagram/Facebook API publish ki shartein (Meta ke rules, myai ke nahi):',
  '1. Instagram account Business ya Creator ho aur ek Facebook Page se linked ho',
  '2. developers.facebook.com par free Meta app banao; permissions:',
  '   instagram_basic, instagram_content_publish, pages_show_list,',
  '   pages_read_engagement, pages_manage_posts (App Review lag sakta hai)',
  '3. Env set karo: META_ACCESS_TOKEN, INSTAGRAM_USER_ID, FACEBOOK_PAGE_ID,',
  '   FACEBOOK_PAGE_ACCESS_TOKEN (Page token)',
  '4. Instagram container ko video ka PUBLIC URL chahiye — local file seedha',
  '   nahi jati. Public URL na ho to caption pack se manual upload karo.',
  'Tab tak caption pack (exportCaptionPack) hamesha kaam karega — koi approval nahi.'
];

function config() {
  return {
    accessToken: process.env.META_ACCESS_TOKEN || null,
    instagramUserId: (process.env.INSTAGRAM_USER_ID || process.env.META_IG_USER_ID) || null,
    facebookPageId: (process.env.FACEBOOK_PAGE_ID || process.env.META_PAGE_ID) || null,
    pageAccessToken: process.env.FACEBOOK_PAGE_ACCESS_TOKEN || process.env.META_ACCESS_TOKEN || null
  };
}

function status() {
  const c = config();
  return {
    graphVersion: GRAPH_VERSION,
    instagram: {
      configured: Boolean(c.accessToken && c.instagramUserId),
      needsPublicVideoUrl: true,
      setup: c.accessToken && c.instagramUserId ? null : ELIGIBILITY
    },
    facebook: {
      configured: Boolean(c.pageAccessToken && c.facebookPageId),
      localFileUpload: true,
      setup: c.pageAccessToken && c.facebookPageId ? null : ELIGIBILITY
    },
    fallback: 'Caption pack export hamesha available hai (video + caption.txt + hashtags.txt + schedule.txt).'
  };
}

function eligibilityError(message) {
  const err = new Error(message);
  err.code = 'SOCIAL_NOT_ELIGIBLE';
  err.status = 503;
  err.setup = ELIGIBILITY;
  err.fallback = 'exportCaptionPack se caption pack banao aur app se manual upload karo.';
  return err;
}

async function graphJson(url, options = {}) {
  const res = await fetch(url, options);
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch (_) { /* plain */ }
  if (!res.ok || (json && json.error)) {
    const g = json && json.error;
    const err = new Error(
      `Meta Graph API fail (HTTP ${res.status}): ${g ? `${g.message} (code ${g.code})` : text.slice(0, 300)}` +
      (g && (g.code === 190 || g.code === 200 || g.code === 10)
        ? ' — Token/permission issue lagta hai: token expire, ya App Review me permission approve nahi hai.'
        : ''));
    err.code = 'SOCIAL_API_ERROR'; err.status = res.status; err.setup = ELIGIBILITY;
    err.fallback = 'Caption pack se manual upload karo.';
    throw err;
  }
  return json;
}

function formBody(fields) {
  const body = new URLSearchParams();
  for (const [k, v] of Object.entries(fields)) if (v !== undefined && v !== null && v !== '') body.set(k, String(v));
  return body;
}

/**
 * publishInstagramReel({videoUrl, caption, coverUrl, shareToFeed, pollMs, timeoutMs})
 * Container banao -> status FINISHED tak poll -> media_publish.
 * videoUrl public HTTPS hona chahiye (local file nahi chalegi).
 */
async function publishInstagramReel(opts = {}) {
  const c = config();
  if (!c.accessToken || !c.instagramUserId) {
    throw eligibilityError('Instagram API set nahi hai (META_ACCESS_TOKEN / INSTAGRAM_USER_ID env khali hain).');
  }
  if (!opts.videoUrl || !/^https:\/\//i.test(opts.videoUrl)) {
    throw eligibilityError(
      'Instagram Graph API ko video ka public HTTPS URL chahiye — local file seedha upload nahi hoti. ' +
      'Video kahin public host karo (apni site/CDN) ya caption pack se manual upload karo.');
  }
  const container = await graphJson(`${GRAPH}/${c.instagramUserId}/media`, {
    method: 'POST',
    body: formBody({
      media_type: 'REELS',
      video_url: opts.videoUrl,
      caption: opts.caption || '',
      cover_url: opts.coverUrl,
      share_to_feed: opts.shareToFeed === false ? 'false' : 'true',
      access_token: c.accessToken
    })
  });
  const containerId = container.id;
  const deadline = Date.now() + (Number(opts.timeoutMs) || 10 * 60 * 1000);
  const pollMs = Number(opts.pollMs) || 10000;
  for (;;) {
    const st = await graphJson(
      `${GRAPH}/${containerId}?fields=status_code,status&access_token=${encodeURIComponent(c.accessToken)}`);
    if (st.status_code === 'FINISHED') break;
    if (st.status_code === 'ERROR' || st.status_code === 'EXPIRED') {
      throw eligibilityError(`Instagram container ${st.status_code}: ${st.status || ''} — video format check karo (MP4, 9:16, 3s-15min Reel limits).`);
    }
    if (Date.now() > deadline) {
      const err = new Error(`Instagram container abhi process ho raha hai (id ${containerId}). Thodi der baad media_publish dobara try karo.`);
      err.code = 'SOCIAL_PROCESSING'; err.containerId = containerId;
      throw err;
    }
    await new Promise(r => setTimeout(r, pollMs));
  }
  const published = await graphJson(`${GRAPH}/${c.instagramUserId}/media_publish`, {
    method: 'POST',
    body: formBody({ creation_id: containerId, access_token: c.accessToken })
  });
  return { platform: 'instagram', mediaId: published.id, containerId };
}

/**
 * publishFacebookVideo({file | videoUrl, title, description})
 * Local file multipart se Page par jati hai; ya file_url se Meta khud fetch kare.
 */
async function publishFacebookVideo(opts = {}) {
  const c = config();
  if (!c.pageAccessToken || !c.facebookPageId) {
    throw eligibilityError('Facebook Page API set nahi hai (FACEBOOK_PAGE_ID / FACEBOOK_PAGE_ACCESS_TOKEN env khali hain).');
  }
  if (opts.videoUrl) {
    const data = await graphJson(`${GRAPH_VIDEO}/${c.facebookPageId}/videos`, {
      method: 'POST',
      body: formBody({
        file_url: opts.videoUrl, title: opts.title, description: opts.description,
        access_token: c.pageAccessToken
      })
    });
    return { platform: 'facebook', videoId: data.id };
  }
  const file = opts.file && path.isAbsolute(opts.file) ? opts.file : path.join(ROOT, String(opts.file || ''));
  if (!opts.file || !fs.existsSync(file)) throw new Error('Facebook upload file nahi mili: ' + (opts.file || '(khali)'));
  const form = new FormData();
  form.set('access_token', c.pageAccessToken);
  if (opts.title) form.set('title', String(opts.title));
  if (opts.description) form.set('description', String(opts.description));
  const buf = fs.readFileSync(file);
  form.set('source', new Blob([buf], { type: 'video/mp4' }), path.basename(file));
  const data = await graphJson(`${GRAPH_VIDEO}/${c.facebookPageId}/videos`, { method: 'POST', body: form });
  return { platform: 'facebook', videoId: data.id };
}

/**
 * exportCaptionPack({file, title, caption, description, hashtags, scheduleAt, platform})
 * output/caption-packs/<stamp>-<slug>/ me video copy + caption/hashtags/schedule.
 * Copy isliye (symlink nahi) taaki folder phone par bhejna/zip karna aasan ho.
 */
function exportCaptionPack(opts = {}) {
  const file = opts.file && path.isAbsolute(opts.file) ? opts.file : path.join(ROOT, String(opts.file || ''));
  if (!opts.file || !fs.existsSync(file)) throw new Error('Caption pack ke liye video file nahi mili: ' + (opts.file || '(khali)'));
  const title = opts.title || path.basename(file, path.extname(file));
  const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
  const dir = path.join(ROOT, 'output', 'caption-packs', `${stamp}-${slugify(opts.platform||'social')}-${slugify(title)}`);
  fs.mkdirSync(dir, { recursive: true });
  const videoName = path.basename(file);
  fs.copyFileSync(file, path.join(dir, videoName));
  const hashtags = (opts.hashtags || []).map(h => String(h).startsWith('#') ? String(h) : '#' + String(h).replace(/\s+/g, ''));
  const caption = [opts.caption || title, opts.description || '', hashtags.join(' ')].filter(Boolean).join('\n\n');
  fs.writeFileSync(path.join(dir, 'caption.txt'), caption + '\n');
  fs.writeFileSync(path.join(dir, 'hashtags.txt'), hashtags.join(' ') + '\n');
  const when = opts.scheduleAt ? new Date(opts.scheduleAt) : null;
  fs.writeFileSync(path.join(dir, 'schedule.txt'), [
    `Platform: ${opts.platform || 'instagram/facebook'}`,
    `Title: ${title}`,
    `Schedule: ${when && !Number.isNaN(when.getTime()) ? when.toISOString() + ' (' + when.toString() + ')' : 'Abhi / manually decide karo'}`,
    'Rule: pichhle upload se kam se kam 1 ghante ka gap rakho.',
    'AI disclosure: agar video me AI visual/voice hai to platform par AI label on karo.',
    'Credit: stock photo/video use hua ho to caption me author credit rakho (asset-license.json dekho).'
  ].join('\n') + '\n');
  fs.writeFileSync(path.join(dir, 'README.txt'), [
    'Manual upload steps:',
    `1. ${videoName} ko phone par bhejo (AirDrop/USB) ya browser se upload karo`,
    '2. caption.txt ka text copy-paste karo (hashtags samet)',
    '3. schedule.txt ka time rakho — 1 ghante gap rule',
    '4. AI visual/voice ho to AI label on karo, audience/comments settings check karo',
    'Note: video yahan COPY hai (symlink nahi), taaki folder kahin bhi bheja ja sake.',
    `Original file: ${path.relative(ROOT, file)}`
  ].join('\n') + '\n');
  return {
    dir: path.relative(ROOT, dir),
    video: path.relative(ROOT, path.join(dir, videoName)),
    files: ['caption.txt', 'hashtags.txt', 'schedule.txt', 'README.txt', videoName]
  };
}

/**
 * publishSocial({platforms:['instagram','facebook'], file, videoUrl, title,
 *                caption, description, hashtags, scheduleAt, exportFallback})
 * Har platform try karta hai; fail par (default) caption pack bana deta hai,
 * taaki kaam ruke nahi. Return {results:[{platform, ok, ...|error, pack?}]}
 */
async function publishSocial(opts = {}) {
  const platforms = (opts.platforms && opts.platforms.length ? opts.platforms : ['instagram', 'facebook'])
    .map(p => String(p).toLowerCase());
  const caption = [opts.caption || opts.title || '', opts.description || '',
    (opts.hashtags || []).map(h => String(h).startsWith('#') ? h : '#' + h).join(' ')].filter(Boolean).join('\n\n');
  const results = [];
  for (const platform of platforms) {
    try {
      let r;
      if (platform === 'instagram') r = await publishInstagramReel({ videoUrl: opts.videoUrl, caption, coverUrl: opts.coverUrl });
      else if (platform === 'facebook') r = await publishFacebookVideo({ file: opts.file, videoUrl: opts.videoUrl, title: opts.title, description: caption });
      else throw new Error('Platform nahi pehchana: ' + platform + ' (instagram/facebook)');
      results.push({ platform, ok: true, ...r });
    } catch (e) {
      const entry = { platform, ok: false, error: e.message, code: e.code || 'SOCIAL_ERROR', setup: e.setup || null };
      if (opts.exportFallback !== false && opts.file) {
        try {
          entry.pack = exportCaptionPack({ ...opts, platform });
          entry.note = 'API se nahi gaya — caption pack bana diya, manual upload karo.';
        } catch (packErr) { entry.packError = packErr.message; }
      }
      results.push(entry);
    }
  }
  return { results };
}

module.exports = {
  ELIGIBILITY, status, publishInstagramReel, publishFacebookVideo,
  exportCaptionPack, publishSocial
};
