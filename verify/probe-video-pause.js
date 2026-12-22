'use strict';
/**
 * PROBE: "Pause video backgrounds in every window" (#213, documentation/DESIGN_ROUND_2026-12-22.md Lane 3) and lean's plain colour
 * (#226 L1), in REAL Electron windows. (re-runnable)
 *
 *   node scripts/with-heavy-lock.js node verify/probe-video-pause.js      (exit 0 = every check held)
 *   SHOTS=<dir>   where the screenshots go (default: .harness\probe-video-pause\)
 *
 *   1  a --home launch; two project windows (P, Q) opened from the probe, each with a video background (verify/fixtures/tiny.webm,
 *      in its look): both videos PLAY
 *   2  Home's tab row: Projects by default; Machine shows the switch with Ricardo's words, hides the filter, and the count line says
 *      "2 windows have a video background now."
 *   3  a real click on the switch: in BOTH windows the video stops (paused, frame zero, its file still loaded: the still frame shows),
 *      and the Style note names Jiandu Home
 *   4  a third window (R) opened while paused comes up paused: its video never plays, it shows its first frame; the count says 3
 *   5  the switch off: all three play again
 *   6  lean (#226 L1): every window paints the lean colour (no picture, no veil) and its video is UNLOADED (no src); back to normal it
 *      plays again. Screenshots: Home's Machine tab (paused), a paused window, a lean window
 *
 * SAFE. Scratch projects in a temp folder, the hosts' `claude` is cmd.exe, the UI state is the probe's own folder; ELECTRON_RUN_AS_NODE
 * and every CLAUDE_CUSTOM_* the probe does not set are deleted; windows are normal ones placed off the desktop, never `offscreen: true`.
 * Only this probe's own children and the hosts inside its temp folder are stopped, by pid.
 */

const { execFileSync } = require('child_process');
const { spawnElectron } = require('./lib/launch-electron');
const fs = require('fs');
const net = require('net');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const HARNESS_DIR = path.join(ROOT, '.harness');
const { createHygieneRegistry } = require('./lib/process-hygiene');
const { readIdentity } = require(path.join(ROOT, 'host', 'host-identity'));
const { normPath } = require(path.join(ROOT, 'host', 'project-layout'));
const { tmpDir } = require(path.join(ROOT, 'test', 'tmp-dir'));

const hygiene = createHygieneRegistry();
let app = null;            // this probe's Electron child: stopped at the end by its own pid, whatever main() did
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const tmp = tmpDir('cc-probe-vpause-');
const userData = path.join(tmp, 'user-data');
const uiState = path.join(tmp, 'ui');
const historyDir = path.join(tmp, 'claude-projects');
const shots = process.env.SHOTS || path.join(HARNESS_DIR, 'probe-video-pause');
fs.mkdirSync(uiState, { recursive: true });
fs.mkdirSync(historyDir, { recursive: true });
fs.mkdirSync(shots, { recursive: true });

let failures = 0;
const check = (label, ok, detail = '') => {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${label}${detail !== '' ? `  -- ${detail}` : ''}`);
  if (!ok) failures++;
};

async function waitFor(fn, ms = 20000, step = 250) {
  const deadline = Date.now() + ms;
  for (;;) {
    let v;
    try { v = await fn(); } catch { v = null; }
    if (v) return v;
    if (Date.now() > deadline) return null;
    await sleep(step);
  }
}

const freePort = () => new Promise((resolve, reject) => {
  const srv = net.createServer();
  srv.once('error', reject);
  srv.listen(0, '127.0.0.1', () => { const { port } = srv.address(); srv.close(() => resolve(port)); });
});

const PASSED_ENV = ['CLAUDE_CUSTOM_BIN', 'CLAUDE_CUSTOM_CWD', 'CLAUDE_CUSTOM_TABS_PROBE', 'CLAUDE_CUSTOM_TABS_PROBE_TOKEN', 'CLAUDE_CUSTOM_REGISTRY',
  'CLAUDE_CUSTOM_PORTRAITS', 'CLAUDE_CUSTOM_UPLOADS', 'CLAUDE_CUSTOM_UI_STATE_DIR', 'CLAUDE_CUSTOM_ONE_WINDOW_PROBE', 'CLAUDE_CUSTOM_SINGLE_INSTANCE_PROBE',
  'CLAUDE_CUSTOM_HOME', 'CLAUDE_CUSTOM_GIT_PROJECTS_DIR'];

async function launchHome() {
  const port = await freePort();
  const token = require('crypto').randomBytes(16).toString('hex');
  const env = {
    ...process.env,
    CLAUDE_CUSTOM_BIN: 'C:\\Windows\\System32\\cmd.exe',
    CLAUDE_CUSTOM_CWD: tmp,
    CLAUDE_CUSTOM_HOME: '1',
    CLAUDE_CUSTOM_TABS_PROBE: String(port),
    CLAUDE_CUSTOM_TABS_PROBE_TOKEN: token,
    CLAUDE_CUSTOM_REGISTRY: path.join(tmp, 'registry'),
    CLAUDE_CUSTOM_PORTRAITS: path.join(tmp, 'portraits'),
    CLAUDE_CUSTOM_UPLOADS: path.join(tmp, 'uploads'),
    CLAUDE_CUSTOM_UI_STATE_DIR: uiState,
    CLAUDE_CUSTOM_GIT_PROJECTS_DIR: historyDir,
    CLAUDE_CUSTOM_ONE_WINDOW_PROBE: '1',
    CLAUDE_CUSTOM_SINGLE_INSTANCE_PROBE: '1',
  };
  for (const k of Object.keys(env)) if (k.startsWith('CLAUDE_CUSTOM_') && !PASSED_ENV.includes(k)) delete env[k];
  delete env.ELECTRON_RUN_AS_NODE;
  fs.mkdirSync(env.CLAUDE_CUSTOM_REGISTRY, { recursive: true });
  const child = spawnElectron(require(path.join(ROOT, 'node_modules', 'electron')),
    [ROOT, `--user-data-dir=${userData}`], { cwd: ROOT, env }, { keepEnv: PASSED_ENV });
  hygiene.registerChild(child);
  const app = { port, token, child, out: '', exited: false, exitCode: null };
  child.stdout.on('data', d => { app.out += d; });
  child.stderr.on('data', d => { app.out += d; });
  child.on('exit', (code) => { app.exited = true; app.exitCode = code; hygiene.unregisterSpawnedTree(child.pid); });
  return app;
}

function command(app, cmd, timeoutMs = 30000) {
  return new Promise((resolve) => {
    const sock = net.connect({ host: '127.0.0.1', port: app.port });
    let buf = '';
    const done = (v) => { clearTimeout(t); sock.destroy(); resolve(v); };
    const t = setTimeout(() => done({ ok: false, error: `no reply to ${cmd.cmd} in ${timeoutMs}ms` }), timeoutMs);
    sock.on('connect', () => sock.write(JSON.stringify({ ...cmd, token: app.token }) + '\n'));
    sock.on('data', (d) => {
      buf += d;
      const i = buf.indexOf('\n');
      if (i >= 0) { try { done(JSON.parse(buf.slice(0, i))); } catch { done({ ok: false, error: 'unparseable reply' }); } }
    });
    sock.on('error', (e) => done({ ok: false, error: e.message }));
  });
}

const readJson = (f) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return null; } };
const seenPids = require(path.join(ROOT, 'verify', 'lib', 'seen-pids')).createSeenPids();
function hostsOfThisRun() {
  const out = [];
  let files = [];
  try { files = fs.readdirSync(path.join(HARNESS_DIR, 'hosts')).filter(f => f.endsWith('.json')); } catch { return out; }
  const realOf = (p) => { try { return fs.realpathSync.native(p); } catch { return path.resolve(p); } };
  const inside = realOf(tmp).toLowerCase() + path.sep;
  for (const f of files) {
    const id = readIdentity({ dir: HARNESS_DIR, port: Number(f.replace(/\.json$/, '')) });
    if (id && (path.resolve(id.cwd).toLowerCase().startsWith(path.resolve(tmp).toLowerCase() + path.sep)
      || realOf(id.cwd).toLowerCase().startsWith(inside))) out.push(id);
  }
  return out;
}
function killEverything() {
  for (const id of hostsOfThisRun()) {
    const raw = readJson(path.join(HARNESS_DIR, 'hosts', `${id.port}.json`));
    seenPids.add(id.pid, raw && raw.processStartedAt);
  }
  seenPids.endAll();
}
hygiene.addCleanup(killEverything);

const git = (cwd, ...args) => execFileSync('git', ['-c', 'user.name=probe', '-c', 'user.email=probe@example.invalid', ...args],
  { cwd, stdio: 'pipe', windowsHide: true, encoding: 'utf8' });

// A container project with a video background in its look (where its window and Home read it: <dev>\.claude-custom\look.json)
function makeProject(name, appColor) {
  const container = path.join(tmp, name);
  const dev = path.join(container, 'dev');
  fs.mkdirSync(dev, { recursive: true });
  git(dev, 'init', '-q', '-b', 'develop');
  git(dev, 'commit', '-q', '--allow-empty', '-m', 'init');
  const dir = path.join(dev, '.claude-custom');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'background.webm'), fs.readFileSync(path.join(__dirname, 'fixtures', 'tiny.webm')));
  fs.writeFileSync(path.join(dir, 'look.json'), JSON.stringify({ version: 1, appColor, textColor: '#e8eef5', accentColor: '#f0a040', darkness: 0.4,
    background: { file: 'background.webm', setAt: new Date().toISOString() } }));
  return { name, container, dev, key: normPath(container) };
}

const machine = (app, opts = {}) => command(app, { cmd: 'homeMachine', ...opts });
const windowsOf = async (app) => { const r = await command(app, { cmd: 'windows' }); return r && Array.isArray(r.windows) ? r.windows : []; };
const rootOf = async (app, p) => { const w = (await windowsOf(app)).find((x) => normPath(x.root) === p.key); return w ? w.root : null; };
const bgOf = async (app, root) => { const r = await command(app, { cmd: 'view', action: 'bgState', args: {}, window: root }); return r && r.ok ? r : null; };
const leanOf = async (app, root) => { const r = await command(app, { cmd: 'view', action: 'leanState', args: {}, window: root }); return r && r.ok ? r : null; };
// moving: not paused and currentTime advances (the fixture loops: a wrap counts as a change too)
async function plays(app, root) {
  const a = await bgOf(app, root);
  if (!a || !a.video || a.video.paused) return false;
  await sleep(350);
  const b = await bgOf(app, root);
  return !!(b && b.video && !b.video.paused && b.video.currentTime !== a.video.currentTime);
}
// the still frame: paused at frame zero, its file loaded and a frame decoded (readyState >= 2)
async function heldStill(app, root) {
  const s = await bgOf(app, root);
  return !!(s && s.video && s.video.paused === true && s.video.currentTime === 0 && typeof s.video.src === 'string' && s.video.src && s.video.readyState >= 2);
}

async function openOne(app, p) {
  const r = await command(app, { cmd: 'openProject', cwd: p.container });
  const root = await waitFor(() => rootOf(app, p), 90000, 500);
  return { r, root };
}

async function main() {
  const P = makeProject('papaya', '#2a1a40');
  const Q = makeProject('quince', '#0e3a2a');
  const R = makeProject('rowan', '#3a2a0e');
  const now = Date.now();
  fs.writeFileSync(path.join(uiState, 'home-projects.json'), JSON.stringify({
    version: 1, projects: [P, Q, R].map((p, i) => ({ root: p.container, lastOpened: now - (i + 1) * 1000 })), pins: [], removed: [],
  }));

  app = await launchHome();
  const home = await waitFor(async () => { const h = await command(app, { cmd: 'home' }); return h && h.ok && h.open && h.dom ? h : null; }, 60000, 500);
  check('0: a --home launch shows Home', !!home, app.out.slice(-600));
  if (!home) return app;

  // 1
  const p = await openOne(app, P);
  const q = await openOne(app, Q);
  check('1: P and Q are open as windows of this process', !!p.root && !!q.root, JSON.stringify({ p, q, windows: await windowsOf(app) }));
  if (!p.root || !q.root) return app;
  const pPlays = await waitFor(() => plays(app, p.root), 60000, 300);
  const qPlays = await waitFor(() => plays(app, q.root), 60000, 300);
  check('1: both video backgrounds PLAY', !!pPlays && !!qPlays, JSON.stringify({ p: (await bgOf(app, p.root) || {}).video, q: (await bgOf(app, q.root) || {}).video }));

  // 2
  const m0 = await machine(app);
  check('2: Home opens on Projects; the Machine panel is hidden', !!m0 && m0.ok && m0.tab === 'projects' && m0.projectsShown && !m0.machineShown, JSON.stringify(m0));
  const m1 = await machine(app, { tab: 'machine' });
  check('2: the Machine tab: its panel shows, the grid and the filter do not', !!m1 && m1.ok && m1.machineShown && !m1.projectsShown && m1.filterShown === false, JSON.stringify(m1));
  check('2: ...one switch with Ricardo\'s words, off and usable', !!m1 && !!m1.switch && m1.switch.label === 'Pause video backgrounds in every window' && m1.switch.checked === false && m1.switch.disabled === false,
    JSON.stringify(m1 && m1.switch));
  const m2 = await waitFor(async () => { const m = await machine(app); return m && m.count === '2 windows have a video background now.' ? m : null; }, 20000, 400);
  check('2: ...and the count line: "2 windows have a video background now."', !!m2, JSON.stringify(await machine(app)));

  // 3
  const m3 = await machine(app, { toggle: true });
  check('3: a click turns the switch on', !!m3 && m3.ok && m3.switch.checked === true, JSON.stringify(m3));
  const pHeld = await waitFor(() => heldStill(app, p.root), 10000, 200);
  const qHeld = await waitFor(() => heldStill(app, q.root), 10000, 200);
  check('3: in BOTH windows the video stops at frame zero with its file loaded (the still frame shows, nothing decodes on)', !!pHeld && !!qHeld,
    JSON.stringify({ p: (await bgOf(app, p.root) || {}).video, q: (await bgOf(app, q.root) || {}).video }));
  await sleep(800);
  const pAfter = await bgOf(app, p.root);
  check('3: ...and stays there (currentTime still 0 a moment later)', !!pAfter && pAfter.video.currentTime === 0 && pAfter.video.paused === true, JSON.stringify(pAfter && pAfter.video));
  check('3: main told the page (playback.videosPaused) and the Style note names Jiandu Home',
    !!pAfter && pAfter.playback.videosPaused === true && /Jiandu Home/.test(String(pAfter.paused)), JSON.stringify({ playback: pAfter && pAfter.playback, note: pAfter && pAfter.paused }));
  const homeShot = await command(app, { cmd: 'homeShot', file: path.join(shots, 'home-machine-paused.png') });
  check('3: a PNG of Home\'s Machine tab', !!homeShot && homeShot.ok === true && homeShot.bytes > 0, JSON.stringify(homeShot));
  const pShot = await command(app, { cmd: 'screenshot', file: path.join(shots, 'window-paused.png'), window: p.root });
  check('3: a PNG of a paused window', !!pShot && pShot.ok !== false, JSON.stringify(pShot));

  // 4
  const r = await openOne(app, R);
  check('4: R opens while paused', !!r.root, JSON.stringify(r));
  if (r.root) {
    const rLoaded = await waitFor(async () => { const s = await bgOf(app, r.root); return s && s.video && s.video.readyState >= 2 ? s : null; }, 60000, 300);
    await sleep(1000);
    check('4: R\'s video came up paused at frame zero (never played), its still frame loaded', !!rLoaded && await heldStill(app, r.root),
      JSON.stringify((await bgOf(app, r.root) || {}).video));
    const m4 = await waitFor(async () => { const m = await machine(app); return m && m.count === '3 windows have a video background now.' ? m : null; }, 20000, 400);
    check('4: ...and the count says 3, the switch still on', !!m4 && m4.switch.checked === true, JSON.stringify(await machine(app)));
  }

  // 5
  const m5 = await machine(app, { toggle: true });
  check('5: a second click turns the switch off', !!m5 && m5.switch.checked === false, JSON.stringify(m5));
  const roots = [p.root, q.root, r.root].filter(Boolean);
  const back = [];
  for (const root of roots) back.push(!!(await waitFor(() => plays(app, root), 15000, 300)));
  check('5: every window\'s video plays again', back.length === 3 && back.every(Boolean), JSON.stringify(back));

  // 6 (#226 L1)
  await command(app, { cmd: 'strip-lean', button: 'lean-btn', window: p.root });
  const leans = [];
  for (const root of roots) {
    leans.push(await waitFor(async () => { const l = await leanOf(app, root); return l && l.leanOn && l.bg.video && l.bg.video.src === null ? l : null; }, 15000, 300));
  }
  check('6: lean in every window: its video is UNLOADED (no src, nothing decoded) and not shown', leans.every((l) => !!l && l.bg.video.readyState === 0 && l.bg.video.shown === false),
    JSON.stringify(leans.map((l) => l && l.bg.video)));
  const lp = leans[0];
  // B: 32% of P's app colour #2a1a40 over #07080b -> rgb(18, 14, 28) (color-mix in srgb, rounded)
  const want = [0x2a, 0x1a, 0x40].map((c, i) => Math.round(c * 0.32 + [0x07, 0x08, 0x0b][i] * 0.68));
  // Chromium reports a computed color-mix as `color(srgb r g b)` (0..1), a plain colour as rgb()
  const rgbOf = (v) => {
    const m = /^rgba?\((\d+), (\d+), (\d+)/.exec(v || '');
    if (m) return m.slice(1, 4).map(Number);
    const c = /^color\(srgb ([\d.]+) ([\d.]+) ([\d.]+)/.exec(v || '');
    return c ? c.slice(1, 4).map((x) => Math.round(Number(x) * 255)) : [];
  };
  const got = lp ? rgbOf(lp.bg.colour) : [];
  check('6: P\'s #bg is the lean colour (B: its app colour made dark), with no picture and no veil',
    !!lp && lp.bg.shownImage === 'none' && lp.bg.veilDisplay === 'none' && got.length === 3 && got.every((v, i) => Math.abs(v - want[i]) <= 1),
    JSON.stringify({ colour: lp && lp.bg.colour, want: `rgb(${want.join(', ')})`, image: lp && lp.bg.shownImage, veil: lp && lp.bg.veilDisplay }));
  const lShot = await command(app, { cmd: 'screenshot', file: path.join(shots, 'window-lean-colour.png'), window: p.root });
  check('6: a PNG of a lean window', !!lShot && lShot.ok !== false, JSON.stringify(lShot));
  await command(app, { cmd: 'strip-lean', button: 'lean-back', window: p.root });
  const after = [];
  for (const root of roots) after.push(!!(await waitFor(() => plays(app, root), 20000, 300)));
  check('6: back to normal, every video has its file back and plays', after.every(Boolean), JSON.stringify(after));
  return app;
}


main()

  .catch((err) => { console.log('FAIL  the probe threw: ' + ((err && err.stack) || err)); failures++; })
  .finally(async () => {
    if (app && !app.exited) { try { process.kill(app.child.pid); } catch { /* gone */ } }   // kill-ok(held-handle): this probe's own Electron child, its handle still held (it has not exited)
    killEverything();
    console.log(`screenshots: ${shots}`);
    console.log(failures === 0 ? 'ALL PASS' : `${failures} FAILED`);
    process.exit(failures === 0 ? 0 : 1);
  });
