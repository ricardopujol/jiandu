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

// A text pin, not a run: host.js is a whole process (a pty, a port, a session lock) with no seam to call startSession alone.
// What the host calls is run for real in test/model-guard.test.js (createSpawnGuard, sessionGuard); this pins only that the
// spawn hands it THE env object the pty gets, and that every hello sends the kept value (PR #291 Dexter r2 R2-3).
test('host: the guard is taken from the env the pty gets, at the spawn, and every hello sends that value', () => {
  const host = read('host/host.js');
  assert.match(host, /const spawnGuard = createSpawnGuard\(\);/);
  assert.match(host, /modelGuard: spawnGuard\.value\(\),/);
  assert.doesNotMatch(host, /modelGuardNow|sessionGuard\(/, 'no re-read at hello');
  const start = host.indexOf('const spawnPty = () => {');
  const body = host.slice(start, host.indexOf('\n  };\n', start));
  assert.match(body, /const env = ptyEnv\(\{ kind: SHELL/);
  assert.match(body, /if \(!SHELL\) \{\s*spawnGuard\.take\(\{ env, cwd: CWD, configDir: claudeConfigDir\(\{ env, cwd: CWD \}\) \}\);\s*broadcastControl\(\{ type: 'modelGuard', modelGuard: spawnGuard\.value\(\) \}\);/);
  assert.match(body, /return spawnPtyWith\(env\);/);
});

test('page: a modelGuard frame after the hello replaces the tab\'s guard', () => {
  const js = rendererSource();
  const at = js.indexOf("if (msg.type === 'modelGuard') {");
  assert.ok(at !== -1);
  assert.match(js.slice(at, js.indexOf('return;', at)), /sessionModelGuard = Array\.isArray\(msg\.modelGuard\)[^\n]*: null;\s*modelChoicesHtml = null;\s*renderTopBar\(\);/);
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
  assert.match(branch, /v\.webContents\.focus\(\);\s*v\.webContents\.executeJavaScript\('window\.openModelMenu/, 'focus first, then open');
});
