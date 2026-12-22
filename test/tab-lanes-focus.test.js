'use strict';
/**
 * Focus mode's tab row (documentation/DESIGN_FOCUS_COLOUR_FRAME.md, Ricardo's picks F2 + F3, Claude's calls C6 + C7):
 * app/tab-lanes.js focusRow decides which tabs the row shows, which marks each keeps, which one is "open", and the +N.
 *   F2  worktree tabs only: no side tabs, no shell tabs.
 *   F3  the status dot only: a row tab carries nothing a mark could be drawn from but the dot's inputs.
 *   C6  a selected side or shell tab marks its worktree tab as the open one.
 *   C7  tabs shrink to FOCUS_MIN_TAB; past that the rest are left out and counted as +N.
 */
const test = require('node:test');
const assert = require('node:assert');
const { focusRow, FOCUS_MIN_TAB, focusCapacityFor } = require('../app/tab-lanes');

const lane = (key, extra = {}) => ({ key, label: key, started: true, ...extra });

test('C7: the focus row\'s tabs shrink to 72 px', () => {
  assert.strictEqual(FOCUS_MIN_TAB, 72);
  assert.strictEqual(focusCapacityFor(720), 10);
  assert.strictEqual(focusCapacityFor(71), 1, 'at least one tab');
  assert.strictEqual(focusCapacityFor(null), Infinity, 'no measured room: no limit');
});

test('F2: only worktree tabs, in the strip\'s order; side and shell tabs are left out', () => {
  const model = [
    lane('dev', { isDev: true }),
    lane('a'),
    lane('a#side', { side: true, parentKey: 'a' }),
    lane('a#shell', { shell: true, parentKey: 'a' }),
    lane('b', { selected: true }),
  ];
  const row = focusRow(model);
  assert.deepStrictEqual(row.tabs.map(t => t.key), ['dev', 'a', 'b']);
  assert.strictEqual(row.more, 0);
});

test('the open tab is the selected one, and only it', () => {
  const row = focusRow([lane('dev', { isDev: true }), lane('a', { selected: true }), lane('b')]);
  assert.deepStrictEqual(row.tabs.map(t => t.open), [false, true, false]);
});

test('C6: a selected side or shell tab marks its worktree tab as open', () => {
  for (const kind of ['side', 'shell']) {
    const model = [lane('dev', { isDev: true }), lane('a'), lane(`a#${kind}`, { [kind]: true, parentKey: 'a', selected: true }), lane('b')];
    const row = focusRow(model);
    assert.deepStrictEqual(row.tabs.map(t => [t.key, t.open]), [['dev', false], ['a', true], ['b', false]], kind);
  }
});

test('nothing selected: no tab is open', () => {
  const row = focusRow([lane('dev', { isDev: true }), lane('a')]);
  assert.ok(row.tabs.every(t => t.open === false));
});

test('F3: a row tab keeps only its key, label, open flag and the status dot\'s inputs', () => {
  const program = { state: 'working' };
  const full = lane('a', {
    selected: true, working: true, needsInput: false, program,
    pinned: true, night: true, messages: 3, mark: { emoji: 'x' }, pulse: 'needs', badge: 'merged', health: '90%',
    lockGlyph: 'open', occupancy: { tags: ['DX'], count: 1 }, resourceWarn: { pct: 50, level: 'amber' }, closable: true,
    issue: { number: 4 }, phaseText: 'ending', startError: 'boom',
  });
  const [t] = focusRow([full]).tabs;
  assert.deepStrictEqual(Object.keys(t).sort(), ['key', 'label', 'needsInput', 'open', 'program', 'working']);
  assert.deepStrictEqual(t, { key: 'a', label: 'a', open: true, working: true, needsInput: false, program });
});

test('a label that is not a non-empty string reads as the key', () => {
  const [t] = focusRow([{ key: 'k', label: '' }]).tabs;
  assert.strictEqual(t.label, 'k');
});

test('C13 (Miguel Y1): a lane whose side or shell tab needs you is kept before the overflow, as on the strip', () => {
  for (const kind of ['side', 'shell']) {
    const model = [
      lane('dev', { isDev: true, selected: true }), lane('b'), lane('a'),
      lane(`a#${kind}`, { [kind]: true, parentKey: 'a', needsInput: true }),
    ];
    const row = focusRow(model, 2);
    assert.deepStrictEqual(row.tabs.map(t => t.key), ['dev', 'a'], kind);
    assert.strictEqual(row.more, 1, kind);
  }
});

test('C13: a companion with unread messages keeps its lane too (the strip\'s needsYou), without a needs-you dot', () => {
  const model = [lane('dev', { isDev: true, selected: true }), lane('b'), lane('a'), lane('a#side', { side: true, parentKey: 'a', messages: 2 })];
  const row = focusRow(model, 2);
  assert.deepStrictEqual(row.tabs.map(t => t.key), ['dev', 'a']);
  assert.notStrictEqual(row.tabs[1].needsInput, true, 'messages keep the lane; only needsInput lights the dot');
});

test('C13: a companion that needs input lights its lane\'s needs-you dot; its working does not', () => {
  const asks = focusRow([lane('a', { needsInput: false }), lane('a#side', { side: true, parentKey: 'a', needsInput: true })]);
  assert.strictEqual(asks.tabs[0].needsInput, true);
  const works = focusRow([lane('a', { working: false }), lane('a#shell', { shell: true, parentKey: 'a', working: true })]);
  assert.strictEqual(works.tabs[0].working, false);
  assert.notStrictEqual(works.tabs[0].needsInput, true);
  const other = focusRow([lane('a'), lane('b'), lane('b#side', { side: true, parentKey: 'b', needsInput: true })]);
  assert.notStrictEqual(other.tabs[0].needsInput, true, 'another lane\'s companion lights only its own lane');
});

test('C7: past the capacity the rest are left out and counted; develop and the open tab always stay', () => {
  const model = [lane('dev', { isDev: true }), lane('a'), lane('b'), lane('c'), lane('d', { selected: true })];
  const row = focusRow(model, 3);
  assert.deepStrictEqual(row.tabs.map(t => t.key), ['dev', 'a', 'd']);
  assert.strictEqual(row.more, 2);
});

test('C6 + C7: a lane open through its side tab is kept like the selected one', () => {
  const model = [lane('dev', { isDev: true }), lane('a'), lane('b'), lane('b#side', { side: true, parentKey: 'b', selected: true })];
  const row = focusRow(model, 2);
  assert.deepStrictEqual(row.tabs.map(t => [t.key, t.open]), [['dev', false], ['b', true]]);
  assert.strictEqual(row.more, 1, '+N counts lanes, never companions');
});

test('junk in, an empty row out', () => {
  for (const junk of [null, undefined, 'x', 4, {}, [null, 3, 'x', { label: 'no key' }]]) {
    assert.deepStrictEqual(focusRow(junk), { tabs: [], more: 0 });
  }
});
