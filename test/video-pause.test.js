'use strict';
/**
 * #213 V2/V3: main's one "pause video backgrounds" state (app/video-pause.js). Set only from Jiandu Home's Machine tab, held for the
 * app's life, never saved: every Jiandu start plays videos.
 */
const test = require('node:test');
const assert = require('node:assert');
const fc = require('fast-check');
const { createVideoPause } = require('../app/video-pause');

test('V3: a new state is not paused (every start plays), whatever was set in an earlier one', () => {
  const first = createVideoPause();
  first.set(true);
  assert.strictEqual(createVideoPause().get(), false);
});

test('set takes only a real boolean; anything else is refused and changes nothing', () => {
  const p = createVideoPause();
  for (const odd of ['true', 1, null, undefined, {}]) {
    assert.deepStrictEqual(p.set(odd), { ok: false, changed: false }, String(odd));
    assert.strictEqual(p.get(), false);
  }
  assert.deepStrictEqual(p.set(true), { ok: true, changed: true });
  assert.strictEqual(p.get(), true);
  assert.deepStrictEqual(p.set(true), { ok: true, changed: false });
});

test('onChange is called once per real change, never for the same value, and a throwing one does not undo the change', () => {
  const heard = [];
  const p = createVideoPause({ onChange: (v) => heard.push(v) });
  p.set(false);
  p.set(true);
  p.set(true);
  p.set(false);
  assert.deepStrictEqual(heard, [true, false]);
  const q = createVideoPause({ onChange: () => { throw new Error('a window went away'); } });
  assert.deepStrictEqual(q.set(true), { ok: true, changed: true });
  assert.strictEqual(q.get(), true);
});

test('PROPERTY: the state is the last boolean set, and onChange heard exactly the changes', () => {
  fc.assert(fc.property(fc.array(fc.oneof(fc.boolean(), fc.constantFrom(null, 'x', 0))), (asks) => {
    const heard = [];
    const p = createVideoPause({ onChange: (v) => heard.push(v) });
    let want = false;
    const changes = [];
    for (const a of asks) {
      p.set(a);
      if (typeof a === 'boolean' && a !== want) { want = a; changes.push(a); }
    }
    assert.strictEqual(p.get(), want);
    assert.deepStrictEqual(heard, changes);
  }));
});
