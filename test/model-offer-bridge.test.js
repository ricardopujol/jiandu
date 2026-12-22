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

function fakeStore(seed = {}) {
  const data = { ...seed };
  return {
    data,
    writes: 0,
    read(name, fallback) { return name in data ? data[name] : fallback; },
    update(name, fallback, fn) { this.writes += 1; data[name] = fn(name in data ? data[name] : fallback); return data[name]; },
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

test('snapshot: a third-party provider and an unreadable store fail closed', () => {
  const dir = folderWith({ 'a-cc.json': catalog(1) });
  assert.strictEqual(bridge.createModelOffer({ store: fakeStore(), dir, env: { CLAUDE_CODE_USE_BEDROCK: '1' }, now: () => 1 }).snapshot().view, null);
  const broken = { read() { throw new Error('disk gone'); }, update() { throw new Error('disk gone'); } };
  const s = bridge.createModelOffer({ store: broken, dir, env: {}, now: () => 1 }).snapshot();
  assert.ok(s.view);
  assert.deepStrictEqual(s.dismissed, []);
});

test('dismiss: persists the id once; a bad id is refused', () => {
  const store = fakeStore();
  const offer = bridge.createModelOffer({ store, dir: folderWith({}), env: {}, now: () => 1 });
  assert.deepStrictEqual(offer.dismiss('claude-opus-5-6').dismissed, ['claude-opus-5-6']);
  assert.deepStrictEqual(offer.dismiss('claude-opus-5-6').dismissed, ['claude-opus-5-6']);
  assert.strictEqual(offer.dismiss('bad\nid'), null);
  assert.strictEqual(offer.dismiss(7), null);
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

test('watchModelOffer: a folder that cannot be watched is not an error', () => {
  const offer = bridge.createModelOffer({ store: fakeStore(), dir: 'nowhere', env: {}, now: () => 1 });
  const stop = bridge.watchModelOffer({
    dir: 'nowhere', offer, send: () => {}, watch: () => { throw new Error('ENOENT'); }, watchFile: () => {}, unwatchFile: () => {},
  });
  stop();
});
