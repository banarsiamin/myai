'use strict';
/**
 * myai post maker — Instagram/YouTube ke liye static post + thumbnail, offline.
 * Formats: square 1:1 1080x1080 | portrait 4:5 1080x1350 | story/reel 9:16 1080x1920 |
 *          thumbnail 16:9 1280x720.
 * SVG banta hai (Hindi Devanagari text wrapping ke saath, Dewas colours), phir ffmpeg
 * (librsvg) se PNG. ffmpeg na ho/fail ho to SVG save + instructions — kaam rukta nahi.
 * Caption/hashtags Ollama se, na mile to Hindi template fallback (label ke saath).
 * Output: output/posts/ (+ .json metadata jisme caption/hashtags bhi).
 *
 * Parent (server.js) ko wire karna hai:
 *   POST /post/create {title, subtitle?, body?, topic?, format?|'square', theme?,
 *                      backgroundImage? (ROOT-relative ya absolute path), footer?,
 *                      formats?[...] (batch), themes?[...] (batch), caption?:false}
 *     -> createPost() ya formats/themes diye ho to createBatch()
 */
const fs = require('fs');
const path = require('path');
const { execFile } = require('child_process');
const { promisify } = require('util');
const execFileP = promisify(execFile);
const { ROOT } = require('./store');
const ollama = require('./ollama');
const { slugify } = require('./assets');

const POST_DIR = process.env.MYAI_POST_DIR || path.join(ROOT, 'output', 'posts');
const FORMATS = {
  square:    { width: 1080, height: 1080, label: '1:1 Post' },
  portrait:  { width: 1080, height: 1350, label: '4:5 Post' },
  story:     { width: 1080, height: 1920, label: '9:16 Story/Reel cover' },
  thumbnail: { width: 1280, height: 720,  label: '16:9 YouTube Thumbnail' },
};
const FORMAT_ALIASES = { '1:1': 'square', '4:5': 'portrait', '9:16': 'story', '16:9': 'thumbnail',
  reel: 'story', post: 'square', youtube: 'thumbnail' };
// Dewas master palette: sandstone, deep green, temple saffron, river blue.
const THEMES = {
  sandstone: { bg1: '#2B1D12', bg2: '#6B4226', accent: '#E8A33D', accent2: '#C89B6A', text: '#FFF7EA', sub: '#F3DFC2' },
  green:     { bg1: '#0C2B1D', bg2: '#14532D', accent: '#E87722', accent2: '#7FB069', text: '#F4FFF6', sub: '#CFE8D4' },
  saffron:   { bg1: '#3A1602', bg2: '#9A3B06', accent: '#FFC53D', accent2: '#E87722', text: '#FFF8EC', sub: '#FFE3B3' },
  river:     { bg1: '#082F45', bg2: '#1D6FA5', accent: '#F59E0B', accent2: '#7FC8E8', text: '#F2FAFF', sub: '#CDEBF7' },
};
const FONT = "'Noto Sans Devanagari','Kohinoor Devanagari','Devanagari MT','Noto Sans',sans-serif";

function resolveFormat(f) {
  const key = FORMAT_ALIASES[String(f || 'square').toLowerCase()] || String(f || 'square').toLowerCase();
  if (!FORMATS[key]) throw Object.assign(new Error(`Format galat hai: ${f}. Options: square(1:1), portrait(4:5), story(9:16), thumbnail(16:9)`), { status: 400 });
  return { key, ...FORMATS[key] };
}
function esc(s) {
  return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&apos;');
}
// Grapheme count — Devanagari ke matra/combining marks alag akshar nahi gine jaate.
function graphemes(s) {
  try { return [...new Intl.Segmenter('hi', { granularity: 'grapheme' }).segment(String(s))].map(x => x.segment); }
  catch (_) { return [...String(s)]; }
}
function textWidthUnits(s) { // rough: Devanagari chauda, Latin patla, space sabse patla
  return graphemes(s).reduce((w, g) => w + (g === ' ' ? 0.32 : /[\u0900-\u097F]/.test(g) ? 0.72 : 0.55), 0);
}
function wrapText(text, maxUnits, maxLines) {
  const words = String(text || '').trim().split(/\s+/).filter(Boolean);
  const lines = [];
  let cur = '';
  for (const w of words) {
    const trial = cur ? cur + ' ' + w : w;
    if (textWidthUnits(trial) <= maxUnits || !cur) cur = trial;
    else { lines.push(cur); cur = w; }
  }
  if (cur) lines.push(cur);
  if (maxLines && lines.length > maxLines) {
    const kept = lines.slice(0, maxLines);
    kept[maxLines - 1] = kept[maxLines - 1].replace(/\s*\S*$/, '') + '…';
    return kept;
  }
  return lines;
}

function backgroundImageTag(bgPath, w, h) {
  if (!bgPath) return '';
  const abs = path.isAbsolute(bgPath) ? bgPath : path.join(ROOT, bgPath);
  if (!fs.existsSync(abs)) return '';
  const ext = path.extname(abs).toLowerCase().replace('.', '');
  const mime = { jpg: 'jpeg', jpeg: 'jpeg', png: 'png', webp: 'webp' }[ext];
  if (!mime) return '';
  const b64 = fs.readFileSync(abs).toString('base64');
  return `<image href="data:image/${mime};base64,${b64}" x="0" y="0" width="${w}" height="${h}" preserveAspectRatio="xMidYMid slice"/>` +
    `<rect width="${w}" height="${h}" fill="#000000" opacity="0.45"/>`;
}

/** buildSvg({title, subtitle, body, format, theme, backgroundImage, footer}) -> SVG string */
function buildSvg(input = {}) {
  const fmt = resolveFormat(input.format);
  const theme = THEMES[input.theme] || THEMES.sandstone;
  const { width: w, height: h } = fmt;
  const isThumb = fmt.key === 'thumbnail';
  const pad = Math.round(w * 0.07);
  const titleSize = isThumb ? 92 : (fmt.key === 'story' ? 96 : 88);
  const subSize = isThumb ? 44 : 46;
  const maxUnits = (w - pad * 2) / titleSize;
  const titleLines = wrapText(input.title || input.topic || 'myai', maxUnits, isThumb ? 3 : 4);
  const subText = input.subtitle || input.body || '';
  const subLines = subText ? wrapText(subText, (w - pad * 2) / subSize, isThumb ? 2 : 4) : [];
  const titleLH = titleSize * 1.28, subLH = subSize * 1.45;
  const blockH = titleLines.length * titleLH + (subLines.length ? 36 + subLines.length * subLH : 0);
  let y = (h - blockH) / 2 + titleSize * 0.92;
  const parts = [];
  titleLines.forEach((line, i) => {
    parts.push(`<text x="${w / 2}" y="${Math.round(y + i * titleLH)}" text-anchor="middle" font-family="${FONT}" font-size="${titleSize}" font-weight="800" fill="${theme.text}" stroke="rgba(0,0,0,0.35)" stroke-width="2">${esc(line)}</text>`);
  });
  const ruleY = y + titleLines.length * titleLH - titleSize * 0.35;
  parts.push(`<rect x="${w / 2 - 90}" y="${Math.round(ruleY)}" width="180" height="8" rx="4" fill="${theme.accent}"/>`);
  subLines.forEach((line, i) => {
    parts.push(`<text x="${w / 2}" y="${Math.round(ruleY + 30 + subSize + i * subLH)}" text-anchor="middle" font-family="${FONT}" font-size="${subSize}" font-weight="500" fill="${theme.sub}">${esc(line)}</text>`);
  });
  const footer = input.footer != null ? input.footer : 'Dewas • Madhya Pradesh';
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">
<defs><linearGradient id="bg" x1="0" y1="0" x2="1" y2="1">
<stop offset="0" stop-color="${theme.bg1}"/><stop offset="1" stop-color="${theme.bg2}"/></linearGradient></defs>
<rect width="${w}" height="${h}" fill="url(#bg)"/>
${backgroundImageTag(input.backgroundImage, w, h)}
<circle cx="${w - pad * 0.4}" cy="${pad * 0.5}" r="${Math.round(w * 0.16)}" fill="${theme.accent}" opacity="0.16"/>
<circle cx="${pad * 0.3}" cy="${h - pad * 0.4}" r="${Math.round(w * 0.2)}" fill="${theme.accent2}" opacity="0.14"/>
<rect x="${pad / 2}" y="${pad / 2}" width="${w - pad}" height="${h - pad}" fill="none" stroke="${theme.accent}" stroke-opacity="0.55" stroke-width="3" rx="28"/>
${parts.join('\n')}
${footer ? `<text x="${w / 2}" y="${h - pad * 0.95}" text-anchor="middle" font-family="${FONT}" font-size="${isThumb ? 30 : 34}" font-weight="600" letter-spacing="2" fill="${theme.accent}">${esc(footer)}</text>` : ''}
</svg>`;
}

async function renderPng(svgPath, pngPath, fmt, opts = {}) {
  try {
    await execFileP(opts.ffmpeg || 'ffmpeg',
      ['-y', '-i', svgPath, '-vf', `scale=${fmt.width}:${fmt.height}`, '-frames:v', '1', pngPath],
      { timeout: 60000 });
    return fs.existsSync(pngPath) && fs.statSync(pngPath).size > 0;
  } catch (_) { return false; }
}

/* ---------------- caption / hashtags ---------------- */
function templateCaption({ title, topic }) {
  const t = title || topic || 'Dewas';
  const words = String(topic || title || '').toLowerCase().replace(/[^a-z0-9\u0900-\u097F ]/g, '').split(/\s+/)
    .filter(w => w.length > 2 && /^[a-z0-9]+$/.test(w)).slice(0, 3)
    .map(w => '#' + w[0].toUpperCase() + w.slice(1));
  const tags = [...new Set([...words, '#Dewas', '#DewasJila', '#MadhyaPradesh', '#MP41', '#India', '#ReelsIndia'])];
  return { caption: `${t}\nDewas jile ki ye jaankari kaisi lagi? Comment me batao, aur aisi hi jaankari ke liye follow karo.`,
    hashtags: tags, source: 'template-fallback' };
}
async function generateCaption(input = {}, opts = {}) {
  try {
    const chatFn = opts.chatFn || ((msg, model) => ollama.chat(msg, model));
    const out = await chatFn(
      `Topic: "${input.topic || input.title}". Instagram/YouTube ke liye Hindi/Hinglish caption likho: pehle 2-3 line caption, ` +
      'phir alag line me 8-10 hashtags (#Dewas #MadhyaPradesh zaroor). Sirf caption+hashtags, koi explanation nahi. ' +
      'Devotional slogan mat lagao, seedhi jaankari wali tone rakho.', opts.model || ollama.DEFAULT_MODEL);
    const text = String(out || '').trim();
    const tags = text.match(/#[\p{L}\p{N}_]+/gu) || [];
    const caption = text.replace(/#[\p{L}\p{N}_]+/gu, '').replace(/\n{3,}/g, '\n\n').trim();
    if (caption.length >= 15 && tags.length >= 3) return { caption, hashtags: [...new Set(tags)], source: 'ollama' };
  } catch (_) { /* fallback neeche */ }
  return templateCaption(input);
}

/* ---------------- create ---------------- */
/**
 * createPost({title, subtitle?, body?, topic?, format?, theme?, backgroundImage?, footer?, caption?}, opts)
 * -> {ok, format, width, height, theme, svg, png|null, relativeSvg, relativePng, caption, hashtags,
 *     captionSource, note?}  (png null ho to note me ffmpeg instructions)
 */
async function createPost(input = {}, opts = {}) {
  if (!input.title && !input.topic) throw Object.assign(new Error('title ya topic zaroori hai'), { status: 400 });
  const fmt = resolveFormat(input.format);
  const themeKey = THEMES[input.theme] ? input.theme : 'sandstone';
  const dir = opts.outDir || POST_DIR;
  fs.mkdirSync(dir, { recursive: true });
  const base = `${slugify(input.title || input.topic)}-${fmt.key}-${themeKey}-${Date.now()}`;
  const svgPath = path.join(dir, base + '.svg');
  const pngPath = path.join(dir, base + '.png');
  fs.writeFileSync(svgPath, buildSvg({ ...input, format: fmt.key, theme: themeKey }));
  const pngOk = await renderPng(svgPath, pngPath, fmt, opts);
  const cap = input.caption === false ? { caption: null, hashtags: [], source: null }
    : await generateCaption(input, opts);
  const result = { ok: true, format: fmt.key, label: fmt.label, width: fmt.width, height: fmt.height,
    theme: themeKey, title: input.title || input.topic,
    svg: svgPath, png: pngOk ? pngPath : null,
    relativeSvg: path.relative(ROOT, svgPath), relativePng: pngOk ? path.relative(ROOT, pngPath) : null,
    caption: cap.caption, hashtags: cap.hashtags, captionSource: cap.source,
    backgroundImage: input.backgroundImage || null,
    note: pngOk ? null : 'PNG nahi bana (ffmpeg/librsvg nahi mila). SVG ready hai — ffmpeg install karo: brew install ffmpeg, ' +
      `phir: ffmpeg -i "${base}.svg" -vf scale=${fmt.width}:${fmt.height} "${base}.png" — ya SVG ko browser/Figma me kholkar PNG export karo.` };
  fs.writeFileSync(path.join(dir, base + '.json'), JSON.stringify(
    { ...result, createdAt: new Date().toISOString() }, null, 2));
  return result;
}

/** createBatch({..., formats?:['square','story'], themes?:['green','river']}) -> {ok, count, posts:[...]} */
async function createBatch(input = {}, opts = {}) {
  const formats = input.formats && input.formats.length ? input.formats : [input.format || 'square'];
  const themes = input.themes && input.themes.length ? input.themes : [input.theme || 'sandstone'];
  const posts = [];
  let captionDone = null;
  for (const format of formats) for (const theme of themes) {
    // Caption ek hi baar banao, har variant me wahi reuse (Ollama call bachegi).
    const post = await createPost({ ...input, format, theme, caption: captionDone ? false : input.caption }, opts);
    if (captionDone) { post.caption = captionDone.caption; post.hashtags = captionDone.hashtags; post.captionSource = captionDone.source; }
    else if (post.caption) captionDone = post;
    posts.push(post);
  }
  return { ok: true, count: posts.length, posts };
}

module.exports = { FORMATS, THEMES, POST_DIR, resolveFormat, wrapText, buildSvg,
  generateCaption, templateCaption, createPost, createBatch };
