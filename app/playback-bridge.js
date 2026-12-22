'use strict';
/**
 * Main's half of "does the background video play" (BACKLOG #34): the two facts
 * only main knows, pushed to every tab view.
 *
 *   minimised / hidden   the window's own state. Main tracks it from events, the
 *                        way it tracks focus (app/main.js: `win.isFocused()` was
 *                        measured lying while minimised) -- but here the page's
 *                        own `visibilitychange` is a second witness, and the page
 *                        plays only when BOTH agree it is on screen.
 *   onBattery            Electron's powerMonitor. A desktop with no battery says
 *                        false; a failed read says null, which is UNKNOWN.
 *
 * The decision itself (app/bg-media-display.js shouldPlay) lives with the page;
 * this only reports the inputs. Read-only: nothing here changes the window.
 *
 * Its own module so it can be tested without booting Electron.
 */

const GET_CHANNEL = 'playback:get';
const PUSH_CHANNEL = 'playback-state';

const bool = (fn) => {
  try {
    const v = fn();
    return typeof v === 'boolean' ? v : null;
  } catch {
    return null;
  }
};

/**
 * { minimised, hidden, onBattery, videosPaused }: the first three a boolean or null when they can't be told. videosPaused is main's
 * OWN state (the switch in Jiandu Home's Machine tab, #213), so it is never unknown: only a getter answering a real `true` is paused.
 */
function readPlayback({ win, powerMonitor, videosPaused } = {}) {
  const live = !!win && !(typeof win.isDestroyed === 'function' && win.isDestroyed());
  return {
    minimised: live && typeof win.isMinimized === 'function' ? bool(() => win.isMinimized()) : null,
    hidden: live && typeof win.isVisible === 'function' ? bool(() => !win.isVisible()) : null,
    onBattery: powerMonitor && typeof powerMonitor.isOnBatteryPower === 'function'
      ? bool(() => powerMonitor.isOnBatteryPower()) : null,
    videosPaused: typeof videosPaused === 'function' && bool(videosPaused) === true,
  };
}

const same = (a, b) => !!a && !!b && a.minimised === b.minimised && a.hidden === b.hidden && a.onBattery === b.onBattery
  && a.videosPaused === b.videosPaused;

/**
 * `isSender` and `send` as in avatar-bridge: the window is a shell of tab views,
 * so "from this window" means "from one of its views", and a push goes to every
 * view. A push happens only when the state actually changed.
 */
function registerPlaybackHandlers({ ipcMain, win, powerMonitor, isSender, send, winOf, videosPaused }) {
  if (typeof winOf === 'function') return registerPlaybackForWindows({ ipcMain, powerMonitor, isSender, winOf, videosPaused });
  // the pause (#213) rides on this form too (Miguel G4): a single-window wiring must not hold a paused window's videos playing
  const read = () => readPlayback({ win, powerMonitor, videosPaused });
  let last = read();
  const fromWindow = (e) => !!e && typeof isSender === 'function' && isSender(e.sender) === true;

  ipcMain.handle(GET_CHANNEL, (e) => (fromWindow(e) ? read() : null));

  const changed = () => {
    const now = read();
    if (same(now, last)) return;
    last = now;
    try { send(PUSH_CHANNEL, now); } catch { /* the window is going away */ }
  };
  if (win && typeof win.on === 'function') {
    for (const ev of ['minimize', 'restore', 'show', 'hide']) win.on(ev, changed);
  }
  if (powerMonitor && typeof powerMonitor.on === 'function') {
    for (const ev of ['on-battery', 'on-ac']) powerMonitor.on(ev, changed);
  }
  return { recheck: changed };
}

/**
 * The several-windows form (`winOf(sender)` names the window of the asking page): the channel is registered ONCE and `watch(win, send)` is
 * called for each window as it is made; each window has its own `last`, a push goes through that window's own `send`, and a battery
 * change re-checks every watched window. Returns `{ watch, recheck }`, whose `watch` returns the unwatch function.
 * `videosPaused()` is main's pause (#213, app/video-pause.js): `recheck()` after it changes pushes it to every watched window, and a
 * window watched later reads it at its page's first ask (V3: a window opened while paused comes up paused).
 */
function registerPlaybackForWindows({ ipcMain, powerMonitor, isSender, winOf, videosPaused }) {
  const watched = new Map();      // win -> { last, send }
  const fromWindow = (e) => !!e && typeof isSender === 'function' && isSender(e.sender) === true;
  const read = (win) => readPlayback({ win, powerMonitor, videosPaused });

  ipcMain.handle(GET_CHANNEL, (e) => (fromWindow(e) ? read(winOf(e.sender)) : null));

  const check = (win) => {
    const rec = watched.get(win);
    if (!rec) return;
    const now = read(win);
    if (same(now, rec.last)) return;
    rec.last = now;
    try { rec.send(PUSH_CHANNEL, now); } catch { /* the window is going away */ }
  };
  const checkAll = () => { for (const win of [...watched.keys()]) check(win); };
  if (powerMonitor && typeof powerMonitor.on === 'function') {
    for (const ev of ['on-battery', 'on-ac']) powerMonitor.on(ev, checkAll);
  }

  return {
    watch(win, send) {
      watched.set(win, { last: read(win), send });
      const events = ['minimize', 'restore', 'show', 'hide'];
      const onEvent = () => check(win);
      if (win && typeof win.on === 'function') for (const ev of events) win.on(ev, onEvent);
      return () => {
        watched.delete(win);
        if (win && typeof win.removeListener === 'function') for (const ev of events) win.removeListener(ev, onEvent);
      };
    },
    recheck: checkAll,
    watchedCount: () => watched.size,
  };
}

module.exports = { readPlayback, registerPlaybackHandlers, GET_CHANNEL, PUSH_CHANNEL };
