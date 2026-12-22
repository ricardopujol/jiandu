'use strict';
/**
 * What the project's background IS and when it may move (BACKLOG #34).
 *
 * PURE decisions, like app/portrait-media-display.js: the renderer only turns
 * what this returns into DOM.
 *
 *   - `mediaFor({ kind, url })`: the descriptor for the background layer, a
 *     muted looping `<video>` or a CSS background image. A host that names no
 *     kind is an older one, and every background it ever had was an image.
 *   - `shouldPlay({ visible, minimised, onBattery, reducedMotion })`: a video
 *     plays while the window is VISIBLE -- an unfocused window that is still on
 *     screen keeps playing, because that is the point of a background -- and
 *     stops when it is minimised or hidden, on battery, or when the person asked
 *     the OS for reduced motion (which gets a still frame, never playback).
 *   - `applyPlayback(video, state)`: carries the decision out on a real element.
 *   - `unplayableNote(error)`: the Style tab's words for a video the engine
 *     refused (codec, corruption). The file stays; there is just no background.
 *   - `pausedNote(state)`: the Style tab's words for a video that is held still
 *     ON PURPOSE -- lean mode, on battery, or reduced motion -- so a still background is
 *     never mistaken for a broken one (Miguel M2, PR #91). Minimised or hidden
 *     get none: nobody can see the Style tab then.
 *
 * Lean mode (BACKLOG #62, #226 L1): `lean: true` is no video at all ('unload': the src goes, so the decoder is released;
 * renderer.html paints the lean colour instead). Leaving lean gives the element its file back.
 * The pause from Jiandu Home (#213 V2): `videosPaused: true` holds every video on its first frame, as reduced motion does.
 * Main says it for the app's life (app/playback-bridge.js); it is never saved, so every start plays.
 *
 * "Not yet known" is asymmetric on purpose. `visible` must be exactly `true`:
 * a window that has not said it is on screen is not decoding video. The three
 * stoppers only stop on exactly `true`: a desktop with no battery reports
 * nothing, and an unknown must not silently disable the feature forever.
 *
 * WRAPPED IN AN IIFE, and publishes ONE global (`bgMedia`) -- see
 * app/career-display.js's header: the renderer loads every script as a plain
 * <script> sharing one global scope, and no unit test can see a collision.
 * Enforced by test/renderer-scope.test.js.
 */

(function (root) {

function shouldPlay(state) {
  const s = state && typeof state === 'object' ? state : {};
  return s.visible === true && s.minimised !== true && s.onBattery !== true && s.reducedMotion !== true && s.lean !== true
    && s.videosPaused !== true;
}

/**
 * 'play', 'pause', 'still' (the first frame, held: reduced motion, or the pause from Jiandu Home), or 'unload' (lean mode: no
 * video at all, its decoder released; #226 L1). Lean comes first: a lean window shows a plain colour, never a frame.
 */
function playbackAction(state) {
  const s = state && typeof state === 'object' ? state : {};
  if (s.lean === true) return 'unload';
  if (s.reducedMotion === true || s.videosPaused === true) return 'still';
  return shouldPlay(s) ? 'play' : 'pause';
}

/**
 * V4 (Dexter 1, Miguel Y1): the pause holds EVERY moving background, so a picture that moves (a GIF, APNG, animated WebP or SVG;
 * V7: read from its content, and one whose motion is not known is held too, the safe side) shows its first frame while it is on.
 * Lean holds nothing: it shows no picture at all.
 */
function holdsImage(state, animates) {
  const s = state && typeof state === 'object' ? state : {};
  return animates === true && s.lean !== true && s.videosPaused === true;
}

/**
 * V6 (Dexter 3): what a page reports to main for Home's count: it shows a moving background now, a video (loaded, not refused) or a
 * picture that moves. The pause does not change it (a held background is still one the switch holds); lean does (it shows neither).
 * V7: `imageAnimates` is the host's reading of the picture's content (host/image-motion.js): null is not known, and so is the answer
 * (the count line hides), unless a video already moves.
 */
function movesNow(facts) {
  const f = facts && typeof facts === 'object' ? facts : {};
  if (f.lean === true) return false;
  if (f.video === true || f.imageAnimates === true) return true;
  return f.imageAnimates === null ? null : false;
}

// V7: whether the host found the picture moving (its style message's `animated`); anything but a real boolean is not known
function imageMotionOf(style) {
  const a = style && typeof style === 'object' ? style.animated : undefined;
  return a === true || a === false ? a : null;
}

// The unloaded video's file waits on the element (data-bg-src) for the way back. A video with no src decodes nothing: the
// load() after the src goes is what releases the pipeline (a paused or hidden <video> keeps its decoded buffers).
const attr = (video, name) => (typeof video.getAttribute === 'function' ? video.getAttribute(name) : null);
function unload(video) {
  const src = attr(video, 'src');
  if (!src || typeof video.removeAttribute !== 'function') return;
  if (video.dataset && typeof video.dataset === 'object') video.dataset.bgSrc = src;
  video.removeAttribute('src');
  try { if (typeof video.load === 'function') video.load(); } catch { /* detached */ }
}
function reload(video) {
  const kept = video.dataset && typeof video.dataset === 'object' ? video.dataset.bgSrc : undefined;
  if (typeof kept !== 'string' || !kept || attr(video, 'src') || typeof video.setAttribute !== 'function') return;
  video.setAttribute('src', kept);
  delete video.dataset.bgSrc;
}

/**
 * Do what `playbackAction` says to a video element. Tolerant of a missing or
 * half-made element and of play() being refused (an autoplay policy answers
 * with a rejected promise, which must not surface as an unhandled rejection).
 */
function applyPlayback(video, state) {
  const action = playbackAction(state);
  if (!video || typeof video !== 'object') return action;
  if (action === 'unload') {
    try { if (typeof video.pause === 'function') video.pause(); } catch { /* detached */ }
    try { unload(video); } catch { /* detached */ }
    return action;
  }
  try { reload(video); } catch { /* detached */ }
  if (action === 'play') {
    if (typeof video.play === 'function') {
      try {
        const p = video.play();
        if (p && typeof p.catch === 'function') p.catch(() => { /* refused: it stays paused */ });
      } catch { /* detached */ }
    }
    return action;
  }
  try { if (typeof video.pause === 'function') video.pause(); } catch { /* detached */ }
  if (action === 'still') {
    // Frame zero, not wherever it happened to stop: a still background should
    // not depend on when the person asked for less motion.
    try { if (video.currentTime !== 0) video.currentTime = 0; } catch { /* not seekable yet */ }
  }
  return action;
}

function mediaFor(bg) {
  const b = bg && typeof bg === 'object' ? bg : null;
  if (!b || typeof b.url !== 'string' || !b.url) return null;
  if (b.kind === 'video') {
    return { tag: 'video', attrs: { src: b.url, muted: true, loop: true, playsinline: true } };
  }
  return { tag: 'image', url: b.url };
}

/**
 * A file:// URL for the background's path. `encodeURI`, then the two characters
 * it leaves alone that a path can hold and a URL cannot: a project under
 * "C:\a#b" must not lose half its path. `version` busts the cache -- a replaced
 * background.webm keeps its name.
 */
function fileUrl(filePath, version) {
  const encoded = encodeURI(String(filePath).replace(/\\/g, '/')).replace(/#/g, '%23').replace(/\?/g, '%3F');
  return 'file:///' + encoded + (version ? '?v=' + encodeURIComponent(version) : '');
}

// HTMLMediaElement's MediaError codes, in words a person can act on.
const REASONS = {
  1: 'loading was stopped',
  2: 'the file could not be read',
  3: "it's damaged or can't be decoded",
  4: "this format or codec isn't supported here",
};

function unplayableNote(error) {
  const code = error && typeof error === 'object' ? error.code : null;
  const reason = Object.prototype.hasOwnProperty.call(REASONS, code) ? REASONS[code] : 'the player gave no reason';
  return `This video can't be played: ${reason}`;
}

function pausedNote(state) {
  const s = state && typeof state === 'object' ? state : {};
  if (s.lean === true) return 'Not shown while lean mode is on; it plays again when you go back to normal';
  if (s.videosPaused === true) return 'Held on its first frame: video backgrounds are paused in Jiandu Home (Machine tab)';
  if (s.reducedMotion === true) return 'Held on its first frame: your system asks for reduced motion';
  if (s.onBattery === true) return 'Paused while on battery; it plays again when you plug in';
  return null;
}

/**
 * The colour Plain colour (#92) paints behind the translucent terminal (Dexter 1): the TERMINAL'S background as the look resolved it,
 * which host/look.js keeps readable against the CLI's own text -- not the raw app colour, which can equal that text. Falls back to the
 * chrome's own background, then to null (the CSS then uses --bg).
 */
const hexOf = (v) => (typeof v === 'string' && /^#[0-9a-f]{6}$/i.test(v) ? v.toLowerCase() : null);
function plainColourOf(theme) {
  const t = theme && typeof theme === 'object' ? theme : {};
  return hexOf(t.terminal && t.terminal.background) || hexOf(t.chrome && t.chrome.bg);
}

// WCAG relative luminance and contrast, for the lean colour's guard
const rgbOf = (hex) => { const n = parseInt(hex.slice(1), 16); return [n >> 16, (n >> 8) & 255, n & 255]; };
const channel = (c) => { const v = c / 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; };
const luminance = (hex) => { const [r, g, b] = rgbOf(hex); return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b); };
const contrast = (a, b) => { const x = luminance(a); const y = luminance(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };
const mixHex = (a, b, share) => '#' + rgbOf(a).map((c, i) => Math.round(c * share + rgbOf(b)[i] * (1 - share)))
  .map((c) => c.toString(16).padStart(2, '0')).join('');

const LEAN_SHARE = 0.32;           // Ricardo's option B (#226 L1): 32% of the project's colour
const LEAN_DARK = '#07080b';
const LEAN_LIGHT = '#f4f4f6';
const READABLE = 4.5;

/**
 * The lean colour (#226 L1, V5): Plain colour's colour (plainColourOf: the terminal's, kept readable against the CLI's text) mixed 32%
 * into near-black, or near-white for a light look. Then the same guard Plain colour has (Dexter 2, Miguel G3): a light look's lean colour
 * is never darker than that colour, and text that read on that colour is never pushed below 4.5:1 by the mix; either way the colour
 * itself is used. Null with no colour to start from (the CSS fallback paints).
 */
function leanColourOf(theme, light) {
  const base = plainColourOf(theme);
  if (!base) return null;
  let c = mixHex(base, light === true ? LEAN_LIGHT : LEAN_DARK, LEAN_SHARE);
  if (light === true && luminance(c) < luminance(base)) c = base;
  const t = theme && typeof theme === 'object' ? theme : {};
  const text = hexOf(t.terminal && t.terminal.foreground);
  if (text && contrast(text, c) < READABLE && contrast(text, base) > contrast(text, c)) c = base;
  return c;
}

const API = { plainColourOf, leanColourOf, shouldPlay, playbackAction, holdsImage, movesNow, imageMotionOf, applyPlayback, mediaFor, fileUrl, unplayableNote, pausedNote };

if (typeof module !== 'undefined' && module.exports) module.exports = API;
else root.bgMedia = API;

})(typeof window !== 'undefined' ? window : globalThis);
