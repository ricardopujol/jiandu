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
 *     picture           null, or { kind: 'image' | 'video', url }: the project's own background copy, as a file: URL (the way the
 *                       project window loads it: app/bg-media-display.js fileUrl). Null with no copy, a copy gone from disk
 *                       (host/style.js readLook drops it) or backgroundMode 'colour' (the band is then the plain app colour)
 *   deps: projectOf (host/project-layout.js, or Home's cached one), readLook(stateDir) (host/style.js), resolveTheme(projectRoot)
 *
 *   The look is read where the project window reads it: the project's state root (host/project-roots.js; a container's dev\). No
 *   look.json, a corrupt one, a folder that is gone, any read that throws: the registry theme's colours (each colour that is not
 *   #rrggbb: the default theme's), no picture. Never a throw, and never an absent number shown as a confident 0.
 *
 *   createHomeLooks({ read(root), now, maxAgeMs }) -> { of(key, root), clear() }
 *     A Home sync runs on Electron main at every strip push, so each card's look is read at most once per LOOK_MAX_AGE_MS (a look
 *     changed in a project window shows on Home within that), and again after clear() (main clears it with Home's other disk facts).
 *     A read that throws answers null (the page draws Home's own colours) and is not kept.
 *
 * Main-process only (required, never a page <script>).
 */

const path = require('path');
const { derivePalette, effectiveMode, sanitizeLook, parseHex } = require('../host/look');
const { DEFAULT_THEME } = require('../host/themes');
const { lookDir } = require('../host/style');
const { kindOfExt } = require('../host/background-media');
const { projectRoots } = require('../host/project-roots');
const { fileUrl } = require('./bg-media-display');

const LOOK_MAX_AGE_MS = 30_000;
const MAX_KEPT = 500;
const BASE = DEFAULT_THEME.chrome;

const isObj = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
const hexOr = (v, fallback) => (parseHex(v) ? v.toLowerCase() : fallback);

function rootsOf(root, projectOf) {
  try {
    const r = projectRoots({}, root, { projectOf });
    if (r && typeof r.projectRoot === 'string' && typeof r.stateRoot === 'string') return r;
  } catch { /* a layout read that threw: the folder is its own root */ }
  return { projectRoot: root, stateRoot: root };
}

function pictureOf(look, stateRoot) {
  const bg = look.background;
  if (!isObj(bg) || typeof bg.file !== 'string' || look.backgroundMode === 'colour') return null;
  const kind = kindOfExt(path.extname(bg.file).slice(1));
  if (kind === null) return null;
  return { kind, url: fileUrl(path.join(lookDir(stateRoot), bg.file), typeof bg.setAt === 'string' ? bg.setAt : '') };
}

function cardLook(root, { projectOf, readLook, resolveTheme } = {}) {
  const fallback = { bg: BASE.bg, text: BASE.text, accent: BASE.accent, darkness: sanitizeLook(null).darkness, light: false, picture: null };
  if (typeof root !== 'string' || !root) return fallback;
  const { projectRoot, stateRoot } = rootsOf(root, projectOf);
  let chrome = BASE;
  try {
    const theme = resolveTheme(projectRoot);
    if (isObj(theme) && isObj(theme.chrome)) chrome = theme.chrome;
  } catch { chrome = BASE; }
  let look = null;
  try { look = readLook(stateRoot); } catch { look = null; }
  // readLook answers an already sanitized look; anything else (a stand-in, a throw) is the default look
  if (!isObj(look)) look = sanitizeLook(null);
  // each base colour that is not #rrggbb is the default theme's, so derivePalette mixes only real colours
  const base = { ...chrome, bg: hexOr(chrome.bg, BASE.bg), panel: hexOr(chrome.panel, BASE.panel), text: hexOr(chrome.text, BASE.text),
    accent: hexOr(chrome.accent, BASE.accent) };
  let palette = base;
  try { palette = derivePalette(look, base); } catch { palette = base; }
  let picture = null;
  try { picture = pictureOf(look, stateRoot); } catch { picture = null; }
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

function createHomeLooks({ read, now = Date.now, maxAgeMs = LOOK_MAX_AGE_MS }) {
  let kept = new Map();
  function of(key, root) {
    const hit = kept.get(key);
    if (hit && hit.root === root && now() - hit.at < maxAgeMs) return hit.look;
    let look = null;
    try { look = read(root); } catch { return null; }
    if (kept.size >= MAX_KEPT) kept = new Map();
    kept.set(key, { root, at: now(), look });
    return look;
  }
  return { of, clear: () => { kept = new Map(); } };
}

module.exports = { cardLook, createHomeLooks, LOOK_MAX_AGE_MS };
