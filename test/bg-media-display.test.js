'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fc = require('fast-check');

const {
  shouldPlay, playbackAction, applyPlayback, mediaFor, fileUrl, unplayableNote,
} = require('../app/bg-media-display');

const BASE = { visible: true, minimised: false, onBattery: false, reducedMotion: false };

// --- shouldPlay: the whole truth table ----------------------------------------

test('shouldPlay: plays while the window is visible, on mains, with motion allowed', () => {
  assert.strictEqual(shouldPlay(BASE), true);
});

test('shouldPlay: an unfocused but visible window keeps playing (focus is not an input)', () => {
  assert.strictEqual(shouldPlay({ ...BASE, focused: false }), true);
});

test('shouldPlay: each stopping input stops it on its own', () => {
  assert.strictEqual(shouldPlay({ ...BASE, visible: false }), false, 'hidden');
  assert.strictEqual(shouldPlay({ ...BASE, minimised: true }), false, 'minimised');
  assert.strictEqual(shouldPlay({ ...BASE, onBattery: true }), false, 'on battery');
  assert.strictEqual(shouldPlay({ ...BASE, reducedMotion: true }), false, 'reduced motion');
});

test('shouldPlay: not knowing the window is visible is not playing; not knowing the rest does not stop it', () => {
  assert.strictEqual(shouldPlay({ minimised: false, onBattery: false, reducedMotion: false }), false);
  assert.strictEqual(shouldPlay({ ...BASE, visible: 'true' }), false, 'only a real true counts');
  assert.strictEqual(shouldPlay({ visible: true }), true, 'a desktop with no battery reports nothing');
  assert.strictEqual(shouldPlay({ ...BASE, onBattery: null, minimised: null }), true);
});

test('shouldPlay: nothing at all is a no', () => {
  assert.strictEqual(shouldPlay(), false);
  assert.strictEqual(shouldPlay(null), false);
});

test('PROPERTY: shouldPlay is true exactly when visible and none of the three stoppers is set', () => {
  const tri = fc.constantFrom(true, false, null, undefined);
  fc.assert(fc.property(tri, tri, tri, tri, (visible, minimised, onBattery, reducedMotion) => {
    const expected = visible === true && minimised !== true && onBattery !== true && reducedMotion !== true;
    assert.strictEqual(shouldPlay({ visible, minimised, onBattery, reducedMotion }), expected);
  }));
});

test('PROPERTY: reduced motion never plays, whatever else is true', () => {
  const tri = fc.constantFrom(true, false, null, undefined);
  fc.assert(fc.property(tri, tri, tri, (visible, minimised, onBattery) => {
    assert.notStrictEqual(playbackAction({ visible, minimised, onBattery, reducedMotion: true }), 'play');
  }));
});

// --- playbackAction / applyPlayback --------------------------------------------

test('playbackAction: play, pause, or a still frame for reduced motion', () => {
  assert.strictEqual(playbackAction(BASE), 'play');
  assert.strictEqual(playbackAction({ ...BASE, minimised: true }), 'pause');
  assert.strictEqual(playbackAction({ ...BASE, onBattery: true }), 'pause');
  assert.strictEqual(playbackAction({ ...BASE, visible: false }), 'pause');
  assert.strictEqual(playbackAction({ ...BASE, reducedMotion: true }), 'still');
  assert.strictEqual(playbackAction({ ...BASE, reducedMotion: true, minimised: true }), 'still');
});

function fakeVideo({ rejectPlay = false, currentTime = 5 } = {}) {
  const v = { calls: [], currentTime };
  v.play = () => { v.calls.push('play'); return rejectPlay ? Promise.reject(new Error('NotAllowedError')) : Promise.resolve(); };
  v.pause = () => v.calls.push('pause');
  return v;
}

test('applyPlayback plays, pauses, or rewinds to the first frame and holds', () => {
  const v = fakeVideo();
  assert.strictEqual(applyPlayback(v, BASE), 'play');
  assert.deepStrictEqual(v.calls, ['play']);
  assert.strictEqual(applyPlayback(v, { ...BASE, minimised: true }), 'pause');
  assert.deepStrictEqual(v.calls, ['play', 'pause']);
  assert.strictEqual(v.currentTime, 5, 'a pause keeps its place');
  assert.strictEqual(applyPlayback(v, { ...BASE, reducedMotion: true }), 'still');
  assert.deepStrictEqual(v.calls, ['play', 'pause', 'pause']);
  assert.strictEqual(v.currentTime, 0, 'a still frame is frame zero, not wherever it stopped');
});

test('applyPlayback survives a refused play() and a missing video', async () => {
  const v = fakeVideo({ rejectPlay: true });
  assert.strictEqual(applyPlayback(v, BASE), 'play');
  await new Promise((r) => setImmediate(r));   // an unhandled rejection would fail the run
  assert.strictEqual(applyPlayback(null, BASE), 'play');
  assert.strictEqual(applyPlayback({}, BASE), 'play');
  assert.strictEqual(applyPlayback({}, { ...BASE, reducedMotion: true }), 'still');
});

test('applyPlayback does not rewind a video that is already at the first frame', () => {
  let sets = 0;
  const v = { currentTime: 0, pause() {}, play() {} };
  Object.defineProperty(v, 'currentTime', { get: () => 0, set: () => { sets++; } });
  applyPlayback(v, { ...BASE, reducedMotion: true });
  assert.strictEqual(sets, 0);
});

// --- mediaFor ------------------------------------------------------------------

test('mediaFor: a video is a muted looping <video> with no audio and no controls', () => {
  const d = mediaFor({ kind: 'video', url: 'file:///C:/p/background.webm?v=1' });
  assert.strictEqual(d.tag, 'video');
  assert.strictEqual(d.attrs.src, 'file:///C:/p/background.webm?v=1');
  assert.strictEqual(d.attrs.muted, true);
  assert.strictEqual(d.attrs.loop, true);
  assert.strictEqual(d.attrs.playsinline, true);
  assert.strictEqual(d.attrs.controls, undefined);
});

test('mediaFor: an image, and any kind a host does not name, is a CSS background image', () => {
  assert.deepStrictEqual(mediaFor({ kind: 'image', url: 'file:///a.png' }), { tag: 'image', url: 'file:///a.png' });
  assert.strictEqual(mediaFor({ url: 'file:///a.png' }).tag, 'image', 'an older host sends no kind');
  assert.strictEqual(mediaFor({ kind: 'hologram', url: 'file:///a.png' }).tag, 'image');
});

test('mediaFor: nothing to show is null', () => {
  assert.strictEqual(mediaFor(null), null);
  assert.strictEqual(mediaFor({ kind: 'video' }), null);
  assert.strictEqual(mediaFor({ kind: 'video', url: '' }), null);
});

// --- fileUrl -------------------------------------------------------------------

test('fileUrl: forward slashes, percent-encoded spaces and the two characters a URL cannot hold', () => {
  assert.strictEqual(fileUrl('C:\\my proj\\a#b\\c?d\\background.webm', ''), 'file:///C:/my%20proj/a%23b/c%3Fd/background.webm');
});

test('fileUrl: the version rides along so a replaced file of the same name is reloaded', () => {
  assert.strictEqual(fileUrl('C:/p/background.webm', '2026-10-02T10:00:00.000Z'),
    'file:///C:/p/background.webm?v=2026-10-02T10%3A00%3A00.000Z');
  assert.ok(!fileUrl('C:/p/background.webm', null).includes('?'));
  assert.ok(!fileUrl('C:/p/background.webm').includes('?'));
});

// --- unplayableNote --------------------------------------------------------------

test('unplayableNote names the reason from the media error code', () => {
  const note = (code) => unplayableNote({ code });
  assert.match(note(1), /^This video can't be played: /);
  assert.match(note(2), /read/);
  assert.match(note(3), /damaged|decoded/);
  assert.match(note(4), /format|codec/);
  const all = [1, 2, 3, 4].map(note);
  assert.strictEqual(new Set(all).size, 4, 'one distinct sentence per code');
});

test('unplayableNote: no code is said honestly, never a blank reason', () => {
  for (const e of [null, undefined, {}, { code: 99 }, { code: null }]) {
    assert.match(unplayableNote(e), /^This video can't be played: .{5,}/);
    assert.doesNotMatch(unplayableNote(e), /undefined|null/);
  }
});

// Miguel M2 (PR #91): on battery the video stood still and nothing said why.
test('M2: pausedNote says why a video is held still on purpose, and is quiet otherwise', () => {
  const { pausedNote } = require('../app/bg-media-display');
  assert.match(pausedNote({ visible: true, onBattery: true }), /on battery/);
  assert.match(pausedNote({ visible: true, reducedMotion: true }), /reduced motion/);
  assert.match(pausedNote({ visible: true, onBattery: true, reducedMotion: true }), /reduced motion/, 'the still frame is the reason that shows');
  for (const s of [{ visible: true }, { visible: true, onBattery: false }, { visible: true, onBattery: null },
    { visible: false, minimised: true }, null, undefined, 'x']) {
    assert.strictEqual(pausedNote(s), null, JSON.stringify(s));
  }
});

test('PROPERTY M2: whenever the play rule stops a visible video for battery or motion, there is a note', () => {
  const { pausedNote, shouldPlay } = require('../app/bg-media-display');
  const tri = fc.constantFrom(true, false, null, undefined);
  fc.assert(fc.property(tri, tri, (onBattery, reducedMotion) => {
    const s = { visible: true, minimised: false, onBattery, reducedMotion };
    assert.strictEqual(pausedNote(s) !== null, !shouldPlay(s), JSON.stringify(s));
  }));
});

// --- lean mode (BACKLOG #62, #226 L1): no video at all, its decoder released -------------------------------------------

// A video element as far as applyPlayback uses it: its src attribute, load(), play/pause, currentTime, and a dataset.
function mediaEl({ src = 'file:///C:/p/background.webm', currentTime = 3 } = {}) {
  const v = { calls: [], currentTime, dataset: {}, attrs: src ? { src } : {} };
  v.getAttribute = (n) => (Object.prototype.hasOwnProperty.call(v.attrs, n) ? v.attrs[n] : null);
  v.setAttribute = (n, val) => { v.attrs[n] = String(val); v.calls.push(`set:${n}`); };
  v.removeAttribute = (n) => { delete v.attrs[n]; v.calls.push(`remove:${n}`); };
  v.load = () => v.calls.push('load');
  v.play = () => { v.calls.push('play'); return Promise.resolve(); };
  v.pause = () => v.calls.push('pause');
  return v;
}

test('lean (#226 L1): a video background is unloaded, however visible the window is; only a real true is lean', () => {
  assert.strictEqual(shouldPlay({ ...BASE, lean: true }), false);
  assert.strictEqual(playbackAction({ ...BASE, lean: true }), 'unload');
  assert.strictEqual(playbackAction({ ...BASE, lean: true, reducedMotion: true, videosPaused: true }), 'unload', 'lean wins over every still');
  assert.strictEqual(playbackAction({ ...BASE, lean: false }), 'play');
  assert.strictEqual(playbackAction({ ...BASE, lean: 'yes' }), 'play', 'only a real true is lean');
});

test('lean (#226 L1): applyPlayback pauses, drops the src and calls load(), so the decoder is released, not only hidden', () => {
  const v = mediaEl();
  assert.strictEqual(applyPlayback(v, { ...BASE, lean: true }), 'unload');
  assert.strictEqual(v.getAttribute('src'), null, 'no src: nothing decodes');
  assert.deepStrictEqual(v.calls, ['pause', 'remove:src', 'load']);
  assert.strictEqual(v.dataset.bgSrc, 'file:///C:/p/background.webm', 'the file is kept on the element for the way back');
  applyPlayback(v, { ...BASE, lean: true });
  assert.deepStrictEqual(v.calls, ['pause', 'remove:src', 'load', 'pause'], 'unloading twice loads nothing again');
});

test('lean (#226 L1): leaving lean gives the video its file back and plays it; a still or a pause also brings it back', () => {
  for (const [state, action] of [[BASE, 'play'], [{ ...BASE, videosPaused: true }, 'still'], [{ ...BASE, minimised: true }, 'pause']]) {
    const v = mediaEl();
    applyPlayback(v, { ...BASE, lean: true });
    v.calls.length = 0;
    assert.strictEqual(applyPlayback(v, state), action);
    assert.strictEqual(v.getAttribute('src'), 'file:///C:/p/background.webm', action);
    assert.strictEqual(v.dataset.bgSrc, undefined, 'nothing kept once it is back');
    assert.strictEqual(v.calls[0], 'set:src', 'the file comes back before anything else');
  }
});

test('unload: a video with no file is left as it is; an element without the DOM methods is no throw', () => {
  const v = mediaEl({ src: null });
  assert.strictEqual(applyPlayback(v, { ...BASE, lean: true }), 'unload');
  assert.strictEqual(v.dataset.bgSrc, undefined);
  assert.ok(!v.calls.includes('load'));
  assert.doesNotThrow(() => applyPlayback({}, { ...BASE, lean: true }));
  assert.doesNotThrow(() => applyPlayback({ pause() { throw new Error('detached'); } }, { ...BASE, lean: true }));
});

test('lean: the Style tab says a video is not shown in lean mode (not battery) when that is why', () => {
  const { pausedNote } = require('../app/bg-media-display');
  assert.match(pausedNote({ ...BASE, lean: true }), /[Ll]ean/);
  assert.strictEqual(pausedNote(BASE), null);
});

// --- the pause from Jiandu Home (#213 V2): every video background shows its still frame ----------------------------------

test('videosPaused (#213 V2): a paused video never plays and holds frame zero; only a real true pauses', () => {
  assert.strictEqual(shouldPlay({ ...BASE, videosPaused: true }), false);
  assert.strictEqual(playbackAction({ ...BASE, videosPaused: true }), 'still');
  assert.strictEqual(playbackAction({ ...BASE, videosPaused: true, minimised: true }), 'still');
  for (const odd of [false, null, undefined, 'true', 1]) assert.strictEqual(playbackAction({ ...BASE, videosPaused: odd }), 'play', String(odd));
  const v = mediaEl();
  assert.strictEqual(applyPlayback(v, { ...BASE, videosPaused: true }), 'still');
  assert.deepStrictEqual(v.calls, ['pause'], 'paused, not unloaded: its still frame stays on screen');
  assert.strictEqual(v.currentTime, 0);
});

test('videosPaused (#213 V2): the Style tab says where the pause was set, so a still video is not mistaken for a broken one', () => {
  const { pausedNote } = require('../app/bg-media-display');
  assert.match(pausedNote({ ...BASE, videosPaused: true }), /Jiandu Home/);
});

test('PROPERTY: playbackAction is unload exactly when lean; else still exactly when paused or reduced motion; play only when shouldPlay', () => {
  const tri = fc.constantFrom(true, false, null, undefined, 'x');
  fc.assert(fc.property(tri, tri, tri, tri, tri, tri, (visible, minimised, onBattery, reducedMotion, lean, videosPaused) => {
    const s = { visible, minimised, onBattery, reducedMotion, lean, videosPaused };
    const a = playbackAction(s);
    assert.strictEqual(a === 'unload', lean === true);
    if (lean !== true) assert.strictEqual(a === 'still', reducedMotion === true || videosPaused === true);
    assert.strictEqual(a === 'play', shouldPlay(s));
  }));
});

test('PROPERTY: whenever a visible video is held for a reason the person chose (lean, the pause, battery, motion), there is a note', () => {
  const { pausedNote } = require('../app/bg-media-display');
  const tri = fc.constantFrom(true, false, null, undefined);
  fc.assert(fc.property(tri, tri, tri, tri, (onBattery, reducedMotion, lean, videosPaused) => {
    const s = { visible: true, minimised: false, onBattery, reducedMotion, lean, videosPaused };
    assert.strictEqual(pausedNote(s) !== null, !shouldPlay(s), JSON.stringify(s));
  }));
});

// --- #226 L1 / V5 (Dexter 2, Miguel G3): the lean colour goes through Plain colour's readability guard ---------------------------

const lin = (c) => { const v = c / 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; };
const lum = (hex) => { const n = parseInt(hex.slice(1), 16); return 0.2126 * lin(n >> 16) + 0.7152 * lin((n >> 8) & 255) + 0.0722 * lin(n & 255); };
const ratio = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };
const themeOf = (bg, fg) => ({ chrome: { bg }, terminal: { background: bg, foreground: fg } });

test('L1 "A" (Ricardo, 2026-12-23): the lean colour is the FLAT app colour, dark or light, not darkened', () => {
  const { leanColourOf } = require('../app/bg-media-display');
  assert.strictEqual(leanColourOf(themeOf('#2a1a40', '#e6e6e6')), '#2a1a40');
  assert.strictEqual(leanColourOf(themeOf('#d0d4dc', '#202020')), '#d0d4dc');
  assert.strictEqual(leanColourOf(null), null, 'no theme: no colour (the CSS fallback paints)');
  assert.strictEqual(leanColourOf({ chrome: { bg: 'red' } }), null);
});

test('V5 guard: text that would not read on the app colour gets Plain colour\'s own (the terminal\'s, kept readable) instead', () => {
  const { leanColourOf } = require('../app/bg-media-display');
  const theme = { chrome: { bg: '#444444' }, terminal: { background: '#000000', foreground: '#555555' } };
  assert.strictEqual(leanColourOf(theme), '#000000');
  assert.strictEqual(leanColourOf({ chrome: { bg: '#444444' }, terminal: { background: '#000000', foreground: '#ffffff' } }), '#444444', 'it reads: the app colour');
});

test('V5 pin (Dexter 2): a light look #ffffff with #767676 text keeps 4.5:1 and is never darker than its app colour', () => {
  const { leanColourOf } = require('../app/bg-media-display');
  const c = leanColourOf(themeOf('#ffffff', '#767676'));
  assert.ok(ratio('#767676', c) >= 4.5, `${c}: ${ratio('#767676', c).toFixed(2)}:1`);
  assert.ok(lum(c) >= lum('#ffffff'));
});

test('V5 PROPERTY: the lean colour is the app colour (never darker), and text that read on it still reads', () => {
  const { leanColourOf } = require('../app/bg-media-display');
  const hex = fc.integer({ min: 0, max: 0xffffff }).map((n) => '#' + n.toString(16).padStart(6, '0'));
  fc.assert(fc.property(hex, hex, fc.boolean(), (bg, fg, light) => {
    const c = leanColourOf(themeOf(bg, fg), light);
    assert.match(c, /^#[0-9a-f]{6}$/);
    assert.strictEqual(c, bg, 'A: the flat app colour');
    if (ratio(fg, bg) >= 4.5) assert.ok(ratio(fg, c) >= 4.5, `${fg} on ${bg} -> ${c}: ${ratio(fg, c).toFixed(2)}`);
  }), { numRuns: 500 });
});

// --- V4 (Dexter 1, Miguel Y1): the pause holds EVERY moving background still, an animated picture too --------------------------

test('V4: holdsImage: a picture that may animate is held on its first frame while the pause is on; lean shows no picture at all', () => {
  const { holdsImage } = require('../app/bg-media-display');
  assert.strictEqual(holdsImage({ ...BASE, videosPaused: true }, true), true, 'a GIF while paused: its first frame');
  assert.strictEqual(holdsImage({ ...BASE, videosPaused: true }, false), false, 'a JPEG never moves: untouched');
  assert.strictEqual(holdsImage({ ...BASE, videosPaused: false }, true), false, 'not paused: it moves');
  assert.strictEqual(holdsImage({ ...BASE, videosPaused: true, lean: true }, true), false, 'lean: the lean colour, no picture to hold');
  assert.strictEqual(holdsImage({ ...BASE, videosPaused: 'true' }, true), false, 'only a real true pauses');
  assert.strictEqual(holdsImage(null, true), false);
});

test('V4 PROPERTY: an image is held exactly when paused, not lean, and it may animate', () => {
  const { holdsImage } = require('../app/bg-media-display');
  const tri = fc.constantFrom(true, false, null, undefined, 'true', 1);
  fc.assert(fc.property(tri, tri, tri, (videosPaused, lean, animates) => {
    assert.strictEqual(holdsImage({ ...BASE, videosPaused, lean }, animates), videosPaused === true && lean !== true && animates === true);
  }));
});

test('V6: movesNow: what a page reports to Home: a video or an animated picture it shows; lean shows neither', () => {
  const { movesNow } = require('../app/bg-media-display');
  assert.strictEqual(movesNow({ lean: false, video: true, imageAnimates: false }), true);
  assert.strictEqual(movesNow({ lean: false, video: false, imageAnimates: true }), true, 'a GIF moves (and the pause holds it)');
  assert.strictEqual(movesNow({ lean: false, video: false, imageAnimates: false }), false, 'a JPEG, Plain colour or none');
  assert.strictEqual(movesNow({ lean: true, video: true, imageAnimates: true }), false, 'lean: the video is unloaded, no picture shows');
  assert.strictEqual(movesNow({ video: 'yes' }), false);
  assert.strictEqual(movesNow(null), false);
});

// --- V7: the picture's motion comes from its content (host/image-motion.js); not known is null ---------------------------------

test('V7: movesNow says null (not known) for a picture whose motion is not known, unless a video already moves or lean shows none', () => {
  const { movesNow } = require('../app/bg-media-display');
  assert.strictEqual(movesNow({ lean: false, video: false, imageAnimates: null }), null, 'the count line hides');
  assert.strictEqual(movesNow({ lean: false, video: false, imageAnimates: undefined }), false, 'no picture at all: still');
  assert.strictEqual(movesNow({ lean: false, video: true, imageAnimates: null }), true);
  assert.strictEqual(movesNow({ lean: true, video: false, imageAnimates: null }), false);
  assert.strictEqual(movesNow({ lean: false, video: false, imageAnimates: false }), false);
});

test('V7: imageMotionOf: the host\'s word, or null (an older host says nothing; not known)', () => {
  const { imageMotionOf } = require('../app/bg-media-display');
  assert.strictEqual(imageMotionOf({ animated: true }), true);
  assert.strictEqual(imageMotionOf({ animated: false }), false);
  for (const odd of [{ animated: 'yes' }, {}, null, { animated: 1 }]) assert.strictEqual(imageMotionOf(odd), null);
});
