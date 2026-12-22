'use strict';
/**
 * #213 V1: Jiandu Home's tab row (Projects, the default, and Machine) and the Machine tab's one switch, drawn by app/home-display.js
 * in the real app/home.html. The page decides nothing: the switch shows main's state and asks main; the count line shows main's count,
 * and nothing at all when the count is not known.
 */
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { JSDOM } = require('jsdom');
const D = require('../app/home-display');

const HTML = fs.readFileSync(path.join(__dirname, '..', 'app', 'home.html'), 'utf8');

function livePage(answer = () => ({ ok: true })) {
  const dom = new JSDOM(HTML.replace(/<script[^>]*><\/script>/g, ''), { runScripts: 'outside-only' });
  const acts = [];
  const page = { dom, acts, onModel: null, doc: dom.window.document };
  dom.window.eval(fs.readFileSync(path.join(__dirname, '..', 'app', 'home-display.js'), 'utf8'));
  dom.window.home = { onModel: (fn) => { page.onModel = fn; }, act: (m) => { acts.push(JSON.parse(JSON.stringify(m))); return Promise.resolve(answer(m)); } };
  dom.window.homeDisplay.start(dom.window.document, dom.window.home, { loadStill: () => null });
  return page;
}
const settle = () => new Promise((r) => setImmediate(r));
const payload = (machine) => ({ cards: [], summary: { open: 0, needs: 0, total: 0, shown: 0 }, filter: '', empty: 'No projects yet.', now: 1, ...(machine ? { machine } : {}) });

test('movingCountText (V4, V6: a GIF moves too): one, many, a real none; an unknown or odd count is no line', () => {
  assert.strictEqual(D.movingCountText(1), '1 window has a moving background now.');
  assert.strictEqual(D.movingCountText(3), '3 windows have a moving background now.');
  assert.strictEqual(D.movingCountText(0), 'No window has a moving background now.');
  for (const odd of [null, undefined, -1, 1.5, NaN, '2']) assert.strictEqual(D.movingCountText(odd), '', String(odd));
});

test('the tab row: Projects is the default; Machine shows its panel and hides the grid, the filter and the folder button', () => {
  const p = livePage();
  const { doc } = p;
  const tabs = [...doc.querySelectorAll('[role="tab"]')].map((t) => [t.textContent, t.getAttribute('aria-selected')]);
  assert.deepStrictEqual(tabs, [['Projects', 'true'], ['Machine', 'false']]);
  assert.strictEqual(doc.getElementById('machine-panel').hidden, true);
  assert.strictEqual(doc.getElementById('projects-panel').hidden, false);
  doc.querySelector('#tabs [data-tab="machine"]').click();
  assert.strictEqual(doc.getElementById('machine-panel').hidden, false);
  assert.strictEqual(doc.getElementById('projects-panel').hidden, true);
  assert.strictEqual(doc.body.getAttribute('data-tab'), 'machine');
  assert.match(HTML, /body\[data-tab="machine"\] #filter/, 'the CSS hides the filter on Machine');
  assert.strictEqual(doc.querySelector('#tabs [data-tab="machine"]').getAttribute('aria-selected'), 'true');
  doc.querySelector('#tabs [data-tab="projects"]').click();
  assert.strictEqual(doc.getElementById('projects-panel').hidden, false);
  assert.strictEqual(p.acts.length, 0, 'switching tabs asks main nothing');
});

test('the switch has Ricardo\'s words and follows main\'s state from every push', () => {
  const p = livePage();
  const { doc } = p;
  const sw = doc.getElementById('pause-videos');
  assert.match(doc.querySelector('label[for="pause-videos"]').textContent, /Pause video backgrounds in every window/);
  assert.strictEqual(sw.getAttribute('role'), 'switch');
  p.onModel(payload({ videosPaused: true, movingWindows: 2 }));
  assert.strictEqual(sw.checked, true);
  assert.strictEqual(sw.disabled, false);
  p.onModel(payload({ videosPaused: false, movingWindows: 2 }));
  assert.strictEqual(sw.checked, false);
});

test('the count line: main\'s count in words; a null count hides the line (never a 0 it does not know)', () => {
  const p = livePage();
  const line = p.doc.getElementById('moving-count');
  p.onModel(payload({ videosPaused: false, movingWindows: 2 }));
  assert.strictEqual(line.textContent, '2 windows have a moving background now.');
  assert.strictEqual(line.hidden, false);
  p.onModel(payload({ videosPaused: false, movingWindows: null }));
  assert.strictEqual(line.hidden, true);
  assert.strictEqual(line.textContent, '');
});

test('a click asks main with a real boolean; a refusal puts the switch back and says why', async () => {
  const p = livePage((m) => (m.on === true ? { ok: false, error: 'the pause was not set' } : { ok: true }));
  const { doc } = p;
  p.onModel(payload({ videosPaused: false, movingWindows: 1 }));
  const sw = doc.getElementById('pause-videos');
  sw.click();
  assert.deepStrictEqual(p.acts, [{ action: 'videos-paused', on: true }]);
  assert.strictEqual(sw.disabled, true, 'one ask at a time');
  await settle();
  assert.strictEqual(sw.checked, false, 'main said no: back to main\'s state');
  assert.strictEqual(sw.disabled, false);
  assert.match(doc.getElementById('machine-note').textContent, /not set/);
});

test('a push while the ask is out does not flip the switch under the click; the answer settles it', async () => {
  let answer = null;
  const p = livePage(() => new Promise((r) => { answer = r; }));
  p.onModel(payload({ videosPaused: false, movingWindows: 1 }));
  const sw = p.doc.getElementById('pause-videos');
  sw.click();
  p.onModel(payload({ videosPaused: false, movingWindows: 1 }));
  assert.strictEqual(sw.checked, true, 'the stale push waits for the answer');
  answer({ ok: true });
  await settle();
  p.onModel(payload({ videosPaused: true, movingWindows: 1 }));
  assert.strictEqual(sw.checked, true);
  assert.strictEqual(p.doc.getElementById('machine-note').textContent, '');
});

test('a payload with no machine facts (an older main) leaves the switch off and disabled, and no count', () => {
  const p = livePage();
  p.onModel(payload(null));
  assert.strictEqual(p.doc.getElementById('pause-videos').disabled, true);
  assert.strictEqual(p.doc.getElementById('moving-count').hidden, true);
});

test('the tab row keys (Miguel G5): arrows move and wrap, Home goes to the first tab, End to the last; each takes focus', () => {
  const p = livePage();
  const { doc } = p;
  const row = doc.getElementById('tabs');
  const key = (k) => {
    const e = new p.dom.window.KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true });
    doc.activeElement.dispatchEvent(e);
    return e.defaultPrevented;
  };
  const selected = () => doc.querySelector('#tabs [aria-selected="true"]').getAttribute('data-tab');
  doc.querySelector('#tabs [data-tab="projects"]').focus();
  assert.strictEqual(row.contains(doc.activeElement), true);
  assert.strictEqual(key('End'), true);
  assert.strictEqual(selected(), 'machine');
  assert.strictEqual(doc.activeElement.getAttribute('data-tab'), 'machine');
  assert.strictEqual(key('Home'), true);
  assert.strictEqual(selected(), 'projects');
  assert.strictEqual(doc.activeElement.getAttribute('data-tab'), 'projects');
  assert.strictEqual(key('ArrowLeft'), true, 'wraps to the last');
  assert.strictEqual(selected(), 'machine');
  assert.strictEqual(key('ArrowRight'), true, 'wraps to the first');
  assert.strictEqual(selected(), 'projects');
  assert.strictEqual(key('a'), false, 'other keys are the page\'s');
  assert.strictEqual(selected(), 'projects');
});
