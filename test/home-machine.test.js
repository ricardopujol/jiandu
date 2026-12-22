'use strict';
/**
 * #213 V1: Jiandu Home's Machine tab, main's side (app/home-controller.js). The payload carries `machine`: the pause switch's state
 * (main's word) and how many project windows show a moving background now (V6: what the windows REPORT, app/playback-bridge.js),
 * or null when that is not known (the page then shows no line, never a 0 it does not know). The page's one ask:
 * { action: 'videos-paused', on }.
 */
const test = require('node:test');
const assert = require('node:assert');
const fc = require('fast-check');
const { createHomeController, pagePayload } = require('../app/home-controller');

const keyOf = (p) => (typeof p === 'string' && p ? p.replace(/[\\/]+$/, '').toLowerCase() : null);
const labelOf = (root) => String(root).replace(/[\\/]+$/, '').split(/[\\/]/).pop();
const projectOf = (p) => (typeof p === 'string' && p ? { kind: 'flat', root: p, dev: p } : null);
const win = (root) => ({ root, label: labelOf(root), tabs: 1, needs: 0, lanes: [] });

function rig({ paused = false, setPaused, moving = () => 2 } = {}) {
  const pushed = [];
  const s = { paused, windows: [win('C:\\a'), win('C:\\b')], sets: [] };
  const machine = {
    videosPaused: () => s.paused,
    setVideosPaused: setPaused || ((on) => { s.sets.push(on); s.paused = on; return { ok: true, changed: true }; }),
  };
  if (moving !== 'absent') machine.movingWindows = moving;
  const c = createHomeController({
    record: { readFresh: () => ({ projects: [{ root: 'C:\\a', lastOpened: 20 }, { root: 'C:\\b', lastOpened: 10 }, { root: 'C:\\c', lastOpened: 5 }], pins: [], removed: [] }), pin() {}, remove() {} },
    readRecents: async () => [], windows: () => s.windows, windowless: async () => [],
    projectOf, exists: () => true, keyOf, labelOf, push: (p) => pushed.push(p), effects: {},
    lookOf: () => null,
    machine,
    now: () => 1000, clock: () => 1000, log: () => {}, defer: () => {}, later: () => {},
  });
  return { c, s, pushed, last: () => pushed[pushed.length - 1] };
}

// --- V6 (Dexter 3, 4): the count is main's, from the windows' reports; never a look file's ------------------------------------

test('V6: the payload carries the windows\' own count, over ALL the windows, not only the filtered cards', () => {
  const t = rig({ moving: () => 2 });
  t.c.sync();
  assert.deepStrictEqual(t.last().machine, { videosPaused: false, movingWindows: 2 });
  t.c.act({ action: 'filter', text: 'a' });
  assert.strictEqual(t.last().cards.length, 1);
  assert.strictEqual(t.last().machine.movingWindows, 2, 'a filter hides cards, not windows');
});

test('V6: a lean window or a refused video is what the windows say: the controller passes the reported count, not the looks', () => {
  // two windows whose looks both name a video, one lean: the windows report 1 moving
  const t = rig({ moving: () => 1 });
  t.c.sync();
  assert.strictEqual(t.last().machine.movingWindows, 1);
});

test('V6: an unknown count (a window that has not said, no wiring, a throw, anything not a count) is null, never 0', () => {
  for (const moving of [() => null, () => -1, () => 1.5, () => '2', () => NaN, () => { throw new Error('gone'); }, null]) {
    const t = rig({ moving });
    t.c.sync();
    assert.strictEqual(t.last().machine.movingWindows, null, String(moving));
  }
  const none = rig({ moving: 'absent' });
  none.c.sync();
  assert.strictEqual(none.last().machine.movingWindows, null, 'no movingWindows dep: not known');
  const zero = rig({ moving: () => 0 });
  zero.c.sync();
  assert.strictEqual(zero.last().machine.movingWindows, 0, 'a reported 0 is a real 0');
});

test('V6 PROPERTY: the payload\'s count is the reported count when it is a whole number >= 0, else null', () => {
  fc.assert(fc.property(fc.oneof(fc.integer({ min: -3, max: 50 }), fc.double(), fc.constant(null), fc.string()), (v) => {
    const t = rig({ moving: () => v });
    t.c.sync();
    const want = typeof v === 'number' && Number.isInteger(v) && v >= 0 ? v : null;
    assert.strictEqual(t.last().machine.movingWindows, want);
  }));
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
