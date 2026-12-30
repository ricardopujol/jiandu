'use strict';
/**
 * The CLI's model catalogue, read as Jiandu's model menu and new-model offer (documentation/DESIGN_MODEL_OFFER.md K1-K5).
 * Every fixture here is FAKE: no test reads the real ~/.claude.
 */
const test = require('node:test');
const assert = require('node:assert');
const fc = require('fast-check');
const cat = require('../app/claude-model-catalog');

const DAY = 24 * 60 * 60 * 1000;

function model(id, name, section, family, extra = {}) {
  return { id, name, short_name: name, section, runtime: { family, max_input_tokens: 1000000 }, ...extra };
}

// The shape measured 2026-12-22 (CLI 2.1.355), trimmed.
function fakeCatalog(over = {}) {
  return {
    version: 2,
    fetchedAt: 1797945864602,
    staleAt: 1797949728244,
    catalog: {
      surface: 'cc',
      config: {
        models: [
          model('claude-opus-5-6', 'Opus 5.6', 'main', 'opus'),
          model('claude-fable-5-2', 'Fable 5.2', 'main', 'fable'),
          model('claude-sonnet-5-6', 'Sonnet 5.6', 'main', 'sonnet'),
          model('claude-haiku-5-5', 'Haiku 5.5', 'main', 'haiku'),
          model('claude-opus-5-5', 'Opus 5.5', 'overflow', 'opus'),
          model('claude-sonnet-5-5', 'Sonnet 5.5', 'overflow', 'sonnet'),
          { ...model('claude-haiku-4-5-20251001', 'Haiku 4.5', 'overflow', 'haiku'), runtime: { family: 'haiku', max_input_tokens: 200000 } },
          model('claude-opus-4-8', 'Opus 4.8', 'overflow', 'opus'),
          model('claude-sonnet-4-6', 'Sonnet 4.6', 'deprecated', 'sonnet', { disabled: true }),
        ],
        provider_alias_targets: {
          fable: { default: 'claude-fable-5-2', per_provider: { gateway: 'claude-fable-5' } },
          haiku: { default: 'claude-haiku-5-5' },
          opus: { default: 'claude-opus-5-6', per_provider: { gateway: 'claude-opus-5-5' } },
          sonnet: { default: 'claude-sonnet-5-6' },
        },
      },
    },
    ...over,
  };
}

// --- parseCatalog -------------------------------------------------------------

test('parseCatalog: tiers from the main section, labelled by the alias target, in catalogue order', () => {
  const v = cat.parseCatalog(fakeCatalog());
  assert.deepStrictEqual(v.tiers.map(t => [t.alias, t.targetId, t.name, t.family]), [
    ['opus', 'claude-opus-5-6', 'Opus 5.6', 'opus'],
    ['fable', 'claude-fable-5-2', 'Fable 5.2', 'fable'],
    ['sonnet', 'claude-sonnet-5-6', 'Sonnet 5.6', 'sonnet'],
    ['haiku', 'claude-haiku-5-5', 'Haiku 5.5', 'haiku'],
  ]);
  assert.strictEqual(v.tiers[0].contextTokens, 1000000);
  assert.deepStrictEqual(v.aliasTargets, { opus: 'claude-opus-5-6', fable: 'claude-fable-5-2', sonnet: 'claude-sonnet-5-6', haiku: 'claude-haiku-5-5' });
  assert.strictEqual(v.fetchedAt, 1797945864602);
});

test('parseCatalog: the older list is the overflow section; deprecated and disabled are left out', () => {
  const v = cat.parseCatalog(fakeCatalog());
  assert.deepStrictEqual(v.older.map(m => m.id), ['claude-opus-5-5', 'claude-sonnet-5-5', 'claude-haiku-4-5-20251001', 'claude-opus-4-8']);
  assert.strictEqual(v.older[2].contextTokens, 200000);
  assert.ok(!v.models.some(m => m.id === 'claude-sonnet-4-6'));
});

test('parseCatalog: accepts the file text as well as the parsed object', () => {
  assert.deepStrictEqual(cat.parseCatalog(JSON.stringify(fakeCatalog())), cat.parseCatalog(fakeCatalog()));
});

test('parseCatalog: fails closed to null on another version, a missing config, no tiers, or junk', () => {
  assert.strictEqual(cat.parseCatalog(fakeCatalog({ version: 3 })), null);
  assert.strictEqual(cat.parseCatalog(fakeCatalog({ version: '2' })), null);
  assert.strictEqual(cat.parseCatalog({ version: 2, catalog: {} }), null);
  assert.strictEqual(cat.parseCatalog('{not json'), null);
  assert.strictEqual(cat.parseCatalog(null), null);
  assert.strictEqual(cat.parseCatalog(undefined), null);
  assert.strictEqual(cat.parseCatalog(42), null);
  const noTargets = fakeCatalog();
  noTargets.catalog.config.provider_alias_targets = {};
  assert.strictEqual(cat.parseCatalog(noTargets), null);
});

test('parseCatalog: a fetchedAt that is not a finite number is absence, never zero', () => {
  assert.strictEqual(cat.parseCatalog(fakeCatalog({ fetchedAt: null })).fetchedAt, null);
  assert.strictEqual(cat.parseCatalog(fakeCatalog({ fetchedAt: '1797945864602' })).fetchedAt, null);
});

test('parseCatalog: an alias whose target is not a main model is not a tier', () => {
  const c = fakeCatalog();
  c.catalog.config.provider_alias_targets.opus.default = 'claude-opus-5-5';      // overflow
  c.catalog.config.provider_alias_targets.sonnet.default = 'claude-sonnet-4-6';  // deprecated + disabled
  c.catalog.config.provider_alias_targets.haiku.default = 'claude-nope';         // not listed
  const v = cat.parseCatalog(c);
  assert.deepStrictEqual(v.tiers.map(t => t.alias), ['fable']);
});

test('parseCatalog: a disabled model in the main section is not shown', () => {
  const c = fakeCatalog();
  c.catalog.config.models[0].disabled = true;
  const v = cat.parseCatalog(c);
  assert.ok(!v.tiers.some(t => t.alias === 'opus'));
});

test('parseCatalog: an alias or id that could not be typed as one /model argument is skipped', () => {
  const c = fakeCatalog();
  c.catalog.config.provider_alias_targets['op us\r/exit'] = { default: 'claude-opus-5-6' };
  c.catalog.config.models.push(model('claude-x\r\n/exit', 'Evil', 'overflow', 'opus'));
  const v = cat.parseCatalog(c);
  assert.deepStrictEqual(v.tiers.map(t => t.alias), ['opus', 'fable', 'sonnet', 'haiku']);
  assert.ok(!v.models.some(m => /\r/.test(m.id)));
});

test('parseCatalog: a model with no usable name or a bad context size keeps nothing it cannot trust', () => {
  const c = fakeCatalog();
  c.catalog.config.models[4].name = '';                         // Opus 5.5 without a name: dropped
  c.catalog.config.models[5].runtime.max_input_tokens = null;   // Sonnet 5.5: context unknown, not 0
  const v = cat.parseCatalog(c);
  assert.ok(!v.models.some(m => m.id === 'claude-opus-5-5'));
  assert.strictEqual(v.models.find(m => m.id === 'claude-sonnet-5-5').contextTokens, null);
});

// --- chooseCatalog / isCatalogFileName ------------------------------------------

test('isCatalogFileName: only *-cc.json, not -ccd, .badges or published-*', () => {
  assert.ok(cat.isCatalogFileName('aa36-f60c-cc.json'));
  assert.ok(!cat.isCatalogFileName('aa36-f60c-ccd.json'));
  assert.ok(!cat.isCatalogFileName('aa36-f60c-cc.badges.json'));
  assert.ok(!cat.isCatalogFileName('published-dd94-cc.json'));
  assert.ok(!cat.isCatalogFileName('published-floor.json'));
  assert.ok(!cat.isCatalogFileName(null));
});

test('chooseCatalog: the newest valid file by fetchedAt wins; a broken or undated one never does', () => {
  const older = fakeCatalog({ fetchedAt: 100 });
  older.catalog.config.provider_alias_targets.opus.default = 'claude-opus-5-6';
  const newer = fakeCatalog({ fetchedAt: 200 });
  newer.catalog.config.models[1].name = 'Fable 5.2 (newer file)';
  const v = cat.chooseCatalog([
    { name: 'a-cc.json', text: JSON.stringify(older) },
    { name: 'b-cc.json', text: JSON.stringify(newer) },
    { name: 'c-cc.json', text: '{broken' },
    { name: 'd-cc.json', text: JSON.stringify(fakeCatalog({ fetchedAt: null })) },
    { name: 'published-x.json', text: JSON.stringify(fakeCatalog({ fetchedAt: 999 })) },
  ]);
  assert.strictEqual(v.fetchedAt, 200);
  assert.strictEqual(v.tiers.find(t => t.alias === 'fable').name, 'Fable 5.2 (newer file)');
  assert.strictEqual(cat.chooseCatalog([]), null);
  assert.strictEqual(cat.chooseCatalog(null), null);
});

// --- the New tag (K3) -------------------------------------------------------------

test('updateSeen: the first run records every target with no date, so nothing is tagged New', () => {
  const v = cat.parseCatalog(fakeCatalog());
  const seen = cat.updateSeen(null, v, 1000);
  assert.deepStrictEqual(seen.aliases.opus, { target: 'claude-opus-5-6', since: null });
  assert.strictEqual(cat.isNew(seen, 'opus', 'claude-opus-5-6', 1000), false);
});

test('updateSeen: a changed alias target is New for 7 days from when Jiandu first saw it', () => {
  const before = fakeCatalog();
  before.catalog.config.models[0] = model('claude-opus-5-5', 'Opus 5.5', 'main', 'opus');
  before.catalog.config.models[4] = model('claude-opus-5', 'Opus 5', 'overflow', 'opus');
  before.catalog.config.provider_alias_targets.opus.default = 'claude-opus-5-5';
  const t0 = 10 * DAY;
  const first = cat.updateSeen(null, cat.parseCatalog(before), t0);
  const t1 = t0 + DAY;
  const v = cat.parseCatalog(fakeCatalog());
  const seen = cat.updateSeen(first, v, t1);
  assert.deepStrictEqual(seen.aliases.opus, { target: 'claude-opus-5-6', since: t1 });
  assert.strictEqual(cat.isNew(seen, 'opus', 'claude-opus-5-6', t1 + 6 * DAY), true);
  assert.strictEqual(cat.isNew(seen, 'opus', 'claude-opus-5-6', t1 + 7 * DAY), false);
  assert.strictEqual(cat.isNew(seen, 'sonnet', 'claude-sonnet-5-6', t1), false);
  // Seen again later: the date is kept, not moved
  assert.deepStrictEqual(cat.updateSeen(seen, v, t1 + 2 * DAY), seen);
});

test('updateSeen: a tier that appears after the first run is New; a clock behind the date is not', () => {
  const first = cat.updateSeen(null, cat.parseCatalog(fakeCatalog()), 5 * DAY);
  const c = fakeCatalog();
  c.catalog.config.models.unshift(model('claude-mythos-1', 'Mythos 1', 'main', 'mythos'));
  c.catalog.config.provider_alias_targets.mythos = { default: 'claude-mythos-1' };
  const seen = cat.updateSeen(first, cat.parseCatalog(c), 6 * DAY);
  assert.strictEqual(cat.isNew(seen, 'mythos', 'claude-mythos-1', 6 * DAY), true);
  assert.strictEqual(cat.isNew(seen, 'mythos', 'claude-mythos-1', 5 * DAY), false);
});

test('updateSeen: no catalogue changes nothing', () => {
  const first = cat.updateSeen(null, cat.parseCatalog(fakeCatalog()), 5);
  assert.deepStrictEqual(cat.updateSeen(first, null, 99), first);
});

// --- normalizeOfferState ------------------------------------------------------------

test('normalizeOfferState: keeps only valid seen entries and dismissed ids', () => {
  const s = cat.normalizeOfferState({
    seen: { aliases: { opus: { target: 'claude-opus-5-6', since: 5 }, bad: { target: 7 }, sonnet: { target: 'claude-sonnet-5-6', since: 'x' } } },
    dismissed: ['claude-opus-5-6', 7, '', 'claude-opus-5-6', 'a\nb'],
  });
  assert.deepStrictEqual(s, {
    seen: { aliases: { opus: { target: 'claude-opus-5-6', since: 5 }, sonnet: { target: 'claude-sonnet-5-6', since: null } } },
    dismissed: ['claude-opus-5-6'],
  });
  assert.deepStrictEqual(cat.normalizeOfferState(null), { seen: { aliases: {} }, dismissed: [] });
});

test('withDismissed: adds an id once; a bad id changes nothing', () => {
  const s = cat.withDismissed({ dismissed: ['a'] }, 'claude-opus-5-6');
  assert.deepStrictEqual(s.dismissed, ['a', 'claude-opus-5-6']);
  assert.deepStrictEqual(cat.withDismissed(s, 'claude-opus-5-6').dismissed, ['a', 'claude-opus-5-6']);
  assert.deepStrictEqual(cat.withDismissed(s, 'x\ry').dismissed, ['a', 'claude-opus-5-6']);
});

// --- the offer (K4-K6) ----------------------------------------------------------------

const view = () => cat.parseCatalog(fakeCatalog());

test('offerFor: a session on Opus 5.5 is offered Opus 5.6 as /model opus', () => {
  const o = cat.offerFor({ view: view(), running: 'claude-opus-5-5', dismissed: [], turn: 'idle' });
  assert.deepStrictEqual(o, {
    alias: 'opus', targetId: 'claude-opus-5-6', targetName: 'Opus 5.6', runningName: 'Opus 5.5',
    value: 'opus', text: 'Opus 5.6 is out. You run Opus 5.5 here.',
  });
});

test('offerFor: the session keeps its 1M suffix', () => {
  const o = cat.offerFor({ view: view(), running: 'claude-opus-5-5[1m]', dismissed: [], turn: 'idle' });
  assert.strictEqual(o.value, 'opus[1m]');
});

test('offerFor: no offer on the newest, on a newer-than-target model, or on a model the catalogue lacks', () => {
  assert.strictEqual(cat.offerFor({ view: view(), running: 'claude-opus-5-6', dismissed: [], turn: 'idle' }), null);
  assert.strictEqual(cat.offerFor({ view: view(), running: 'claude-opus-5-6[1m]', dismissed: [], turn: 'idle' }), null);
  assert.strictEqual(cat.offerFor({ view: view(), running: 'claude-opus-9-9', dismissed: [], turn: 'idle' }), null);
  const c = fakeCatalog();
  c.catalog.config.provider_alias_targets.opus.default = 'claude-opus-4-8';
  c.catalog.config.models[7].section = 'main';
  assert.strictEqual(cat.offerFor({ view: cat.parseCatalog(c), running: 'claude-opus-5-5', dismissed: [], turn: 'idle' }), null);
});

test('offerFor: only the session\'s own tier; a dismissed target stays closed', () => {
  assert.strictEqual(cat.offerFor({ view: view(), running: 'claude-sonnet-5-6', dismissed: [], turn: 'idle' }), null);
  assert.strictEqual(cat.offerFor({ view: view(), running: 'claude-opus-5-5', dismissed: ['claude-opus-5-6'], turn: 'idle' }), null);
  const o = cat.offerFor({ view: view(), running: 'claude-sonnet-5-5', dismissed: ['claude-opus-5-6'], turn: 'idle' });
  assert.strictEqual(o.targetId, 'claude-sonnet-5-6');
});

test('offerFor: shown only while the session is idle (K6), and never after Use in this tab', () => {
  for (const turn of ['turn', 'prompt', null, undefined, 'busy']) {
    assert.strictEqual(cat.offerFor({ view: view(), running: 'claude-opus-5-5', dismissed: [], turn }), null, String(turn));
  }
  assert.strictEqual(cat.offerFor({ view: view(), running: 'claude-opus-5-5', dismissed: [], turn: 'idle', closedHere: ['claude-opus-5-6'] }), null);
});

test('offerFor: no catalogue, no running model: no banner', () => {
  assert.strictEqual(cat.offerFor({ view: null, running: 'claude-opus-5-5', dismissed: [], turn: 'idle' }), null);
  assert.strictEqual(cat.offerFor({ view: view(), running: null, dismissed: [], turn: 'idle' }), null);
  assert.strictEqual(cat.offerFor({ view: view(), running: '', dismissed: [], turn: 'idle' }), null);
  assert.strictEqual(cat.offerFor(), null);
});

// --- menuRows (K2) -------------------------------------------------------------------

test('menuRows: tier rows with name, context and New; only the model the tab runs is ticked', () => {
  const v = view();
  const seen = { aliases: { opus: { target: 'claude-opus-5-6', since: 100 } } };
  // A tab on Opus 5.5: the "Opus 5.5" row under Older models is ticked, NOT the "Opus 5.6" tier row (lead decision, PR #291).
  const m = cat.menuRows(v, { running: 'claude-opus-5-5[1m]', seen, now: 100 + DAY });
  assert.deepStrictEqual(m.tiers[0], { alias: 'opus', value: 'opus[1m]', label: 'Opus 5.6', context: '1M', isNew: true, current: false, targetId: 'claude-opus-5-6' });
  assert.ok(m.tiers.every(t => !t.current));
  assert.deepStrictEqual(m.older[0], { id: 'claude-opus-5-5', value: 'claude-opus-5-5[1m]', label: 'Opus 5.5', context: '1M', current: true });
  assert.strictEqual(m.older[2].context, '200k');
  assert.strictEqual(cat.menuRows(null, {}), null);
});

test('menuRows: a tab on the alias target ticks that tier row (with or without [1m]), and no older row', () => {
  for (const running of ['claude-opus-5-6', 'claude-opus-5-6[1m]']) {
    const m = cat.menuRows(view(), { running, seen: null, now: 0 });
    assert.deepStrictEqual(m.tiers.map(t => t.current), [true, false, false, false], running);
    assert.ok(m.older.every(o => !o.current), running);
  }
});

// Lead decision on PR #291 Miguel I2: the rows keep the session's [1m], as the banner does; a row is ticked only when
// what it would type is the running id itself, suffix included.
test('menuRows: every row types the session\'s [1m]; a plain session types plain ids', () => {
  const one = cat.menuRows(view(), { running: 'claude-sonnet-5-6[1m]', seen: null, now: 0 });
  assert.deepStrictEqual(one.tiers.map(t => t.value), ['opus[1m]', 'fable[1m]', 'sonnet[1m]', 'haiku[1m]']);
  assert.ok(one.older.every(o => o.value === `${o.id}[1m]`));
  const plain = cat.menuRows(view(), { running: 'claude-sonnet-5-6', seen: null, now: 0 });
  assert.deepStrictEqual(plain.tiers.map(t => t.value), ['opus', 'fable', 'sonnet', 'haiku']);
  assert.ok(plain.older.every(o => o.value === o.id));
  for (const m of [one, plain]) {
    const ticked = m.tiers.filter(t => t.current);
    assert.deepStrictEqual(ticked.map(t => t.alias), ['sonnet']);
  }
});

test('property: a ticked row is exactly the running model, its typed value keeping the running suffix', () => {
  const ids = ['claude-opus-5-6', 'claude-opus-5-5', 'claude-haiku-4-5-20251001', 'claude-fable-5-2', 'nope'];
  fc.assert(fc.property(fc.constantFrom(...ids), fc.boolean(), (id, oneM) => {
    const running = oneM ? `${id}[1m]` : id;
    const m = cat.menuRows(view(), { running, seen: null, now: 0 });
    const rows = [...m.tiers.map(t => ({ id: t.targetId, value: t.value, current: t.current })), ...m.older];
    for (const r of rows) {
      assert.strictEqual(r.value.endsWith('[1m]'), oneM);
      if (r.current) assert.strictEqual(r.id, id);
    }
    assert.ok(rows.filter(r => r.current).length <= 1);
  }));
});

// Miguel S4: two aliases on one target are one row, the first in catalogue order; both still confirm through aliasTargets.
test('parseCatalog: two aliases on one target show one tier row', () => {
  const c = fakeCatalog();
  c.catalog.config.provider_alias_targets = { best: { default: 'claude-opus-5-6' }, opus: { default: 'claude-opus-5-6' }, sonnet: { default: 'claude-sonnet-5-6' } };
  const v = cat.parseCatalog(c);
  assert.deepStrictEqual(v.tiers.map(t => t.alias), ['best', 'sonnet']);
  const m = cat.menuRows(v, { running: 'claude-opus-5-6', seen: null, now: 0 });
  assert.strictEqual(m.tiers.filter(t => t.current).length, 1);
});

// Miguel S3: the dismissed list keeps the newest DISMISSED_MAX ids.
test('normalizeOfferState / withDismissed: the dismissed list is capped, newest kept', () => {
  const many = Array.from({ length: cat.DISMISSED_MAX + 5 }, (_, i) => `claude-x-${i}`);
  const s = cat.normalizeOfferState({ dismissed: many });
  assert.strictEqual(s.dismissed.length, cat.DISMISSED_MAX);
  assert.strictEqual(s.dismissed[s.dismissed.length - 1], `claude-x-${many.length - 1}`);
  const w = cat.withDismissed(s, 'claude-new');
  assert.strictEqual(w.dismissed.length, cat.DISMISSED_MAX);
  assert.strictEqual(w.dismissed[w.dismissed.length - 1], 'claude-new');
});

test('validId: exported, the one rule for a typeable model id', () => {
  assert.strictEqual(cat.validId('claude-opus-5-6'), true);
  assert.strictEqual(cat.validId('bad id'), false);
  assert.strictEqual(cat.validId(''), false);
  assert.strictEqual(cat.validId(7), false);
});

// --- sessionView (PR #291 Dexter 1 / 2, Miguel I1) ---------------------------------------------------------------

test('sessionView: a first-party session (empty guard) sees the whole catalogue', () => {
  const v = view();
  assert.strictEqual(cat.sessionView(v, []), v);
});

test('sessionView: an unknown guard, a provider key or no catalogue is null', () => {
  const v = view();
  assert.strictEqual(cat.sessionView(v, null), null);
  assert.strictEqual(cat.sessionView(v, undefined), null);
  // PR #291 Dexter r2 R2-1: any key that is not a pin fails closed, a name this page has never seen included.
  for (const k of ['ANTHROPIC_BASE_URL', 'CLAUDE_CODE_USE_BEDROCK', 'CLAUDE_CODE_USE_MANTLE', 'CLAUDE_CODE_USE_NEWTHING', 'FORCE_LOGIN_METHOD', 'SOMETHING_ELSE']) {
    assert.strictEqual(cat.sessionView(v, [k]), null, k);
    assert.strictEqual(cat.sessionView(v, ['ANTHROPIC_DEFAULT_OPUS_MODEL', k]), null, `${k} with a pin`);
  }
  assert.strictEqual(cat.sessionView(null, []), null);
});

test('sessionView: a pinned tier leaves the tiers and the alias targets and shows as a plain alias; no banner for it', () => {
  const v = cat.sessionView(view(), ['ANTHROPIC_DEFAULT_OPUS_MODEL']);
  assert.deepStrictEqual(v.tiers.map(t => t.alias), ['fable', 'sonnet', 'haiku']);
  assert.ok(!('opus' in v.aliasTargets));
  assert.deepStrictEqual(v.plain, ['opus']);
  const m = cat.menuRows(v, { running: 'claude-opus-5-6[1m]', seen: null, now: 0 });
  assert.deepStrictEqual(m.plain, [{ alias: 'opus', value: 'opus[1m]' }]);
  assert.strictEqual(cat.offerFor({ view: v, running: 'claude-opus-5-5', dismissed: [], turn: 'idle', closedHere: [] }), null);
  // The other tiers still work: a Sonnet 5.5 session is still offered Sonnet 5.6.
  assert.strictEqual(cat.offerFor({ view: v, running: 'claude-sonnet-5-5', dismissed: [], turn: 'idle', closedHere: [] }).alias, 'sonnet');
});

test('sessionView: every tier pinned is null', () => {
  const all = ['OPUS', 'FABLE', 'SONNET', 'HAIKU'].map(t => `ANTHROPIC_DEFAULT_${t}_MODEL`);
  assert.strictEqual(cat.sessionView(view(), all), null);
});

test('menuRows: an unknown running model ticks nothing', () => {
  const m = cat.menuRows(view(), { running: null, seen: null, now: 0 });
  assert.ok(m.tiers.every(t => !t.current && !t.isNew));
});

test('contextLabel: 1M, 200k, and absence for anything else', () => {
  assert.strictEqual(cat.contextLabel(1000000), '1M');
  assert.strictEqual(cat.contextLabel(200000), '200k');
  assert.strictEqual(cat.contextLabel(2000000), '2M');
  assert.strictEqual(cat.contextLabel(null), null);
  assert.strictEqual(cat.contextLabel(0), null);
  assert.strictEqual(cat.contextLabel('1000000'), null);
});

// --- properties -------------------------------------------------------------------------

test('property: no function throws on any input; parse answers null or a view', () => {
  fc.assert(fc.property(fc.anything(), fc.anything(), fc.anything(), (a, b, c) => {
    const v = cat.parseCatalog(a);
    assert.ok(v === null || (typeof v === 'object' && Array.isArray(v.tiers) && v.tiers.length > 0));
    cat.chooseCatalog(a);
    cat.updateSeen(a, b, c);
    cat.isNew(a, b, c, 0);
    cat.normalizeOfferState(a);
    cat.withDismissed(a, b);
    cat.offerFor({ view: a, running: b, dismissed: c, turn: 'idle' });
    cat.offerFor(a);
    cat.menuRows(a, b);
    cat.contextLabel(a);
    cat.isCatalogFileName(a);
  }), { numRuns: 300 });
});

test('property: a catalogue with junk in any model or alias still never throws and every tier is typeable', () => {
  const junkModel = fc.record({
    id: fc.oneof(fc.string(), fc.constantFrom('claude-opus-5-6', 'claude-opus-5-5'), fc.anything()),
    name: fc.oneof(fc.string(), fc.anything()),
    section: fc.oneof(fc.constantFrom('main', 'overflow', 'deprecated'), fc.anything()),
    disabled: fc.anything(),
    runtime: fc.oneof(fc.record({ family: fc.oneof(fc.string(), fc.anything()), max_input_tokens: fc.anything() }), fc.anything()),
  }, { requiredKeys: [] });
  fc.assert(fc.property(fc.array(junkModel), fc.dictionary(fc.string(), fc.anything()), (models, targets) => {
    const c = fakeCatalog();
    c.catalog.config.models = c.catalog.config.models.concat(models);
    Object.assign(c.catalog.config.provider_alias_targets, targets);
    const v = cat.parseCatalog(c);
    if (v === null) return;
    for (const t of v.tiers) {
      assert.match(t.alias, /^[a-z][a-z0-9-]*$/);
      assert.ok(cat.offerFor({ view: v, running: t.targetId, dismissed: [], turn: 'idle' }) === null);
    }
  }), { numRuns: 200 });
});

test('property: an offer is always for a newer model of the running model\'s own family, and never dismissed', () => {
  const v = view();
  const ids = v.models.map(m => m.id);
  fc.assert(fc.property(fc.constantFrom(...ids), fc.boolean(), fc.subarray(ids), (id, oneM, dismissed) => {
    const o = cat.offerFor({ view: v, running: oneM ? `${id}[1m]` : id, dismissed, turn: 'idle' });
    if (o === null) return;
    const run = v.models.find(m => m.id === id);
    const tgt = v.models.find(m => m.id === o.targetId);
    assert.strictEqual(run.family, tgt.family);
    assert.ok(v.models.indexOf(tgt) < v.models.indexOf(run));
    assert.ok(!dismissed.includes(o.targetId));
    assert.strictEqual(o.value.endsWith('[1m]'), oneM);
  }), { numRuns: 200 });
});
