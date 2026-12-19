'use strict';
/**
 * app/home-display.js, the card's colour band (decided 2026-12-19: D1 a band across the card's head in the project's app colour, its
 * name in the text colour, a 3 px line in the accent colour; D2 a still picture of the project's own background in the band, under
 * its veil). Every colour is drawn inline only when it is #rrggbb; anything else leaves Home's own colour. A video never plays.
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

test('a picture: the image in the band under the veil at the look\'s darkness; never a second source of colour', () => {
  const url = 'file:///C:/p/viral/dev/.claude-custom/background.png?v=2026-12-01';
  const doc = one(card({ look: { ...LOOK, picture: { kind: 'image', url } } }));
  const band = doc.querySelector('.band');
  assert.ok(band.classList.contains('has-pic'));
  assert.match(band.getAttribute('style'), /--band-dark:0\.6$/);
  const pic = band.querySelector('img.band-pic');
  assert.strictEqual(pic.getAttribute('src'), url);
  assert.strictEqual(pic.getAttribute('alt'), '');
  assert.strictEqual(pic.getAttribute('aria-hidden'), 'true');
});

test('a video: ONE still frame (a paused, muted video at a fixed time), never autoplay, never a loop', () => {
  const url = 'file:///C:/p/viral/dev/.claude-custom/background.mp4';
  const doc = one(card({ look: { ...LOOK, picture: { kind: 'video', url } } }));
  const v = doc.querySelector('video.band-pic');
  assert.ok(v);
  assert.strictEqual(v.getAttribute('src'), `${url}#t=${D.STILL_AT}`);
  assert.ok(v.hasAttribute('muted'));
  assert.strictEqual(v.getAttribute('preload'), 'metadata');
  for (const never of ['autoplay', 'loop', 'controls']) assert.ok(!v.hasAttribute(never), never);
  assert.strictEqual(v.getAttribute('tabindex'), '-1');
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

test('a picture URL is escaped into its attribute', () => {
  const html = D.cardsHtml(payload([card({ look: { ...LOOK, picture: { kind: 'image', url: 'file:///C:/a"><script>x</script>.png' } } })]));
  assert.doesNotMatch(html, /<script>/);
  assert.match(html, /src="file:\/\/\/C:\/a&quot;&gt;&lt;script&gt;x&lt;\/script&gt;\.png"/);
});

// The page: a push redraws the cards, but a band's picture element whose source did not change is the SAME element (a video is not
// loaded and decoded again at every strip push: no cost per tick).
function livePage() {
  const html = fs.readFileSync(path.join(__dirname, '..', 'app', 'home.html'), 'utf8').replace(/<script[^>]*><\/script>/g, '');
  const dom = new JSDOM(html, { runScripts: 'outside-only' });
  const page = { dom, onModel: null };
  dom.window.eval(fs.readFileSync(path.join(__dirname, '..', 'app', 'home-display.js'), 'utf8'));
  dom.window.home = { onModel: (fn) => { page.onModel = fn; }, act: () => Promise.resolve({ ok: true }) };
  dom.window.homeDisplay.start(dom.window.document, dom.window.home);
  return page;
}

test('the page keeps a band\'s picture element across pushes while its source is the same; a new source replaces it', () => {
  const p = livePage();
  const doc = p.dom.window.document;
  const video = { kind: 'video', url: 'file:///C:/p/viral/dev/.claude-custom/background.mp4' };
  p.onModel(payload([card({ look: { ...LOOK, picture: video } })]));
  const first = doc.querySelector('.band-pic');
  assert.ok(first);
  p.onModel(payload([card({ state: 'open', actions: ['go-to'], look: { ...LOOK, picture: video } })]));
  assert.strictEqual(doc.querySelector('.band-pic'), first, 'the same element');
  assert.match(doc.querySelector('.state').textContent, /^open/, 'the rest of the card follows the push');
  p.onModel(payload([card({ look: { ...LOOK, picture: { kind: 'video', url: 'file:///C:/p/viral/dev/.claude-custom/background.webm' } } })]));
  assert.notStrictEqual(doc.querySelector('.band-pic'), first);
  assert.match(doc.querySelector('.band-pic').getAttribute('src'), /background\.webm#t=/);
  p.onModel(payload([card({ look: LOOK })]));
  assert.strictEqual(doc.querySelector('.band-pic'), null, 'no picture now: none kept');
});

test('home.html: the CSP lets the page load a picture or a video from a file: URL, and nothing wider', () => {
  const html = fs.readFileSync(path.join(__dirname, '..', 'app', 'home.html'), 'utf8');
  const csp = /Content-Security-Policy" content="([^"]*)"/.exec(html)[1];
  assert.strictEqual(csp, "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self'; media-src 'self'");
  assert.match(html, /\.band\s*\{/, 'the band is styled');
});
