'use strict';
/**
 * PROBE: focus mode's colour frame (documentation/DESIGN_FOCUS_COLOUR_FRAME.md) in two REAL project windows with different looks.
 * (re-runnable)
 *
 *   node scripts/with-heavy-lock.js node verify/probe-focus-frame.js        (exit 0 = every check held)
 *   OUT_DIR=<folder> sets where the pictures go (default .harness/probe-focus-frame)
 *
 *   1  two projects, A (a dark red look with a picture) and B (a light look with another picture), open in one process
 *   2  Ctrl+Shift+F in each window: main puts the tab view 28 px down (C2); the strip page is in focus style, 28 px high, in the
 *      selected tab's app colour (C3), showing only its worktree tabs (F2) and nothing else on the row (C8); each tab carries only
 *      its dots and label (F3); the open tab's label is in the accent over a 2 px accent line, the others at 72% (C4)
 *   3  the tab page: the terminal box and the picture sit 7 px in from the left, right and bottom (C1), the page around them is the
 *      app colour, and the terminal box carries a 1 px accent line (C5)
 *   4  a picture of each window (the strip page and the tab view put together where main placed them), side by side, written to
 *      OUT_DIR/focus-frame-two-windows.png for the live look
 *   5  Ctrl+Shift+F again: the view is back under the 34 px strip and the strip is its normal self
 *
 * SAFE. Two scratch projects in a temp folder (never dev\), the hosts' `claude` is cmd.exe (CLAUDE_CUSTOM_BIN), ELECTRON_RUN_AS_NODE
 * and every CLAUDE_CUSTOM_* the probe doesn't set are deleted by the launcher, registry / portraits / uploads / UI state / user data
 * are temp folders. Normal (not offscreen) windows: offscreen hangs capturePage here (CLAUDE.md). Every host whose folder is inside
 * the probe's temp folder is stopped by pid at the end.
 */

const { execFileSync } = require('child_process');
const { spawnElectron } = require('./lib/launch-electron');
const fs = require('fs');
const net = require('net');
const path = require('path');
const zlib = require('zlib');

const ROOT = path.join(__dirname, '..');
const HARNESS_DIR = path.join(ROOT, '.harness');
const OUT_DIR = process.env.OUT_DIR || path.join(HARNESS_DIR, 'probe-focus-frame');
const { createHygieneRegistry, killChildTree } = require('./lib/process-hygiene');
const { readIdentity } = require(path.join(ROOT, 'host', 'host-identity'));
const { tmpDir } = require(path.join(ROOT, 'test', 'tmp-dir'));

const hygiene = createHygieneRegistry();
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const tmp = tmpDir('cc-probe-focus-frame-');
const userData = path.join(tmp, 'user-data');
const uiState = path.join(tmp, 'ui-state');
fs.mkdirSync(uiState, { recursive: true });
fs.mkdirSync(OUT_DIR, { recursive: true });
// The probe's windows are never the focused one, and the unfocused-window dim (C10) would darken the frame in the picture while the
// strip's row stays bright. The picture is for judging the colours as a focused window shows them, so this run's dim is 0.
fs.writeFileSync(path.join(uiState, 'look-global.json'), JSON.stringify({ unfocusedDim: 0 }));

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

const PASSED_ENV = ['CLAUDE_CUSTOM_BIN', 'CLAUDE_CUSTOM_CWD', 'CLAUDE_CUSTOM_TABS_PROBE', 'CLAUDE_CUSTOM_TABS_PROBE_TOKEN',
  'CLAUDE_CUSTOM_REGISTRY', 'CLAUDE_CUSTOM_PORTRAITS', 'CLAUDE_CUSTOM_UPLOADS', 'CLAUDE_CUSTOM_UI_STATE_DIR'];

async function launchApp(cwd) {
  const port = await freePort();
  const token = require('crypto').randomBytes(16).toString('hex');
  const env = {
    ...process.env,
    CLAUDE_CUSTOM_BIN: 'C:\\Windows\\System32\\cmd.exe',
    CLAUDE_CUSTOM_CWD: cwd,
    CLAUDE_CUSTOM_TABS_PROBE: String(port),
    CLAUDE_CUSTOM_TABS_PROBE_TOKEN: token,
    CLAUDE_CUSTOM_REGISTRY: path.join(tmp, 'registry'),
    CLAUDE_CUSTOM_PORTRAITS: path.join(tmp, 'portraits'),
    CLAUDE_CUSTOM_UPLOADS: path.join(tmp, 'uploads'),
    CLAUDE_CUSTOM_UI_STATE_DIR: uiState,
  };
  for (const k of Object.keys(env)) {
    if (k.startsWith('CLAUDE_CUSTOM_') && !PASSED_ENV.includes(k)) delete env[k];
  }
  delete env.ELECTRON_RUN_AS_NODE;
  fs.mkdirSync(env.CLAUDE_CUSTOM_REGISTRY, { recursive: true });
  const child = spawnElectron(require(path.join(ROOT, 'node_modules', 'electron')),
    [ROOT, `--user-data-dir=${userData}`], { cwd: ROOT, env }, { keepEnv: PASSED_ENV });
  hygiene.registerChild(child);
  const app = { port, token, child, out: '', exited: false };
  child.stdout.on('data', d => { app.out += d; });
  child.stderr.on('data', d => { app.out += d; });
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

const seenPids = require(path.join(ROOT, 'verify', 'lib', 'seen-pids')).createSeenPids();
function hostsOfThisRun() {
  const out = [];
  let files = [];
  try { files = fs.readdirSync(path.join(HARNESS_DIR, 'hosts')).filter(f => f.endsWith('.json')); } catch { return out; }
  const inside = path.resolve(tmp).toLowerCase() + path.sep;
  for (const f of files) {
    const id = readIdentity({ dir: HARNESS_DIR, port: Number(f.replace(/\.json$/, '')) });
    if (id && path.resolve(id.cwd).toLowerCase().startsWith(inside)) out.push(id);
  }
  return out;
}
hygiene.addCleanup(() => {   // the emergency path (Ctrl+C, a crash); the normal end is main's finally below
  for (const id of hostsOfThisRun()) seenPids.add(id.pid, id.processStartedAt);
  seenPids.endAll();
});

const git = (cwd, ...args) => execFileSync('git', ['-c', 'user.name=probe', '-c', 'user.email=probe@example.invalid', ...args],
  { cwd, stdio: 'pipe', windowsHide: true, encoding: 'utf8' });

// --- PNG, no dependency: write a test picture, read a capture, write the composite -------------------------------------
const CRC = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
const crc32 = (buf) => { let c = 0xffffffff; for (const b of buf) c = CRC[(c ^ b) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
function chunk(type, data) {
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type), data]);
  const c = Buffer.alloc(4); c.writeUInt32BE(crc32(td));
  return Buffer.concat([len, td, c]);
}
/** RGBA pixels (Buffer, w*h*4) -> PNG bytes. */
function encodePng(w, h, rgba) {
  const raw = Buffer.alloc((w * 4 + 1) * h);
  for (let y = 0; y < h; y++) { raw[y * (w * 4 + 1)] = 0; rgba.copy(raw, y * (w * 4 + 1) + 1, y * w * 4, (y + 1) * w * 4); }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 6;
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}
/** PNG bytes (8-bit RGB or RGBA, not interlaced: what capturePage writes) -> { w, h, rgba }. */
function decodePng(bytes) {
  let off = 8; let w = 0; let h = 0; let type = 0; const idat = [];
  while (off < bytes.length) {
    const len = bytes.readUInt32BE(off); const t = bytes.toString('latin1', off + 4, off + 8); const data = bytes.subarray(off + 8, off + 8 + len);
    if (t === 'IHDR') {
      w = data.readUInt32BE(0); h = data.readUInt32BE(4); type = data[9];
      if (data[8] !== 8 || (type !== 2 && type !== 6) || data[12] !== 0) throw new Error(`unsupported PNG (depth ${data[8]}, type ${type}, interlace ${data[12]})`);
    } else if (t === 'IDAT') idat.push(data);
    else if (t === 'IEND') break;
    off += 12 + len;
  }
  const bpp = type === 6 ? 4 : 3;
  const raw = zlib.inflateSync(Buffer.concat(idat));
  const stride = w * bpp;
  const px = Buffer.alloc(stride * h);
  for (let y = 0; y < h; y++) {
    const f = raw[y * (stride + 1)];
    for (let x = 0; x < stride; x++) {
      const v = raw[y * (stride + 1) + 1 + x];
      const a = x >= bpp ? px[y * stride + x - bpp] : 0;
      const b = y > 0 ? px[(y - 1) * stride + x] : 0;
      const c = x >= bpp && y > 0 ? px[(y - 1) * stride + x - bpp] : 0;
      let p;
      if (f === 0) p = 0; else if (f === 1) p = a; else if (f === 2) p = b; else if (f === 3) p = (a + b) >> 1;
      else { const q = a + b - c; const pa = Math.abs(q - a); const pb = Math.abs(q - b); const pc = Math.abs(q - c); p = pa <= pb && pa <= pc ? a : pb <= pc ? b : c; }
      px[y * stride + x] = (v + p) & 255;
    }
  }
  if (bpp === 4) return { w, h, rgba: px };
  const rgba = Buffer.alloc(w * h * 4);
  for (let i = 0, j = 0; i < px.length; i += 3, j += 4) { rgba[j] = px[i]; rgba[j + 1] = px[i + 1]; rgba[j + 2] = px[i + 2]; rgba[j + 3] = 255; }
  return { w, h, rgba };
}
/** A test picture: a diagonal gradient between two colours, so "the picture shows, inset" is unmistakable. */
function gradientPicture(w, h, from, to) {
  const rgba = Buffer.alloc(w * h * 4);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const t = (x / w + y / h) / 2; const i = (y * w + x) * 4;
    for (let k = 0; k < 3; k++) rgba[i + k] = Math.round(from[k] + (to[k] - from[k]) * t);
    rgba[i + 3] = 255;
  }
  return encodePng(w, h, rgba);
}
/** One window as it is seen: the strip page's picture with the tab view's picture laid over it at the view's place (the bottom). */
function windowPicture(stripFile, viewFile) {
  const s = decodePng(fs.readFileSync(stripFile));
  const v = decodePng(fs.readFileSync(viewFile));
  const out = Buffer.from(s.rgba);
  const top = s.h - v.h;
  for (let y = 0; y < v.h && top + y < s.h; y++) v.rgba.copy(out, ((top + y) * s.w) * 4, y * v.w * 4, y * v.w * 4 + Math.min(v.w, s.w) * 4);
  return { w: s.w, h: s.h, rgba: out };
}
function sideBySide(pics, gap = 16) {
  const w = pics.reduce((n, p) => n + p.w, 0) + gap * (pics.length - 1);
  const h = Math.max(...pics.map(p => p.h));
  const out = Buffer.alloc(w * h * 4, 0);
  for (let i = 3; i < out.length; i += 4) out[i] = 255;
  let x0 = 0;
  for (const p of pics) {
    for (let y = 0; y < p.h; y++) p.rgba.copy(out, (y * w + x0) * 4, y * p.w * 4, (y + 1) * p.w * 4);
    x0 += p.w + gap;
  }
  return encodePng(w, h, out);
}

// --- the two projects, each with its own look and picture (written the way host/style.js writes one) ---------------------
const LOOKS = {
  a: { version: 1, appColor: '#3a1418', textColor: '#f3e3a0', accentColor: '#5fd07a', darkness: 0.55 },
  b: { version: 1, mode: 'light', appColor: '#e9dfc8', textColor: '#2a2620', accentColor: '#b0402a', darkness: 0.35 },
};
const PICTURES = { a: [[40, 90, 200], [230, 120, 40]], b: [[90, 160, 120], [200, 200, 240]] };

function makeProject(name, which) {
  const container = path.join(tmp, name);
  const dev = path.join(container, 'dev');
  const featA = path.join(container, 'feat-a');
  fs.mkdirSync(dev, { recursive: true });
  git(dev, 'init', '-q', '-b', 'develop');
  git(dev, 'commit', '-q', '--allow-empty', '-m', 'init');
  git(dev, 'worktree', 'add', '-q', featA, '-b', 'feat/a');
  for (const folder of [dev, featA]) {
    const lookDir = path.join(folder, '.claude-custom');
    fs.mkdirSync(lookDir, { recursive: true });
    fs.writeFileSync(path.join(lookDir, 'background.png'), gradientPicture(160, 100, ...PICTURES[which]));
    fs.writeFileSync(path.join(lookDir, 'look.json'), JSON.stringify({ ...LOOKS[which],
      background: { file: 'background.png', setAt: new Date().toISOString() } }, null, 2));
  }
  return { container, dev, featA };
}

async function stateOf(app, root) {
  const st = await command(app, { cmd: 'state', ...(root ? { window: root } : {}) });
  for (const h of (st && st.hosts) || []) if (Number.isInteger(h.pid)) seenPids.see(h.pid);
  return st;
}
const win = (app, root, cmd) => command(app, { ...cmd, window: root });

async function windowUp(app, root) {
  return waitFor(async () => {
    const st = await stateOf(app, root);
    return st && st.ok && st.stripDom && Array.isArray(st.hosts) && st.hosts.length >= 2 && st.hosts.every(h => h.started !== undefined) ? st : null;
  }, 150000);
}

const rgbOf = (hex) => `rgb(${parseInt(hex.slice(1, 3), 16)}, ${parseInt(hex.slice(3, 5), 16)}, ${parseInt(hex.slice(5, 7), 16)})`;
const near = (a, b, d = 1) => typeof a === 'number' && Math.abs(a - b) <= d;

async function checkFocus(app, root, name, look) {
  const st = await waitFor(async () => {
    const s = await stateOf(app, root);
    const f = s && s.focusFrame;
    return f && f.strip && f.strip.on && f.view && f.view.on && f.viewBounds && f.viewBounds.y === 28 ? s : null;
  }, 15000);
  check(`2 ${name}: focus mode is on, and main put the tab view 28 px down (C2)`, !!st,
    st ? '' : JSON.stringify(((await stateOf(app, root)) || {}).focusFrame));
  if (!st) return;
  const { strip, view } = st.focusFrame;
  check(`2 ${name}: the strip is the 28 px row (C1)`, strip.height === 28, `height=${strip.height}`);
  check(`2 ${name}: ...in the selected tab's app colour (C3)`, strip.frameBg === look.appColor && strip.bg === rgbOf(look.appColor),
    `frameBg=${strip.frameBg} bg=${strip.bg}`);
  check(`2 ${name}: ...with nothing on it but the tabs (C8)`, strip.shown.every(id => id === 'tabs' || id === 'focus-more'), JSON.stringify(strip.shown));
  const labels = strip.tabs.map(t => t.label);
  check(`2 ${name}: ...worktree tabs only (F2)`, labels.length === 2 && labels.includes('develop') && labels.includes('feat/a'), JSON.stringify(labels));
  check(`2 ${name}: ...each with only its dots and label (F3)`, strip.tabs.every(t => t.kids.every(k => /^dot /.test(k) || k === 'label')),
    JSON.stringify(strip.tabs.map(t => t.kids)));
  const open = strip.tabs.filter(t => t.open);
  const selKey = st.selectedKey;
  check(`2 ${name}: the open tab is the selected one`, open.length === 1 && open[0].key === selKey, JSON.stringify(open.map(t => t.key)));
  if (open.length === 1) {
    // The accent as the tab page painted it (a light look keeps the chosen accent readable, so it can differ from look.json's).
    const accent = /^#[0-9a-f]{6}$/i.test(view.accent) ? rgbOf(view.accent) : null;
    check(`2 ${name}: ...its label in the accent over a 2 px accent line (C4)`,
      !!accent && open[0].labelColor === accent && open[0].line === `2px ${accent}`, `${open[0].labelColor} / ${open[0].line} / page accent ${view.accent}`);
  }
  check(`2 ${name}: ...the others at 72% (C4)`, strip.tabs.filter(t => !t.open).every(t => t.opacity === '0.72') && open.every(t => t.opacity === '1'),
    JSON.stringify(strip.tabs.map(t => t.opacity)));
  const tw = view.termwrap;
  check(`3 ${name}: the terminal box is 7 px in on the left, right and bottom, flush at the top (C1)`,
    !!tw && near(tw.left, 7) && near(tw.right, 7) && near(tw.bottom, 7) && near(tw.top, 0), JSON.stringify(tw));
  const bg = view.bg;
  check(`3 ${name}: ...and the picture with it`, !!bg && near(bg.left, 7) && near(bg.right, 7) && near(bg.bottom, 7) && near(bg.top, 0), JSON.stringify(bg));
  check(`3 ${name}: the page around them is the app colour`, view.bodyBg === rgbOf(look.appColor), view.bodyBg);
  check(`3 ${name}: the terminal box carries a 1 px accent line (C5)`, /inset/.test(view.line) && /1px/.test(view.line), view.line);
}

async function main() {
  const A = makeProject('proj-a', 'a');
  const B = makeProject('proj-b', 'b');

  // 1 ---------------------------------------------------------------------------------
  const app = await launchApp(A.container);
  theApp = app;
  const stA0 = await windowUp(app);
  check('1: A came up with its tabs', !!stA0, stA0 ? '' : app.out.slice(-600));
  if (!stA0) return;
  const aRoot = (await command(app, { cmd: 'windows' })).windows[0].root;
  // A lane has a tab only while its session runs (1B): open A's feat/a once, then go back to develop, so A shows two tabs with
  // develop open and B (below) two with its lane open.
  const selectIn = async (root, label) => {
    await win(app, root, { cmd: 'select', label });
    return waitFor(async () => { const s = await stateOf(app, root); const h = (s.hosts || []).find(x => x.label === label); return h && h.started === true && s.selectedKey === h.key ? s : null; }, 60000);
  };
  check('1: A\'s feat/a started, and develop is open again', !!(await selectIn(aRoot, 'feat/a')) && !!(await selectIn(aRoot, 'develop')));
  const opened = await command(app, { cmd: 'openProject', cwd: B.dev }, 120000);
  check('1: B opened in the same process', opened.ok === true && opened.existing === false, JSON.stringify(opened));
  const bRoot = opened.root;
  const stB = await windowUp(app, bRoot);
  check('1: B came up with its tabs', !!stB);
  if (!stB) return;
  // B shows its lane: the open tab is not develop there, so the picture shows both cases.
  check('1: B\'s feat/a is open', !!(await selectIn(bRoot, 'feat/a')));
  await sleep(4000);   // the pages paint their looks

  // 2 + 3 -----------------------------------------------------------------------------
  for (const root of [aRoot, bRoot]) await win(app, root, { cmd: 'key', key: 'F', modifiers: ['control', 'shift'] });
  await checkFocus(app, aRoot, 'A', LOOKS.a);
  await checkFocus(app, bRoot, 'B', LOOKS.b);

  // 4 ---------------------------------------------------------------------------------
  await sleep(1500);
  const pics = [];
  for (const [root, name] of [[aRoot, 'a'], [bRoot, 'b']]) {
    const file = path.join(OUT_DIR, `focus-frame-${name}.png`);
    const shot = await win(app, root, { cmd: 'screenshot', file });
    check(`4 ${name.toUpperCase()}: captured the view and the strip`, shot.ok === true && shot.viewBytes > 0 && shot.stripBytes > 0, JSON.stringify(shot));
    if (shot.ok) {
      try { pics.push(windowPicture(shot.stripFile, file)); } catch (err) { check(`4 ${name.toUpperCase()}: put the window together`, false, err.message); }
    }
  }
  if (pics.length === 2) {
    const both = path.join(OUT_DIR, 'focus-frame-two-windows.png');
    fs.writeFileSync(both, sideBySide(pics));
    console.log(`picture: ${both}`);
  }

  // 5 ---------------------------------------------------------------------------------
  for (const root of [aRoot, bRoot]) await win(app, root, { cmd: 'key', key: 'F', modifiers: ['control', 'shift'] });
  for (const [root, name] of [[aRoot, 'A'], [bRoot, 'B']]) {
    const back = await waitFor(async () => {
      const s = await stateOf(app, root);
      const f = s && s.focusFrame;
      return f && f.strip && !f.strip.on && f.viewBounds && f.viewBounds.y === 34 ? s : null;
    }, 15000);
    check(`5 ${name}: Ctrl+Shift+F again: the view is under the 34 px strip, and the strip is its normal self`,
      !!back && back.focusFrame.strip.height === 34 && back.focusFrame.strip.shown.includes('lanes'), back ? JSON.stringify(back.focusFrame.strip.shown) : '');
  }
}

let theApp = null;
hygiene.install();   // Ctrl+C or a crash still ends the Electron this probe started, by its pid
main()
  .catch((err) => { console.log('FAIL  the probe threw: ' + ((err && err.stack) || err)); failures++; })
  .finally(async () => {
    // The windows close the normal way first; Chromium's own shutdown can be slow here (BACKLOG #74 A), so after a minute the
    // Electron this probe started is ended by its own pid (the held child's tree), never by name.
    if (theApp && !theApp.exited) {
      for (const w of ((await command(theApp, { cmd: 'windows' })).windows || [])) await win(theApp, w.root, { cmd: 'win-close' });
      await waitFor(() => (theApp.exited ? true : null), 60000, 1000);
      if (!theApp.exited) killChildTree(theApp.child);
    }
    for (const id of hostsOfThisRun()) seenPids.add(id.pid, id.processStartedAt);
    seenPids.endAll();
    console.log(failures === 0 ? 'ALL PASS' : `${failures} FAILED`);
    process.exit(failures === 0 ? 0 : 1);
  });
