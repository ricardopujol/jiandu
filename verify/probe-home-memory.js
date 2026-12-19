'use strict';
/**
 * MEASURE: Jiandu Home's memory with 12 video cards (PR #289 Miguel Y1, Dexter 1), in a REAL Electron window. (re-runnable)
 *
 *   node scripts/with-heavy-lock.js node verify/probe-home-memory.js [--cards N]   (N picture cards, 12 by default, at most 50: Home's
 *                                                                                 recents; prints the numbers; exit 0 = it could measure)
 *
 * Twelve scratch projects, each with its own 1920x1080 background video (verify/fixtures/frame-1080p.webm, one copy per project, so
 * twelve files and twelve URLs). Also read: the bytes of the page's canvases (PR #289 Miguel Y1, G2): the stills it keeps
 * (#cards data-still-bytes) plus each card's painted canvas (width x height x 4). Home is launched with --home; once its cards are drawn and settled it reads Home's renderer and the
 * GPU process (where video decoders live) from app.getAppMetrics() (the `homeMemory` probe command). Then three pushes and a filter
 * clear (typing in the filter box), a settle, and the same read again. Also counted: <video> and <img> elements in Home's page.
 *
 * SAFE: as verify/probe-home.js. Scratch projects in a temp folder, the UI state in the probe's own folder, a normal window placed off
 * the desktop, ELECTRON_RUN_AS_NODE and every CLAUDE_CUSTOM_* it does not set deleted. No project window opens, so no host starts.
 */

const { execFileSync } = require('child_process');
const { spawnElectron } = require('./lib/launch-electron');
const fs = require('fs');
const net = require('net');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const { createHygieneRegistry } = require('./lib/process-hygiene');
const { tmpDir } = require(path.join(ROOT, 'test', 'tmp-dir'));

const at = process.argv.indexOf('--cards');
const CARDS = at > 0 && /^\d+$/.test(process.argv[at + 1] || '') ? Math.min(50, Math.max(1, Number(process.argv[at + 1]))) : 12;
const SETTLE_MS = 12000;
const hygiene = createHygieneRegistry();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const tmp = tmpDir('cc-probe-home-mem-');
const userData = path.join(tmp, 'user-data');
const uiState = path.join(tmp, 'ui');
const historyDir = path.join(tmp, 'claude-projects');
fs.mkdirSync(uiState, { recursive: true });
fs.mkdirSync(historyDir, { recursive: true });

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
  const app = { port, token, child, out: '', exited: false };
  child.stdout.on('data', (d) => { app.out += d; });
  child.stderr.on('data', (d) => { app.out += d; });
  child.on('exit', () => { app.exited = true; hygiene.unregisterSpawnedTree(child.pid); });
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

const git = (cwd, ...args) => execFileSync('git', ['-c', 'user.name=probe', '-c', 'user.email=probe@example.invalid', ...args],
  { cwd, stdio: 'pipe', windowsHide: true, encoding: 'utf8' });

async function waitFor(fn, ms, step = 300) {
  const deadline = Date.now() + ms;
  for (;;) {
    let v;
    try { v = await fn(); } catch { v = null; }
    if (v) return v;
    if (Date.now() > deadline) return null;
    await sleep(step);
  }
}

async function main() {
  const video = path.join(__dirname, 'fixtures', 'frame-1080p.webm');
  const projects = [];
  for (let i = 0; i < CARDS; i++) {
    const container = path.join(tmp, `video-${String(i).padStart(2, '0')}`);
    const dev = path.join(container, 'dev');
    fs.mkdirSync(path.join(dev, '.claude-custom'), { recursive: true });
    git(dev, 'init', '-q', '-b', 'develop');
    fs.copyFileSync(video, path.join(dev, '.claude-custom', 'background.webm'));
    fs.writeFileSync(path.join(dev, '.claude-custom', 'look.json'), JSON.stringify({ version: 1, appColor: '#0a1f33', textColor: '#d6e6f5',
      accentColor: '#3fb0c0', darkness: 0.5, background: { file: 'background.webm', setAt: new Date().toISOString() } }));
    projects.push(container);
  }
  const now = Date.now();
  fs.writeFileSync(path.join(uiState, 'home-projects.json'), JSON.stringify({
    version: 1, projects: projects.map((root, i) => ({ root, lastOpened: now - i * 1000 })), pins: [], removed: [],
  }));
  const app = await launchHome();
  const shown = await waitFor(async () => { const h = await command(app, { cmd: 'home' }); return h && h.ok && h.dom && h.dom.cards.length >= CARDS ? h : null; }, 60000);
  if (!shown) { console.log(`FAIL  Home did not show ${CARDS} cards`); return 1; }
  await sleep(SETTLE_MS);
  const media = async () => command(app, { cmd: 'home' }).then((h) => (h && h.dom ? h.dom.cards.map((c) => (c.pic ? (c.pic.shown ? 'still' : 'unpainted') : null)) : null));
  const canvas = async () => { const h = await command(app, { cmd: 'home' }); return h && h.dom ? { stillBytes: h.dom.stillBytes, canvasBytes: h.dom.canvasBytes,
    painted: h.dom.cards.filter((c) => c.pic && c.pic.shown).length, decodes: h.dom.cards.reduce((n, c) => n + (c.pic ? c.pic.decodes : 0), 0) } : null; };
  const first = await command(app, { cmd: 'homeMemory' });
  const c1 = await canvas();
  console.log(`canvases:      ${JSON.stringify(c1)}  = ${c1 ? Math.round((c1.stillBytes + c1.canvasBytes) / 1024) : '?'} KB`);
  console.log(`settled:       ${JSON.stringify(first)}  band media: ${JSON.stringify(await media())}`);
  for (const text of ['video', '', 'video-0', '']) { await command(app, { cmd: 'homeType', text }); await sleep(1000); }
  await sleep(5000);
  const second = await command(app, { cmd: 'homeMemory' });
  const c2 = await canvas();
  console.log(`canvases then: ${JSON.stringify(c2)}  = ${c2 ? Math.round((c2.stillBytes + c2.canvasBytes) / 1024) : '?'} KB`);
  console.log(`after pushes:  ${JSON.stringify(second)}`);
  console.log(`RESULT  home renderer private ${first.home && first.home.privateKB} KB -> ${second.home && second.home.privateKB} KB; `
    + `GPU private ${first.gpu && first.gpu.privateKB} KB -> ${second.gpu && second.gpu.privateKB} KB (${CARDS} 1080p video cards)`);
  await command(app, { cmd: 'homeClose' });
  await waitFor(() => (app.exited ? true : null), 30000);
  if (!app.exited) { try { process.kill(app.child.pid); } catch { /* gone */ } }   // kill-ok(held-handle): this probe's own Electron child
  return first.ok && second.ok ? 0 : 1;
}

main().then((code) => process.exit(code), (err) => { console.log('FAIL  ' + ((err && err.stack) || err)); process.exit(1); });
