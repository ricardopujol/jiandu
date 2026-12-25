'use strict';
/**
 * Main's half of the new-model offer (documentation/DESIGN_MODEL_OFFER.md K1, K3, K5): it reads the CLI's catalogue
 * folder and keeps the seen record and the dismissed ids, install-wide, next to the favourites.
 * Every catalogue folder here is a FAKE temp folder: no test reads the real ~/.claude.
 */
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { tmpDir } = require('./tmp-dir');

const bridge = require('../app/model-offer-bridge');

function model(id, name, section, family) {
  return { id, name, section, runtime: { family, max_input_tokens: 1000000 } };
}
function catalog(fetchedAt, opusTarget = 'claude-opus-5-6') {
  return {
    version: 2, fetchedAt,
    catalog: { config: {
      models: [
        model('claude-opus-5-6', 'Opus 5.6', 'main', 'opus'),
        model('claude-sonnet-5-6', 'Sonnet 5.6', 'main', 'sonnet'),
        model('claude-opus-5-5', 'Opus 5.5', 'overflow', 'opus'),
      ],
      provider_alias_targets: { opus: { default: opusTarget }, sonnet: { default: 'claude-sonnet-5-6' } },
    } },
  };
}

// host/store.js's shape: readState answers ok / missing / corrupt / unreadable. `status` forces one answer.
function fakeStore(seed = {}, status = null) {
  const data = { ...seed };
  return {
    data,
    writes: 0,
    status,
    readState(name) {
      if (this.status) return { status: this.status, value: null };
      return name in data ? { status: 'ok', value: data[name] } : { status: 'missing', value: null };
    },
    read(name, fallback) { const st = this.readState(name); return st.status === 'ok' ? st.value : fallback; },
    write(name, value) { this.writes += 1; data[name] = JSON.parse(JSON.stringify(value)); return value; },
    update(name, fallback, fn) { return this.write(name, fn(this.read(name, fallback))); },
  };
}

function fakeIpc() {
  const handlers = new Map();
  return { handlers, handle: (ch, fn) => handlers.set(ch, fn) };
}

function folderWith(files) {
  const dir = tmpDir('cc-model-catalog-');
  for (const [name, body] of Object.entries(files)) {
    fs.writeFileSync(path.join(dir, name), typeof body === 'string' ? body : JSON.stringify(body));
  }
  return dir;
}

// --- catalogDir / provider guard ------------------------------------------------------

test('catalogDir: the seam wins; otherwise the CLI config dir\'s cache/model-catalog', () => {
  assert.strictEqual(bridge.catalogDir({ env: { CLAUDE_CUSTOM_MODEL_CATALOG_DIR: 'X:/fake' } }), 'X:/fake');
  const d = bridge.catalogDir({ env: { CLAUDE_CONFIG_DIR: path.resolve('/cfg') } });
  assert.strictEqual(d, path.join(path.resolve('/cfg'), 'cache', 'model-catalog'));
});

test('firstPartyProvider: a Bedrock, Vertex, Foundry or base-URL session is not read against the first-party targets', () => {
  assert.strictEqual(bridge.firstPartyProvider({}), true);
  assert.strictEqual(bridge.firstPartyProvider({ CLAUDE_CODE_USE_BEDROCK: '1' }), false);
  assert.strictEqual(bridge.firstPartyProvider({ CLAUDE_CODE_USE_VERTEX: 'true' }), false);
  assert.strictEqual(bridge.firstPartyProvider({ CLAUDE_CODE_USE_FOUNDRY: '1' }), false);
  assert.strictEqual(bridge.firstPartyProvider({ ANTHROPIC_BASE_URL: 'http://localhost:4000' }), false);
  assert.strictEqual(bridge.firstPartyProvider({ CLAUDE_CODE_USE_BEDROCK: '0' }), true);
  assert.strictEqual(bridge.firstPartyProvider({ CLAUDE_CODE_USE_BEDROCK: '' }), true);
});

// --- readCatalogDir --------------------------------------------------------------------

test('readCatalogDir: the newest -cc.json by fetchedAt; other files are ignored', () => {
  const dir = folderWith({
    'a-cc.json': catalog(100, 'claude-opus-5-6'),
    'b-cc.json': catalog(200),
    'b-ccd.json': catalog(999),
    'b-cc.badges.json': { badges: [] },
    'published-x.json': catalog(1000),
  });
  const v = bridge.readCatalogDir(dir);
  assert.strictEqual(v.fetchedAt, 200);
});

test('readCatalogDir: a missing folder, an empty one or only broken files is null', () => {
  assert.strictEqual(bridge.readCatalogDir(path.join(tmpDir('cc-model-catalog-'), 'nope')), null);
  assert.strictEqual(bridge.readCatalogDir(folderWith({})), null);
  assert.strictEqual(bridge.readCatalogDir(folderWith({ 'a-cc.json': '{broken' })), null);
  assert.strictEqual(bridge.readCatalogDir(null), null);
});

// --- createModelOffer ----------------------------------------------------------------------

test('snapshot: the view, the seen record (written once) and the dismissed ids', () => {
  const store = fakeStore();
  const offer = bridge.createModelOffer({ store, dir: folderWith({ 'a-cc.json': catalog(1) }), env: {}, now: () => 50 });
  const s = offer.snapshot();
  assert.deepStrictEqual(s.view.tiers.map(t => t.alias), ['opus', 'sonnet']);
  assert.deepStrictEqual(s.seen.aliases.opus, { target: 'claude-opus-5-6', since: null });
  assert.deepStrictEqual(s.dismissed, []);
  assert.strictEqual(store.writes, 1);
  offer.snapshot();
  assert.strictEqual(store.writes, 1, 'an unchanged seen record is not written again');
});

test('snapshot: a changed target is dated on the read that first sees it', () => {
  const dir = folderWith({ 'a-cc.json': catalog(1, 'claude-opus-5-6') });
  const store = fakeStore({ [bridge.OFFER_KEY]: { seen: { aliases: { opus: { target: 'claude-opus-5-5', since: null } } } } });
  const s = bridge.createModelOffer({ store, dir, env: {}, now: () => 777 }).snapshot();
  assert.deepStrictEqual(s.seen.aliases.opus, { target: 'claude-opus-5-6', since: 777 });
});

test('snapshot: a third-party provider in main\'s own env shows no catalogue', () => {
  const dir = folderWith({ 'a-cc.json': catalog(1) });
  assert.strictEqual(bridge.createModelOffer({ store: fakeStore(), dir, env: { CLAUDE_CODE_USE_BEDROCK: '1' }, now: () => 1 }).snapshot().view, null);
});

// PR #291 Miguel B1: only ok and missing are trusted. An unreadable or corrupt record is not a first run: nothing is
// written over it, and no snapshot (so no banner) comes out of it.
for (const status of ['unreadable', 'corrupt']) {
  test(`snapshot / dismiss: a record that reads ${status} writes nothing and offers nothing`, () => {
    const dir = folderWith({ 'a-cc.json': catalog(1) });
    const store = fakeStore({}, status);
    const offer = bridge.createModelOffer({ store, dir, env: {}, now: () => 1 });
    assert.strictEqual(offer.snapshot(), null);
    assert.strictEqual(offer.dismiss('claude-opus-5-6'), null);
    assert.strictEqual(store.writes, 0);
    store.status = null;                                   // readable again: the normal answer comes back
    assert.ok(offer.snapshot().view);
  });
}

test('snapshot: a store whose readState throws is not trusted either', () => {
  const broken = { readState() { throw new Error('disk gone'); }, write() { throw new Error('must not write'); } };
  const offer = bridge.createModelOffer({ store: broken, dir: folderWith({ 'a-cc.json': catalog(1) }), env: {}, now: () => 1 });
  assert.strictEqual(offer.snapshot(), null);
});

// PR #291 Dexter 7: the CLI rewrites its file in place; a read in the middle (half a file, or none) keeps the last good view.
test('snapshot: a half-written catalogue keeps the last good view', () => {
  const dir = folderWith({ 'a-cc.json': catalog(1) });
  const offer = bridge.createModelOffer({ store: fakeStore(), dir, env: {}, now: () => 1 });
  assert.ok(offer.snapshot().view);
  fs.writeFileSync(path.join(dir, 'a-cc.json'), '{"version":2,"fetchedAt":2,"catal');
  const s = offer.snapshot();
  assert.ok(s.view, 'not flipped to no catalogue mid-write');
  assert.strictEqual(s.view.fetchedAt, 1);
  fs.writeFileSync(path.join(dir, 'a-cc.json'), JSON.stringify(catalog(3)));
  assert.strictEqual(offer.snapshot().view.fetchedAt, 3);
});

test('dismiss: persists the id once; a bad id is refused', () => {
  const store = fakeStore();
  const offer = bridge.createModelOffer({ store, dir: folderWith({}), env: {}, now: () => 1 });
  assert.deepStrictEqual(offer.dismiss('claude-opus-5-6').dismissed, ['claude-opus-5-6']);
  assert.deepStrictEqual(offer.dismiss('claude-opus-5-6').dismissed, ['claude-opus-5-6']);
  assert.strictEqual(offer.dismiss('bad\nid'), null);
  assert.strictEqual(offer.dismiss(7), null);
  assert.strictEqual(offer.dismiss(''), null);
  assert.deepStrictEqual(store.data[bridge.OFFER_KEY].dismissed, ['claude-opus-5-6']);
});

// --- handlers -----------------------------------------------------------------------------

test('handlers: answer only a tab view; a dismiss is pushed to every view', async () => {
  const ipcMain = fakeIpc();
  const pushed = [];
  const offer = bridge.createModelOffer({ store: fakeStore(), dir: folderWith({ 'a-cc.json': catalog(1) }), env: {}, now: () => 1 });
  const mine = {};
  bridge.registerModelOfferHandlers({ ipcMain, offer, isSender: (s) => s === mine, send: (ch, v) => pushed.push([ch, v]) });
  const get = ipcMain.handlers.get(bridge.GET_CHANNEL);
  const dismiss = ipcMain.handlers.get(bridge.DISMISS_CHANNEL);
  assert.strictEqual(await get({ sender: {} }), null);
  assert.ok((await get({ sender: mine })).view);
  assert.strictEqual(await dismiss({ sender: {} }, 'claude-opus-5-6'), null);
  assert.strictEqual(pushed.length, 0);
  const r = await dismiss({ sender: mine }, 'claude-opus-5-6');
  assert.deepStrictEqual(r.dismissed, ['claude-opus-5-6']);
  assert.strictEqual(pushed.length, 1);
  assert.strictEqual(pushed[0][0], bridge.PUSH_CHANNEL);
  assert.deepStrictEqual(pushed[0][1].dismissed, ['claude-opus-5-6']);
});

// --- watching ------------------------------------------------------------------------------

test('watchModelOffer: a change in the folder pushes one snapshot after the debounce', async () => {
  const dir = folderWith({ 'a-cc.json': catalog(1) });
  const offer = bridge.createModelOffer({ store: fakeStore(), dir, env: {}, now: () => 1 });
  let listener = null;
  const pushed = [];
  const stop = bridge.watchModelOffer({
    dir, offer, send: (ch, v) => pushed.push([ch, v]), debounceMs: 20,
    watch: (_d, _o, fn) => { listener = fn; return { close() { listener = null; } }; },
    watchFile: () => {}, unwatchFile: () => {},
  });
  listener('rename', 'b-cc.json');
  listener('change', 'b-cc.json');
  await new Promise(r => setTimeout(r, 60));
  assert.strictEqual(pushed.length, 1);
  assert.strictEqual(pushed[0][0], bridge.PUSH_CHANNEL);
  stop();
  assert.strictEqual(listener, null);
});

// A manual clock for the watcher's timers: `run()` fires every timer due, in order.
function manualTimers() {
  let seq = 0;
  const live = new Map();
  return {
    live,
    setTimer: (fn, ms) => { seq += 1; live.set(seq, { fn, ms }); return seq; },
    clearTimer: (id) => { live.delete(id); },
    run() { for (const [id, t] of [...live]) { live.delete(id); t.fn(); } },
  };
}

// PR #291 Dexter 7 / Miguel S1 + S5: a folder missing at launch is tried again, and its first good watch reads once.
test('watchModelOffer: a folder that cannot be watched is retried; the first good watch pushes a fresh read', () => {
  const offer = bridge.createModelOffer({ store: fakeStore(), dir: folderWith({ 'a-cc.json': catalog(1) }), env: {}, now: () => 1 });
  const clock = manualTimers();
  const pushed = [];
  let attempts = 0;
  let listener = null;
  const stop = bridge.watchModelOffer({
    dir: 'x', offer, send: (ch, v) => pushed.push([ch, v]), retryMs: 5000, setTimer: clock.setTimer, clearTimer: clock.clearTimer,
    watch: (_d, _o, fn) => { attempts += 1; if (attempts < 3) throw new Error('ENOENT'); listener = fn; return { close() {} }; },
    watchFile: () => {}, unwatchFile: () => {},
  });
  assert.strictEqual(attempts, 1);
  assert.strictEqual(clock.live.size, 1, 'one retry is waiting');
  assert.strictEqual([...clock.live.values()][0].ms, 5000);
  clock.run();                                           // second try: still missing
  assert.strictEqual(attempts, 2);
  clock.run();                                           // third try: armed, and a read is due
  assert.strictEqual(attempts, 3);
  assert.ok(listener);
  clock.run();                                           // the debounced read
  assert.strictEqual(pushed.length, 1);
  assert.ok(pushed[0][1].view);
  stop();
  assert.strictEqual(clock.live.size, 0);
});

// Miguel r2 L1: a GET (snapshot) in this main must not hide another main's write from this main's store watch.
test('changedElsewhere: another main\'s dismiss stays a change after this main reads the record', () => {
  const store = fakeStore();
  const dir = folderWith({ 'a-cc.json': catalog(1) });
  const a = bridge.createModelOffer({ store, dir, env: {}, now: () => 1 });
  const b = bridge.createModelOffer({ store, dir, env: {}, now: () => 1 });
  a.snapshot();                                          // A writes the seen record
  assert.strictEqual(a.changedElsewhere(), false, 'its own write is an echo');
  b.dismiss('claude-opus-5-6');                          // the other window's Not now
  a.snapshot();                                          // one of A's tabs opens the menu
  assert.strictEqual(a.changedElsewhere(), true);
});

// Miguel r2 L2: a store poll that reads busy looks again; the change is pushed once the record reads.
test('watchModelOffer: a busy store read is checked again, and the change is then pushed', () => {
  const store = fakeStore();
  const offer = bridge.createModelOffer({ store, dir: folderWith({ 'a-cc.json': catalog(1) }), env: {}, now: () => 1 });
  offer.snapshot();
  const clock = manualTimers();
  const pushed = [];
  let storeListener = null;
  const stop = bridge.watchModelOffer({
    dir: 'x', storeFile: 'S:/f.json', offer, send: (ch, v) => pushed.push(v), setTimer: clock.setTimer, clearTimer: clock.clearTimer,
    watch: () => ({ close() {} }), watchFile: (f, o, fn) => { storeListener = fn; }, unwatchFile: () => {},
  });
  store.data[bridge.OFFER_KEY] = { ...store.data[bridge.OFFER_KEY], dismissed: ['claude-opus-5-6'] };
  store.status = 'unreadable';
  storeListener();
  assert.strictEqual(clock.live.size, 1, 'one re-check is waiting');
  store.status = null;
  clock.run();                                           // the re-check reads it: changed, so a read is due
  clock.run();                                           // the debounced push
  assert.strictEqual(pushed.length, 1);
  assert.deepStrictEqual(pushed[0].dismissed, ['claude-opus-5-6']);
  store.status = 'unreadable';
  storeListener();
  for (let i = 0; i < 10; i++) clock.run();
  assert.strictEqual(clock.live.size, 0, 'a store that stays busy is looked at a few times, then left to the next write');
  stop();
});

// Miguel r2 L3: the catalogue is read before the record, so the record's read and the seen write are next to each other.
test('snapshot: the catalogue is read before the record', () => {
  const order = [];
  const store = fakeStore();
  const readState = store.readState.bind(store);
  store.readState = (n) => { order.push('record'); return readState(n); };
  const dir = folderWith({ 'a-cc.json': catalog(1) });
  const spyFs = { ...fs, readdirSync: (d) => { order.push('catalogue'); return fs.readdirSync(d); } };
  bridge.createModelOffer({ store, dir, env: {}, now: () => 1, fs: spyFs }).snapshot();
  assert.deepStrictEqual(order, ['catalogue', 'record']);
});

test('watchModelOffer: a watch that dies is armed again', () => {
  const offer = bridge.createModelOffer({ store: fakeStore(), dir: folderWith({}), env: {}, now: () => 1 });
  const clock = manualTimers();
  let attempts = 0;
  let onError = null;
  const stop = bridge.watchModelOffer({
    dir: 'x', offer, send: () => {}, setTimer: clock.setTimer, clearTimer: clock.clearTimer,
    watch: () => { attempts += 1; return { on: (ev, fn) => { if (ev === 'error') onError = fn; }, close() {} }; },
    watchFile: () => {}, unwatchFile: () => {},
  });
  onError(new Error('EPERM: the folder was deleted'));
  clock.run();
  assert.strictEqual(attempts, 2);
  stop();
});

// Miguel S5: the store file's own watch. Another main's dismiss is pushed; this main's own write (already pushed by the
// handler) is not pushed a second time (Dexter 7, own-write echo); an untrusted snapshot is never pushed.
test('watchModelOffer: the store watch pushes another main\'s change, not this main\'s own write', () => {
  const store = fakeStore();
  const offer = bridge.createModelOffer({ store, dir: folderWith({ 'a-cc.json': catalog(1) }), env: {}, now: () => 1 });
  const clock = manualTimers();
  const pushed = [];
  let storeListener = null;
  let unwatched = null;
  const stop = bridge.watchModelOffer({
    dir: 'x', storeFile: 'S:/state/model-offer-global.json', offer, send: (ch, v) => pushed.push(v),
    setTimer: clock.setTimer, clearTimer: clock.clearTimer,
    watch: () => ({ close() {} }),
    watchFile: (f, o, fn) => { assert.strictEqual(f, 'S:/state/model-offer-global.json'); assert.strictEqual(o.persistent, false); storeListener = fn; },
    unwatchFile: (f, fn) => { unwatched = fn; },
  });
  offer.snapshot();                                      // writes the seen record: its own write
  offer.dismiss('claude-opus-4-6');                      // and its own dismiss
  storeListener();
  clock.run();
  assert.strictEqual(pushed.length, 0, 'own writes are not echoed');
  store.data[bridge.OFFER_KEY] = { ...store.data[bridge.OFFER_KEY], dismissed: ['claude-opus-4-6', 'claude-opus-5-6'] };
  storeListener();
  clock.run();
  assert.strictEqual(pushed.length, 1);
  assert.deepStrictEqual(pushed[0].dismissed, ['claude-opus-4-6', 'claude-opus-5-6']);
  store.data[bridge.OFFER_KEY] = { ...store.data[bridge.OFFER_KEY], dismissed: [] };
  store.status = 'unreadable';
  storeListener();
  clock.run();
  assert.strictEqual(pushed.length, 1, 'an unreadable record is not pushed');
  stop();
  assert.strictEqual(unwatched, storeListener);
});
