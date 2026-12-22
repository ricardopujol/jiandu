'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { EventEmitter } = require('node:events');
const fc = require('fast-check');

const {
  readPlayback, registerPlaybackHandlers, GET_CHANNEL, PUSH_CHANNEL,
} = require('../app/playback-bridge');

function fakeWin({ minimised = false, visible = true } = {}) {
  const w = new EventEmitter();
  w.minimised = minimised;
  w.visible = visible;
  w.isMinimized = () => w.minimised;
  w.isVisible = () => w.visible;
  w.isDestroyed = () => false;
  return w;
}
function fakePower({ battery = false } = {}) {
  const p = new EventEmitter();
  p.battery = battery;
  p.isOnBatteryPower = () => p.battery;
  return p;
}
function fakeIpc() {
  const handlers = {};
  return { handlers, handle: (ch, fn) => { handlers[ch] = fn; } };
}

// --- #213 V2/V3: the pause from Jiandu Home rides on the same push, to every window, also one watched later -----------------

function manyWindows({ paused = () => false } = {}) {
  const ipc = fakeIpc();
  const power = fakePower();
  const reg = registerPlaybackHandlers({
    ipcMain: ipc, powerMonitor: power, isSender: () => true, winOf: (sender) => sender.win, videosPaused: paused,
  });
  return { ipc, power, reg };
}

test('#213: readPlayback carries videosPaused, a real boolean; no getter, or one that throws or lies, is not paused', () => {
  assert.strictEqual(readPlayback({ win: fakeWin(), powerMonitor: fakePower(), videosPaused: () => true }).videosPaused, true);
  assert.strictEqual(readPlayback({ win: fakeWin(), powerMonitor: fakePower() }).videosPaused, false);
  for (const odd of [() => 'yes', () => 1, () => { throw new Error('x'); }, 'true']) {
    assert.strictEqual(readPlayback({ win: fakeWin(), powerMonitor: fakePower(), videosPaused: odd }).videosPaused, false);
  }
});

test('#213: recheck() pushes the new pause to every watched window, once, and nothing when it did not change', () => {
  let paused = false;
  const { reg } = manyWindows({ paused: () => paused });
  const a = []; const b = [];
  reg.watch(fakeWin(), (ch, v) => a.push([ch, v]));
  reg.watch(fakeWin(), (ch, v) => b.push([ch, v]));
  reg.recheck();
  assert.deepStrictEqual([a.length, b.length], [0, 0], 'nothing changed');
  paused = true;
  reg.recheck();
  assert.deepStrictEqual(a, [[PUSH_CHANNEL, { minimised: false, hidden: false, onBattery: false, videosPaused: true }]]);
  assert.deepStrictEqual(b.map((x) => x[1].videosPaused), [true]);
  reg.recheck();
  assert.strictEqual(a.length, 1, 'the same state is not pushed twice');
  paused = false;
  reg.recheck();
  assert.deepStrictEqual(a.map((x) => x[1].videosPaused), [true, false], 'off: the videos play again');
});

test('#213 V3: a window opened while paused is paused from its first ask, and its first push is not a stale one', () => {
  const { ipc, reg } = manyWindows({ paused: () => true });
  const win = fakeWin();
  const sent = [];
  reg.watch(win, (ch, v) => sent.push(v));
  assert.strictEqual(ipc.handlers[GET_CHANNEL]({ sender: { win } }).videosPaused, true, 'the page asks on load');
  reg.recheck();
  assert.strictEqual(sent.length, 0, 'already known as paused: no push');
});

test('#213: a window that is no longer watched hears no pause', () => {
  let paused = false;
  const { reg } = manyWindows({ paused: () => paused });
  const sent = [];
  const stop = reg.watch(fakeWin(), (ch, v) => sent.push(v));
  stop();
  paused = true;
  reg.recheck();
  assert.strictEqual(sent.length, 0);
});

test('PROPERTY #213: after any run of pause changes and rechecks, every watched window last heard the current pause', () => {
  fc.assert(fc.property(fc.array(fc.record({ set: fc.boolean(), windows: fc.integer({ min: 0, max: 2 }) }), { maxLength: 20 }), (steps) => {
    let paused = false;
    const { reg } = manyWindows({ paused: () => paused });
    const heard = [];        // per window: the last videosPaused it was told (from its watch-time state, then its pushes)
    for (const step of steps) {
      for (let i = 0; i < step.windows; i += 1) {
        const idx = heard.length;
        heard.push(paused);
        reg.watch(fakeWin(), (ch, v) => { heard[idx] = v.videosPaused; });
      }
      paused = step.set;
      reg.recheck();
    }
    for (const h of heard) assert.strictEqual(h, paused);
  }));
});

test('the channels are pinned', () => {
  assert.strictEqual(GET_CHANNEL, 'playback:get');
  assert.strictEqual(PUSH_CHANNEL, 'playback-state');
});

test('readPlayback reports the window and the power, and a hidden window counts as not visible', () => {
  assert.deepStrictEqual(readPlayback({ win: fakeWin(), powerMonitor: fakePower() }),
    { minimised: false, hidden: false, onBattery: false, videosPaused: false });
  assert.deepStrictEqual(readPlayback({ win: fakeWin({ minimised: true }), powerMonitor: fakePower({ battery: true }) }),
    { minimised: true, hidden: false, onBattery: true, videosPaused: false });
  assert.strictEqual(readPlayback({ win: fakeWin({ visible: false }), powerMonitor: fakePower() }).hidden, true);
});

test('readPlayback says unknown, not false, when it cannot tell', () => {
  const broken = { isOnBatteryPower: () => { throw new Error('no power api'); } };
  assert.strictEqual(readPlayback({ win: fakeWin(), powerMonitor: broken }).onBattery, null);
  assert.strictEqual(readPlayback({ win: fakeWin(), powerMonitor: { isOnBatteryPower: () => 'yes' } }).onBattery, null,
    'only a real boolean is an answer');
  assert.strictEqual(readPlayback({ win: fakeWin(), powerMonitor: null }).onBattery, null);
  const noWin = readPlayback({ win: null, powerMonitor: fakePower() });
  assert.strictEqual(noWin.minimised, null);
  assert.strictEqual(noWin.hidden, null);
  const tornDown = { isDestroyed: () => true, isMinimized: () => { throw new Error('destroyed'); } };
  assert.strictEqual(readPlayback({ win: tornDown, powerMonitor: fakePower() }).minimised, null);
});

test('the page can ask for the state, and only a tab view of this window is answered', () => {
  const ipc = fakeIpc();
  registerPlaybackHandlers({
    ipcMain: ipc, win: fakeWin({ minimised: true }), powerMonitor: fakePower(),
    isSender: (s) => s === 'mine', send: () => {},
  });
  assert.deepStrictEqual(ipc.handlers[GET_CHANNEL]({ sender: 'mine' }), { minimised: true, hidden: false, onBattery: false, videosPaused: false });
  assert.strictEqual(ipc.handlers[GET_CHANNEL]({ sender: 'someone else' }), null);
  assert.strictEqual(ipc.handlers[GET_CHANNEL](null), null);
});

test('minimise, restore, hide, show and the power source each push the new state to every view', () => {
  const win = fakeWin();
  const power = fakePower();
  const sent = [];
  registerPlaybackHandlers({ ipcMain: fakeIpc(), win, powerMonitor: power, isSender: () => true, send: (ch, v) => sent.push([ch, v]) });

  win.minimised = true; win.emit('minimize');
  assert.deepStrictEqual(sent.pop(), [PUSH_CHANNEL, { minimised: true, hidden: false, onBattery: false, videosPaused: false }]);
  win.minimised = false; win.emit('restore');
  assert.deepStrictEqual(sent.pop(), [PUSH_CHANNEL, { minimised: false, hidden: false, onBattery: false, videosPaused: false }]);
  win.visible = false; win.emit('hide');
  assert.strictEqual(sent.pop()[1].hidden, true);
  win.visible = true; win.emit('show');
  assert.strictEqual(sent.pop()[1].hidden, false);
  power.battery = true; power.emit('on-battery');
  assert.strictEqual(sent.pop()[1].onBattery, true);
  power.battery = false; power.emit('on-ac');
  assert.strictEqual(sent.pop()[1].onBattery, false);
  assert.strictEqual(sent.length, 0);
});

test('an unchanged state is not pushed again', () => {
  const win = fakeWin();
  const sent = [];
  registerPlaybackHandlers({ ipcMain: fakeIpc(), win, powerMonitor: fakePower(), isSender: () => true, send: (ch, v) => sent.push(v) });
  win.emit('restore');
  win.emit('show');
  assert.strictEqual(sent.length, 0, 'nothing changed since registration');
});

test('a send that throws (the window is going away) does not escape the listener', () => {
  const win = fakeWin();
  registerPlaybackHandlers({ ipcMain: fakeIpc(), win, powerMonitor: fakePower(), isSender: () => true, send: () => { throw new Error('gone'); } });
  win.minimised = true;
  assert.doesNotThrow(() => win.emit('minimize'));
});

test('a missing power monitor still registers the window events', () => {
  const win = fakeWin();
  const sent = [];
  registerPlaybackHandlers({ ipcMain: fakeIpc(), win, powerMonitor: null, isSender: () => true, send: (ch, v) => sent.push(v) });
  win.minimised = true; win.emit('minimize');
  assert.strictEqual(sent.length, 1);
  assert.strictEqual(sent[0].onBattery, null);
});

// --- Miguel G4: the single-window form carries the pause too, and its recheck pushes a change ----------------------------------

test('G4: the single-window form answers and pushes videosPaused; its recheck() pushes a changed pause once', () => {
  const ipc = fakeIpc();
  let paused = true;
  const sent = [];
  const reg = registerPlaybackHandlers({
    ipcMain: ipc, win: fakeWin(), powerMonitor: fakePower(), isSender: () => true, send: (ch, v) => sent.push([ch, v]),
    videosPaused: () => paused,
  });
  assert.strictEqual(ipc.handlers[GET_CHANNEL]({ sender: 'mine' }).videosPaused, true);
  paused = false;
  reg.recheck();
  assert.deepStrictEqual(sent, [[PUSH_CHANNEL, { minimised: false, hidden: false, onBattery: false, videosPaused: false }]]);
  reg.recheck();
  assert.strictEqual(sent.length, 1, 'nothing changed: no second push');
});
