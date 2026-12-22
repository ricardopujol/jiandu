'use strict';
/**
 * The strip page in focus mode (documentation/DESIGN_FOCUS_COLOUR_FRAME.md): told focus mode is on, it draws only the
 * worktree tab row -- worktree tabs (F2), the status dot and label (F3), the open tab marked (C4, C6), 72 px then "+N"
 * (C7) -- in the selected tab's app and text colours (C3, C12). Which tabs and marks is app/tab-lanes.js focusRow's
 * (test/tab-lanes-focus.test.js); this pins the page's half. Against a minimal fake DOM, as test/tab-strip-lanes.test.js.
 */
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');

const strip = require('../app/tab-strip');
const { paint, setFocusMode, paintFrame } = strip;

function node(tag) {
  const n = {
    tag, className: '', textContent: '', title: '', hidden: false, type: '', dataset: {}, draggable: false, parentNode: null,
    value: '', disabled: false, onclick: null, children: [], listeners: {}, offsetWidth: 0, clientWidth: 0, scrollWidth: 0, id: '',
    appendChild(c) { n.children.push(c); c.parentNode = n; return c; },
    replaceChildren(...cs) { n.children = cs; for (const c of cs) c.parentNode = n; },
    addEventListener(name, fn) { n.listeners[name] = fn; },
    getBoundingClientRect() { return { left: 0, width: 100 }; },
    classList: {
      add(c) { if (!n.className.split(' ').includes(c)) n.className = `${n.className} ${c}`.trim(); },
      remove(c) { n.className = n.className.split(' ').filter(x => x !== c).join(' '); },
      contains(c) { return n.className.split(' ').includes(c); },
      toggle(c, on) { if (on) n.classList.add(c); else n.classList.remove(c); },
    },
  };
  return n;
}
function fakeDoc({ room = null } = {}) {
  const byId = {
    tabs: node('div'), pane: node('div'), 'pane-text': node('div'), 'pane-retry': node('button'), lanes: node('button'),
    'focus-more': node('span'),
  };
  if (room !== null) {
    byId.strip = node('div');
    byId.strip.clientWidth = room;
    byId.strip.children = [byId.tabs, byId.lanes, byId['focus-more']];
  }
  const props = new Map();
  return {
    byId, props, body: node('body'), createElement: node, getElementById: (id) => byId[id],
    documentElement: { style: { setProperty: (k, v) => props.set(k, v), removeProperty: (k) => props.delete(k) } },
    defaultView: { matchMedia: () => ({ matches: false }), getComputedStyle: () => ({ minWidth: '0px', marginLeft: '0px', marginRight: '0px' }) },
  };
}
const entry = (o) => ({
  key: 'k', label: 'feat/a', isDev: false, selected: false, started: true, closable: true,
  working: false, needsInput: false, lockGlyph: null, health: null, phase: 'live', error: null,
  starting: false, startError: null, ...o,
});
const bridgeSpy = () => {
  const calls = [];
  return {
    calls, select: (k) => calls.push(['select', k]), close: () => {}, contextMenu: () => {},
    lanes: (hidden) => calls.push(['lanes', hidden]), reorder: () => {},
  };
};
const keysOf = (doc) => doc.byId.tabs.children.map(t => t.dataset.key);
const classesOf = (t) => t.className.split(' ');
const kidClasses = (t) => t.children.map(c => c.className);

function withFocus(doc, fn) {
  setFocusMode(doc, true);
  try { return fn(); } finally { setFocusMode(doc, false); }
}

test('focus mode puts the focus-mode class on the body, and off again', () => {
  const doc = fakeDoc();
  setFocusMode(doc, true);
  assert.ok(doc.body.classList.contains('focus-mode'));
  setFocusMode(doc, false);
  assert.ok(!doc.body.classList.contains('focus-mode'));
  setFocusMode(doc, 'yes');
  assert.ok(!doc.body.classList.contains('focus-mode'), 'only a real true turns it on');
});

test('F2 + C6: the row shows worktree tabs only, and a selected side tab marks its lane as open', () => {
  const doc = fakeDoc();
  const model = [
    entry({ key: 'dev', label: 'develop', isDev: true }),
    entry({ key: 'a', label: 'feat/a' }),
    entry({ key: 'a#side', label: 'reader', side: true, parentKey: 'a', selected: true }),
    entry({ key: 'a#shell', label: 'shell', shell: true, parentKey: 'a' }),
  ];
  withFocus(doc, () => paint(doc, { model, mode: 'tabs' }, bridgeSpy()));
  assert.deepStrictEqual(keysOf(doc), ['dev', 'a']);
  const [dev, a] = doc.byId.tabs.children;
  assert.ok(classesOf(a).includes('open'));
  assert.ok(!classesOf(dev).includes('open'));
});

test('F3: a row tab draws its status dot and its label, and no other mark', () => {
  const doc = fakeDoc();
  const busy = entry({
    key: 'a', label: 'feat/a', selected: true, working: true,
    pinned: true, night: true, messages: 2, mark: { emoji: '*' }, pulse: 'needs', badge: 'merged', health: '9',
    lockGlyph: 'open', occupancy: { tags: ['DX'], count: 1 }, resourceWarn: { pct: 60, level: 'red' },
  });
  withFocus(doc, () => paint(doc, { model: [busy], mode: 'tabs' }, bridgeSpy()));
  const [t] = doc.byId.tabs.children;
  const kids = kidClasses(t);
  assert.strictEqual(kids[kids.length - 1], 'label');
  assert.ok(kids.slice(0, -1).every(c => /^dot /.test(c)), `only dots before the label: ${kids}`);
  assert.ok(kids.length >= 2, 'the working dot is drawn');
  for (const c of ['pulse-needs', 'night', 'occupied', 'selected', 'dim']) assert.ok(!classesOf(t).includes(c), c);
  assert.strictEqual(t.draggable, false, 'no drag to reorder in focus mode');
});

test('a click on a row tab selects it', () => {
  const doc = fakeDoc();
  const b = bridgeSpy();
  withFocus(doc, () => paint(doc, { model: [entry({ key: 'dev', isDev: true }), entry({ key: 'a' })], mode: 'tabs' }, b));
  doc.byId.tabs.children[1].listeners.click({});
  assert.deepStrictEqual(b.calls, [['select', 'a']]);
});

test('C7: in 72 px slots, the tabs past the room are left out and the row ends in "+N"', () => {
  const doc = fakeDoc({ room: 72 * 3 + 24 });     // three tabs of room after the 24 px safety
  const model = Array.from({ length: 6 }, (_, i) => entry({ key: i ? `l${i}` : 'dev', isDev: i === 0, selected: i === 0 }));
  withFocus(doc, () => paint(doc, { model, mode: 'tabs' }, bridgeSpy()));
  assert.deepStrictEqual(keysOf(doc), ['dev', 'l1', 'l2']);
  assert.strictEqual(doc.byId['focus-more'].hidden, false);
  assert.strictEqual(doc.byId['focus-more'].textContent, '+3');
});

test('C7: everything fits: no "+N"', () => {
  const doc = fakeDoc({ room: 1000 });
  withFocus(doc, () => paint(doc, { model: [entry({ key: 'dev', isDev: true, selected: true })], mode: 'tabs' }, bridgeSpy()));
  assert.strictEqual(doc.byId['focus-more'].hidden, true);
  assert.strictEqual(doc.byId['focus-more'].textContent, '');
});

test('leaving focus mode paints the normal strip again: side tabs and the Lanes button come back', () => {
  const doc = fakeDoc();
  const payload = { model: [entry({ key: 'a', selected: true }), entry({ key: 'a#side', side: true, parentKey: 'a' })], mode: 'tabs' };
  withFocus(doc, () => paint(doc, payload, bridgeSpy()));
  assert.deepStrictEqual(keysOf(doc), ['a']);
  paint(doc, payload, bridgeSpy());
  assert.deepStrictEqual(keysOf(doc), ['a', 'a#side']);
  assert.strictEqual(doc.byId['focus-more'].hidden, true, 'the +N is focus mode\'s only');
});

test('setFocusMode repaints the last payload it is given', () => {
  const doc = fakeDoc();
  const payload = { model: [entry({ key: 'a', selected: true }), entry({ key: 'a#shell', shell: true, parentKey: 'a' })], mode: 'tabs' };
  setFocusMode(doc, true, payload, bridgeSpy());
  try { assert.deepStrictEqual(keysOf(doc), ['a']); } finally { setFocusMode(doc, false, payload, bridgeSpy()); }
  assert.deepStrictEqual(keysOf(doc), ['a', 'a#shell']);
});

test('a tab that ended during focus mode does not fade out as a late ghost when focus mode ends (Miguel G4)', () => {
  const restore = strip.fade.use({ schedule: () => {} });
  try {
    const doc = fakeDoc();
    const both = { model: [entry({ key: 'a', selected: true }), entry({ key: 'b' })], mode: 'tabs' };
    const onlyA = { model: [entry({ key: 'a', selected: true })], mode: 'tabs' };
    paint(doc, both, bridgeSpy());
    assert.deepStrictEqual(keysOf(doc), ['a', 'b']);
    setFocusMode(doc, true, both, bridgeSpy());
    paint(doc, onlyA, bridgeSpy());   // b ends while the row is up
    setFocusMode(doc, false, onlyA, bridgeSpy());
    assert.deepStrictEqual(keysOf(doc), ['a'], 'no ghost of b');
    assert.ok(!doc.byId.tabs.children.some(t => classesOf(t).includes('leaving')));
  } finally { restore(); }
});

test('C3/C12: paintFrame sets the row\'s colours from #rrggbb only, and null puts the strip\'s own back', () => {
  const doc = fakeDoc();
  assert.strictEqual(paintFrame(doc, { bg: '#123456', text: '#ABCDEF' }), true);
  assert.strictEqual(doc.props.get('--frame-bg'), '#123456');
  assert.strictEqual(doc.props.get('--frame-text'), '#ABCDEF');
  paintFrame(doc, { bg: 'red', text: null });
  assert.ok(!doc.props.has('--frame-bg'), 'a non-hex is never written into a style');
  assert.ok(!doc.props.has('--frame-text'));
  paintFrame(doc, { bg: '#000000', text: '#ffffff' });
  paintFrame(doc, null);
  assert.ok(!doc.props.has('--frame-bg') && !doc.props.has('--frame-text'), 'junk clears both');
  assert.strictEqual(paintFrame(null, {}), false);
});

test('the page wires both pushes, and the row\'s CSS follows the design', () => {
  const js = fs.readFileSync(path.join(__dirname, '..', 'app', 'tab-strip.js'), 'utf8');
  assert.match(js, /root\.strip\.onFrame\(/);
  assert.match(js, /root\.strip\.onFocusMode\(/);
  const html = fs.readFileSync(path.join(__dirname, '..', 'app', 'tab-strip.html'), 'utf8');
  assert.match(html, /id="focus-more"/);
  // C1/C9: 28 px, 34 when frameless; C3: the app colour; C4: the open tab's accent label and 2 px line, others at 72%.
  assert.match(html, /body\.focus-mode #strip \{[^}]*height: 28px;[^}]*background: var\(--frame-bg, var\(--bg\)\)/);
  assert.match(html, /body\.focus-mode\.frameless #strip \{ height: 34px; \}/);
  // Miguel G5: an issue picker open across Ctrl+Shift+F sits right under the row, not 6 px below it.
  assert.match(html, /body\.focus-mode #issues-panel \{ top: 28px; \}/);
  assert.match(html, /body\.focus-mode\.frameless #issues-panel \{ top: 34px; \}/);
  assert.match(html, /body\.focus-mode \.tab \{[^}]*min-width: 72px;[^}]*opacity: 0\.72;/);
  assert.match(html, /body\.focus-mode \.tab\.open \.label \{[^}]*color: var\(--accent\);[^}]*border-bottom: 2px solid var\(--accent\);/);
});

test('F1 B + C1/C5: the tab page\'s focus mode puts the picture and terminal inside a 7 px frame with a 1 px accent line', () => {
  const html = fs.readFileSync(path.join(__dirname, '..', 'app', 'renderer.html'), 'utf8');
  assert.match(html, /body\.focus-mode \{ --focus-frame: 7px; background: var\(--bg\); \}/);
  assert.match(html, /body\.focus-mode #bg \{ inset: 0 var\(--focus-frame\) var\(--focus-frame\) var\(--focus-frame\); \}/);
  const term = html.match(/body\.focus-mode #termwrap \{[^}]*\}/);
  assert.ok(term, 'the focus-mode #termwrap rule');
  assert.match(term[0], /left: var\(--focus-frame\) !important; top: 0 !important;/);
  assert.match(term[0], /width: calc\(100% - 2 \* var\(--focus-frame\)\) !important; height: calc\(100% - var\(--focus-frame\)\) !important;/);
  assert.match(term[0], /box-shadow: inset 0 0 0 1px color-mix\(in srgb, var\(--accent\) 70%, transparent\);/);
});
