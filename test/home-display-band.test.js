'use strict';
/**
 * app/home-display.js, the card's colour band (decided 2026-12-19: D1 a band across the card's head in the project's app colour, its
 * name in the text colour, a 3 px line in the accent colour; D2 a still picture of the project's own background in the band, under
 * its veil). Every colour is drawn inline only when it is #rrggbb; anything else leaves Home's own colour. A video never plays: the band
 * holds a canvas painted from one still (PR #289 Dexter 1 and 2).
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

// PR #289 Dexter 1 and 2, Miguel Y1 and Y2: the band never holds a media element. It holds a canvas, painted from ONE still that the
// page decoded off the DOM, once per picture (its key: path + mtime + size), and then let go of. So a video never plays, a GIF, WebP or
// SVG never animates, and a push never loads the media again.
const IMG = { kind: 'image', url: 'file:///C:/p/viral/dev/.claude-custom/background.png?v=2026-12-01', key: 'file:///C:/p/viral/dev/.claude-custom/background.png?v=2026-12-01|1766140000000|5120' };
const VID = { kind: 'video', url: 'file:///C:/p/viral/dev/.claude-custom/background.mp4', key: 'file:///C:/p/viral/dev/.claude-custom/background.mp4|1766140000000|204800' };

test('a picture: a canvas for its still in the band, under the veil at the look\'s darkness; no media element, no URL in the page', () => {
  for (const picture of [IMG, VID]) {
    const html = D.cardsHtml(payload([card({ look: { ...LOOK, picture } })]));
    const doc = new JSDOM(`<div id="cards">${html}</div>`).window.document;
    const band = doc.querySelector('.band');
    assert.ok(band.classList.contains('has-pic'));
    assert.match(band.getAttribute('style'), /--band-dark:0\.6$/);
    const pic = band.querySelector('canvas.band-pic');
    assert.ok(pic, picture.kind);
    assert.strictEqual(pic.getAttribute('data-still'), picture.key);
    assert.strictEqual(pic.getAttribute('width'), String(D.STILL_W));
    assert.strictEqual(pic.getAttribute('height'), String(D.STILL_H));
    assert.strictEqual(pic.getAttribute('aria-hidden'), 'true');
    assert.strictEqual(doc.querySelector('img, video'), null, 'no media element in the card');
    assert.doesNotMatch(html, /file:\/\/\/C:\/p\/viral\/dev\/\.claude-custom\/background\.[a-z]+(\?v=[^|"]*)?"/, 'the URL is not a src anywhere');
  }
});

test('a picture with no usable key is keyed by its URL (still one decode per picture)', () => {
  const doc = one(card({ look: { ...LOOK, picture: { kind: 'image', url: 'file:///C:/a.png' } } }));
  assert.strictEqual(doc.querySelector('canvas.band-pic').getAttribute('data-still'), 'file:///C:/a.png');
  const long = one(card({ look: { ...LOOK, picture: { kind: 'image', url: 'file:///C:/a.png', key: 'k'.repeat(5000) } } }));
  assert.strictEqual(long.querySelector('canvas.band-pic').getAttribute('data-still'), 'file:///C:/a.png');
});

test('a light look: the band says so, so its veil is white as the window\'s', () => {
  const doc = one(card({ look: { ...LOOK, light: true, picture: { kind: 'image', url: 'file:///C:/a.png' } } }));
  assert.ok(doc.querySelector('.band').classList.contains('light'));
  assert.ok(!one(card({ look: LOOK })).querySelector('.band').classList.contains('light'));
});

test('a picture is drawn only from a file:/// URL of a known kind; a darkness out of range is not drawn (the CSS default)', () => {
  for (const picture of [{ kind: 'image', url: 'https://x/y.png' }, { kind: 'image', url: 'javascript:alert(1)' }, { kind: 'image', url: '' },
    { kind: 'audio', url: 'file:///C:/a.png' }, { kind: 'image' }, 'file:///C:/a.png']) {
    const doc = one(card({ look: { ...LOOK, picture } }));
    assert.strictEqual(doc.querySelector('.band-pic'), null, JSON.stringify(picture));
    assert.ok(!doc.querySelector('.band').classList.contains('has-pic'));
  }
  for (const darkness of [null, '0.5', -0.1, 1.2, NaN]) {
    const doc = one(card({ look: { ...LOOK, darkness, picture: { kind: 'image', url: 'file:///C:/a.png' } } }));
    assert.doesNotMatch(doc.querySelector('.band').getAttribute('style'), /--band-dark/, String(darkness));
    assert.ok(doc.querySelector('.band-pic'), 'the picture still shows');
  }
});

test('a picture key is escaped into its attribute', () => {
  const html = D.cardsHtml(payload([card({ look: { ...LOOK, picture: { kind: 'image', url: 'file:///C:/a.png', key: 'k"><script>x</script>' } } })]));
  assert.doesNotMatch(html, /<script>/);
  assert.match(html, /data-still="k&quot;&gt;&lt;script&gt;x&lt;\/script&gt;"/);
});

test('coverRect: the source fills the still, centred, its shape kept (the band\'s object-fit: cover)', () => {
  assert.deepStrictEqual(D.coverRect(1920, 1080, 640, 80), [0, -140, 640, 360]);
  assert.deepStrictEqual(D.coverRect(100, 100, 640, 80), [0, -280, 640, 640]);
  assert.deepStrictEqual(D.coverRect(6400, 400, 640, 80), [-320, 0, 1280, 80]);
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

test('loadStill, a video: loaded off the DOM, seeked to STILL_AT, ONE frame drawn, then the media is let go (no src, load(), no listeners)', async () => {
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
  assert.strictEqual(still.width, D.STILL_W);
  assert.strictEqual(still.height, D.STILL_H);
  assert.deepStrictEqual(doc.draws, [[v, ...D.coverRect(1920, 1080, D.STILL_W, D.STILL_H)]]);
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
  assert.ok(still);
  assert.deepStrictEqual(doc.draws, [[img, ...D.coverRect(300, 150, D.STILL_W, D.STILL_H)]]);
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
  const page = { dom, onModel: null, loads: [], paints: [] };
  dom.window.eval(fs.readFileSync(path.join(__dirname, '..', 'app', 'home-display.js'), 'utf8'));
  dom.window.HTMLCanvasElement.prototype.getContext = function getContext() { const cv = this; return { drawImage: (src) => page.paints.push([cv, src]) }; };
  dom.window.home = { onModel: (fn) => { page.onModel = fn; }, act: () => Promise.resolve({ ok: true }) };
  const master = (key) => ({ master: key });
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
  const painted = [...doc.querySelectorAll('canvas.band-pic')];
  assert.strictEqual(painted.length, 2);
  for (const cv of painted) assert.strictEqual(cv.getAttribute('data-painted'), '1');
  assert.deepStrictEqual(p.paints.map(([cv, src]) => [cv.getAttribute('data-still'), src.master]), [[VID.key, VID.key], [other.key, other.key]]);
  for (let i = 0; i < 3; i++) { p.onModel(two({ state: i % 2 ? 'open' : 'closed' })); await tick(); }
  p.onModel(payload([card({ key: 'c:\\q', root: 'C:\\q', label: 'q', look: { ...LOOK, picture: other } })]));   // a filter hides one
  await tick();
  p.onModel(two());                                                                                                  // and clears
  await tick();
  assert.deepStrictEqual(p.loads, [VID.key, other.key], 'still one decode per picture');
  for (const cv of doc.querySelectorAll('canvas.band-pic')) {
    assert.strictEqual(cv.getAttribute('data-painted'), '1');
    assert.strictEqual(cv.getAttribute('data-decodes'), '1');
  }
  assert.strictEqual(doc.querySelector('#cards img, #cards video'), null, 'no media element in the page');
  p.onModel(payload([card({ look: { ...LOOK, picture: { ...VID, key: `${VID.url}|1766149999999|204801` } } })]));
  await tick();
  assert.strictEqual(p.loads.length, 3, 'a new mtime or size is a new still');
});

test('the page: a still that cannot be made leaves the band its colour (no veil over nothing), and is not tried again per push', async () => {
  const p = livePage();
  const doc = p.dom.window.document;
  p.answer(null);
  p.onModel(payload([card({ look: { ...LOOK, picture: IMG } })]));
  await tick();
  const band = doc.querySelector('.band');
  assert.ok(!band.classList.contains('has-pic'));
  assert.strictEqual(band.querySelector('canvas.band-pic').getAttribute('data-painted'), 'none');
  p.onModel(payload([card({ state: 'open', actions: ['go-to'], look: { ...LOOK, picture: IMG } })]));
  await tick();
  assert.strictEqual(p.loads.length, 1);
  assert.ok(!doc.querySelector('.band').classList.contains('has-pic'));
});

test('the page keeps at most MAX_STILLS stills; the oldest goes first', async () => {
  const p = livePage();
  const many = Array.from({ length: D.MAX_STILLS + 1 }, (_, i) => card({ key: `k${i}`, root: `C:\\p${i}`, label: `p${i}`,
    look: { ...LOOK, picture: { kind: 'image', url: `file:///C:/p${i}.png`, key: `p${i}` } } }));
  p.onModel(payload(many));
  await tick();
  p.onModel(payload([many[0]]));
  await tick();
  assert.strictEqual(p.loads.length, D.MAX_STILLS + 2, 'the first still was dropped, so it is made again');
  p.onModel(payload([many[D.MAX_STILLS]]));
  await tick();
  assert.strictEqual(p.loads.length, D.MAX_STILLS + 2, 'the newest is kept');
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
