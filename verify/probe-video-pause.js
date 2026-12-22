'use strict';
/**
 * PROBE: "Pause video backgrounds in every window" (#213, documentation/DESIGN_ROUND_2026-12-22.md Lane 3) and lean's plain colour
 * (#226 L1), in REAL Electron windows. (re-runnable)
 *
 *   node scripts/with-heavy-lock.js node verify/probe-video-pause.js      (exit 0 = every check held)
 *   SHOTS=<dir>   where the screenshots go (default: .harness\probe-video-pause\)
 *
 *   1  a --home launch; two project windows (P, Q) opened from the probe, each with a video background (verify/fixtures/tiny.webm,
 *      in its look): both videos PLAY; a third (G) with an animated GIF (made here by ffmpeg): its window's pixels MOVE; a fourth (S)
 *      with a still PNG (V7: read from its content, it is not counted and the pause leaves it alone)
 *   2  Home's tab row: Projects by default; Machine shows the switch with Ricardo's words, hides the filter, and the count line says
 *      "3 windows have a moving background now." (V4, V6: the GIF moves too)
 *   3  a real click on the switch: in BOTH video windows the video stops (paused, frame zero, its file still loaded: the still frame
 *      shows), and the Style note names Jiandu Home. V4: G's GIF is a canvas still, and G's pixels do not change over 1 s
 *   4  a window (R) opened while paused comes up paused: its video never plays, it shows its first frame; the count says 4
 *   5  the switch off: every video plays again, and G's GIF moves again
 *   6  lean (#226 L1): every window paints the lean colour (no picture, no veil) and its video is UNLOADED (no src); V6: the count
 *      says no window moves; back to normal it plays again
 *   7  V5: a LIGHT look (#ffffff, text #767676: Dexter 2's case) in lean: its lean colour is never darker than #ffffff and the text
 *      keeps 4.5:1. Screenshots: Home's Machine tab (paused), a paused window, a lean window, the light look in lean
 *
 * SAFE. Scratch projects in a temp folder, the hosts' `claude` is cmd.exe, the UI state is the probe's own folder; ELECTRON_RUN_AS_NODE
 * and every CLAUDE_CUSTOM_* the probe does not set are deleted; windows are normal ones placed off the desktop, never `offscreen: true`.
 * Only this probe's own children and the hosts inside its temp folder are stopped, by pid.
 */

const { execFileSync, spawnSync } = require('child_process');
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

// The animated GIF (V4), made locally by ffmpeg as verify/probe-lean.js makes its own: nothing downloaded
function makeGif() {
  const file = path.join(tmp, 'loop.gif');
  const r = spawnSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc2=size=320x180:rate=12:duration=2',
    '-vf', 'split[a][b];[a]palettegen[p];[b][p]paletteuse', '-loop', '0', file], { windowsHide: true, encoding: 'utf8' });
  return r.status === 0 ? file : null;
}

// V7: a real STILL PNG (64x36, one colour), made here: the count must not call it moving, and the pause must not replace it
function makeStillPng() {
  const zlib = require('zlib');
  const chunk = (type, data) => {
    const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
    const body = Buffer.concat([Buffer.from(type, 'latin1'), data]);
    const crc = Buffer.alloc(4); crc.writeUInt32BE(zlib.crc32(body) >>> 0);
    return Buffer.concat([len, body, crc]);
  };
  const w = 64; const h = 36;
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 2;
  const rows = Buffer.concat(Array.from({ length: h }, () => Buffer.concat([Buffer.from([0]), Buffer.alloc(w * 3, 0x60)])));
  const file = path.join(tmp, 'still.png');
  fs.writeFileSync(file, Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr),
    chunk('IDAT', zlib.deflateSync(rows)), chunk('IEND', Buffer.alloc(0))]));
  return file;
}

// A container project with a background in its look (where its window and Home read it: <dev>\.claude-custom\look.json): the video
// fixture, or `media` (a file to copy, its extension kept); `extra` joins the look (a light mode, a text colour)
function makeProject(name, appColor, { media = null, extra = {} } = {}) {
  const container = path.join(tmp, name);
  const dev = path.join(container, 'dev');
  fs.mkdirSync(dev, { recursive: true });
  git(dev, 'init', '-q', '-b', 'develop');
  git(dev, 'commit', '-q', '--allow-empty', '-m', 'init');
  const dir = path.join(dev, '.claude-custom');
  fs.mkdirSync(dir, { recursive: true });
  const file = `background${media ? path.extname(media) : '.webm'}`;
  fs.writeFileSync(path.join(dir, file), fs.readFileSync(media || path.join(__dirname, 'fixtures', 'tiny.webm')));
  fs.writeFileSync(path.join(dir, 'look.json'), JSON.stringify({ version: 1, appColor, textColor: '#e8eef5', accentColor: '#f0a040', darkness: 0.4,
    background: { file, setAt: new Date().toISOString() }, ...extra }));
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

// --- pixels: a window's own PNG, decoded here (8-bit RGB/RGBA, as capturePage writes it), so "moves" is measured on screen -----------
function pngPixels(file) {
  const buf = fs.readFileSync(file);
  let at = 8; let w = 0; let h = 0; let type = 0; const idat = [];
  while (at < buf.length) {
    const len = buf.readUInt32BE(at); const kind = buf.toString('latin1', at + 4, at + 8); const data = buf.subarray(at + 8, at + 8 + len);
    if (kind === 'IHDR') { w = data.readUInt32BE(0); h = data.readUInt32BE(4); type = data[9]; if (data[8] !== 8 || data[12] !== 0) throw new Error('not an 8-bit plain PNG'); }
    if (kind === 'IDAT') idat.push(data);
    at += 12 + len;
  }
  const bpp = type === 6 ? 4 : type === 2 ? 3 : 0;
  if (!bpp) throw new Error(`PNG colour type ${type}`);
  const raw = require('zlib').inflateSync(Buffer.concat(idat));
  const stride = w * bpp; const out = Buffer.alloc(stride * h);
  for (let y = 0; y < h; y++) {
    const f = raw[y * (stride + 1)]; const row = raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1));
    for (let x = 0; x < stride; x++) {
      const a = x >= bpp ? out[y * stride + x - bpp] : 0; const b = y > 0 ? out[(y - 1) * stride + x] : 0;
      const c = x >= bpp && y > 0 ? out[(y - 1) * stride + x - bpp] : 0;
      const pa = Math.abs(b - c); const pb = Math.abs(a - c); const pc = Math.abs(a + b - 2 * c);
      const pred = [0, a, b, (a + b) >> 1, pa <= pb && pa <= pc ? a : pb <= pc ? b : c][f];
      out[y * stride + x] = (row[x] + pred) & 255;
    }
  }
  return { w, h, bpp, data: out };
}
// the share of a window's pixels that changed over `ms` (a channel moved by more than 24): a still background leaves only the
// terminal's cursor; an animated one changes a large part of the window
async function motionOf(app, root, ms = 1000) {
  const a = path.join(tmp, `motion-a-${Date.now()}.png`); const b = path.join(tmp, `motion-b-${Date.now()}.png`);
  const ra = await command(app, { cmd: 'screenshot', file: a, window: root });
  await sleep(ms);
  const rb = await command(app, { cmd: 'screenshot', file: b, window: root });
  if (!ra || ra.ok === false || !rb || rb.ok === false) return null;
  const x = pngPixels(a); const y = pngPixels(b);
  if (x.w !== y.w || x.h !== y.h || x.bpp !== y.bpp) return null;
  let changed = 0;
  for (let i = 0; i < x.w * x.h; i++) {
    for (let c = 0; c < 3; c++) if (Math.abs(x.data[i * x.bpp + c] - y.data[i * y.bpp + c]) > 24) { changed++; break; }
  }
  return changed / (x.w * x.h);
}
const MOVES = 0.02;      // over 2% of the window changed in 1 s: it moves
const STILL = 0.005;     // under 0.5%: still (a cursor blink is far less)

async function openOne(app, p) {
  const r = await command(app, { cmd: 'openProject', cwd: p.container });
  const root = await waitFor(() => rootOf(app, p), 90000, 500);
  return { r, root };
}

async function main() {
  const P = makeProject('papaya', '#2a1a40');
  const Q = makeProject('quince', '#0e3a2a');
  const R = makeProject('rowan', '#3a2a0e');
  const gif = makeGif();
  check('0: ffmpeg made the animated GIF (nothing downloaded)', !!gif);
  if (!gif) return app;
  const G = makeProject('guava', '#1a2a40', { media: gif });
  const S = makeProject('sloe', '#20303a', { media: makeStillPng() });
  // V5: Dexter 2's light look, #ffffff with #767676 text, a picture behind it (has-bg: the terminal is translucent over #bg)
  const L = makeProject('lime', '#ffffff', { extra: { mode: 'light', textColor: '#767676' } });
  const now = Date.now();
  fs.writeFileSync(path.join(uiState, 'home-projects.json'), JSON.stringify({
    version: 1, projects: [P, Q, R, G, L, S].map((p, i) => ({ root: p.container, lastOpened: now - (i + 1) * 1000 })), pins: [], removed: [],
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
  const g = await openOne(app, G);
  check('1: G (an animated GIF background) is open', !!g.root, JSON.stringify(g));
  if (!g.root) return app;
  await waitFor(async () => { const s = await bgOf(app, g.root); return s && /loop|background\.gif/.test(s.bgImage) ? s : null; }, 30000, 300);
  await sleep(1500);
  const gMoves = await motionOf(app, g.root);
  check('1: G\'s window MOVES (the control: this measure sees an animated GIF)', typeof gMoves === 'number' && gMoves > MOVES, String(gMoves));
  const sw = await openOne(app, S);
  check('1: S (a still PNG background) is open', !!sw.root, JSON.stringify(sw));
  if (!sw.root) return app;
  await waitFor(async () => { const s = await bgOf(app, sw.root); return s && /background\.png/.test(s.bgImage) ? s : null; }, 30000, 300);

  // 2
  const m0 = await machine(app);
  check('2: Home opens on Projects; the Machine panel is hidden', !!m0 && m0.ok && m0.tab === 'projects' && m0.projectsShown && !m0.machineShown, JSON.stringify(m0));
  const m1 = await machine(app, { tab: 'machine' });
  check('2: the Machine tab: its panel shows, the grid and the filter do not', !!m1 && m1.ok && m1.machineShown && !m1.projectsShown && m1.filterShown === false, JSON.stringify(m1));
  check('2: ...one switch with Ricardo\'s words, off and usable', !!m1 && !!m1.switch && m1.switch.label === 'Pause video backgrounds in every window' && m1.switch.checked === false && m1.switch.disabled === false,
    JSON.stringify(m1 && m1.switch));
  const m2 = await waitFor(async () => { const m = await machine(app); return m && m.count === '3 windows have a moving background now.' ? m : null; }, 20000, 400);
  check('2: ...and the count line: "3 windows have a moving background now." (two videos and a GIF; the still PNG is not counted: V4, V6, V7)', !!m2, JSON.stringify(await machine(app)));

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
  const gHeld = await waitFor(async () => { const s = await bgOf(app, g.root); return s && s.imageHeld === true && s.still && s.still.shown && s.bgImage === '' ? s : null; }, 10000, 200);
  check('3: V4: G\'s GIF is held: a canvas still shows and no animated CSS image is set', !!gHeld, JSON.stringify(await bgOf(app, g.root)));
  await sleep(500);
  const gStill = await motionOf(app, g.root);
  check('3: V4: ...and G\'s window pixels do not change over 1 s', typeof gStill === 'number' && gStill < STILL, String(gStill));
  const sPaused = await bgOf(app, sw.root);
  check('3: V7: S\'s still PNG is not replaced while paused (its content says it does not move)', !!sPaused && sPaused.imageHeld === false && !sPaused.still && /background\.png/.test(sPaused.bgImage),
    JSON.stringify(sPaused && { imageHeld: sPaused.imageHeld, still: sPaused.still, bgImage: sPaused.bgImage }));
  const gShot = await command(app, { cmd: 'screenshot', file: path.join(shots, 'window-gif-paused.png'), window: g.root });
  check('3: a PNG of the paused GIF window', !!gShot && gShot.ok !== false, JSON.stringify(gShot));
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
    const m4 = await waitFor(async () => { const m = await machine(app); return m && m.count === '4 windows have a moving background now.' ? m : null; }, 20000, 400);
    check('4: ...and the count says 4, the switch still on', !!m4 && m4.switch.checked === true, JSON.stringify(await machine(app)));
  }

  // 5
  const m5 = await machine(app, { toggle: true });
  check('5: a second click turns the switch off', !!m5 && m5.switch.checked === false, JSON.stringify(m5));
  const roots = [p.root, q.root, r.root].filter(Boolean);
  const back = [];
  for (const root of roots) back.push(!!(await waitFor(() => plays(app, root), 15000, 300)));
  check('5: every window\'s video plays again', back.length === 3 && back.every(Boolean), JSON.stringify(back));
  const gBack = await waitFor(async () => { const s = await bgOf(app, g.root); return s && s.imageHeld === false && !s.still && /background\.gif/.test(s.bgImage) ? s : null; }, 10000, 200);
  await sleep(500);
  const gMovesAgain = await motionOf(app, g.root);
  check('5: G\'s GIF is the moving picture again', !!gBack && typeof gMovesAgain === 'number' && gMovesAgain > MOVES, String(gMovesAgain));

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
  const gLean = await waitFor(async () => { const l = await leanOf(app, g.root); return l && l.leanOn ? l : null; }, 15000, 300);
  check('6: G in lean shows no picture (its GIF is neither drawn nor held)', !!gLean && gLean.bg.shownImage === 'none', JSON.stringify(gLean && gLean.bg));
  const m6 = await waitFor(async () => { const m = await machine(app); return m && m.count === 'No window has a moving background now.' ? m : null; }, 20000, 400);
  check('6: V6: the count reads the windows: every one is lean, so "No window has a moving background now."', !!m6, JSON.stringify(await machine(app)));
  await command(app, { cmd: 'strip-lean', button: 'lean-back', window: p.root });
  const after = [];
  for (const root of roots) after.push(!!(await waitFor(() => plays(app, root), 20000, 300)));
  check('6: back to normal, every video has its file back and plays', after.every(Boolean), JSON.stringify(after));
  const m6b = await waitFor(async () => { const m = await machine(app); return m && m.count === '4 windows have a moving background now.' ? m : null; }, 20000, 400);
  check('6: V6: ...and the count is 4 again', !!m6b, JSON.stringify(await machine(app)));

  // 7 (V5, Dexter 2): the light look in lean, set here, not picked at random
  const l = await openOne(app, L);
  check('7: L (a light look, #ffffff with #767676 text) is open', !!l.root, JSON.stringify(l));
  if (l.root) {
    await waitFor(async () => { const s = await leanOf(app, l.root); return s && s.bg.hasBg ? s : null; }, 30000, 300);
    // the shot must show the text it measures: wait for cmd.exe's prompt in the terminal
    const prompt = await waitFor(async () => { const r = await command(app, { cmd: 'view', action: 'gitScreen', args: {}, window: l.root }); return r && r.ok && />\s*$/m.test(String(r.text)) ? r : null; }, 30000, 300);
    check('7: L\'s terminal shows its prompt (text to read)', !!prompt);
    await command(app, { cmd: 'strip-lean', button: 'lean-btn', window: l.root });
    const ll = await waitFor(async () => { const s = await leanOf(app, l.root); return s && s.leanOn && s.bg.shownImage === 'none' ? s : null; }, 15000, 300);
    const lin = (c) => { const v = c / 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; };
    const lum = ([r, g2, b]) => 0.2126 * lin(r) + 0.7152 * lin(g2) + 0.0722 * lin(b);
    const hexRgb = (h) => (/^#[0-9a-f]{6}$/i.test(h || '') ? [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16)) : []);
    const col = ll ? rgbOf(ll.bg.colour) : [];
    const fg = ll && ll.termTheme ? hexRgb(ll.termTheme.foreground) : [];
    const ratio = col.length === 3 && fg.length === 3 ? (Math.max(lum(col), lum(fg)) + 0.05) / (Math.min(lum(col), lum(fg)) + 0.05) : 0;
    check('7: V5: the light lean colour is never darker than #ffffff, and the terminal text keeps 4.5:1 on it',
      col.length === 3 && lum(col) >= lum([255, 255, 255]) - 1e-9 && ratio >= 4.5,
      JSON.stringify({ colour: ll && ll.bg.colour, text: ll && ll.termTheme, ratio: ratio.toFixed(2) }));
    const llShot = await command(app, { cmd: 'screenshot', file: path.join(shots, 'window-lean-light.png'), window: l.root });
    check('7: a PNG of the light look in lean', !!llShot && llShot.ok !== false, JSON.stringify(llShot));
    await command(app, { cmd: 'strip-lean', button: 'lean-back', window: l.root });
  }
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
