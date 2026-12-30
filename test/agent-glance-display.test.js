'use strict';
/**
 * BACKLOG #104 (G1: the working agents' faces over the terminal in normal mode), #101 (G2: a card opens in place) and #200 (G3 C:
 * the file name on the card, its path on hover). app/agent-glance-display.js holds the decisions; renderer.js only wires them.
 * Absent is nothing: no "undefined", no "null", no guessed value on screen.
 */
const test = require('node:test');
const assert = require('node:assert');
const fc = require('fast-check');
const { JSDOM } = require('jsdom');
const G = require('../app/agent-glance-display');
const { agentStateDisplay } = require('../app/agent-state-display');
const lean = require('../app/lean-display');
const portraitMedia = require('../app/portrait-media-display');

const wordsOf = (state, detail) => agentStateDisplay.describeState(state, detail).words;
const esc = (v) => String(v).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const NOTHING = /undefined|null|NaN|\[object/;

test('fileLine: the name is the last part of the path, the path stays whole; nothing for nothing', () => {
  assert.deepStrictEqual(G.fileLine('app/model-catalog.js'), { name: 'model-catalog.js', path: 'app/model-catalog.js' });
  assert.deepStrictEqual(G.fileLine('C:\\Users\\x\\notes.md'), { name: 'notes.md', path: 'C:\\Users\\x\\notes.md' });
  assert.deepStrictEqual(G.fileLine('README.md'), { name: 'README.md', path: 'README.md' });
  for (const bad of [undefined, null, '', '   ', 0, {}, [], 'app/', 'C:\\x\\']) assert.strictEqual(G.fileLine(bad), null, JSON.stringify(bad));
});

test('cardTitle (G3 "B", Ricardo 2026-12-23): the file is in the card\'s hover only, after the cause; nothing for nothing', () => {
  assert.strictEqual(G.cardTitle('', 'app/model-catalog.js'), 'app/model-catalog.js');
  assert.strictEqual(G.cardTitle('A Bash call failed', 'app/a.js'), 'A Bash call failed · app/a.js');
  assert.strictEqual(G.cardTitle('A Bash call failed', undefined), 'A Bash call failed');
  for (const [c, f] of [['', undefined], [undefined, ''], [null, null], ['  ', '   '], ['', 'app/']]) {
    assert.strictEqual(G.cardTitle(c, f), '', JSON.stringify([c, f]));
  }
  assert.strictEqual(G.cardFileHtml, undefined, 'no file line on the card');
});

test('faceTitle: name · state · file, the file only when there is one', () => {
  assert.strictEqual(G.faceTitle('dexter', 'reading', 'app/a.js'), 'dexter · reading · app/a.js');
  assert.strictEqual(G.faceTitle('dexter', 'working', undefined), 'dexter · working');
  assert.strictEqual(G.faceTitle('dexter', '', null), 'dexter');
});

const row = (agent, state, extra = {}) => ({ agent, state, detail: state, portrait: null, ...extra });

test('glanceFaces (G1): working agents only, by name, each with its hover; more than the limit is a count', () => {
  const rows = [row('miguel', 'working', { detail: 'reading', file: 'app/a.js' }), row('dexter', 'working'), row('zed', 'sleeping'),
    row('amy', 'stressed', { cause: 'A Bash call failed' }), row('bob', 'happy')];
  const g = G.glanceFaces(rows, { wordsOf });
  assert.deepStrictEqual(g.faces.map(f => f.agent), ['dexter', 'miguel']);
  assert.deepStrictEqual(g.faces.map(f => f.title), ['dexter · working', 'miguel · reading · app/a.js']);
  assert.strictEqual(g.more, 0);
  const many = Array.from({ length: 11 }, (_, i) => row('a' + String(i).padStart(2, '0'), 'working'));
  const capped = G.glanceFaces(many, { wordsOf, limit: 8 });
  assert.strictEqual(capped.faces.length, 8);
  assert.strictEqual(capped.more, 3);
  assert.deepStrictEqual(G.glanceFaces(null, { wordsOf }), { faces: [], more: 0 });
});

test('property: glanceFaces never shows a non-working agent, never loses one, never says undefined', () => {
  const st = fc.constantFrom('working', 'sleeping', 'happy', 'stressed', 'inactive', undefined);
  const r = fc.record({ agent: fc.oneof(fc.constantFrom('amy', 'bob', 'cy', 'dee'), fc.constant(undefined), fc.constant('')), state: st,
    detail: fc.constantFrom('reading', 'writing', 'running', 'working', undefined, null),
    file: fc.constantFrom(undefined, null, '', 'app/a.js', 7) });
  fc.assert(fc.property(fc.array(r, { maxLength: 20 }), fc.integer({ min: 0, max: 10 }), (rows, limit) => {
    const g = G.glanceFaces(rows, { wordsOf, limit });
    const working = rows.filter(x => typeof x.agent === 'string' && x.agent !== '' && x.state === 'working');
    if (g.faces.length + g.more !== working.length) return false;
    if (g.faces.length > limit) return false;
    return g.faces.every(f => working.some(w => w.agent === f.agent) && !NOTHING.test(f.title));
  }));
});

test('paintGlance: the box holds one still face per working agent, each with its hover, and hides when nobody works', () => {
  const doc = new JSDOM('<div id="agents-glance" hidden></div>').window.document;
  const box = doc.getElementById('agents-glance');
  const g = G.glanceFaces([row('dexter', 'working', { file: 'app/a.js' }), row('miguel', 'working')], { wordsOf });
  G.paintGlance(doc, box, g, { images: false, lean, portraitMedia });
  assert.strictEqual(box.hidden, false);
  const faces = [...box.querySelectorAll('.glance-face')];
  assert.deepStrictEqual(faces.map(f => f.title), ['dexter · working · app/a.js', 'miguel · working']);
  assert.ok(faces.every(f => f.querySelector('.face-media')), 'each face is a portrait (here the initials placeholder)');
  assert.ok(!box.textContent.includes('dexter'), 'no words beside the faces: the name is only in the hover');
  G.paintGlance(doc, box, { faces: [], more: 0 }, { images: false, lean, portraitMedia });
  assert.strictEqual(box.hidden, true);
  assert.strictEqual(box.children.length, 0);
});

test('paintGlance: more than fit is one "+N" with its own hover; a name is text, never markup', () => {
  const doc = new JSDOM('<div id="agents-glance"></div>').window.document;
  const box = doc.getElementById('agents-glance');
  G.paintGlance(doc, box, { faces: [{ agent: '<img src=x onerror=alert(1)>', portrait: null, title: '<b>x</b>' }], more: 2 },
    { images: false, lean, portraitMedia });
  assert.strictEqual(box.querySelectorAll('img').length, 0);
  const more = box.querySelector('.glance-more');
  assert.strictEqual(more.textContent, '+2');
  assert.strictEqual(more.title, '2 more working');
});

test('cardKey: one key per card, the instance included; no two cards share one', () => {
  assert.strictEqual(G.cardKey('dexter', undefined), G.cardKey('dexter', ''));
  assert.notStrictEqual(G.cardKey('dexter', 'toolu_1'), G.cardKey('dexter', ''));
  fc.assert(fc.property(fc.string(), fc.string(), fc.string(), fc.string(), (a, i, b, j) =>
    (a === b && i === j) === (G.cardKey(a, i) === G.cardKey(b, j))));
});

const K = (a, i) => G.cardKey(a, i);

test('clickAction (G2): a click opens the card in place, a second click closes it, another card moves it', () => {
  assert.deepStrictEqual(G.clickAction({ agent: 'dexter' }, null), { open: K('dexter') });
  assert.deepStrictEqual(G.clickAction({ agent: 'dexter' }, K('dexter')), { open: null });
  assert.deepStrictEqual(G.clickAction({ agent: 'miguel' }, K('dexter')), { open: K('miguel') });
  assert.deepStrictEqual(G.clickAction({ agent: 'b', instance: 't2' }, K('b', 't1')), { open: K('b', 't2') });
  assert.strictEqual(G.clickAction({ agent: '' }, null), null);
  assert.strictEqual(G.clickAction(null, null), null);
});

test('clickAction: an Inactive card and the explainer have nothing live to show: they open the log as before', () => {
  assert.deepStrictEqual(G.clickAction({ agent: 'dexter', inactive: true }, null), { log: 'dexter' });
  assert.deepStrictEqual(G.clickAction({ agent: 'ask', explainer: true }, K('dexter')), { log: 'ask' });
});

test('escCloses: Esc closes an open card, never from inside the terminal or a text field', () => {
  assert.strictEqual(G.escCloses(K('dexter'), { key: 'Escape' }), true);
  assert.strictEqual(G.escCloses(null, { key: 'Escape' }), false);
  assert.strictEqual(G.escCloses(K('dexter'), { key: 'Enter' }), false);
  assert.strictEqual(G.escCloses(K('dexter'), { key: 'Escape', inTerminal: true }), false, 'Esc in the terminal is the CLI\'s interrupt');
  assert.strictEqual(G.escCloses(K('dexter'), { key: 'Escape', editable: true }), false);
  assert.strictEqual(G.escCloses(K('dexter'), { key: 'Escape', handled: true }), false, 'another control already took it');
});

const cardDoc = (html) => new JSDOM(`<div id="agents">${html}</div>`).window.document;

test('clickedCard / logClickAgent: read the card the click is on, through the module only', () => {
  const doc = cardDoc('<div class="agent" data-agent="dexter" data-instance="t1"><div class="meta"><span id="in">x</span>' +
    '<button type="button" data-card-log id="log">Open log</button></div></div>' +
    '<div class="agent" data-agent="miguel" data-state="inactive"><span id="inact">y</span></div>');
  assert.deepStrictEqual(G.clickedCard(doc.getElementById('in')), { instance: 't1', inactive: false, explainer: false });
  assert.deepStrictEqual(G.clickedCard(doc.getElementById('inact')), { instance: null, inactive: true, explainer: false });
  assert.strictEqual(G.logClickAgent(doc.getElementById('log')), 'dexter');
  assert.strictEqual(G.logClickAgent(doc.getElementById('in')), null);
  assert.strictEqual(G.logClickAgent(null), null);
});

test('openCardHtml (G2): the cause in words, what it does now, a link to its log; nothing absent is drawn', () => {
  const stressed = G.openCardHtml(row('dexter', 'stressed', { cause: 'A Bash call failed', task: 'Review PR 300' }), { esc });
  assert.match(stressed, /class="agent-open"/);
  assert.match(stressed, /class="agent-open-cause">A Bash call failed</);
  assert.match(stressed, /class="agent-open-now">Now: Review PR 300</);
  assert.match(stressed, /<button type="button" class="agent-open-log" data-card-log>Open log<\/button>/);
  const bare = G.openCardHtml(row('miguel', 'working', { detail: 'reading' }), { esc });
  assert.ok(!bare.includes('agent-open-cause') && !bare.includes('agent-open-now'), bare);
  assert.ok(!NOTHING.test(bare), bare);
  const sleeping = G.openCardHtml(row('zed', 'sleeping', { cause: 'stale cause' }), { esc });
  assert.ok(!sleeping.includes('stale cause'), 'a cause shows only on a stressed card (the same rule as the hover)');
  const evil = G.openCardHtml(row('x', 'stressed', { cause: '<img src=x onerror=1>', task: '<script>1</script>' }), { esc });
  assert.ok(!evil.includes('<img') && !evil.includes('<script'), evil);
});

test('openCardHtml (PR #294 Miguel 12, lead default): the state is on the card already, the open block does not repeat it', () => {
  const html = G.openCardHtml(row('dexter', 'working', { detail: 'waiting', task: 'x' }), { esc });
  assert.ok(!html.includes('agent-open-state') && !/waiting/i.test(html), html);
});

test('openCardHtml (PR #294 Miguel 10): a long task line is cut on a code point, never inside a surrogate pair', () => {
  for (const unit of ['x', '😀', 'a😀']) {
    const html = G.openCardHtml(row('a', 'working', { task: unit.repeat(150) }), { esc });
    const now = html.match(/Now: ([^<]*)</)[1];
    const chars = Array.from(now);
    assert.ok(chars.length <= G.TASK_MAX && now.endsWith('…'), unit);
    assert.ok(!/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/.test(now), 'no lone surrogate: ' + unit);
  }
});

test('cardTitle (PR #294 Miguel 10): a quote in the path, escaped as the card escapes it, cannot leave the title attribute', () => {
  const t = G.cardTitle('', 'app/a" onmouseover="alert(1).js');
  const doc = new JSDOM(`<div class="agent" title="${esc(t)}"></div>`).window.document;
  const el = doc.querySelector('.agent');
  assert.deepStrictEqual(el.getAttributeNames().sort(), ['class', 'title']);
  assert.strictEqual(el.title, 'app/a" onmouseover="alert(1).js');
});

test('keepOpen (PR #294 Dexter 4): an open card that is no longer drawn closes, and never opens again by itself', () => {
  const one = K('dexter');
  assert.strictEqual(G.keepOpen(one, [one, K('miguel')]), one);
  // a sibling run starts: the one card becomes two instance cards
  let open = G.keepOpen(one, [K('dexter', 't1'), K('dexter', 't2')]);
  assert.strictEqual(open, null);
  // the sibling ends: one card again, with the old key; it stays closed
  open = G.keepOpen(open, [one]);
  assert.strictEqual(open, null);
  assert.strictEqual(G.keepOpen(K('dexter', 't1'), [one]), null, 'the reverse: an instance card that became the one card closes');
  assert.strictEqual(G.keepOpen(undefined, [one]), null);
  assert.strictEqual(G.keepOpen(one, null), null);
});

test('clickAction (PR #294 Miguel 8): a mouseup that ends a text selection does not open or close a card', () => {
  assert.strictEqual(G.clickAction({ agent: 'dexter', selecting: true }, K('dexter')), null);
  assert.strictEqual(G.clickAction({ agent: 'dexter', selecting: true }, null), null);
});

test('paintGlance (PR #294 Dexter 7): a face whose hover alone changed keeps its node; only a changed face is built again', () => {
  const doc = new JSDOM('<div id="agents-glance"></div>').window.document;
  const box = doc.getElementById('agents-glance');
  const opts = { images: false, lean, portraitMedia };
  G.paintGlance(doc, box, G.glanceFaces([row('a', 'working'), row('b', 'working'), row('c', 'working')], { wordsOf }), opts);
  const before = [...box.querySelectorAll('.glance-face')];
  G.paintGlance(doc, box, G.glanceFaces([row('a', 'working', { detail: 'reading', file: 'x.js' }), row('b', 'working'),
    row('c', 'working', { portrait: { tier: 'text', initials: 'CC' } })], { wordsOf }), opts);
  const after = [...box.querySelectorAll('.glance-face')];
  assert.strictEqual(after[0], before[0], 'a: same node');
  assert.strictEqual(after[0].title, 'a · reading · x.js', 'with its new hover');
  assert.strictEqual(after[1], before[1], 'b: same node');
  assert.notStrictEqual(after[2], before[2], 'c changed picture: a new node');
  G.paintGlance(doc, box, G.glanceFaces([row('b', 'working')], { wordsOf }), opts);
  assert.deepStrictEqual([...box.querySelectorAll('.glance-face')], [before[1]], 'a face that left is gone; the rest kept');
});
