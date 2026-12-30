'use strict';
/**
 * Jiandu Home's wiring in app/main.js (plan documentation/PLAN_PROJECT_HUB.md H-PR2): source shapes only. The behaviour is the modules'
 * (test/home-controller.test.js, test/home-window.test.js) and the real window's (verify/probe-home.js).
 */
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { mainOnly } = require('./main-source');

const MAIN = mainOnly({ strip: true });
const HOST = fs.readFileSync(path.join(__dirname, '..', 'host', 'host.js'), 'utf8');
const body = (head) => {
  const at = MAIN.indexOf(head);
  assert.ok(at !== -1, `main has ${head}`);
  return MAIN.slice(at, MAIN.indexOf('\n}\n', at));
};

test('both Home channels answer only the Home window\'s own page, and a refused act is logged', () => {
  const ipc = body('function registerHomeIpc() {');
  assert.match(ipc, /ipcMain\.on\('home:ready', \(e\) => \{ if \(homeWindow\.isSender\(e\.sender\)\) homeWindow\.send\(homeController\.model\(\)\); \}\);/);
  // an invoke, and the page hears main's answer (PR #263 Miguel Y3)
  // async: Stop its sessions and New lane answer later (H-PR3), and a refusal is logged from the answer, not from a Promise
  assert.match(ipc, /ipcMain\.handle\('home:act', async \(e, msg\) => \{\s*if \(!homeWindow\.isSender\(e\.sender\)\) return \{ ok: false, error: 'not the Home page' \};\s*const r = await homeController\.act\(msg\);/);
  assert.match(ipc, /if \(!r\.ok\) console\.log\([^\n]*\n\s*return r;/);
  assert.strictEqual((MAIN.match(/ipcMain\.(?:on|handle)\('home:/g) || []).length, 2, 'two channels, no more');
});

test('Home reads 50 Claude Code projects (the brief\'s default) through the off-thread reader', () => {
  assert.match(MAIN, /const HOME_RECENTS = 50;/);
  assert.match(MAIN, /readRecents: \(\) => readRecentsOffThread\(\{ projectsDir: readSeams\(process\.env\)\.projectsDir \|\| undefined, limit: HOME_RECENTS \}\),/);
});

test('every open from Home takes the one open path (the queue), shown; the tray and the app pipe show Home', () => {
  assert.match(MAIN, /open: \(cwd\) => \{ openProject\(\{ cwd, show: 'shown' \}\)\.catch\(\(\) => \{\}\); \},/);
  assert.match(MAIN, /actions: \{\s*showHome: \(\) => showHome\(\),\s*focusWindow:/);
  // shown, then a forced refresh; W-PR2 chains the cleanup's scan after it (pinned whole in test/worktree-cleanup-wiring.test.js)
  assert.match(MAIN, /function showHome\(\{ hidden = false \} = \{\}\) \{\s*homeWindow\.show\(\{ hidden \}\);[\s\S]*?homeController\.refresh\(\{ force: true \}\)\.catch\(\(\) => \{\}\)/);
});

test('PR #263 Miguel Y1: every strip push syncs Home (coalesced), as it syncs the tray', () => {
  assert.match(MAIN, /stripPushed: \(\) => \{ if \(homeWindow\.isOpen\(\)\) homeController\.syncSoon\(\); \},/);
  const pw = require('fs').readFileSync(require('path').join(__dirname, '..', 'app', 'project-window.js'), 'utf8');
  assert.match(pw, /if \(tray\) tray\.sync\(\);[^\n]*\n\s*stripPushed\(\);/);
});

test('PR #263 Miguel Y2: Home\'s disk facts go through the one path cache (record and model), cleared when the sources change', () => {
  assert.match(MAIN, /const homePaths = createHomePaths\(\{ projectOf, exists: \(p\) => fs\.existsSync\(p\) \}\);/);
  assert.match(MAIN, /createHomeRecord\(\{ store: uiStore, projectOf: homePaths\.projectOf,/);
  assert.match(MAIN, /projectOf: homePaths\.projectOf, exists: homePaths\.exists, keyOf: normPath,/);
  assert.match(MAIN, /onSourcesChanged: \(\) => homePaths\.clear\(\),/);
});

test('PR #263 Dexter 1 / Dexter 8: a closed Home forgets its filter; the cards hear only live project windows', () => {
  assert.match(MAIN, /onClosed: \(\) => homeController\.closed\(\),/);
  assert.match(MAIN, /windows: \(\) => windowFacts\(registry\.list\(\), needsYouKeys\),/);
});

test('Show in Explorer goes through app/file-link.js (#37: a folder opens; nothing handed to the OS is ever run)', () => {
  assert.match(MAIN, /showInExplorer: \(root\) => \{\s*fileLink\.open\(root, root, fileFs, shell\)\.then\(/);
});

test('Miguel B1: the Home window guards its navigation and denies every window open (a page that navigates keeps its bridge)', () => {
  const src = require('fs').readFileSync(require('path').join(__dirname, '..', 'app', 'home-window.js'), 'utf8');
  assert.match(src, /require\('\.\/nav-guard'\)/);
  assert.match(src, /guardNavigation\(w\.webContents, /);
  assert.match(src, /w\.webContents\.setWindowOpenHandler\(\(\) => \(\{ action: 'deny' \}\)\);/);
});

test('PR #263 Dexter 2: Home\'s session end is the project window\'s: quitting, and the crash record clean', () => {
  assert.match(MAIN, /onSessionEnd: \(\) => \{ quitting = true; markRecordClean\(\); \},/);
});

test('H-PR3 (PR #265 Miguel Y1): the Stop and New lane effects are app/home-actions.js\'s (behaviour-tested there), on ONE windowless read', () => {
  // O1: the same ONE read also lists every running host; PR #269 Dexter 1: what it is unsure of (app/home-controller.js sessionFacts,
  // behaviour-tested there); PR #267: on the process's shared read
  assert.match(MAIN, /async function homeSessionRows\(opts\) \{ return sessionFacts\(await sharedBackground\.refresh\(opts\), backgroundModelOf, windowlessItems\); \}/);
  // PR #265 Dexter R2-1: the raw list, so a stop can tell a verified read from an unverified one; the cards' own model and filter
  assert.match(MAIN, /const homeActions = createHomeActions\(\{[^\n]*\n\s*readList: \(\) => listBackground\(\),\s*itemsOf: \(list\) => backgroundModelOf\(list\)\.items,\s*windowlessOf: \(items\) => windowlessItems\(\{ items \}\),\s*stopHost: \(row\) => stopHost\(\{ row \}, hostStopDeps\(\)\),\s*projectOf: homePaths\.projectOf, keyOf: normPath,/);
  // fix/tray-menu-speed: the cards' read is the tray's too (ONE shared read of the list: host/shared-read.js); Stop's readList stays fresh
  assert.match(MAIN, /async function appBackgroundModel\(opts\) \{ return backgroundModelOf\(await sharedBackground\.refresh\(opts\)\); \}/);
  // the cards count from the same rows, with the same projectOf and keyOf (PR #265 Dexter 2)
  // a forced refresh (after a Stop) asks the shared read fresh (PR #267 Dexter 1, Miguel Y1)
  assert.match(MAIN, /windowless: \(\{ force \} = \{\}\) => homeSessionRows\(\{ fresh: force === true \}\),\s*projectOf: homePaths\.projectOf, exists: homePaths\.exists, keyOf: normPath,/);
  // PR #269 Miguel R2 / Dexter 2: the hold reads only while Home is open and shown, as the 30 s beat does
  assert.match(MAIN, /onSourcesChanged: \(\) => homePaths\.clear\(\),\s*visible: \(\) => homeWindow\.isOpen\(\) && homeWindow\.isVisible\(\),/);
  assert.match(MAIN, /askStop: \(key\) => homeActions\.ask\(key\),\s*stopSessions: \(key, token\) => homeActions\.stop\(key, token\),\s*newLane: \(root, branch\) => homeActions\.newLane\(root, branch\),/);
  assert.doesNotMatch(MAIN, /stopFolder\(/, 'never the folder stop: it matches a row\'s install (PR #265 Dexter 1)');
  // PR #267: a session Home's Stop ended is dropped from the tray's kept list (host/shared-read.js forget, host/background-hosts.js withoutHost)
  assert.match(MAIN, /projectOf: homePaths\.projectOf, keyOf: normPath,\s*ended: \(row\) => sharedBackground\.forget\(\(list\) => withoutHost\(list, row\)\),/);
});

test('Home\'s close follows the project window\'s rule (H5): it hides only with minimise-on-close, a tray, and no quit under way', () => {
  assert.match(MAIN, /hidesOnClose: \(\) => hidesOnClose\(\{ settings: readTraySettings\(uiStore\), trayExists: !!trayController && trayController\.state\(\)\.exists, quitting \}\),/);
});

// 2026-12-19 D1, D2: each card in its project's colours (app/home-look.js), its behaviour in test/home-look.test.js. PR #289: the looks
// are read in a worker (Dexter 5), over the one registry folder the hosts read (Miguel S2), and not cleared on a sessions change (S7).
test('each Home card gets its project\'s look: read off main, over the hosts\' registry, a landed look asks Home for a sync', () => {
  assert.match(MAIN, /const \{ REGISTRY_DIR \} = require\('\.\.\/host\/registry-dir'\);/);
  assert.doesNotMatch(MAIN, /path\.join\(__dirname, '\.\.', 'registry'\)/, 'no second copy of the registry folder');
  assert.match(HOST, /const \{ REGISTRY_DIR \} = require\('\.\/registry-dir'\);/);
  assert.doesNotMatch(HOST, /const REGISTRY_DIR = /);
  assert.match(MAIN, /const homeLooks = createHomeLooks\(\{\s*readMany: \(items, opts\) => readLooksOffThread\(items, \{ \.\.\.opts, registryDir: REGISTRY_DIR \}\),\s*onChange: \(\) => \{ if \(homeWindow\.isOpen\(\)\) homeController\.syncSoon\(\); \},\s*\}\);/);
  assert.match(MAIN, /lookOf: \(card\) => homeLooks\.of\(card\.key, card\.root\),/);
  assert.doesNotMatch(MAIN, /homeLooks\.clear/, 'a sessions change does not drop the looks');
  assert.doesNotMatch(MAIN, /cardLook\(/, 'main never reads a look itself');
});
