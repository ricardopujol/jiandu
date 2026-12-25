'use strict';
/* DESIGN_MODEL_OFFER.md: the new-model offer, the model menu's real names and Ctrl+Shift+M, RENDERED in the real renderer.html.
 *
 *     node verify/probe-model-offer.js [outDir]      (exit 0 = every check held)
 *
 * The unit tests pin app/claude-model-catalog.js and app/model-offer-bridge.js; no unit test can see the page's ONE shared
 * plain-script scope (CLAUDE.md), the banner's place over the terminal, or the menu in focus mode. This stands up a little main
 * of its own (no host, no claude, nothing billed) with the REAL model-offer bridge pointed at a FAKE catalogue folder and a
 * throwaway store (never the real ~/.claude, never .harness/state), loads the real page with the real preload, and feeds the
 * top bar a session on `claude-opus-5-5` the way a statusLine document does (liveModel). Checks:
 *   1  main answered: the menu has tier rows with real names ("Opus 5.6" first) and an Older models group; only the model
 *      the tab runs is ticked ("Opus 5.5", under Older models)
 *   2  the banner reads "Opus 5.6 is out. You run Opus 5.5 here." while the session is idle, and hides while it works (K6)
 *   3  Ctrl+Shift+M is main's 'model-menu' (shortcutFor); in focus mode the menu opens at the terminal's top-right; Esc closes it
 *   4  Use in this tab types `/model opus` (the typing is caught at typePlanned) and closes the banner in this tab
 *   5  Not now writes the model id to the store, and after a reload the banner stays closed
 *   6  no CSP violation
 *   7  per tab (PR #291 Dexter 1): a session whose host reports a provider key shows the four aliases and no banner; a pinned
 *      tier shows as a plain alias row
 * Screenshots: model-offer-banner.png (the banner), model-offer-menu.png (banner + menu), model-offer-focus.png (focus mode + menu)
 * under the output folder.
 *
 * ELECTRON_RUN_AS_NODE and every CLAUDE_CUSTOM_* are deleted for the child (CLAUDE.md traps); offscreen:true hangs capturePage.
 */
const { spawnElectron } = require('./lib/launch-electron');
const path = require('path');

if (!process.versions.electron) {
  const env = { ...process.env };
  delete env.ELECTRON_RUN_AS_NODE;
  for (const k of Object.keys(env)) if (k.startsWith('CLAUDE_CUSTOM_')) delete env[k];
  const child = spawnElectron(require('electron'), [__filename, ...process.argv.slice(2)], { stdio: 'inherit', windowsHide: true, env });
  child.on('exit', (code) => process.exit(code ?? 0));
  return;
}

const { app, BrowserWindow, ipcMain } = require('electron');
const fs = require('fs');
const os = require('os');
const ROOT = path.join(__dirname, '..');
const { probeWindowOptions } = require('../host/probe-window');
const { createStore } = require('../host/store');
const { createModelOffer, registerModelOfferHandlers, OFFER_KEY } = require('../app/model-offer-bridge');
const { registerLayoutHandlers, TREE_NAMES, PRESET_NAMES } = require('../app/layout-bridge');
const { shortcutFor } = require('../app/tab-shell');
const { MODEL_CHOICES } = require('../app/top-bar-display');
const { stubUnhandledIpc } = require('./lib/stub-unhandled-ipc');

const OUT_DIR = process.argv[2] || path.join(ROOT, '.harness', 'model-offer');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'cc-model-offer-probe-'));
const CATALOG_DIR = path.join(tmp, 'model-catalog');
const STATE_DIR = path.join(tmp, 'state');
app.setPath('userData', path.join(tmp, 'userData'));

const model = (id, name, section, family, extra = {}) => ({ id, name, short_name: name, section, runtime: { family, max_input_tokens: 1000000 }, ...extra });
const FAKE_CATALOG = {
  version: 2, fetchedAt: Date.now(), staleAt: Date.now() + 3600000,
  catalog: { surface: 'cc', config: {
    models: [
      model('claude-opus-5-6', 'Opus 5.6', 'main', 'opus'),
      model('claude-fable-5-2', 'Fable 5.2', 'main', 'fable'),
      model('claude-sonnet-5-6', 'Sonnet 5.6', 'main', 'sonnet'),
      model('claude-haiku-5-5', 'Haiku 5.5', 'main', 'haiku'),
      model('claude-opus-5-5', 'Opus 5.5', 'overflow', 'opus'),
      model('claude-sonnet-5-5', 'Sonnet 5.5', 'overflow', 'sonnet'),
      { ...model('claude-haiku-4-5-20251001', 'Haiku 4.5', 'overflow', 'haiku'), runtime: { family: 'haiku', max_input_tokens: 200000 } },
      model('claude-sonnet-4-6', 'Sonnet 4.6', 'deprecated', 'sonnet', { disabled: true }),
    ],
    provider_alias_targets: {
      opus: { default: 'claude-opus-5-6' }, fable: { default: 'claude-fable-5-2' },
      sonnet: { default: 'claude-sonnet-5-6' }, haiku: { default: 'claude-haiku-5-5' },
    },
  } },
};
fs.mkdirSync(CATALOG_DIR, { recursive: true });
fs.writeFileSync(path.join(CATALOG_DIR, 'probe-fake-cc.json'), JSON.stringify(FAKE_CATALOG));
fs.writeFileSync(path.join(CATALOG_DIR, 'probe-fake-ccd.json'), '{"version":2}');

// The session the probe pretends to be: Opus 5.5, idle, an empty single-line input box on screen; the typing step is caught.
const FIXTURE = `(() => {
  window.__csp = window.__csp || [];
  window.__typed = [];
  typePlanned = (enterInsert, command, done) => { window.__typed.push(command); done({ ok: true }); };
  ws = { readyState: WebSocket.OPEN, send() {}, close() {} };
  const rule = '\\u2500'.repeat(60);
  term.write('\\x1b[2J\\x1b[H' + 'Claude Code (probe screen)\\r\\n\\r\\n' + rule + '\\r\\n\\u276f \\r\\n' + rule + '\\r\\n');
  liveModel = 'claude-opus-5-5';
  sessionTurn = 'idle';
  sessionModelGuard = [];          // what a first-party host's hello says (host/model-guard.js)
  modelChoicesHtml = null;
  renderTopBar();
  return true;
})()`;

const bail = setTimeout(() => { console.error('TIMED OUT'); process.exit(2); }, 150000);
const sleep = (ms) => new Promise(r => setTimeout(r, ms));

app.on('window-all-closed', () => {});
app.on('ready', async () => {
  let failed = 0;
  const check = (ok, what, detail) => {
    console.log(`  ${ok ? 'ok  ' : 'FAIL'} ${what}${detail === undefined ? '' : `  -- ${typeof detail === 'string' ? detail : JSON.stringify(detail)}`}`);
    if (!ok) failed++;
  };
  try {
    fs.mkdirSync(OUT_DIR, { recursive: true });
    const win = new BrowserWindow(probeWindowOptions({ width: 1200, height: 640, show: true, useContentSize: true,
      webPreferences: { contextIsolation: true, nodeIntegration: false, preload: path.join(ROOT, 'app', 'preload.js') } }));
    const store = createStore({ dir: STATE_DIR });
    const offer = createModelOffer({ store, dir: CATALOG_DIR, env: {}, log: (l) => console.log(l) });
    registerModelOfferHandlers({ ipcMain, offer, isSender: (s) => s === win.webContents, send: (ch, v) => win.webContents.send(ch, v) });
    for (const names of [undefined, TREE_NAMES, PRESET_NAMES]) registerLayoutHandlers({ ipcMain, store, names, sync: {}, isSender: () => true, send: () => {} });
    const stubbed = stubUnhandledIpc(ipcMain, path.join(ROOT, 'app', 'preload.js'), { mustBeReal: [/^modelOffer:/] });
    console.log(`NOTE stubbed with null: ${stubbed.invoke.length + stubbed.sync.length} channels`);
    win.webContents.on('console-message', (_e, level, message, line, src) => { if (level >= 2) console.log('[page]', message, `${src}:${line}`); });

    const js = (code) => win.webContents.executeJavaScript(code);
    const until = async (code, ms = 30000) => {
      const end = Date.now() + ms;
      while (Date.now() < end) { try { const v = await js(code); if (v) return v; } catch { /* page not ready */ } await sleep(150); }
      return null;
    };
    const loadPage = async () => {
      await win.loadFile(path.join(ROOT, 'app', 'renderer.html'));
      await js("window.__csp = []; document.addEventListener('securitypolicyviolation', (e) => window.__csp.push(e.violatedDirective + ' ' + e.blockedURI)); true");
      const ready = await until("typeof renderModelOffer === 'function' && typeof claudeModelCatalog === 'object' && modelOfferSnap.view !== null");
      // No host here: the page's socket fails and retries, and each failure says "nobody knows the turn" (sessionTurn = null).
      // Stop the retries (a timer already set may still run once), then close whatever socket is left, quietly.
      const quiet = "connect = () => {}; try { if (ws && typeof ws.close === 'function') { ws.onclose = null; ws.onerror = null; ws.close(); } } catch {} true";
      await js(quiet);
      await sleep(1500);
      await js(quiet);
      await js(FIXTURE);
      await sleep(500);
      return ready;
    };
    const banner = () => js("({ shown: !document.getElementById('model-offer').hidden, text: document.getElementById('model-offer-text').textContent })");

    check(!!(await loadPage()), '1 the page loaded and main answered with the fake catalogue');
    fs.writeFileSync(path.join(OUT_DIR, 'model-offer-banner.png'), (await win.webContents.capturePage()).toPNG());

    // 1: the menu, opened the way a person opens it (a click on the chip)
    await js("document.getElementById('tb-model').click(); true");
    await sleep(500);
    const menu = await js(`(() => {
      const m = document.getElementById('tb-model-menu');
      const tiers = [...m.querySelectorAll('#tb-model-choices > .tb-model-choice > button[data-model]')].map(b => ({
        model: b.dataset.model, name: b.querySelector('.tbm-name') && b.querySelector('.tbm-name').textContent,
        tick: b.querySelector('.tbm-tick') && b.querySelector('.tbm-tick').textContent, ctx: b.querySelector('.tbm-ctx') && b.querySelector('.tbm-ctx').textContent }));
      const older = [...m.querySelectorAll('.tbm-older-list > button')].map(b => b.dataset.model);
      const olderTicked = [...m.querySelectorAll('.tbm-older-list > button')].filter(b => b.querySelector('.tbm-tick').textContent === '\u2713').map(b => b.dataset.model);
      return { open: !m.hidden, tiers, older, olderTicked, olderOpen: !!(m.querySelector('.tbm-older') || {}).open };
    })()`);
    check(menu.open && menu.tiers.length === 4, '1 the menu shows one row per tier', menu.tiers.map(t => t.name));
    check(menu.tiers[0] && menu.tiers[0].model === 'opus' && menu.tiers[0].name === 'Opus 5.6' && menu.tiers[0].ctx === '1M',
      '1 the first row is "Opus 5.6", sends the alias, 1M', menu.tiers[0]);
    check(menu.tiers.every(t => t.tick === '') && JSON.stringify(menu.olderTicked) === JSON.stringify(['claude-opus-5-5']),
      '1 only the model the tab runs is ticked: "Opus 5.5" under Older models, no tier row', { tiers: menu.tiers.map(t => t.tick), older: menu.olderTicked });
    check(JSON.stringify(menu.older) === JSON.stringify(['claude-opus-5-5', 'claude-sonnet-5-5', 'claude-haiku-4-5-20251001']) && !menu.olderOpen,
      '1 Older models (closed) lists the overflow models by id; deprecated is not shown', menu.older);

    // 2: the banner
    let b = await banner();
    check(b.shown && b.text === 'Opus 5.6 is out. You run Opus 5.5 here.', '2 the banner names the new model and the one this tab runs', b);
    await js("document.querySelector('#tb-model-menu .tbm-older').open = true; true");
    await sleep(300);
    fs.writeFileSync(path.join(OUT_DIR, 'model-offer-menu.png'), (await win.webContents.capturePage()).toPNG());
    await js("closeTopBarMenus(); true");
    await js("sessionTurn = 'turn'; renderModelOffer(); true");
    b = await banner();
    check(!b.shown, '2 while Claude works the banner waits (K6)', b);
    await js("sessionTurn = 'idle'; renderModelOffer(); true");
    check((await banner()).shown, '2 ...and comes back when the session is idle');

    // 3: Ctrl+Shift+M in focus mode
    check(shortcutFor({ type: 'keyDown', key: 'M', control: true, shift: true }) === 'model-menu', '3 Ctrl+Shift+M is main\'s model-menu key');
    await js('applyFocusMode(true); true');
    await sleep(500);
    await js('window.openModelMenu(); true');      // what main runs in the selected view for that key (app/project-window.js)
    await sleep(400);
    const focusMenu = await js(`(() => {
      const m = document.getElementById('tb-model-menu').getBoundingClientRect();
      const t = document.getElementById('termwrap').getBoundingClientRect();
      const chip = document.getElementById('tb-model');
      return { open: !document.getElementById('tb-model-menu').hidden, focus: document.body.classList.contains('focus-mode'),
        chipHidden: chip.offsetParent === null, menuRight: Math.round(m.right), menuTop: Math.round(m.top), termRight: Math.round(t.right), termTop: Math.round(t.top),
        bannerShown: !document.getElementById('model-offer').hidden };
    })()`);
    check(focusMenu.open && focusMenu.focus && focusMenu.chipHidden, '3 in focus mode (chip hidden) the shortcut opens the menu', focusMenu);
    check(Math.abs(focusMenu.termRight - focusMenu.menuRight) <= 24 && focusMenu.menuTop - focusMenu.termTop <= 24,
      '3 ...at the terminal\'s top-right', focusMenu);
    check(focusMenu.bannerShown, '3 the banner shows in focus mode too',
      await js('({ liveModel, sessionTurn, pending: pendingModel, closed: modelOfferClosedHere, dismissed: modelOfferSnap.dismissed, view: !!modelOfferSnap.view, hostKind })'));
    fs.writeFileSync(path.join(OUT_DIR, 'model-offer-focus.png'), (await win.webContents.capturePage()).toPNG());
    await js("document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); true");
    await sleep(200);
    check(await js("document.getElementById('tb-model-menu').hidden"), '3 Esc closes it');
    await js('applyFocusMode(false); true');
    await sleep(300);

    // 4: Use in this tab
    await js("document.getElementById('model-offer-use').click(); true");
    await sleep(300);
    const used = await js("({ typed: window.__typed, pending: pendingModel && pendingModel.value, shown: !document.getElementById('model-offer').hidden })");
    check(JSON.stringify(used.typed) === JSON.stringify(['/model opus']), '4 Use in this tab types /model opus', used);
    check(used.pending === 'opus' && !used.shown, '4 ...waits for the session to report Opus 5.6, and the banner closes in this tab', used);
    await js("liveModel = 'claude-opus-5-6'; pendingModel = null; renderTopBar(); true");
    b = await banner();
    check(!b.shown, '4 on Opus 5.6 there is nothing to offer', b);

    // 5: Not now, persisted, survives a reload
    await js("modelOfferClosedHere.length = 0; liveModel = 'claude-opus-5-5'; renderTopBar(); true");
    check((await banner()).shown, '5 (the banner is back on Opus 5.5 for the Not now check)');
    await js("document.getElementById('model-offer-later').click(); true");
    await sleep(800);
    const rec = store.read(OFFER_KEY, {});
    check(Array.isArray(rec.dismissed) && rec.dismissed.indexOf('claude-opus-5-6') !== -1, '5 Not now saved the model id in main\'s store', rec.dismissed);
    check(!(await banner()).shown, '5 ...and the banner closed');
    check(!!(await loadPage()), '5 the page reloaded');
    b = await banner();
    const snapDismissed = await js('modelOfferSnap.dismissed');
    check(!b.shown && snapDismissed.indexOf('claude-opus-5-6') !== -1, '5 after a reload, on Opus 5.5 and idle, the banner stays closed', { b, snapDismissed });

    // 7: the session's own routing keys (the hello's modelGuard)
    await js("modelOfferSnap = { ...modelOfferSnap, dismissed: [] }; sessionModelGuard = ['ANTHROPIC_BASE_URL']; renderTopBar(); true");
    await js("document.getElementById('tb-model').click(); true");
    await sleep(400);
    const provider = await js("({ models: [...document.querySelectorAll('#tb-model-choices button[data-model]')].map(b => b.dataset.model), tiers: document.getElementById('tb-model-choices').classList.contains('has-tiers'), shown: !document.getElementById('model-offer').hidden })");
    check(!provider.tiers && JSON.stringify(provider.models) === JSON.stringify(MODEL_CHOICES) && !provider.shown,
      '7 a provider session shows the four aliases and no banner', provider);
    await js("closeTopBarMenus(); sessionModelGuard = ['ANTHROPIC_DEFAULT_OPUS_MODEL']; renderTopBar(); true");
    await js("document.getElementById('tb-model').click(); true");
    await sleep(400);
    const pinned = await js("({ models: [...document.querySelectorAll('#tb-model-choices > .tb-model-choice > button[data-model]')].map(b => b.dataset.model), shown: !document.getElementById('model-offer').hidden })");
    check(pinned.models.indexOf('opus') !== -1 && !pinned.shown, '7 a pinned opus is a plain row, and no Opus banner', pinned);
    await js("closeTopBarMenus(); true");

    const csp = await js('window.__csp');
    check(Array.isArray(csp) && csp.length === 0, '6 no CSP violation', csp);
    console.log(`screenshots: ${['banner', 'menu', 'focus'].map(n => path.join(OUT_DIR, `model-offer-${n}.png`)).join(', ')}`);
  } catch (err) {
    console.error('PROBE ERROR', err && err.stack ? err.stack : err);
    failed++;
  }
  clearTimeout(bail);
  try { fs.rmSync(tmp, { recursive: true, force: true }); } catch { /* best effort */ }
  console.log(failed === 0 ? 'ALL CHECKS HELD' : `${failed} CHECK(S) FAILED`);
  app.exit(failed === 0 ? 0 : 1);
});
