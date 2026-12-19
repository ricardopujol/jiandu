'use strict';
/**
 * app/home-display.js, the card's colour band (decided 2026-12-19: D1 a band across the card's head in the project's app colour, its
 * name in the text colour, a 3 px line in the accent colour; D2 a still picture of the project's own background in the band, under
 * its veil). Every colour is drawn inline only when it is #rrggbb; anything else leaves Home's own colour. A video never plays: the card's
 * body holds a canvas painted from one still (PR #289 Dexter 1 and 2; D3 moved the picture from the band to the body).
 */
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { JSDOM } = require('jsdom');
const D = require('../app/home-display');

const NOW = Date.UTC(2026, 11, 19, 12, 0, 0);
const card = (over = {}) => ({
  key: 'c:\\p\\viral', root: 'C:\\p\\viral', label: 'viral', pinned: false, state: 'closed', section: 'other', tabs: null, needs: 0, sessions: null,
  lastUsed: NOW - 5 * 60_000, lanes: [], actions: ['open', 'pin'], ...over,
});
const payload = (cards) => ({ cards, summary: { open: 0, needs: 0, total: cards.length, shown: cards.length }, filter: '', empty: null, now: NOW });
const LOOK = { bg: '#11360c', text: '#e8f0e0', accent: '#f0c040', darkness: 0.6, light: false, picture: null };
const one = (c) => {
  const dom = new JSDOM(`<div id="cards">${D.cardsHtml(payload([c]))}</div>`);
  return dom.window.document;
};

test('a card with a look: a band across its head holds the name, with the colours inline as CSS variables', () => {
  const doc = one(card({ look: LOOK }));
  const band = doc.querySelector('.card > .band');
  assert.ok(band, 'the band is the card\'s first part');
  assert.strictEqual(doc.querySelector('.card').firstElementChild, band);
  assert.strictEqual(band.querySelector('.label').textContent, 'viral');
  assert.strictEqual(band.getAttribute('style'), '--band-bg:#11360c;--band-text:#e8f0e0;--band-accent:#f0c040');
  assert.ok(!band.classList.contains('has-pic'));
  assert.strictEqual(band.querySelector('.band-pic'), null);
  assert.ok(doc.querySelector('.card > .root'), 'below the band nothing changes: the folder line, the status, the buttons');
});

test('a card with no look: the same band, no inline colour (Home\'s own colours)', () => {
  const doc = one(card());
  const band = doc.querySelector('.card > .band');
  assert.ok(band);
  assert.strictEqual(band.getAttribute('style'), null);
  assert.strictEqual(band.querySelector('.label').textContent, 'viral');
});

test('the hex guard: only #rrggbb is drawn; anything else leaves that colour to Home', () => {
  assert.strictEqual(D.hexOf('#11360C'), '#11360c');
  for (const bad of ['red', '#fff', '#11360c;background:url(x)', 'url(x)', ' #11360c', '#11360c ', null, undefined, 17, {}, '#gggggg']) {
    assert.strictEqual(D.hexOf(bad), null, String(bad));
  }
  const doc = one(card({ look: { bg: 'red', text: '#e8f0e0', accent: '#f0c040;color:red', darkness: 0.5 } }));
  assert.strictEqual(doc.querySelector('.band').getAttribute('style'), '--band-text:#e8f0e0');
  const none = one(card({ look: { bg: 'x', text: null, accent: 5 } }));
  assert.strictEqual(none.querySelector('.band').getAttribute('style'), null);
  assert.strictEqual(one(card({ look: 'not an object' })).querySelector('.band').getAttribute('style'), null);
});

// D3 (Ricardo, 2026-12-19, after the first PNG; replaces the picture part of D2): the band is the plain app colour, and the still
// moves to the card's BODY, under the project's veil. PR #289 Dexter 1 and 2, Miguel Y1 and Y2 still hold: no media element in the page.
// The body holds a canvas, painted from ONE still that the page decoded off the DOM, once per picture (its key: path + mtime + size),
// and then let go of. So a video never plays, a GIF, WebP or SVG never animates, and a push never loads the media again.
const IMG = { kind: 'image', url: 'file:///C:/p/viral/dev/.claude-custom/background.png?v=2026-12-01', key: 'file:///C:/p/viral/dev/.claude-custom/background.png?v=2026-12-01|1766140000000|5120' };
const VID = { kind: 'video', url: 'file:///C:/p/viral/dev/.claude-custom/background.mp4', key: 'file:///C:/p/viral/dev/.claude-custom/background.mp4|1766140000000|204800' };

test('D3, a picture card: the band stays plain; the still is a canvas layer behind the body, under the veil; no media, no URL', () => {
  for (const picture of [IMG, VID]) {
    const html = D.cardsHtml(payload([card({ look: { ...LOOK, picture } })]));
    const doc = new JSDOM(`<div id="cards">${html}</div>`).window.document;
    const c = doc.querySelector('.card');
    const band = c.querySelector('.band');
    assert.strictEqual(band.getAttribute('style'), '--band-bg:#11360c;--band-text:#e8f0e0;--band-accent:#f0c040', 'the band: its colours only');
    assert.strictEqual(band.querySelector('canvas'), null, 'no picture in the band');
    assert.ok(!band.classList.contains('has-pic'));
    assert.ok(c.classList.contains('has-pic'), picture.kind);
    assert.match(c.getAttribute('style'), /^--card-bg:#11360c;--card-text:#e8f0e0;--card-dark:0\.6;--card-ok:#[0-9a-f]{6};--card-accent:#[0-9a-f]{6};--card-bad:#[0-9a-f]{6}$/,
      'the body\'s veil, its words, and its status colours');
    const layer = c.querySelector(':scope > .card-pic');
    assert.ok(layer);
    assert.strictEqual(c.children[1], layer, 'right after the band, before the body\'s words');
    assert.strictEqual(layer.getAttribute('aria-hidden'), 'true');
    const still = layer.querySelector('canvas.still');
    assert.strictEqual(still.getAttribute('data-still'), picture.key);
    assert.ok(c.querySelector(':scope > .root'), 'the body\'s words are where they were');
    assert.strictEqual(doc.querySelector('img, video'), null, 'no media element in the card');
    assert.doesNotMatch(html, /file:\/\/\/C:\/p\/viral\/dev\/\.claude-custom\/background\.[a-z]+(\?v=[^|"]*)?"/, 'the URL is not a src anywhere');
  }
});

test('D3, Q8: a card with no picture keeps today\'s dark Home body: no layer, no body colours', () => {
  const doc = one(card({ look: LOOK }));
  const c = doc.querySelector('.card');
  assert.strictEqual(c.querySelector('.card-pic'), null);
  assert.ok(!c.classList.contains('has-pic'));
  assert.strictEqual(c.getAttribute('style'), null);
});

test('a picture with no usable key is keyed by its URL (still one decode per picture)', () => {
  const doc = one(card({ look: { ...LOOK, picture: { kind: 'image', url: 'file:///C:/a.png' } } }));
  assert.strictEqual(doc.querySelector('canvas.still').getAttribute('data-still'), 'file:///C:/a.png');
  const long = one(card({ look: { ...LOOK, picture: { kind: 'image', url: 'file:///C:/a.png', key: 'k'.repeat(5000) } } }));
  assert.strictEqual(long.querySelector('canvas.still').getAttribute('data-still'), 'file:///C:/a.png');
});

test('a light look with a picture: the card says so, so its veil is white as the window\'s; the band never carries it', () => {
  const doc = one(card({ look: { ...LOOK, light: true, picture: { kind: 'image', url: 'file:///C:/a.png' } } }));
  assert.ok(doc.querySelector('.card').classList.contains('pic-light'));
  assert.ok(!doc.querySelector('.band').classList.contains('light'));
  assert.ok(!one(card({ look: { ...LOOK, light: true } })).querySelector('.card').classList.contains('pic-light'), 'no picture: no veil');
});

test('a picture is drawn only from a file:/// URL of a known kind; a darkness out of range is not drawn (the CSS default)', () => {
  for (const picture of [{ kind: 'image', url: 'https://x/y.png' }, { kind: 'image', url: 'javascript:alert(1)' }, { kind: 'image', url: '' },
    { kind: 'audio', url: 'file:///C:/a.png' }, { kind: 'image' }, 'file:///C:/a.png']) {
    const doc = one(card({ look: { ...LOOK, picture } }));
    assert.strictEqual(doc.querySelector('.card-pic'), null, JSON.stringify(picture));
    assert.ok(!doc.querySelector('.card').classList.contains('has-pic'));
  }
  for (const darkness of [null, '0.5', -0.1, 1.2, NaN]) {
    const doc = one(card({ look: { ...LOOK, darkness, picture: { kind: 'image', url: 'file:///C:/a.png' } } }));
    assert.doesNotMatch(doc.querySelector('.card').getAttribute('style'), /--card-dark/, String(darkness));
    assert.ok(doc.querySelector('.card-pic canvas.still'), 'the picture still shows');
  }
  const odd = one(card({ look: { bg: 'red', text: 5, darkness: 0.2, picture: { kind: 'image', url: 'file:///C:/a.png' } } }));
  assert.match(odd.querySelector('.card').getAttribute('style'), /^--card-dark:0\.2;--card-ok:/, 'a colour that is not #rrggbb is not drawn');
});

test('a picture key is escaped into its attribute', () => {
  const html = D.cardsHtml(payload([card({ look: { ...LOOK, picture: { kind: 'image', url: 'file:///C:/a.png', key: 'k"><script>x</script>' } } })]));
  assert.doesNotMatch(html, /<script>/);
  assert.match(html, /data-still="k&quot;&gt;&lt;script&gt;x&lt;\/script&gt;"/);
});

// PR #289 Miguel Y1 and G2 (D3 review): a still is sized to what a card body needs, not more: the body is about 330 x 160 CSS px, so
// the still is the source cropped to fill STILL_W x STILL_H (cover, centred), never enlarged. At most 400 x 250 x 4 = 400 KB.
test('stillBox: the source cropped (cover, centred) to fill STILL_W x STILL_H, never enlarged; at most 400 KB a still', () => {
  assert.deepStrictEqual([D.STILL_W, D.STILL_H], [400, 250]);
  assert.deepStrictEqual(D.stillBox(1920, 1080), { sx: 96, sy: 0, sw: 1728, sh: 1080, w: 400, h: 250 });
  assert.deepStrictEqual(D.stillBox(1080, 1920), { sx: 0, sy: 622.5, sw: 1080, sh: 675, w: 400, h: 250 });
  assert.deepStrictEqual(D.stillBox(4000, 4000), { sx: 0, sy: 750, sw: 4000, sh: 2500, w: 400, h: 250 });
  assert.deepStrictEqual(D.stillBox(300, 150), { sx: 0, sy: 0, sw: 300, sh: 150, w: 300, h: 150 }, 'smaller than the box: whole, not enlarged');
  assert.deepStrictEqual(D.stillBox(64, 36), { sx: 0, sy: 0, sw: 64, sh: 36, w: 64, h: 36 });
  for (const [w, h] of [[1920, 1080], [1080, 1920], [100, 40000], [40000, 100], [1, 1]]) {
    const b = D.stillBox(w, h);
    assert.ok(b.w >= 1 && b.h >= 1 && b.w * b.h * 4 <= 400 * 1000, `${w}x${h}: ${b.w}x${b.h}`);
  }
});

// A media element made off the DOM, that the test drives: its listeners, its src, its load() and its time are all seen
function fakeMedia(tag) {
  const on = new Map();
  const m = {
    tag, attrs: {}, loads: 0, currentTime: 0, videoWidth: 1920, videoHeight: 1080, naturalWidth: 300, naturalHeight: 150, muted: false,
    addEventListener: (t, f) => on.set(t, (on.get(t) || []).concat(f)),
    removeEventListener: (t, f) => on.set(t, (on.get(t) || []).filter((g) => g !== f)),
    fire: (t) => { for (const f of on.get(t) || []) f(); },
    listening: () => [...on.values()].reduce((n, fs) => n + fs.length, 0),
    setAttribute: (k, v) => { m.attrs[k] = String(v); },
    removeAttribute: (k) => { delete m.attrs[k]; },
    load: () => { m.loads += 1; },
  };
  Object.defineProperty(m, 'src', { get: () => m.attrs.src || '', set: (v) => { m.attrs.src = String(v); } });
  return m;
}
function fakeDoc() {
  const made = [];
  const draws = [];
  return {
    made, draws,
    createElement: (tag) => {
      if (tag === 'canvas') { const c = { tag, width: 0, height: 0, getContext: () => ({ drawImage: (...a) => draws.push(a) }) }; made.push(c); return c; }
      const m = fakeMedia(tag); made.push(m); return m;
    },
  };
}

test('loadStill, a video: loaded off the DOM, seeked to STILL_AT, ONE whole frame drawn, then the media is let go (no src, load(), no listeners)', async () => {
  const doc = fakeDoc();
  let starts = 0;
  const p = D.loadStill(doc, { kind: 'video', url: 'file:///C:/v.webm' }, { onLoadStart: () => { starts += 1; }, timeoutMs: 5000 });
  const v = doc.made.find((m) => m.tag === 'video');
  assert.ok(v.muted);
  assert.strictEqual(v.attrs.src, 'file:///C:/v.webm');
  v.fire('loadstart');
  v.fire('loadeddata');
  assert.strictEqual(v.currentTime, D.STILL_AT);
  assert.strictEqual(doc.draws.length, 0, 'nothing drawn before the seek lands');
  v.fire('seeked');
  const still = await p;
  assert.strictEqual(still.tag, 'canvas');
  assert.deepStrictEqual([still.width, still.height], [400, 250]);
  assert.deepStrictEqual(doc.draws, [[v, 96, 0, 1728, 1080, 0, 0, 400, 250]]);
  assert.strictEqual(starts, 1);
  assert.strictEqual(v.attrs.src, undefined, 'the src is removed');
  assert.strictEqual(v.loads, 1, 'load() with no src lets the decoder go');
  assert.strictEqual(v.listening(), 0, 'no listener is left');
  v.fire('seeked');
  assert.strictEqual(doc.draws.length, 1, 'a late event draws nothing');
});

test('loadStill, a picture (a GIF, WebP or SVG too): its first frame drawn once, then its src removed', async () => {
  const doc = fakeDoc();
  const p = D.loadStill(doc, { kind: 'image', url: 'file:///C:/a.gif' }, { timeoutMs: 5000 });
  const img = doc.made.find((m) => m.tag === 'img');
  assert.strictEqual(img.attrs.src, 'file:///C:/a.gif');
  img.fire('load');
  const still = await p;
  assert.deepStrictEqual([still.width, still.height], [300, 150]);
  assert.deepStrictEqual(doc.draws, [[img, 0, 0, 300, 150, 0, 0, 300, 150]]);
  assert.strictEqual(img.attrs.src, undefined);
  assert.strictEqual(img.listening(), 0);
});

test('loadStill: an error or no answer in time gives no still, and the media is let go all the same', async () => {
  const doc = fakeDoc();
  const p = D.loadStill(doc, { kind: 'video', url: 'file:///C:/v.webm' }, { timeoutMs: 5000 });
  const v = doc.made.find((m) => m.tag === 'video');
  v.fire('error');
  assert.strictEqual(await p, null);
  assert.strictEqual(v.attrs.src, undefined);
  assert.strictEqual(v.listening(), 0);
  const slow = fakeDoc();
  const q = D.loadStill(slow, { kind: 'image', url: 'file:///C:/a.png' }, { timeoutMs: 20 });
  assert.strictEqual(await q, null);
  assert.strictEqual(slow.made.find((m) => m.tag === 'img').attrs.src, undefined);
  const flat = fakeDoc();
  flat.createElement = ((make) => (tag) => { const m = make(tag); if (tag === 'canvas') m.getContext = () => null; return m; })(flat.createElement);
  const r = D.loadStill(flat, { kind: 'image', url: 'file:///C:/a.png' }, { timeoutMs: 5000 });
  flat.made.find((m) => m.tag === 'img').fire('load');
  assert.strictEqual(await r, null, 'no 2D context: no still');
});

// The page: a push redraws the cards, but a still is decoded ONCE per picture: three pushes, a filter that hides the card and one that
// shows it again all reuse it. The live page never holds an <img> or a <video>.
function livePage() {
  const html = fs.readFileSync(path.join(__dirname, '..', 'app', 'home.html'), 'utf8').replace(/<script[^>]*><\/script>/g, '');
  const dom = new JSDOM(html, { runScripts: 'outside-only' });
  const page = { dom, onModel: null, loads: [], paints: [], acts: [] };
  dom.window.eval(fs.readFileSync(path.join(__dirname, '..', 'app', 'home-display.js'), 'utf8'));
  dom.window.HTMLCanvasElement.prototype.getContext = function getContext() { const cv = this; return { drawImage: (src) => page.paints.push([cv, src]) }; };
  dom.window.home = { onModel: (fn) => { page.onModel = fn; }, act: (a) => { page.acts.push(a); return Promise.resolve({ ok: true }); } };
  const master = (key) => ({ master: key, width: 640, height: 360 });
  page.answer = (v) => { page.next = v; };
  dom.window.homeDisplay.start(dom.window.document, dom.window.home, {
    loadStill: (d, pic) => { page.loads.push(pic.key); return Promise.resolve(page.next === undefined ? master(pic.key) : page.next); },
  });
  return page;
}
const tick = () => new Promise((r) => setTimeout(r, 0));

test('the page decodes each still once: three pushes and a filter clear reuse it; a changed file is a new still', async () => {
  const p = livePage();
  const doc = p.dom.window.document;
  const other = { ...IMG, key: 'file:///C:/q/dev/.claude-custom/background.png|1|2' };
  const two = (over = {}) => payload([card({ look: { ...LOOK, picture: VID }, ...over }), card({ key: 'c:\\q', root: 'C:\\q', label: 'q', look: { ...LOOK, picture: other } })]);
  p.onModel(two());
  await tick();
  assert.deepStrictEqual(p.loads, [VID.key, other.key]);
  const painted = [...doc.querySelectorAll('.card-pic canvas.still')];
  assert.strictEqual(painted.length, 2);
  for (const cv of painted) {
    assert.strictEqual(cv.getAttribute('data-painted'), '1');
    assert.deepStrictEqual([cv.width, cv.height], [640, 360], 'the canvas takes the still\'s own size; CSS cover fits it to the body');
  }
  assert.strictEqual(doc.getElementById('cards').getAttribute('data-still-bytes'), String(2 * 640 * 360 * 4), 'the kept stills\' bytes, for the memory probe');
  {
  }
  assert.deepStrictEqual(p.paints.map(([cv, src]) => [cv.getAttribute('data-still'), src.master]), [[VID.key, VID.key], [other.key, other.key]]);
  for (let i = 0; i < 3; i++) { p.onModel(two({ state: i % 2 ? 'open' : 'closed' })); await tick(); }
  p.onModel(payload([card({ key: 'c:\\q', root: 'C:\\q', label: 'q', look: { ...LOOK, picture: other } })]));   // a filter hides one
  await tick();
  p.onModel(two());                                                                                                  // and clears
  await tick();
  assert.deepStrictEqual(p.loads, [VID.key, other.key], 'still one decode per picture');
  for (const cv of doc.querySelectorAll('canvas.still')) {
    assert.strictEqual(cv.getAttribute('data-painted'), '1');
    assert.strictEqual(cv.getAttribute('data-decodes'), '1');
  }
  assert.strictEqual(doc.querySelector('#cards img, #cards video'), null, 'no media element in the page');
  p.onModel(payload([card({ look: { ...LOOK, picture: { ...VID, key: `${VID.url}|1766149999999|204801` } } })]));
  await tick();
  assert.strictEqual(p.loads.length, 3, 'a new mtime or size is a new still');
});

test('the page: a card whose body grows (its New lane form opens) keeps its still, repainted from the kept one, never decoded again', async () => {
  const p = livePage();
  const doc = p.dom.window.document;
  const c = card({ actions: ['open', 'new-lane'], look: { ...LOOK, picture: VID } });
  p.onModel(payload([c]));
  await tick();
  doc.querySelector('[data-act="new-lane"]').click();
  await tick();
  assert.ok(doc.querySelector('.lane-form'), 'the form is open: the body is taller');
  let still = doc.querySelector('.card-pic canvas.still');
  assert.strictEqual(still.getAttribute('data-painted'), '1');
  p.onModel(payload([{ ...c, state: 'open', look: { ...LOOK, darkness: 0.3, picture: VID } }]));   // a push while the form is open
  await tick();
  const kept = doc.querySelector('.card');
  assert.ok(kept.querySelector('.lane-form'), 'the form (and its card) is kept');
  still = kept.querySelector('.card-pic canvas.still');
  assert.strictEqual(still.getAttribute('data-painted'), '1');
  assert.ok(kept.classList.contains('has-pic'));
  assert.match(kept.getAttribute('style'), /--card-dark:0\.3;/, 'the kept card follows the push\'s veil');
  assert.deepStrictEqual(p.loads, [VID.key], 'one decode');
});

test('the page: a still that cannot be made leaves the card Home\'s dark body (no veil over nothing), and is not tried again per push', async () => {
  const p = livePage();
  const doc = p.dom.window.document;
  p.answer(null);
  p.onModel(payload([card({ look: { ...LOOK, picture: IMG } })]));
  await tick();
  const c = doc.querySelector('.card');
  assert.ok(!c.classList.contains('has-pic'));
  assert.strictEqual(c.querySelector('canvas.still').getAttribute('data-painted'), 'none');
  p.onModel(payload([card({ state: 'open', actions: ['go-to'], look: { ...LOOK, picture: IMG } })]));
  await tick();
  assert.strictEqual(p.loads.length, 1);
  assert.ok(!doc.querySelector('.card').classList.contains('has-pic'));
});

// Miguel Y1 (D3 review): a still whose card is shown is never dropped, however many cards are shown (Home shows 50 recents, plus the
// open and pinned ones). Only stills whose card is not shown are dropped, the oldest first, past STILL_SPARE_BYTES.
const manyCards = (n, from = 0) => Array.from({ length: n }, (_, i) => card({ key: `k${from + i}`, root: `C:\\p${from + i}`, label: `p${from + i}`,
  look: { ...LOOK, picture: { kind: 'image', url: `file:///C:/p${from + i}.png`, key: `p${from + i}` } } }));

test('the page never drops a shown card\'s still: 40 picture cards, two more pushes, still 40 decodes', async () => {
  const p = livePage();
  const forty = manyCards(40);
  for (let i = 0; i < 3; i++) { p.onModel(payload(forty)); await tick(); }
  assert.strictEqual(p.loads.length, 40);
  assert.strictEqual(new Set(p.loads).size, 40);
  for (const cv of p.dom.window.document.querySelectorAll('canvas.still')) assert.strictEqual(cv.getAttribute('data-painted'), '1');
});

test('the page drops only stills no shown card wants, the oldest first, past STILL_SPARE_BYTES', async () => {
  const p = livePage();
  const each = 640 * 360 * 4;                                    // the test's still
  const keep = Math.floor(D.STILL_SPARE_BYTES / each);
  const all = manyCards(keep + 6);
  p.onModel(payload(all));
  await tick();
  p.onModel(payload([all[all.length - 1]]));                    // every other card hidden
  await tick();
  const bytes = Number(p.dom.window.document.getElementById('cards').getAttribute('data-still-bytes'));
  assert.ok(bytes <= D.STILL_SPARE_BYTES + each, `kept ${bytes} bytes`);
  p.onModel(payload(all));                                       // shown again
  await tick();
  assert.strictEqual(p.loads.length, all.length + 5, 'the 5 oldest hidden stills were dropped and made again; the rest were kept');
  assert.deepStrictEqual(p.loads.slice(all.length), ['p0', 'p1', 'p2', 'p3', 'p4']);
});

// Miguel Y2 (D3 review): on a picture card the status colours (open, needs you, danger, the question, a blocked cleanup line) read on
// the card's veil, at least 4.5:1 against the veil colour (the app colour mixed a quarter into black, or into white for a light look):
// Home's own colour, pushed toward the project's text colour (then black or white) only as far as it needs.
const hexRgb = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
const lin = (c) => { const v = c / 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; };
const lum = (h) => { const [r, g, b] = hexRgb(h).map(lin); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
const ratio = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((m, n) => n - m); return (x + 0.05) / (y + 0.05); };
const veilOf = (bg, light) => `#${hexRgb(bg).map((c) => Math.round(c * 0.25 + (light ? 255 : 0) * 0.75).toString(16).padStart(2, '0')).join('')}`;
const statusOf = (c) => Object.fromEntries(['ok', 'accent', 'bad'].map((k) => [k, new RegExp(`--card-${k}:(#[0-9a-f]{6})`).exec(c.getAttribute('style'))[1]]));

test('Y2: a picture card\'s status colours read on its veil (4.5:1 at least): a light look gets darker ones, a dark look keeps Home\'s where they pass', () => {
  const looks = [
    { bg: '#f2efe6', text: '#2a2620', light: true },
    { bg: '#ffffff', text: '#111111', light: true },
    { bg: '#11360c', text: '#e8f0e0', light: false },
    { bg: '#3a1020', text: '#f5e6ea', light: false },
    { bg: '#7a7a7a', text: '#ffffff', light: false },
    { bg: '#f2efe6', text: null, light: true },
  ];
  for (const l of looks) {
    const c = one(card({ look: { ...l, accent: '#123456', darkness: 0.5, picture: IMG } })).querySelector('.card');
    const veil = veilOf(l.bg, l.light);
    for (const [k, v] of Object.entries(statusOf(c))) assert.ok(ratio(v, veil) >= 4.5, `${JSON.stringify(l)} ${k} ${v} on ${veil}: ${ratio(v, veil).toFixed(2)}`);
  }
  const dark = statusOf(one(card({ look: { ...LOOK, picture: IMG } })).querySelector('.card'));
  assert.deepStrictEqual(dark, { ok: D.HOME_STATUS.ok, accent: D.HOME_STATUS.accent, bad: D.HOME_STATUS.bad }, 'already readable: Home\'s own');
  const light = statusOf(one(card({ look: { ...looks[0], picture: IMG } })).querySelector('.card'));
  assert.notStrictEqual(light.ok, D.HOME_STATUS.ok, 'on a light veil Home\'s green fails, so it is moved');
  assert.strictEqual(one(card({ look: LOOK })).querySelector('.card').getAttribute('style'), null, 'no picture: no status colours (Q8)');
});

test('Y2: the page\'s copy of Home\'s status colours is home.html\'s own', () => {
  const css = fs.readFileSync(path.join(__dirname, '..', 'app', 'home.html'), 'utf8');
  for (const k of ['ok', 'accent', 'bad', 'bg']) assert.match(css, new RegExp(`--${k}: ${D.HOME_STATUS[k]};`), k);
});

// D3 and Q7 (Claude's reading, for Ricardo to check): on a picture card the body's words take the project's text colour (a dim mix for
// the path, "used" and the note), and its buttons and lane chips a background that reads on the veil. "needs you" keeps Home's amber.
test('home.html, D3: the still layer sits behind the body, takes no click, fills the card (cover); picture cards\' words and buttons read on it', () => {
  const css = fs.readFileSync(path.join(__dirname, '..', 'app', 'home.html'), 'utf8');
  const rule = (sel) => { const m = new RegExp(`(^|\\n)\\s*${sel.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*\\{([^}]*)\\}`).exec(css); return m ? m[2] : null; };
  assert.match(rule('.card .card-pic'), /position: absolute; inset: 0;.*pointer-events: none/s);
  assert.match(rule('.card .card-pic .still'), /width: 100%; height: 100%; object-fit: cover/);
  assert.match(rule('.card .card-pic::after'), /color-mix\(in srgb, var\(--card-bg, var\(--bg\)\) 25%, #000\); opacity: var\(--card-dark, 0\.5\)/);
  assert.match(rule('.card.pic-light .card-pic::after'), /color-mix\(in srgb, var\(--card-bg, var\(--bg\)\) 25%, #fff\)/);
  assert.match(rule('.card:not(.has-pic) .card-pic'), /display: none/);
  assert.match(rule('.card.has-pic > :not(.card-pic)'), /position: relative; z-index: 1/);
  assert.match(rule('.card.has-pic'), /color: var\(--card-text, var\(--text\)\)/);
  assert.match(rule('.card.has-pic .root, .card.has-pic .used, .card.has-pic .card-note'), /color-mix\(in srgb, var\(--card-text, var\(--text\)\) 70%, transparent\)/);
  assert.match(rule('.card.has-pic button'), /background: color-mix\(in srgb, var\(--card-bg, var\(--bg\)\) 60%, transparent\);.*border-color: color-mix\(in srgb, var\(--card-text, var\(--text\)\) 35%, transparent\)/s);
  assert.match(rule('.card.has-pic .lane.needs'), /border-color: var\(--card-accent, var\(--accent\)\); color: var\(--card-accent, var\(--accent\)\)/, 'a lane that needs you: amber that reads (Y2)');
  assert.match(rule('.card.has-pic button.danger'), /border-color: var\(--card-bad, var\(--bad\)\); color: var\(--card-bad, var\(--bad\)\)/);
  assert.match(rule('.card.has-pic.open .state, .card.has-pic .cleanup-line.removed'), /color: var\(--card-ok, var\(--ok\)\)/);
  assert.match(rule('.card.has-pic.needs .state, .card.has-pic .confirm .question, .card.has-pic .cleanup-line.blocked'), /color: var\(--card-accent, var\(--accent\)\)/);
  // Miguel G1: keyboard focus on a picture card is its own clear ring, in the project's text colour
  assert.match(rule('.card.has-pic button:focus-visible'), /outline: 2px solid var\(--card-text, var\(--text\)\); outline-offset: 1px/);
  assert.match(rule('.card.needs'), /border-color: var\(--accent\)/, 'the "needs you" border is untouched');
  assert.strictEqual(rule('.card .band-pic'), null, 'no picture rule left on the band');
  assert.doesNotMatch(css, /\.band\.has-pic/);
  assert.doesNotMatch(css, /band shows its project's own picture/, 'Miguel G3: the CSP comment says D3, not D2');
  assert.match(css, /a card's body shows a still of its project's own picture or video \(2026-12-19 D3\)/);
});

test('home.html: the CSP lets the page load a picture or a video from a file: URL, and nothing wider', () => {
  const html = fs.readFileSync(path.join(__dirname, '..', 'app', 'home.html'), 'utf8');
  const csp = /Content-Security-Policy" content="([^"]*)"/.exec(html)[1];
  assert.strictEqual(csp, "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self'; media-src 'self'");
  assert.match(html, /\.band\s*\{/, 'the band is styled');
});

test('Miguel S4: the page\'s darkness cap is the host\'s (a plain page script cannot require host/look.js, so this pins the copy)', () => {
  assert.strictEqual(D.MAX_DARKNESS, require('../host/look').MAX_DARKNESS);
});
