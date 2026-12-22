'use strict';
/**
 * The new-model offer's wiring outside the page (PR #291 review fixes). Source assertions: app/main.js,
 * app/project-window.js and host/host.js start Electron or a pty and cannot be required here. The decisions they wire
 * are tested where they live (test/model-offer-bridge.test.js, test/model-guard.test.js, test/claude-model-catalog.test.js).
 *
 * Repo-scanning, so deliberately NOT in Stryker's command.
 */
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');

const { mainOnly, windowOnly } = require('./main-source');
const { rendererSource } = require('./renderer-source');
const read = (rel) => fs.readFileSync(path.join(__dirname, '..', rel), 'utf8').replace(/\r\n/g, '\n');

test('host: the hello carries this session\'s model guard, built from the env the pty gets (Dexter 1)', () => {
  const host = read('host/host.js');
  assert.match(host, /modelGuard: modelGuardNow\(\),/);
  const start = host.indexOf('function modelGuardNow(');
  const body = host.slice(start, host.indexOf('\n}\n', start));
  assert.match(body, /if \(SHELL\) return null;/);
  // The same parts startSession hands the pty: the person's env and the provider's.
  assert.match(body, /ptyEnv\(\{[^}]*base: cleanEnv\(\)[^}]*providerEnv/);
  assert.match(body, /sessionGuard\(\{ env, cwd: CWD/);
});

test('page: the hello\'s guard is kept per tab, and an older host (no guard) is unknown', () => {
  const js = rendererSource();
  assert.match(js, /sessionModelGuard = Array\.isArray\(msg\.modelGuard\) \? .* : null;/);
});

test('main: the store watch uses the store\'s own path, and its stop runs at quit (Miguel S1, S2)', () => {
  const main = mainOnly();
  assert.match(main, /storeFile: uiStore\.pathOf\(MODEL_OFFER_KEY\)/);
  assert.match(main, /const stopModelOfferWatch = watchModelOffer\(/);
  assert.match(main, /app\.on\('will-quit', \(\) => \{ stopModelOfferWatch\(\); \}\);/);
});

test('project window: Ctrl+Shift+M does nothing on a shell tab, and focuses the view before opening the menu (Miguel S7)', () => {
  const pw = windowOnly();
  const start = pw.indexOf("action === 'model-menu'");
  const branch = pw.slice(start, pw.indexOf("else if (action === 'shortcuts')", start));
  assert.match(branch, /isShellKey\(sel\) \? null : selectedView\(\)/);
  const focus = branch.indexOf('v.webContents.focus()');
  const open = branch.indexOf('window.openModelMenu');
  assert.ok(focus !== -1 && open !== -1 && focus < open, 'focus first, then open');
});
