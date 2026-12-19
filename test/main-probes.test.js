'use strict';
/**
 * app/main-probes.js: the main process's headless-verification code, moved out of app/main.js. It loads under plain node, so what
 * source pins used to say about it is run here.
 */
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { capture, stripFileFor, startVaultProbe, homeProbeApi } = require('../app/main-probes');
const { tmpDir } = require('./tmp-dir');

function quietLog(t) {
  const lines = [];
  t.mock.method(console, 'log', (...a) => lines.push(a.map(String).join(' ')));
  return lines;
}

test('stripFileFor: the strip\'s file sits next to the view\'s', () => {
  assert.strictEqual(stripFileFor('C:/x/shot.png'), 'C:/x/shot.strip.png');
  assert.strictEqual(stripFileFor('C:/x/shot.PNG'), 'C:/x/shot.strip.png');
  assert.strictEqual(stripFileFor('C:/x/shot'), 'C:/x/shot.strip.png');
});

test('capture: an empty image is retried, and the PNG on disk is the one captured', async (t) => {
  const lines = quietLog(t);
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const png = Buffer.from('PNGDATA');
  let calls = 0;
  const wc = { capturePage: async () => { calls++; return { toPNG: () => (calls < 3 ? Buffer.alloc(0) : png) }; } };
  const file = path.join(tmpDir('cc-mprobe-'), 'shot.png');
  const done = capture(wc, file);
  for (let i = 0; i < 2; i++) { await new Promise(setImmediate); t.mock.timers.tick(700); }
  assert.strictEqual(await done, png.length);
  assert.strictEqual(calls, 3);
  assert.deepStrictEqual(fs.readFileSync(file), png);
  assert.strictEqual(lines.filter((l) => /came back empty/.test(l)).length, 2);
});

test('capture: four empty images throw, and nothing is written', async (t) => {
  quietLog(t);
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const wc = { capturePage: async () => ({ toPNG: () => Buffer.alloc(0) }) };
  const file = path.join(tmpDir('cc-mprobe-'), 'shot.png');
  const done = capture(wc, file);
  for (let i = 0; i < 3; i++) { await new Promise(setImmediate); t.mock.timers.tick(700); }
  await assert.rejects(done, /empty image 4 times/);
  assert.strictEqual(fs.existsSync(file), false);
});

test('startVaultProbe: the service is read when the timer fires (registerIpc runs before the launch window\'s record exists)', (t) => {
  const lines = quietLog(t);
  t.mock.timers.enable({ apis: ['setTimeout'] });
  let reads = 0;
  startVaultProbe({ value: 'hunter2', secretsOf: () => { reads++; return null; }, readClipboard: () => '' });
  assert.strictEqual(reads, 0, 'not read at the call');
  t.mock.timers.tick(2500);
  assert.strictEqual(reads, 1);
  assert.deepStrictEqual(lines, ['[vault-probe] no secret service for the launch window'], 'a missing record is said, not thrown');
});

test('startVaultProbe: it prints booleans and counts only, never the secret, and leaves the entry on disk', (t) => {
  const lines = quietLog(t);
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const entries = [];
  let clip = '';
  const secrets = {
    available: () => true,
    add: ({ label, secret }) => { const entry = { id: `e${entries.length}`, label }; entries.push({ ...entry, secret }); return { ok: true, entry }; },
    list: () => entries.map(({ id, label }) => ({ id, label })),
    reveal: (id) => { const e = entries.find((x) => x.id === id); return { ok: true, secret: e.secret }; },
    copy: (id) => { clip = entries.find((x) => x.id === id).secret; return { ok: true }; },
  };
  startVaultProbe({ value: 'hunter2', secretsOf: () => secrets, readClipboard: () => clip });
  t.mock.timers.tick(2500);
  assert.deepStrictEqual(lines, [
    '[vault-probe] available: true', '[vault-probe] stored: true ', '[vault-probe] listed: 1', '[vault-probe] list-leaks: false',
    '[vault-probe] revealed-matches: true', '[vault-probe] clipboard-matches: true', '[vault-probe] left-on-disk: true',
  ]);
  assert.ok(lines.every((l) => !l.includes('hunter2')));
  assert.strictEqual(entries.length, 1, 'not removed');
});

test('homeProbeApi: with no Home window every page action says so, and show() shows Home', async () => {
  let shown = 0;
  const api = homeProbeApi({ homeWindow: { win: () => null, isOpen: () => false, isVisible: () => false }, showHome: () => { shown++; } });
  assert.deepStrictEqual(await api.state(), { open: false, visible: false, focused: false, bounds: null, dom: null });
  assert.deepStrictEqual(await api.type('x'), { ok: false, error: 'Home is not open' });
  assert.deepStrictEqual(await api.navigate('about:blank'), { ok: false, error: 'Home is not open' });
  assert.deepStrictEqual(await api.close(), { ok: false, error: 'Home is not open' });
  assert.deepStrictEqual(await api.dblClick('k', 'open'), { ok: false, error: 'Home is not open' });
  assert.deepStrictEqual(await api.click('k', 'open'), { ok: false, error: 'no such button' });
  assert.deepStrictEqual(await api.show(), { ok: true });
  assert.strictEqual(shown, 1);
});

// 2026-12-19 D1, D2: verify/probe-home.js saves a picture of Home for Ricardo's live look
test('homeProbeApi.shot: a PNG of Home\'s page written to a .png file; refused with no Home or a file that is not a .png', async () => {
  const none = homeProbeApi({ homeWindow: { win: () => null }, showHome: () => {} });
  assert.deepStrictEqual(await none.shot('C:/x/home.png'), { ok: false, error: 'Home is not open' });
  const png = Buffer.from('PNGDATA');
  const win = { webContents: { capturePage: async () => ({ toPNG: () => png }) } };
  const api = homeProbeApi({ homeWindow: { win: () => win }, showHome: () => {} });
  const file = path.join(tmpDir('cc-home-shot-'), 'home.png');
  assert.deepStrictEqual(await api.shot(file), { ok: true, file, bytes: png.length });
  assert.deepStrictEqual(fs.readFileSync(file), png);
  assert.deepStrictEqual(await api.shot(path.join(path.dirname(file), 'home.txt')), { ok: false, error: 'homeShot needs a .png file' });
  assert.deepStrictEqual(await api.shot(5), { ok: false, error: 'homeShot needs a .png file' });
});

// PR #289 Miguel Y1: Home's memory, measured (verify/probe-home-memory.js): its renderer and the GPU process (where video decoders live)
test('homeProbeApi.memory: Home\'s renderer and the GPU process from the app metrics, in KB; no Home says so', async () => {
  const none = homeProbeApi({ homeWindow: { win: () => null }, showHome: () => {}, metrics: () => [] });
  assert.deepStrictEqual(await none.memory(), { ok: false, error: 'Home is not open' });
  const win = { webContents: { getOSProcessId: () => 42 } };
  const metrics = () => [
    { pid: 7, type: 'Browser', memory: { workingSetSize: 1, privateBytes: 2 } },
    { pid: 42, type: 'Tab', memory: { workingSetSize: 90000, privateBytes: 70000 } },
    { pid: 9, type: 'GPU', memory: { workingSetSize: 300000, privateBytes: 250000 } },
  ];
  const api = homeProbeApi({ homeWindow: { win: () => win }, showHome: () => {}, metrics });
  assert.deepStrictEqual(await api.memory(), { ok: true, home: { pid: 42, workingSetKB: 90000, privateKB: 70000 }, gpu: { pid: 9, workingSetKB: 300000, privateKB: 250000 } });
  const noGpu = homeProbeApi({ homeWindow: { win: () => win }, showHome: () => {}, metrics: () => metrics().slice(0, 2) });
  assert.deepStrictEqual((await noGpu.memory()).gpu, null);
});

// PR #289 Miguel G1: keyboard focus (focusVisible) on a card's button, and the ring it shows
test('homeProbeApi.focus: focuses the card\'s button as the keyboard would and reads its outline; no button or no Home says so', async () => {
  const ran = [];
  const answer = { ok: true, visible: true, outline: '2px solid rgb(1, 2, 3)' };
  // the probe's Home window sits off the desktop and is never brought to the front (it would take Ricardo's keyboard): DevTools'
  // focus emulation lets the page match :focus-visible without the OS focus, and is let go after
  let attached = false;
  const debuggerStub = { isAttached: () => attached, attach: () => { ran.push('attach'); attached = true; }, detach: () => { ran.push('detach'); attached = false; },
    sendCommand: async (m, p) => { ran.push(`${m} ${JSON.stringify(p)}`); return {}; } };
  const win = { webContents: { debugger: debuggerStub, executeJavaScript: async (js) => { ran.push(js); return js.includes('"gone"') ? null : answer; } } };
  const api = homeProbeApi({ homeWindow: { win: () => win }, showHome: () => {} });
  assert.deepStrictEqual(await api.focus('c:\\p', 'open'), answer);
  assert.deepStrictEqual(ran.slice(0, 2), ['attach', 'Emulation.setFocusEmulationEnabled {"enabled":true}']);
  assert.match(ran[2], /focus\(\{ focusVisible: true \}\)/);
  assert.match(ran[2], /:focus-visible/);
  assert.deepStrictEqual(ran.slice(3), ['Emulation.setFocusEmulationEnabled {"enabled":false}', 'detach']);
  assert.strictEqual(attached, false);
  ran.length = 0;
  assert.deepStrictEqual(await api.focus('gone', 'open'), { ok: false, error: 'no such button' });
  const none = homeProbeApi({ homeWindow: { win: () => null }, showHome: () => {} });
  assert.deepStrictEqual(await none.focus('k', 'open'), { ok: false, error: 'no such button' });
});
