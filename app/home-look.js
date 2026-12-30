'use strict';
/**
 * Each Jiandu Home card's colours and still picture: its project's own look, so a project is easy to spot on Home by the colours its
 * window has (decided 2026-12-19: D1 a colour band across the card's head, D2 a still picture in the band).
 *
 *   cardLook(root, deps) -> { bg, text, accent, darkness, light, picture }
 *     bg, text, accent  the colours the project's window paints its chrome with: host/look.js derivePalette over the registry theme
 *                       (host/themes.js), so a look overrides only what it set and an unreadable text is moved just far enough
 *     darkness          the look's veil strength (host/look.js sanitizeDarkness: a number in 0..0.95), for the picture
 *     light             a light-mode look (its veil is white, as the window's: app/renderer.html)
 *     picture           null, or { kind: 'image' | 'video', url, key }: the project's own background copy, as a file: URL (the way the
 *                       project window loads it: app/bg-media-display.js fileUrl), and `key` (url | mtime | size) that names the page's
 *                       still of it (app/home-display.js decodes a key once). Null with no copy, backgroundMode 'colour', or a copy
 *                       that fails the checks the project window makes of a background it takes in (PR #289 Miguel Y4, Dexter 3):
 *                       a regular file by lstat (a link is never followed, wherever it points), not empty, under its kind's cap
 *                       (host/background-media.js maxBytesFor), and first bytes that fit its extension (signatureMatches)
 *   deps: projectOf (host/project-layout.js), readLook(stateDir, { fsImpl }) (host/style.js), resolveTheme(projectRoot), fsImpl (fs)
 *
 *   The look is read where the project window reads it: the project's state root (host/project-roots.js; a container's dev\). No
 *   look.json, a corrupt one, a folder that is gone, any read that throws: the registry theme's colours (each colour that is not
 *   #rrggbb: the default theme's), no picture. Never a throw, and never an absent number shown as a confident 0. readLook gets a
 *   filesystem whose existsSync is an lstat (noFollow), so "is the copy there" never touches what a link points at.
 *
 *   readLooksOffThread(items, { onLook, signal, registryDir }) -> Promise
 *     cardLook for each { key, root }, in a worker thread (as host/indexing-projects.js reads the recents), so a slow or offline
 *     disk (a mapped network drive) stalls the worker, never Electron main (PR #289 Dexter 5). onLook(key, look) as each lands; a UNC
 *     or \\?\ root is never read (app/home-paths.js isRemote): null. `signal` aborted: the worker is terminated and nothing more lands.
 *
 *   createHomeLooks({ readMany, onChange, now, maxAgeMs, timeoutMs, slowRetryMs }) -> { of(key, root), settle() }
 *     of() answers at once from what is kept (null for a card with nothing kept: Home's own colours) and never reads on the caller's
 *     turn. A card with nothing kept, or kept LOOK_MAX_AGE_MS or longer, is queued; the queue goes to readMany as one batch on a
 *     later turn, one batch out at a time. A look that differs from the kept one calls onChange() (main asks Home for a sync).
 *     A batch that has not finished in READ_TIMEOUT_MS is stopped (its signal aborted); a card it did not answer keeps its last look
 *     and is asked again only after SLOW_RETRY_MS. settle() resolves when nothing is queued or out (for tests and probes).
 *     WHEN A CHANGE SHOWS (Dexter 4, Miguel S7): a look is re-read at the first sync after it is LOOK_MAX_AGE_MS old. A look edit
 *     pushes nothing, so with idle sessions that sync is main's 30 s beat: a change shows within LOOK_MAX_AGE_MS plus one beat, plus
 *     the read (about 60 s), sooner when a strip push brings a sync. The looks are not cleared when the sessions change: a look does
 *     not depend on them, and a card whose root changed is a miss by itself.
 *
 * Main-process only (required, never a page <script>).
 */

const fs = require('fs');
const path = require('path');
const { derivePalette, effectiveMode, sanitizeLook, normalHex } = require('../host/look');
const { DEFAULT_THEME } = require('../host/themes');
const { lookDir, readHead } = require('../host/style');
const { kindOfExt, maxBytesFor, signatureMatches } = require('../host/background-media');
const { projectRoots } = require('../host/project-roots');
const { fileUrl } = require('./bg-media-display');
const { isRemote } = require('./home-paths');

const LOOK_MAX_AGE_MS = 30_000;
const READ_TIMEOUT_MS = 3_000;       // a batch out longer than this is stopped (a local read of ~20 looks takes milliseconds)
const SLOW_RETRY_MS = 10 * 60_000;   // a card a stopped batch did not answer is asked again after this
const MAX_KEPT = 500;
const BASE = DEFAULT_THEME.chrome;

const isObj = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
// host/look.js normalHex (Miguel S4: one rule): '#rrggbb' lowercased, or the fallback
const hexOr = (v, fallback) => normalHex(v) || fallback;

// The same filesystem, except that existsSync is an lstat: a link answers "there" without its target being asked.
function noFollow(fsImpl) {
  return {
    ...fsImpl,
    existsSync: (p) => { try { fsImpl.lstatSync(p); return true; } catch { return false; } },
  };
}

function rootsOf(root, projectOf) {
  try {
    const r = projectRoots({}, root, { projectOf });
    if (r && typeof r.projectRoot === 'string' && typeof r.stateRoot === 'string') return r;
  } catch { /* a layout read that threw: the folder is its own root */ }
  return { projectRoot: root, stateRoot: root };
}

function pictureOf(look, stateRoot, fsImpl) {
  const bg = look.background;
  if (!isObj(bg) || typeof bg.file !== 'string' || look.backgroundMode === 'colour') return null;
  const ext = path.extname(bg.file).slice(1);
  const kind = kindOfExt(ext);
  if (kind === null) return null;
  const file = path.join(lookDir(stateRoot), bg.file);
  const st = fsImpl.lstatSync(file);
  if (st.isSymbolicLink() || !st.isFile()) return null;
  const max = maxBytesFor(ext);
  if (!(typeof st.size === 'number' && st.size > 0 && typeof max === 'number' && st.size <= max)) return null;
  if (!signatureMatches(ext, kind === 'video' ? readHead(fsImpl, file) : undefined)) return null;
  const url = fileUrl(file, typeof bg.setAt === 'string' ? bg.setAt : '');
  return { kind, url, key: `${url}|${st.mtimeMs}|${st.size}` };
}

function cardLook(root, { projectOf, readLook, resolveTheme, fsImpl = fs } = {}) {
  const fallback = { bg: BASE.bg, text: BASE.text, accent: BASE.accent, darkness: sanitizeLook(null).darkness, light: false, picture: null };
  if (typeof root !== 'string' || !root) return fallback;
  const { projectRoot, stateRoot } = rootsOf(root, projectOf);
  let chrome = BASE;
  try {
    const theme = resolveTheme(projectRoot);
    if (isObj(theme) && isObj(theme.chrome)) chrome = theme.chrome;
  } catch { chrome = BASE; }
  let look = null;
  try { look = readLook(stateRoot, { fsImpl: noFollow(fsImpl) }); } catch { look = null; }
  // readLook answers an already sanitized look; anything else (a stand-in, a throw) is the default look
  if (!isObj(look)) look = sanitizeLook(null);
  // each base colour that is not #rrggbb is the default theme's, so derivePalette mixes only real colours
  const base = { ...chrome, bg: hexOr(chrome.bg, BASE.bg), panel: hexOr(chrome.panel, BASE.panel), text: hexOr(chrome.text, BASE.text),
    accent: hexOr(chrome.accent, BASE.accent) };
  let palette = base;
  try { palette = derivePalette(look, base); } catch { palette = base; }
  let picture = null;
  try { picture = pictureOf(look, stateRoot, fsImpl); } catch { picture = null; }
  const darkness = typeof look.darkness === 'number' && Number.isFinite(look.darkness) ? look.darkness : fallback.darkness;
  return {
    bg: hexOr(palette.bg, base.bg),
    text: hexOr(palette.text, base.text),
    accent: hexOr(palette.accent, base.accent),
    darkness,
    light: effectiveMode(look) === 'light',
    picture,
  };
}

// The worker's code: the real readers, required by absolute path, one message per card as it is read.
const WORKER_CODE = `
  const { parentPort, workerData } = require('worker_threads');
  const { cardLook } = require(workerData.modules.look);
  const { projectOf } = require(workerData.modules.layout);
  const { readLook } = require(workerData.modules.style);
  const { resolveTheme } = require(workerData.modules.themes);
  for (const { key, root } of workerData.items) {
    let look = null;
    try {
      look = cardLook(root, { projectOf, readLook: (dir, opts) => readLook(dir, opts),
        resolveTheme: (r) => resolveTheme(r, { registryDir: workerData.registryDir }) });
    } catch { look = null; }
    parentPort.postMessage({ key, look });
  }`;

function readLooksOffThread(items, { onLook, signal, registryDir } = {}) {
  return new Promise((resolve) => {
    const list = Array.isArray(items) ? items : [];
    const local = [];
    for (const it of list) {
      if (isRemote(it.root)) onLook(it.key, null); else local.push(it);
    }
    let done = false;
    let worker = null;
    const stop = () => { if (worker) { try { worker.terminate(); } catch { /* already gone */ } } finish(); };
    function finish() {
      if (done) return;
      done = true;
      if (signal) signal.removeEventListener('abort', stop);
      resolve();
    }
    if (local.length === 0) { finish(); return; }
    if (signal && signal.aborted) { finish(); return; }
    try {
      const { Worker } = require('worker_threads');
      worker = new Worker(WORKER_CODE, { eval: true, workerData: { items: local, registryDir,
        modules: { look: __filename, layout: path.join(__dirname, '..', 'host', 'project-layout.js'),
          style: path.join(__dirname, '..', 'host', 'style.js'), themes: path.join(__dirname, '..', 'host', 'themes.js') } } });
    } catch {
      finish();
      return;
    }
    worker.on('message', (m) => { if (!done && m && typeof m.key === 'string') onLook(m.key, isObj(m.look) ? m.look : null); });
    worker.once('error', finish);
    worker.once('exit', finish);
    if (signal) signal.addEventListener('abort', stop, { once: true });
  });
}

const sameLook = (a, b) => JSON.stringify(a) === JSON.stringify(b);

function createHomeLooks({ readMany, onChange = () => {}, now = Date.now, maxAgeMs = LOOK_MAX_AGE_MS, timeoutMs = READ_TIMEOUT_MS,
  slowRetryMs = SLOW_RETRY_MS }) {
  let kept = new Map();              // key -> { root, at, look, slow }
  const queued = new Map();          // key -> root
  const out = new Set();             // keys in the batch that is out
  let running = null;                // the batch that is out, or the turn it waits for
  const kept1 = (key, root) => { const h = kept.get(key); return h && h.root === root ? h : null; };

  function of(key, root) {
    const hit = kept1(key, root);
    const fresh = hit && now() - hit.at < (hit.slow ? slowRetryMs : maxAgeMs);
    if (!fresh && !out.has(key)) { queued.set(key, root); schedule(); }
    return hit ? hit.look : null;
  }

  function schedule() {
    if (running) return;
    running = new Promise((resolve) => setImmediate(resolve)).then(runBatch).finally(() => {
      running = null;
      if (queued.size) schedule();
    });
  }

  async function runBatch() {
    if (queued.size === 0) return;
    const items = [...queued].map(([key, root]) => ({ key, root }));
    queued.clear();
    // a card that was slow before goes last, so it never holds back the others
    items.sort((a, b) => Number(!!(kept.get(a.key) || {}).slow) - Number(!!(kept.get(b.key) || {}).slow));
    for (const { key } of items) out.add(key);
    const answered = new Set();
    let changed = false;
    const ac = new AbortController();
    const onLook = (key, look) => {
      const it = items.find((i) => i.key === key);
      if (!it || ac.signal.aborted || !out.has(key)) return;
      answered.add(key);
      const before = kept1(key, it.root);
      if (!before || !sameLook(before.look, look)) changed = true;
      if (kept.size >= MAX_KEPT && !kept.has(key)) kept = new Map();
      kept.set(key, { root: it.root, at: now(), look, slow: false });
    };
    let timer = null;
    const late = new Promise((resolve) => { timer = setTimeout(() => { ac.abort(); resolve(); }, timeoutMs); });
    try {
      await Promise.race([Promise.resolve().then(() => readMany(items, { onLook, signal: ac.signal })).catch(() => {}), late]);
    } finally {
      clearTimeout(timer);
    }
    for (const { key, root } of items) {
      out.delete(key);
      if (answered.has(key)) continue;
      const before = kept1(key, root);
      kept.set(key, { root, at: now(), look: before ? before.look : null, slow: true });
    }
    if (changed) { try { onChange(); } catch { /* main's sync is its own concern */ } }
  }

  async function settle() {
    while (running) await running;
  }

  return { of, settle };
}

module.exports = { cardLook, createHomeLooks, readLooksOffThread, noFollow, LOOK_MAX_AGE_MS, READ_TIMEOUT_MS, SLOW_RETRY_MS };
