'use strict';
/**
 * #213 V1: Jiandu Home's Machine tab, main's side (app/home-controller.js). The payload carries `machine`: the pause switch's state
 * (main's word) and how many project windows have a video background now, or null when that is not known (the page then shows no
 * line, never a 0 it does not know). The page's one ask: { action: 'videos-paused', on }.
 */
const test = require('node:test');
const assert = require('node:assert');
const fc = require('fast-check');
const { createHomeController, videoWindowCount, pagePayload } = require('../app/home-controller');

const keyOf = (p) => (typeof p === 'string' && p ? p.replace(/[\\/]+$/, '').toLowerCase() : null);
const labelOf = (root) => String(root).replace(/[\\/]+$/, '').split(/[\\/]/).pop();
const projectOf = (p) => (typeof p === 'string' && p ? { kind: 'flat', root: p, dev: p } : null);
const win = (root) => ({ root, label: labelOf(root), tabs: 1, needs: 0, lanes: [] });
const look = (kind) => ({ bg: '#111111', text: '#eeeeee', accent: '#d08c4a', darkness: 0.5, light: false,
  picture: kind ? { kind, url: `file:///C:/x/background.${kind === 'video' ? 'webm' : 'png'}`, key: 'k' } : null });

function rig({ looks = {}, paused = false, setPaused } = {}) {
  const pushed = [];
  const s = { paused, windows: [win('C:\\a'), win('C:\\b')], sets: [] };
  const c = createHomeController({
    record: { readFresh: () => ({ projects: [{ root: 'C:\\a', lastOpened: 20 }, { root: 'C:\\b', lastOpened: 10 }, { root: 'C:\\c', lastOpened: 5 }], pins: [], removed: [] }), pin() {}, remove() {} },
    readRecents: async () => [], windows: () => s.windows, windowless: async () => [],
    projectOf, exists: () => true, keyOf, labelOf, push: (p) => pushed.push(p), effects: {},
    lookOf: (card) => (Object.prototype.hasOwnProperty.call(looks, card.key) ? looks[card.key] : null),
    machine: {
      videosPaused: () => s.paused,
      setVideosPaused: setPaused || ((on) => { s.sets.push(on); s.paused = on; return { ok: true, changed: true }; }),
    },
    now: () => 1000, clock: () => 1000, log: () => {}, defer: () => {}, later: () => {},
  });
  return { c, s, pushed, last: () => pushed[pushed.length - 1] };
}

// --- videoWindowCount: pure --------------------------------------------------------------------------------------------

test('videoWindowCount counts the OPEN cards whose look has a video; closed and windowless cards are not windows', () => {
  const cards = [{ key: 'a', state: 'open' }, { key: 'b', state: 'open' }, { key: 'c', state: 'closed' }, { key: 'd', state: 'windowless' }];
  const looks = { a: look('video'), b: look('image'), c: look('video'), d: look('video') };
  assert.strictEqual(videoWindowCount(cards, (c) => looks[c.key]), 1);
});

test('videoWindowCount is null (no line) while any open card\'s look is not known; a known "no picture" counts as none', () => {
  const cards = [{ key: 'a', state: 'open' }, { key: 'b', state: 'open' }];
  assert.strictEqual(videoWindowCount(cards, (c) => (c.key === 'a' ? look('video') : null)), null);
  assert.strictEqual(videoWindowCount(cards, (c) => (c.key === 'a' ? look('video') : 'nonsense')), null);
  assert.strictEqual(videoWindowCount(cards, () => { throw new Error('read failed'); }), null);
  assert.strictEqual(videoWindowCount(cards, () => look(null)), 0, 'every look read and none has a video: a real 0');
  assert.strictEqual(videoWindowCount([], () => null), 0, 'no window open: a real 0');
  assert.strictEqual(videoWindowCount(null, () => null), null, 'no cards built: not known');
});

test('PROPERTY: the count is null or an integer from 0 to the number of open cards, and null exactly when an open look is unknown', () => {
  const card = fc.record({ key: fc.string({ maxLength: 3 }), state: fc.constantFrom('open', 'closed', 'windowless') });
  const lk = fc.constantFrom(null, undefined, 42, look(null), look('image'), look('video'));
  fc.assert(fc.property(fc.array(fc.tuple(card, lk), { maxLength: 8 }), (pairs) => {
    const cards = pairs.map(([c]) => c);
    const n = videoWindowCount(cards, (c) => pairs[cards.indexOf(c)][1]);
    const open = pairs.filter(([c]) => c.state === 'open');
    const unknown = open.some(([, l]) => !l || typeof l !== 'object');
    if (unknown) { assert.strictEqual(n, null); return; }
    assert.ok(Number.isInteger(n) && n >= 0 && n <= open.length, String(n));
    assert.strictEqual(n, open.filter(([, l]) => l.picture && l.picture.kind === 'video').length);
  }));
});

// --- the payload and the ask -------------------------------------------------------------------------------------------

test('V1: the payload carries the switch state and the count over ALL the cards, not only the filtered ones', () => {
  const t = rig({ looks: { 'c:\\a': look('video'), 'c:\\b': look('video') } });
  t.c.sync();
  assert.deepStrictEqual(t.last().machine, { videosPaused: false, videoWindows: 2 });
  t.c.act({ action: 'filter', text: 'a' });
  assert.strictEqual(t.last().cards.length, 1);
  assert.strictEqual(t.last().machine.videoWindows, 2, 'a filter hides cards, not windows');
});

test('V1: an unknown look gives a null count, never 0', () => {
  const t = rig({ looks: { 'c:\\a': look('video') } });
  t.c.sync();
  assert.strictEqual(t.last().machine.videoWindows, null);
});

test('V1: the ask sets main\'s pause and pushes the page the new state', () => {
  const t = rig();
  t.c.sync();
  assert.deepStrictEqual(t.c.act({ action: 'videos-paused', on: true }), { ok: true });
  assert.deepStrictEqual(t.s.sets, [true]);
  assert.strictEqual(t.last().machine.videosPaused, true);
  assert.deepStrictEqual(t.c.act({ action: 'videos-paused', on: false }), { ok: true });
  assert.strictEqual(t.last().machine.videosPaused, false);
});

test('V1: the ask takes only a real boolean, needs no card key, and a refused or throwing set is said', () => {
  const t = rig();
  for (const on of ['true', 1, null, undefined]) {
    assert.strictEqual(t.c.act({ action: 'videos-paused', on }).ok, false, String(on));
  }
  assert.deepStrictEqual(t.s.sets, []);
  const refused = rig({ setPaused: () => ({ ok: false, changed: false }) });
  assert.strictEqual(refused.c.act({ action: 'videos-paused', on: true }).ok, false);
  const thrown = rig({ setPaused: () => { throw new Error('boom'); } });
  assert.deepStrictEqual(thrown.c.act({ action: 'videos-paused', on: true }), { ok: false, error: 'boom' });
});

test('no machine deps (an older wiring): no machine field, and the ask is refused', () => {
  const p = pagePayload({ cards: [], summary: {} }, '', 1000);
  assert.strictEqual(Object.prototype.hasOwnProperty.call(p, 'machine'), false);
  const c = createHomeController({
    record: { readFresh: () => ({ projects: [], pins: [], removed: [] }) }, readRecents: async () => [], windows: () => [], windowless: async () => [],
    projectOf, exists: () => true, keyOf, labelOf, push: () => {}, effects: {}, now: () => 1, clock: () => 1, log: () => {}, defer: () => {}, later: () => {},
  });
  c.sync();
  assert.strictEqual(c.act({ action: 'videos-paused', on: true }).ok, false);
});
